'use strict';

/**
 * Sinkron data mentah ke Google Sheets lewat service account ("email robot").
 * Dipasang di app.js: app.use('/reports', require('./routes/sheetSync')).
 *
 *   GET    /reports/surveys/:id/sheet-sync      status (admin, supervisor)
 *   PUT    /reports/surveys/:id/sheet-sync      sambungkan / ubah otomatis (admin)
 *   POST   /reports/surveys/:id/sheet-sync/run  antrekan sinkron (admin, supervisor)
 *   DELETE /reports/surveys/:id/sheet-sync      putuskan (admin)
 *
 * Menyambungkan = mengirim data per responden (termasuk GPS) ke luar aplikasi,
 * jadi khusus admin. Penulisan datanya dikerjakan worker, bukan proses web.
 * Jalur ^/reports/surveys sudah diproksikan nginx.
 */

const express = require('express');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { Survey, SheetSync, AuditLog, sequelize } = require('../models');
const { queue } = require('../config/queue');
const { isUUID } = require('../utils/uuid');
const sheets = require('../utils/googleSheets');
const { enqueueSheetSync } = require('../utils/sheetSync');

const router = express.Router();

// Asisten SPV tak boleh mengelola jalan keluar data (sama dengan feed CSV).
const VIEW = requireRole(['admin', 'supervisor'], { deny: ['asisten_supervisor'] });
const MANAGE = requireRole('admin');
// Rute web tak boleh menahan pengguna: satu percobaan, 15 dtk.
const WEB_OPTS = { retries: 0, timeoutMs: 15000 };

async function loadSurvey(req, res) {
  const survey = isUUID(req.params.id)
    ? await Survey.findByPk(req.params.id, { attributes: ['id', 'title'] })
    : null;
  if (!survey) res.status(404).json({ error: 'Survei tidak ditemukan' });
  return survey;
}

function payload(sync) {
  const robot = sheets.robotStatus();
  return {
    robot,
    sync: sync ? {
      url: `https://docs.google.com/spreadsheets/d/${sync.spreadsheet_id}/edit#gid=${sync.sheet_id}`,
      sheet_title: sync.sheet_title,
      auto: sync.auto,
      status: sync.status,
      last_error: sync.last_error,
      row_count: sync.row_count,
      updated_at: sync.updated_at,
      last_synced_at: sync.last_synced_at,
    } : null,
  };
}

function audit(req, action, surveyId, oldValue, newValue, transaction) {
  return AuditLog.create({
    user_id: req.user.id,
    action,
    entity_type: 'survey',
    entity_id: surveyId,
    old_value: oldValue,
    new_value: newValue,
    ip_address: req.ip,
  }, transaction ? { transaction } : undefined);
}

async function tryEnqueue(sync) {
  try {
    await enqueueSheetSync(queue, sync.id);
    return true;
  } catch (err) {
    console.error('[sheet-sync] antrean gagal:', err.message);
    await sync.update({ status: 'error', last_error: 'Antrean sedang bermasalah. Tekan Sinkronkan lagi nanti.' });
    return false;
  }
}

router.get('/surveys/:id/sheet-sync', authMiddleware, VIEW, async (req, res, next) => {
  try {
    const survey = await loadSurvey(req, res);
    if (!survey) return;
    res.json(payload(await SheetSync.findOne({ where: { survey_id: survey.id } })));
  } catch (error) {
    next(error);
  }
});

/** Body: { spreadsheet?: url|id, auto?: boolean } */
router.put('/surveys/:id/sheet-sync', authMiddleware, MANAGE, async (req, res, next) => {
  try {
    const survey = await loadSurvey(req, res);
    if (!survey) return;
    const { spreadsheet, auto } = req.body || {};
    const current = await SheetSync.findOne({ where: { survey_id: survey.id } });

    let spreadsheetId = current ? current.spreadsheet_id : null;
    if (spreadsheet !== undefined) {
      spreadsheetId = sheets.parseSpreadsheetId(spreadsheet);
      if (!spreadsheetId) {
        return res.status(422).json({ error: 'Tautan tidak dikenali. Salin alamat spreadsheet dari address bar browser.' });
      }
    }
    if (!spreadsheetId) return res.status(422).json({ error: 'Tempel tautan spreadsheet dulu.' });
    const nextAuto = typeof auto === 'boolean' ? auto : !!(current && current.auto);

    // Spreadsheet sama → cukup ubah sakelar otomatis.
    if (current && current.spreadsheet_id === spreadsheetId) {
      if (nextAuto !== current.auto) {
        await audit(req, 'UPDATE_SHEET_SYNC', survey.id, { auto: current.auto }, { auto: nextAuto });
        await current.update({ auto: nextAuto });
      }
      return res.json(payload(current));
    }

    // Membuat tab sekaligus membuktikan robot benar-benar punya hak Editor.
    let tab;
    try {
      tab = await sheets.addTab(spreadsheetId, survey.title, WEB_OPTS);
    } catch (err) {
      if (err instanceof sheets.SheetsError) {
        return res.status(err.transient ? 503 : 422).json({ error: err.message, code: err.code });
      }
      throw err;
    }

    const sync = await sequelize.transaction(async (transaction) => {
      if (current) await SheetSync.destroy({ where: { id: current.id }, transaction });
      const created = await SheetSync.create({
        survey_id: survey.id,
        spreadsheet_id: spreadsheetId,
        sheet_id: tab.sheetId,
        sheet_title: tab.title.slice(0, 120),
        auto: nextAuto,
        status: 'queued',
        created_by: req.user.id,
      }, { transaction });
      await audit(req, 'CONNECT_SHEET_SYNC', survey.id,
        current ? { spreadsheet_id: current.spreadsheet_id, auto: current.auto } : null,
        { spreadsheet_id: spreadsheetId, auto: nextAuto }, transaction);
      return created;
    });
    await tryEnqueue(sync);
    res.status(201).json(payload(sync));
  } catch (error) {
    if (error && error.name === 'SequelizeUniqueConstraintError') {
      return res.status(409).json({ error: 'Survei ini baru saja disambungkan oleh admin lain. Muat ulang halaman.' });
    }
    next(error);
  }
});

router.post('/surveys/:id/sheet-sync/run', authMiddleware, VIEW, async (req, res, next) => {
  try {
    const survey = await loadSurvey(req, res);
    if (!survey) return;
    const sync = await SheetSync.findOne({ where: { survey_id: survey.id } });
    if (!sync) return res.status(404).json({ error: 'Survei ini belum tersambung ke Google Sheets.' });
    if (sheets.robotStatus().state !== 'ok') {
      return res.status(422).json({ error: 'Kunci Google Sheets belum dipasang di server.' });
    }
    // Status ditulis SEBELUM antre, supaya tidak menimpa status yang ditulis worker.
    if (sync.status !== 'running') await sync.update({ status: 'queued', last_error: null });
    if (!(await tryEnqueue(sync))) return res.status(503).json({ error: sync.last_error });
    res.status(202).json(payload(sync));
  } catch (error) {
    next(error);
  }
});

/** Memutuskan sambungan TIDAK menghapus data yang sudah tertulis di spreadsheet. */
router.delete('/surveys/:id/sheet-sync', authMiddleware, MANAGE, async (req, res, next) => {
  try {
    const survey = await loadSurvey(req, res);
    if (!survey) return;
    const sync = await SheetSync.findOne({ where: { survey_id: survey.id } });
    if (sync) {
      await audit(req, 'DISCONNECT_SHEET_SYNC', survey.id, { spreadsheet_id: sync.spreadsheet_id }, null);
      await sync.destroy();
    }
    res.json(payload(null));
  } catch (error) {
    next(error);
  }
});

module.exports = router;
