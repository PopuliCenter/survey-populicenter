'use strict';

/**
 * sheetSync.js — tulis ulang tab Google Sheets sebuah survei (dijalankan worker).
 *
 * Seluruh isi ditulis ULANG, bukan ditambah per respons: respons bisa
 * dikecualikan (fraud) atau dihapus admin setelah terkirim, dan baris itu harus
 * ikut hilang dari sheet. Isi & urutan kolom = ekspor data mentah (pembangun
 * yang sama), hanya respons committed yang tidak dikecualikan.
 */

const crypto = require('crypto');
const { Op } = require('sequelize');
const { Response, Answer, Question, User, SheetSync, Survey } = require('../models');
const { buildExportData } = require('../workers/exportWorker');
const sheets = require('./googleSheets');

const JOB_NAME = 'sheet-sync';
const READ_BATCH = 200; // respons per pembacaan DB — memori worker tetap kecil
const MAX_BATCH_BYTES = 1500000; // Google menyarankan ≤ 2 MB per permintaan
const MAX_CELL_CHARS = 49000; // batas Google 50.000 karakter per sel
// Angka biasa ditulis sebagai angka. Nol di depan ("001") dan >15 digit (NIK) tetap teks.
const PLAIN_NUMBER = /^-?(0|[1-9]\d{0,14})(\.\d+)?$/;

/** Nilai sel untuk mode RAW: string (teks), number, atau '' untuk mengosongkan. */
function sheetCell(value) {
  if (value === null || value === undefined) return ''; // null = "jangan ubah" bagi Google
  if (typeof value === 'number') return Number.isFinite(value) ? value : '';
  if (typeof value === 'boolean') return value;
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  if (PLAIN_NUMBER.test(s)) return Number(s);
  return s.length > MAX_CELL_CHARS ? `${s.slice(0, MAX_CELL_CHARS)}…` : s;
}

/** Isi yang akan ditulis: pertanyaan, id respons berurutan, dan sidiknya. */
async function describeContent(surveyId) {
  const questions = await Question.findAll({
    where: { survey_id: surveyId },
    attributes: ['id', 'text', 'order_index', 'type', 'options'],
    order: [['order_index', 'ASC']],
  });
  const rows = await Response.findAll({
    where: {
      survey_id: surveyId,
      excluded: false,
      questionnaire_number: { [Op.notLike]: 'PENDING%' },
    },
    attributes: ['id'],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    raw: true,
  });
  const ids = rows.map((r) => r.id);
  const shape = questions.map((q) => [q.id, q.text, q.order_index, q.type, q.options]);
  const fingerprint = crypto.createHash('sha256').update(JSON.stringify([shape, ids])).digest('hex');
  return { questions, ids, fingerprint };
}

async function readRows(ids, questions) {
  const found = await Response.findAll({
    where: { id: { [Op.in]: ids } },
    attributes: [
      'id', 'questionnaire_number', 'surveyor_id', 'start_time', 'end_time',
      'duration_seconds', 'latitude', 'longitude', 'geo_status', 'created_at',
    ],
    include: [
      { model: User, as: 'surveyor', attributes: ['id', 'name', 'email'] },
      { model: Answer, as: 'answers', attributes: ['id', 'question_id', 'answer_value', 'answer_json', 'photo_path'] },
    ],
  });
  const byId = new Map(found.map((r) => [r.id, r]));
  // Respons yang dihapus di tengah proses dilewati; sinkron berikutnya merapikan.
  const ordered = ids.map((id) => byId.get(id)).filter(Boolean);
  return buildExportData(ordered, questions).rows.map((row) => row.map(sheetCell));
}

/** Pecah baris agar tiap permintaan di bawah batas ukuran Google. */
function chunkRows(rows, maxBytes = MAX_BATCH_BYTES) {
  const chunks = [];
  let current = [];
  let size = 0;
  for (const row of rows) {
    const bytes = Buffer.byteLength(JSON.stringify(row));
    if (current.length && size + bytes > maxBytes) {
      chunks.push(current);
      current = [];
      size = 0;
    }
    current.push(row);
    size += bytes;
  }
  if (current.length) chunks.push(current);
  return chunks;
}

async function writeContent(sync, content, opts) {
  const { spreadsheet_id: fileId } = sync;
  const { questions, ids } = content;
  const headers = buildExportData([], questions).headers.map(String);

  // Tab dicari lewat sheetId, jadi boleh diganti nama. Bila dihapus pengguna → buat baru.
  let tab = (await sheets.listTabs(fileId, opts)).find((t) => t.sheetId === sync.sheet_id);
  if (!tab) {
    const survey = await Survey.findByPk(sync.survey_id, { attributes: ['id', 'title'] });
    tab = await sheets.addTab(fileId, survey && survey.title, opts);
    await SheetSync.update({ sheet_id: tab.sheetId, sheet_title: tab.title }, { where: { id: sync.id } });
  } else if (tab.title !== sync.sheet_title) {
    await SheetSync.update({ sheet_title: tab.title.slice(0, 120) }, { where: { id: sync.id } });
  }

  tab = await sheets.growTab(fileId, tab, ids.length + 1, headers.length, opts);
  await sheets.writeRows(fileId, tab.sheetId, 0, [headers], opts);

  let written = 0;
  for (let i = 0; i < ids.length; i += READ_BATCH) {
    // Sambungan diputus/diganti di tengah jalan → berhenti mengirim data saat itu juga.
    if (!(await SheetSync.count({ where: { id: sync.id } }))) return null;
    const rows = await readRows(ids.slice(i, i + READ_BATCH), questions);
    for (const chunk of chunkRows(rows)) {
      await sheets.writeRows(fileId, tab.sheetId, written + 1, chunk, opts);
      written += chunk.length;
    }
  }
  await sheets.clearOutside(fileId, tab, written + 1, headers.length, opts);
  return written;
}

/**
 * Proses satu pekerjaan antrean.
 * Galat yang harus dibereskan pengguna (izin, tautan, kunci) dicatat tanpa
 * mengulang; galat sementara dilempar agar BullMQ mencoba lagi.
 */
async function processSheetSyncJob(job, opts) {
  const sync = await SheetSync.findByPk(job.data.syncId);
  if (!sync) return { skipped: 'disconnected' };
  const mark = (patch) => SheetSync.update(patch, { where: { id: sync.id } });
  await mark({ status: 'running', last_attempt_at: new Date() });
  try {
    const content = await describeContent(sync.survey_id);
    const written = await writeContent(sync, content, opts);
    if (written === null) return { skipped: 'disconnected' };
    await mark({
      status: 'ok', last_error: null, row_count: written, fingerprint: content.fingerprint, last_synced_at: new Date(),
    });
    return { rows: written };
  } catch (err) {
    const known = err instanceof sheets.SheetsError;
    await mark({ status: 'error', last_error: known ? err.message : 'Terjadi kesalahan di server saat menyinkronkan.' });
    if (known && !err.transient) return { error: err.code };
    throw err;
  }
}

/** Antrekan sinkron. jobId tetap per sambungan → tak pernah berjalan ganda. */
async function enqueueSheetSync(queue, syncId) {
  await queue.add(JOB_NAME, { syncId }, {
    jobId: `sheet-${syncId}`, removeOnComplete: true, removeOnFail: true,
  });
}

/** Sinkron otomatis: hanya sambungan yang isinya berubah sejak terakhir tertulis. */
async function enqueueChangedSheets(queue) {
  if (sheets.robotStatus().state !== 'ok') return 0;
  const syncs = await SheetSync.findAll({ where: { auto: true } });
  let queued = 0;
  for (const sync of syncs) {
    const { fingerprint } = await describeContent(sync.survey_id);
    if (fingerprint === sync.fingerprint) continue;
    await enqueueSheetSync(queue, sync.id);
    queued += 1;
  }
  return queued;
}

function startSheetSyncScheduler(queue, intervalMin = parseInt(process.env.SHEET_SYNC_INTERVAL_MIN, 10) || 30) {
  let busy = false;
  const tick = async () => {
    if (busy) return;
    busy = true;
    try {
      const n = await enqueueChangedSheets(queue);
      if (n) console.log(`[sheet-sync] ${n} survei diantrekan (data berubah)`);
    } catch (err) {
      console.error('[sheet-sync] scheduler:', err.message);
    } finally {
      busy = false;
    }
  };
  const handle = setInterval(tick, intervalMin * 60 * 1000);
  if (handle.unref) handle.unref();
  return handle;
}

module.exports = {
  JOB_NAME,
  sheetCell,
  chunkRows,
  describeContent,
  processSheetSyncJob,
  enqueueSheetSync,
  enqueueChangedSheets,
  startSheetSyncScheduler,
};
