'use strict';

const express = require('express');
const crypto = require('crypto');
const path = require('path');
const { Op } = require('sequelize');
const { Response, Answer, Question, User, Survey, ExportJob, AuditLog } = require('../models');
const { authMiddleware, requireRole } = require('../middleware/auth');
const { queue: exportQueue } = require('../config/queue');
const { buildReportPptx } = require('../utils/buildReportPptx');
const { writeXlsx, writeCsv, isLargeExport } = require('../utils/exportFile');

const router = express.Router();

// ---------------------------------------------------------------------------
// Shared helper: build the where clause for Response queries
// ---------------------------------------------------------------------------
function buildResponseWhereClause(survey_id, { start_date, end_date, surveyor_id, geo_status, response_status, include_excluded }) {
  const whereClause = {
    survey_id,
  };

  // Default: respons yang DIKECUALIKAN dari laporan (excluded — penambal fraud)
  // tidak ikut diekspor. Saklar include_excluded=1 menyertakannya untuk audit.
  if (include_excluded !== '1' && include_excluded !== 'true' && include_excluded !== true) {
    whereClause.excluded = false;
  }

  // Filter by response status (committed vs pending)
  if (response_status === 'committed') {
    // Only committed responses (questionnaire_number does NOT start with 'PENDING')
    whereClause.questionnaire_number = {
      [Op.and]: [
        { [Op.ne]: 'PENDING' },
        { [Op.notLike]: 'PENDING-%' },
      ],
    };
  } else if (response_status === 'pending') {
    // Only pending responses
    whereClause.questionnaire_number = {
      [Op.or]: [
        { [Op.eq]: 'PENDING' },
        { [Op.like]: 'PENDING-%' },
      ],
    };
  } else {
    // Default: exclude all PENDING responses
    whereClause.questionnaire_number = { [Op.notLike]: 'PENDING-%' };
  }

  if (start_date || end_date) {
    whereClause.created_at = {};

    if (start_date) {
      const start = new Date(`${start_date}T00:00:00.000Z`);
      if (isNaN(start.getTime())) {
        return { error: 'Format start_date tidak valid. Gunakan YYYY-MM-DD' };
      }
      whereClause.created_at[Op.gte] = start;
    }

    if (end_date) {
      const end = new Date(`${end_date}T23:59:59.999Z`);
      if (isNaN(end.getTime())) {
        return { error: 'Format end_date tidak valid. Gunakan YYYY-MM-DD' };
      }
      whereClause.created_at[Op.lte] = end;
    }
  }

  if (surveyor_id) {
    whereClause.surveyor_id = surveyor_id;
  }

  if (geo_status) {
    whereClause.geo_status = geo_status;
  }

  return { whereClause };
}

// ---------------------------------------------------------------------------
// Shared helper: fetch responses with answers for a survey
// ---------------------------------------------------------------------------
async function fetchResponses(whereClause, opts = {}) {
  const query = {
    where: whereClause,
    attributes: [
      'id',
      'questionnaire_number',
      'surveyor_id',
      'start_time',
      'end_time',
      'duration_seconds',
      'latitude',
      'longitude',
      'geo_status',
      'created_at',
    ],
    include: [
      {
        model: User,
        as: 'surveyor',
        attributes: ['id', 'name', 'email'],
      },
      {
        model: Answer,
        as: 'answers',
        attributes: ['id', 'question_id', 'answer_value', 'answer_json', 'photo_path'],
        include: [
          {
            model: Question,
            as: 'question',
            attributes: ['id', 'text'],
          },
        ],
      },
    ],
    order: [['created_at', 'ASC']],
  };
  // Paginasi opsional — dipakai endpoint VIEW agar tak memuat seluruh respons
  // (puluhan ribu × jawaban) ke memori. Ekspor tetap tanpa limit (di worker).
  if (opts.limit != null) query.limit = opts.limit;
  if (opts.offset != null) query.offset = opts.offset;
  return Response.findAll(query);
}

/**
 * GET /reports/surveys/:id
 * Returns a detailed report of all responses for a given survey.
 * Supports filtering by date range, surveyor, and geo_status.
 *
 * Query params:
 *   - start_date (YYYY-MM-DD): filter responses created on or after this date
 *   - end_date   (YYYY-MM-DD): filter responses created on or before this date
 *   - surveyor_id: filter by specific surveyor UUID
 *   - geo_status: filter by geo_status value
 *
 * Each response object includes:
 *   id, questionnaire_number, surveyor_id, surveyor_name, surveyor_email,
 *   start_time, end_time, duration_seconds, latitude, longitude, geo_status,
 *   created_at, answers[]
 *
 * Requires: authMiddleware + requireRole(['admin', 'supervisor', 'viewer'])
 * Requirements: 11.1, 11.7, 13.4, 15.4, 16.6
 */
router.get('/surveys/:id', authMiddleware, requireRole(['admin', 'supervisor', 'viewer']), async (req, res, next) => {
  try {
    const { id: survey_id } = req.params;

    // Verify the survey exists
    const survey = await Survey.findByPk(survey_id, { attributes: ['id', 'title'] });
    if (!survey) {
      return res.status(404).json({ error: 'Survei tidak ditemukan' });
    }

    const result = buildResponseWhereClause(survey_id, req.query);
    if (result.error) {
      return res.status(422).json({ error: result.error });
    }

    // Batasi memori: maksimal `limit` baris (default 1000, plafon 5000) + offset.
    // Total sebenarnya diberikan lewat header agar konsumen tahu ada halaman lain
    // (bukan pemotongan senyap). Untuk dump penuh → pakai endpoint /export.
    const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 1000, 1), 5000);
    const offset = Math.max(parseInt(req.query.offset, 10) || 0, 0);
    const total = await Response.count({ where: result.whereClause });
    const responses = await fetchResponses(result.whereClause, { limit, offset });

    const data = responses.map((r) => ({
      id: r.id,
      questionnaire_number: r.questionnaire_number,
      surveyor_id: r.surveyor_id,
      surveyor_name: r.surveyor ? r.surveyor.name : null,
      surveyor_email: r.surveyor ? r.surveyor.email : null,
      start_time: r.start_time ? r.start_time.toISOString() : null,
      end_time: r.end_time ? r.end_time.toISOString() : null,
      duration_seconds: r.duration_seconds,
      latitude: r.latitude !== null ? parseFloat(r.latitude) : null,
      longitude: r.longitude !== null ? parseFloat(r.longitude) : null,
      geo_status: r.geo_status,
      created_at: r.created_at,
      answers: (r.answers || []).map((a) => ({
        question_id: a.question_id,
        question_text: a.question ? a.question.text : null,
        answer_value: a.answer_value,
        answer_json: a.answer_json,
        photo_path: a.photo_path,
      })),
    }));

    res.set('X-Total-Count', String(total));
    res.set('X-Returned-Count', String(data.length));
    res.json(data);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /reports/surveys/:id/export/xlsx
 * Excel export endpoint that handles both sync (kecil) and async (besar) exports.
 * Ekspor kecil: returns file immediately
 * Ekspor besar (isLargeExport): creates async job and returns jobId
 *
 * Query params (same as GET /reports/surveys/:id):
 *   - start_date, end_date, surveyor_id, geo_status
 *
 * Columns: metadata fields + one column per question (photo questions use photo_path)
 *
 * Requires: authMiddleware + requireRole(['admin', 'supervisor', 'viewer'])
 * Requirements: 11.2, 11.3, 11.4, 11.5, 11.6
 */
router.post('/surveys/:id/export/xlsx', authMiddleware, requireRole(['admin', 'supervisor', 'viewer']), async (req, res, next) => {
  try {
    const { id: survey_id } = req.params;

    // Verify the survey exists
    const survey = await Survey.findByPk(survey_id, { attributes: ['id', 'title'] });
    if (!survey) {
      return res.status(404).json({ error: 'Survei tidak ditemukan' });
    }

    // Frontend mengirim filter lewat BODY (axios.post), konsumen lama mungkin
    // lewat query — terima keduanya (body menang). Sebelumnya hanya req.query
    // dibaca sehingga filter TPD/tanggal dari dashboard diam-diam terabaikan.
    const filters = { ...req.query, ...(req.body || {}) };
    const whereResult = buildResponseWhereClause(survey_id, filters);
    if (whereResult.error) {
      return res.status(422).json({ error: whereResult.error });
    }

    // Ekspor besar (respons × pertanyaan) dikerjakan worker, bukan proses web.
    const questions = await Question.findAll({
      where: { survey_id },
      attributes: ['id', 'text', 'order_index', 'type', 'options'],
      order: [['order_index', 'ASC']],
    });
    const count = await Response.count({ where: whereResult.whereClause });

    if (isLargeExport(count, (questions || []).length)) {
      // Create export job record
      const exportJob = await ExportJob.create({
        survey_id,
        requested_by: req.user.id,
        status: 'pending',
        format: 'xlsx',
        filters,
      });

      // Add job to BullMQ queue
      await exportQueue.add('export', {
        jobId: exportJob.id,
        survey_id,
        format: 'xlsx',
        filters,
      });

      return res.status(202).json({
        message: 'Ekspor sedang diproses',
        jobId: exportJob.id,
      });
    }

    // Ekspor kecil: langsung dikirim
    // Generate filename from survey title and current date
    const safeTitle = (survey.title || 'laporan').replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, '_').substring(0, 50);
    const dateStr = new Date().toISOString().slice(0, 10);
    const exportFileName = `${safeTitle}_${dateStr}.xlsx`;

    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${exportFileName}"`
    );

    await writeXlsx(res, whereResult.whereClause, questions);
  } catch (error) {
    // Unduhan sudah berjalan → putuskan agar berkas cacat tidak terbaca utuh.
    if (res.headersSent) return res.destroy(error);
    next(error);
  }
});

/**
 * POST /reports/surveys/:id/export/csv
 * CSV export endpoint that handles both sync (kecil) and async (besar) exports.
 * Ekspor kecil: returns file immediately
 * Ekspor besar (isLargeExport): creates async job and returns jobId
 *
 * Query params (same as GET /reports/surveys/:id):
 *   - start_date, end_date, surveyor_id, geo_status
 *
 * Columns: metadata fields + one column per question (photo questions use photo_path)
 *
 * Requires: authMiddleware + requireRole(['admin', 'supervisor', 'viewer'])
 * Requirements: 11.2, 11.3, 11.4, 11.5, 11.6
 */
router.post('/surveys/:id/export/csv', authMiddleware, requireRole(['admin', 'supervisor', 'viewer']), async (req, res, next) => {
  try {
    const { id: survey_id } = req.params;

    // Verify the survey exists
    const survey = await Survey.findByPk(survey_id, { attributes: ['id', 'title'] });
    if (!survey) {
      return res.status(404).json({ error: 'Survei tidak ditemukan' });
    }

    // Terima filter dari body maupun query (lihat catatan pada rute xlsx).
    const filters = { ...req.query, ...(req.body || {}) };
    const whereResult = buildResponseWhereClause(survey_id, filters);
    if (whereResult.error) {
      return res.status(422).json({ error: whereResult.error });
    }

    // Ekspor besar (respons × pertanyaan) dikerjakan worker, bukan proses web.
    const questions = await Question.findAll({
      where: { survey_id },
      attributes: ['id', 'text', 'order_index', 'type', 'options'],
      order: [['order_index', 'ASC']],
    });
    const count = await Response.count({ where: whereResult.whereClause });

    if (isLargeExport(count, (questions || []).length)) {
      // Create export job record
      const exportJob = await ExportJob.create({
        survey_id,
        requested_by: req.user.id,
        status: 'pending',
        format: 'csv',
        filters,
      });

      // Add job to BullMQ queue
      await exportQueue.add('export', {
        jobId: exportJob.id,
        survey_id,
        format: 'csv',
        filters,
      });

      return res.status(202).json({
        message: 'Ekspor sedang diproses',
        jobId: exportJob.id,
      });
    }

    // Ekspor kecil: langsung dikirim
    // Generate filename from survey title and current date
    const safeTitle = (survey.title || 'laporan').replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, '_').substring(0, 50);
    const dateStr = new Date().toISOString().slice(0, 10);
    const exportFileName = `${safeTitle}_${dateStr}.csv`;

    res.setHeader('Content-Type', 'text/csv');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${exportFileName}"`
    );

    await writeCsv(res, whereResult.whereClause, questions);
  } catch (error) {
    // Unduhan sudah berjalan → putuskan agar berkas cacat tidak terbaca utuh.
    if (res.headersSent) return res.destroy(error);
    next(error);
  }
});

/**
 * GET /reports/exports/:jobId
 * Check the status of an async export job
 * 
 * Returns:
 * {
 *   id: UUID,
 *   status: 'pending' | 'processing' | 'completed' | 'failed',
 *   format: 'xlsx' | 'csv',
 *   created_at: ISO timestamp,
 *   completed_at: ISO timestamp | null
 * }
 *
 * Requires: authMiddleware + requireRole(['admin', 'supervisor', 'viewer'])
 * Requirements: 11.5
 */
router.get('/exports/:jobId', authMiddleware, requireRole(['admin', 'supervisor', 'viewer']), async (req, res, next) => {
  try {
    const { jobId } = req.params;

    const exportJob = await ExportJob.findByPk(jobId, {
      attributes: ['id', 'status', 'format', 'created_at', 'completed_at', 'requested_by', 'error_message'],
    });

    if (!exportJob) {
      return res.status(404).json({ error: 'Job ekspor tidak ditemukan' });
    }

    // L1: batasi ke pemohon job (admin boleh semua) — cegah pihak lain melihat
    // status/mengunduh ekspor survei lain hanya dengan menebak/tahu jobId.
    if (exportJob.requested_by !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Anda tidak berhak mengakses ekspor ini' });
    }

    res.json({
      id: exportJob.id,
      status: exportJob.status,
      format: exportJob.format,
      created_at: exportJob.created_at,
      completed_at: exportJob.completed_at,
      // L6: sertakan alasan bila gagal (null bila tidak).
      error_message: exportJob.status === 'failed' ? (exportJob.error_message || null) : null,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /reports/exports/:jobId/download
 * Download the completed export file
 * 
 * Returns the file as attachment if status is 'completed'
 * Returns 404 if job not found or file not available
 * Returns 409 if job is not yet completed
 *
 * Requires: authMiddleware + requireRole(['admin', 'supervisor', 'viewer'])
 * Requirements: 11.5
 */
router.get('/exports/:jobId/download', authMiddleware, requireRole(['admin', 'supervisor', 'viewer']), async (req, res, next) => {
  try {
    const { jobId } = req.params;

    const exportJob = await ExportJob.findByPk(jobId, {
      attributes: ['id', 'status', 'format', 'file_path', 'requested_by'],
    });

    if (!exportJob) {
      return res.status(404).json({ error: 'Job ekspor tidak ditemukan' });
    }

    // L1: batasi ke pemohon job (admin boleh semua).
    if (exportJob.requested_by !== req.user.id && req.user.role !== 'admin') {
      return res.status(403).json({ error: 'Anda tidak berhak mengakses ekspor ini' });
    }

    if (exportJob.status !== 'completed') {
      return res.status(409).json({
        error: 'Ekspor belum selesai',
        status: exportJob.status,
      });
    }

    if (!exportJob.file_path) {
      return res.status(404).json({ error: 'File ekspor tidak ditemukan' });
    }

    const filePath = path.resolve(__dirname, '..', '..', exportJob.file_path);

    // Guard: file WAJIB di dalam uploads/ (cegah path traversal bila file_path
    // kelak bisa dipengaruhi input). Samakan dengan pola storage.js.
    const UPLOADS_ROOT = path.join(__dirname, '..', '..', 'uploads');
    if (filePath !== UPLOADS_ROOT && !filePath.startsWith(UPLOADS_ROOT + path.sep)) {
      return res.status(400).json({ error: 'Path tidak valid' });
    }

    // Check if file exists
    const fs = require('fs').promises;
    try {
      await fs.access(filePath);
    } catch (err) {
      return res.status(404).json({ error: 'File ekspor tidak ditemukan atau sudah kedaluwarsa' });
    }

    // Set appropriate content type
    const contentType = exportJob.format === 'xlsx'
      ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      : 'text/csv';

    res.setHeader('Content-Type', contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="export-${jobId}.${exportJob.format}"`
    );

    res.sendFile(filePath);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /reports/surveys/:id/export/pptx
 * Hasilkan deck laporan survei (PPTX) bergaya template Populi lewat pipeline
 * laporan v2 (konfigurasi tersimpan; draf editor TIDAK dipakai di sini).
 * Sinkron. Body (kontrak lama, override sekali-pakai, tidak disimpan):
 *   { question_ids?: string[], narratives?: { [key]: teks }, methodology?: string }
 * Header: Content-Disposition (nama berkas), X-Report-Warnings = jumlah SEMUA Issue
 * berlevel selain 'info' dari semua lapisan (data, konfigurasi, model, tata letak,
 * render) — sama dengan pipeline.warningCount; bukan hanya peringatan tata letak.
 * Viewer/partner lokal: survei draf → 404.
 *
 * Requires: authMiddleware + requireRole(['admin', 'supervisor', 'viewer'])
 */
router.post('/surveys/:id/export/pptx', authMiddleware, requireRole(['admin', 'supervisor', 'viewer']), async (req, res, next) => {
  try {
    const { question_ids: questionIds, narratives, methodology } = req.body || {};
    const overrides = {};
    if (narratives && typeof narratives === 'object' && !Array.isArray(narratives)) overrides.narratives = narratives;
    if (typeof methodology === 'string') overrides.methodology = methodology;

    const { buffer, warnings, filename } = await buildReportPptx(req.params.id, {
      user: req.user,
      questionIds: Array.isArray(questionIds) && questionIds.length > 0 ? questionIds : undefined,
      overrides,
    });

    // = pipeline.warningCount (semua lapisan, tanpa info); dihitung di sini agar rute tak bergantung pada modul pipeline.
    const count = (Array.isArray(warnings) ? warnings : []).filter((w) => w && w.level !== 'info').length;
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('X-Report-Warnings', String(count));
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(buffer);
  } catch (error) {
    if (error.status === 404) return res.status(404).json({ error: 'Survei tidak ditemukan' });
    if (error.code === 'REPORT_BUILD_FAILED') return res.status(500).json({ error: 'Gagal menyusun laporan' });
    next(error);
  }
});

// ===========================================================================
// TARIK KE SPREADSHEET — kelola feed CSV bertoken (admin & supervisor)
// ===========================================================================
// Endpoint publik yang menyajikan CSV ada di routes/public.js. Di sini hanya
// pengelolaan: aktif/nonaktif, izin data mentah, dan putar token.

function feedPaths(token) {
  return {
    rekap: `/public/feed/${token}/rekap.csv`,
    monitoring: `/public/feed/${token}/monitoring.csv`,
    mentah: `/public/feed/${token}/mentah.csv`,
  };
}

function feedStatus(survey) {
  return {
    enabled: !!survey.report_feed_enabled,
    include_raw: !!survey.report_feed_include_raw,
    token: survey.report_feed_token || null,
    paths: survey.report_feed_token ? feedPaths(survey.report_feed_token) : null,
  };
}

/**
 * GET /reports/surveys/:id/feed
 * Status feed CSV survei (untuk panel "Tarik ke Spreadsheet").
 */
// Feed CSV bertoken = jalan keluar data TANPA login, jadi asisten SPV (tak boleh
// mengelola survei) tidak ikut mengaturnya. Data mentah per responden khusus admin.
const FEED_ROLE_GUARD = requireRole(['admin', 'supervisor'], { deny: ['asisten_supervisor'] });

router.get('/surveys/:id/feed', authMiddleware, FEED_ROLE_GUARD, async (req, res, next) => {
  try {
    const survey = await Survey.findByPk(req.params.id, {
      attributes: ['id', 'report_feed_token', 'report_feed_enabled', 'report_feed_include_raw'],
    });
    if (!survey) return res.status(404).json({ error: 'Survei tidak ditemukan' });
    res.json(feedStatus(survey));
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /reports/surveys/:id/feed
 * Body: { enabled?: boolean, include_raw?: boolean }
 * Mengaktifkan/menonaktifkan feed & izin data mentah. Token dibuat otomatis
 * saat pertama kali diaktifkan.
 */
router.put('/surveys/:id/feed', authMiddleware, FEED_ROLE_GUARD, async (req, res, next) => {
  try {
    const survey = await Survey.findByPk(req.params.id);
    if (!survey) return res.status(404).json({ error: 'Survei tidak ditemukan' });

    const { enabled, include_raw } = req.body || {};
    const patch = {};
    if (typeof enabled === 'boolean') {
      patch.report_feed_enabled = enabled;
      // Buat token saat diaktifkan pertama kali (belum punya).
      if (enabled && !survey.report_feed_token) {
        patch.report_feed_token = crypto.randomBytes(24).toString('hex');
      }
      // Mematikan feed ikut mematikan tautan data mentah untuk seterusnya, supaya
      // "nyalakan lagi" tidak diam-diam menghidupkannya kembali.
      if (!enabled) patch.report_feed_include_raw = false;
    }
    if (typeof include_raw === 'boolean') {
      // Tautan data mentah (PII per responden, tanpa login) sudah DIGANTIKAN sinkron
      // Google Sheets (routes/sheetSync.js): tak bisa dinyalakan lagi. Yang terlanjur
      // aktif tetap jalan sampai dimatikan (admin/supervisor), agar sheet lama tak putus mendadak.
      if (include_raw && !survey.report_feed_include_raw) {
        return res.status(410).json({ error: 'Tautan data mentah sudah diganti sinkron Google Sheets.' });
      }
      patch.report_feed_include_raw = include_raw;
    }
    const before = { enabled: !!survey.report_feed_enabled, include_raw: !!survey.report_feed_include_raw };
    await survey.update(patch);
    // Jejak siapa membuka/menutup jalur data — TANPA token (token = kunci akses).
    await AuditLog.create({
      user_id: req.user.id,
      action: 'UPDATE_REPORT_FEED',
      entity_type: 'survey',
      entity_id: survey.id,
      old_value: before,
      new_value: { enabled: !!survey.report_feed_enabled, include_raw: !!survey.report_feed_include_raw },
      ip_address: req.ip,
    });
    res.json(feedStatus(survey));
  } catch (error) {
    next(error);
  }
});

/**
 * POST /reports/surveys/:id/feed/rotate
 * Ganti token feed — semua link lama langsung mati. Untuk mencabut akses.
 */
router.post('/surveys/:id/feed/rotate', authMiddleware, FEED_ROLE_GUARD, async (req, res, next) => {
  try {
    const survey = await Survey.findByPk(req.params.id);
    if (!survey) return res.status(404).json({ error: 'Survei tidak ditemukan' });
    await survey.update({ report_feed_token: crypto.randomBytes(24).toString('hex') });
    await AuditLog.create({
      user_id: req.user.id,
      action: 'ROTATE_REPORT_FEED',
      entity_type: 'survey',
      entity_id: survey.id,
      old_value: null,
      new_value: null,
      ip_address: req.ip,
    });
    res.json(feedStatus(survey));
  } catch (error) {
    next(error);
  }
});

module.exports = router;
// Bagikan helper ekspor mentah agar routes/public.js (feed CSV bertoken) memakai
// pembangun yang SAMA — header UPPERCASE & aturan kecualikan tetap satu sumber.
module.exports.buildResponseWhereClause = buildResponseWhereClause;
