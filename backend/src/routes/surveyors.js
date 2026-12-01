const express = require('express');
const bcrypt = require('bcrypt');
const multer = require('multer');
const { Op } = require('sequelize');
const { sequelize, User, AuditLog, SurveyorQuota, Response, Survey } = require('../models');
const { authMiddleware, requireRole } = require('../middleware/auth');
const {
  validatePassword,
  validateQuota,
  validateBulkSurveyorRow,
  validateBulkAssignRow,
  MAX_QUOTA,
  MAX_NUMBER_RANGE,
} = require('../utils/validators');
const { parseUploadFile, MESSAGES: FILE_MESSAGES } = require('../utils/fileParser');
const { normalizeEmail, isValidEmail, whereEmailCI, whereEmailInCI } = require('../utils/email');
const { isUUID } = require('../utils/uuid');
const {
  TPD_COLUMNS,
  ASSIGN_COLUMNS,
  duplicateEmailErrors,
  sortRowErrors,
  mapWithConcurrency,
  numberKey,
  detectNumberWidth,
  expandRange,
  numbersAsRange,
  findNumberClashes,
  slugify,
  buildExportRows,
  buildAssignmentCsv,
  buildAssignmentXlsx,
} = require('../utils/tpdBulk');

const router = express.Router();

const SALT_ROUNDS = 12;
// bcrypt async berjalan di threadpool libuv (default 4 thread) — 4 hash paralel
// memotong waktu unggah ±4× tanpa menurunkan cost.
const HASH_CONCURRENCY = 4;

// Multer configuration for CSV/Excel file uploads (memory storage)
const ALLOWED_UPLOAD_MIMETYPES = [
  'text/csv',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/octet-stream', // sebagian browser menandai .xlsx/.csv begini
];
const ALLOWED_UPLOAD_EXTS = ['.csv', '.xlsx'];
const MAX_UPLOAD_SIZE = 5 * 1024 * 1024; // 5 MB
const MAX_BULK_ROWS = 500;

const bulkUploadStorage = multer.memoryStorage();

// Terima berdasarkan EKSTENSI (andal) ATAU mimetype (cadangan). Mimetype dari
// browser sering keliru untuk .xlsx (mis. ms-excel/octet-stream di Windows).
// .xls lama ditolak di sini dengan pesan khusus (mimetype-nya sama dengan yang
// diizinkan, dulu lolos lalu dibaca sebagai CSV → "Header tidak sesuai").
const bulkFileFilter = (req, file, cb) => {
  const name = (file.originalname || '').toLowerCase().trim();
  if (name.endsWith('.xls')) {
    cb(new Error('XLS_LEGACY'), false);
    return;
  }
  const okExt = ALLOWED_UPLOAD_EXTS.some((ext) => name.endsWith(ext));
  if (okExt || ALLOWED_UPLOAD_MIMETYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new Error('FORMAT_NOT_SUPPORTED'), false);
  }
};

const bulkUpload = multer({
  storage: bulkUploadStorage,
  limits: { fileSize: MAX_UPLOAD_SIZE, files: 1 },
  fileFilter: bulkFileFilter,
});

/** Masalah tingkat FILE (format, judul kolom, kosong, terlalu banyak baris). */
function fileError(res, message) {
  return res.status(422).json({ error: message, errors: [] });
}

/** Masalah per baris: ringkasan + daftar { row, message } urut baris. */
function rowErrorResponse(res, rowErrors, nothingSavedText) {
  const sorted = sortRowErrors(rowErrors);
  const rowCount = new Set(sorted.map((e) => e.row)).size;
  return res.status(422).json({
    error: `${rowCount} baris perlu diperbaiki. ${nothingSavedText} — perbaiki lalu unggah ulang seluruh file.`,
    errors: sorted,
  });
}

/**
 * Bungkus handler unggah file: jalankan multer, terjemahkan galatnya ke 422
 * tingkat file, lalu panggil handler dengan req.file terisi.
 */
function withUploadedFile(handler) {
  return (req, res, next) => {
    bulkUpload.single('file')(req, res, async (err) => {
      if (err) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return fileError(res, `Ukuran file melebihi batas maksimal ${MAX_UPLOAD_SIZE / (1024 * 1024)} MB.`);
        }
        if (err.message === 'XLS_LEGACY') return fileError(res, FILE_MESSAGES.xls);
        if (err.message === 'FORMAT_NOT_SUPPORTED') return fileError(res, FILE_MESSAGES.unsupported);
        if (err instanceof multer.MulterError) {
          return fileError(res, 'Unggahan tidak valid. Pilih satu file .xlsx atau .csv lalu coba lagi.');
        }
        return next(err);
      }
      if (!req.file) {
        return fileError(res, 'File belum dipilih. Pilih file .xlsx atau .csv lalu unggah lagi.');
      }
      try {
        await handler(req, res);
      } catch (error) {
        next(error);
      }
    });
  };
}

/** Validasi jumlah baris hasil parse; kembalikan pesan galat file atau null. */
function rowCountError(rows) {
  if (rows.length === 0) {
    return 'File belum berisi data. Isi data mulai baris 2, tepat di bawah judul kolom.';
  }
  if (rows.length > MAX_BULK_ROWS) {
    return `File berisi ${rows.length} baris data, melebihi batas ${MAX_BULK_ROWS} baris per unggahan. Bagi menjadi beberapa file.`;
  }
  return null;
}

const NOT_FOUND_TPD_MSG = 'Akun TPD dengan email ini tidak ditemukan atau nonaktif';

/**
 * GET /surveyors/:id/quota
 * Get quota summary for a TPD.
 * - Admin/Supervisor: can access any TPD's quota
 * - TPD: can only access their own quota
 */
router.get('/:id/quota', authMiddleware, requireRole(['admin', 'supervisor', 'surveyor']), async (req, res, next) => {
  try {
    const { id } = req.params;

    // TPD can only access their own quota
    if (req.user.role === 'surveyor' && req.user.id !== id) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk mengakses resource ini' });
    }

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    // TPD sendiri hanya melihat survei AKTIF (yang bisa ia isi). Admin/supervisor
    // melihat SEMUA status (draf/nonaktif juga) — dulu penugasan ke survei draf
    // "hilang" dari panel kuota tepat setelah ditugaskan.
    const surveyInclude = {
      model: Survey,
      as: 'survey',
      attributes: ['id', 'title', 'status'],
    };
    if (req.user.role === 'surveyor') surveyInclude.where = { status: 'active' };

    const quotas = await SurveyorQuota.findAll({
      where: { surveyor_id: id },
      include: [surveyInclude],
    });

    // "filled" per survei = hitungan gerbang kuota (responses.js): tanpa
    // PENDING-* dan tanpa respons yang DIKECUALIKAN dari laporan — agar APK
    // ("kuota penuh") dan dasbor sama dengan yang ditegakkan server.
    const surveyIds = quotas.map((q) => q.survey_id);
    let responseCounts = {};
    if (surveyIds.length > 0) {
      const counts = await Response.findAll({
        where: {
          surveyor_id: id,
          survey_id: { [Op.in]: surveyIds },
          questionnaire_number: { [Op.notLike]: 'PENDING-%' },
          excluded: false,
        },
        attributes: [
          'survey_id',
          [Response.sequelize.fn('COUNT', Response.sequelize.col('id')), 'count'],
        ],
        group: ['survey_id'],
        raw: true,
      });
      counts.forEach((row) => {
        responseCounts[row.survey_id] = parseInt(row.count, 10);
      });
    }

    // Get submitted questionnaire numbers per survey
    // Extract suffix (unique_id part) agar cocok dengan assigned_numbers
    let submittedNumbers = {};
    if (surveyIds.length > 0) {
      const submitted = await Response.findAll({
        where: {
          surveyor_id: id,
          survey_id: { [Op.in]: surveyIds },
          questionnaire_number: { [Op.notLike]: 'PENDING-%' },
        },
        attributes: ['survey_id', 'questionnaire_number'],
        raw: true,
      });
      submitted.forEach((r) => {
        if (!submittedNumbers[r.survey_id]) submittedNumbers[r.survey_id] = [];
        // Extract suffix dari format PREFIX-YYYYMMDD-SUFFIX
        const parts = r.questionnaire_number.split('-');
        const suffix = parts.length >= 3 ? parts.slice(2).join('-') : r.questionnaire_number;
        submittedNumbers[r.survey_id].push(suffix);
      });
    }

    const result = quotas.map((q) => ({
      survey_id: q.survey_id,
      survey_title: q.survey ? q.survey.title : null,
      survey_status: q.survey ? q.survey.status : null,
      quota: q.quota,
      filled: responseCounts[q.survey_id] || 0,
      assigned_numbers: q.assigned_numbers || null,
      submitted_numbers: submittedNumbers[q.survey_id] || [],
    }));

    res.json(result);
  } catch (error) {
    next(error);
  }
});

/**
 * GET /surveyors/:id/questionnaire-numbers
 * Get questionnaire numbers submitted by a TPD, grouped by survey.
 * - TPD: can only access their own data
 * - Admin/Supervisor: can access any TPD's data
 * Returns: { [survey_id]: string[] }
 */
router.get('/:id/questionnaire-numbers', authMiddleware, requireRole(['admin', 'supervisor', 'surveyor']), async (req, res, next) => {
  try {
    const { id } = req.params;

    // TPD can only access their own data
    if (req.user.role === 'surveyor' && req.user.id !== id) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk mengakses resource ini' });
    }

    // Only include responses from active surveys
    const activeSurveys = await Survey.findAll({
      where: { status: 'active' },
      attributes: ['id'],
      raw: true,
    });
    const activeSurveyIds = activeSurveys.map((s) => s.id);

    const responses = await Response.findAll({
      where: {
        surveyor_id: id,
        questionnaire_number: { [Op.notLike]: 'PENDING-%' },
        ...(activeSurveyIds.length > 0 ? { survey_id: { [Op.in]: activeSurveyIds } } : { survey_id: null }),
      },
      attributes: ['survey_id', 'questionnaire_number'],
      order: [['created_at', 'ASC']],
      raw: true,
    });

    // Group by survey_id
    const grouped = {};
    for (const r of responses) {
      if (!grouped[r.survey_id]) grouped[r.survey_id] = [];
      grouped[r.survey_id].push(r.questionnaire_number);
    }

    res.json(grouped);
  } catch (error) {
    next(error);
  }
});

// All remaining TPD management routes require authentication + admin or supervisor role
router.use(authMiddleware, requireRole(['admin', 'supervisor']));

/**
 * GET /surveyors
 * List all TPD (role='surveyor'), include response count per TPD
 */
router.get('/', async (req, res, next) => {
  try {
    const surveyors = await User.findAll({
      where: { role: 'surveyor' },
      attributes: ['id', 'name', 'email', 'is_active', 'created_at', 'device_id', 'device_label', 'device_bound_at'],
      order: [['created_at', 'ASC']],
    });

    // Get response counts for each TPD
    // Bug #6: hanya hitung response yang sudah selesai (bukan PENDING/sesi belum selesai)
    const surveyorIds = surveyors.map((s) => s.id);

    // Only count responses from active surveys for the surveyor management list.
    const activeSurveys = await Survey.findAll({
      where: { status: 'active' },
      attributes: ['id'],
      raw: true,
    });
    const activeSurveyIds = activeSurveys.map((survey) => survey.id);

    let responseCounts = {};
    if (surveyorIds.length > 0) {
      const counts = await Response.findAll({
        where: {
          surveyor_id: { [Op.in]: surveyorIds },
          // Hanya hitung response yang sudah selesai (end_time tidak null)
          end_time: { [Op.ne]: null },
          // Exclude sesi PENDING yang belum selesai
          questionnaire_number: { [Op.notLike]: 'PENDING-%' },
          ...(activeSurveyIds.length > 0
            ? { survey_id: { [Op.in]: activeSurveyIds } }
            : { survey_id: null }),
        },
        attributes: [
          'surveyor_id',
          [Response.sequelize.fn('COUNT', Response.sequelize.col('id')), 'count'],
        ],
        group: ['surveyor_id'],
        raw: true,
      });
      counts.forEach((row) => {
        responseCounts[row.surveyor_id] = parseInt(row.count, 10);
      });
    }

    // Jumlah responden per (TPD, survei) — untuk tampilan drill-in per survei,
    // agar kolom "Jumlah Responden" mencerminkan survei yang dipilih, BUKAN total
    // global. Dihitung tanpa filter status survei (termasuk survei nonaktif).
    let perSurveyCounts = {}; // key `${surveyor_id}::${survey_id}` -> jumlah
    if (surveyorIds.length > 0) {
      const rows = await Response.findAll({
        where: {
          surveyor_id: { [Op.in]: surveyorIds },
          end_time: { [Op.ne]: null },
          questionnaire_number: { [Op.notLike]: 'PENDING-%' },
        },
        attributes: [
          'surveyor_id',
          'survey_id',
          [Response.sequelize.fn('COUNT', Response.sequelize.col('id')), 'count'],
        ],
        group: ['surveyor_id', 'survey_id'],
        raw: true,
      });
      rows.forEach((r) => {
        perSurveyCounts[`${r.surveyor_id}::${r.survey_id}`] = parseInt(r.count, 10);
      });
    }

    // "Terisi" per (TPD, survei) = kuesioner yang MEMAKAN kuota — filter yang
    // sama persis dengan gerbang kuota (responses.js) dan kolom "terisi" ekspor:
    // bukan PENDING dan tidak dikecualikan. Satu kueri ber-GROUP BY (bukan N+1).
    // response_count di atas (end_time terisi, termasuk yang dikecualikan)
    // dipertahankan apa adanya untuk kompatibilitas.
    const filledCounts = {}; // key `${surveyor_id}::${survey_id}` -> jumlah
    if (surveyorIds.length > 0) {
      const rows = await Response.findAll({
        where: {
          surveyor_id: { [Op.in]: surveyorIds },
          questionnaire_number: { [Op.notLike]: 'PENDING-%' },
          excluded: false,
        },
        attributes: [
          'surveyor_id',
          'survey_id',
          [Response.sequelize.fn('COUNT', Response.sequelize.col('id')), 'count'],
        ],
        group: ['surveyor_id', 'survey_id'],
        raw: true,
      });
      rows.forEach((r) => {
        filledCounts[`${r.surveyor_id}::${r.survey_id}`] = parseInt(r.count, 10) || 0;
      });
    }

    // Ambil penugasan survei (kuota) tiap TPD agar frontend bisa mengelompokkan
    // / menyaring TPD per survei dan menghitung jumlah TPD per survei.
    let quotasBySurveyor = {};
    if (surveyorIds.length > 0) {
      const allQuotas = await SurveyorQuota.findAll({
        where: { surveyor_id: { [Op.in]: surveyorIds } },
        attributes: ['surveyor_id', 'survey_id', 'quota', 'assigned_numbers'],
        raw: true,
      });
      for (const q of allQuotas) {
        if (!quotasBySurveyor[q.surveyor_id]) quotasBySurveyor[q.surveyor_id] = [];
        quotasBySurveyor[q.surveyor_id].push({
          survey_id: q.survey_id,
          quota: q.quota,
          assigned_numbers: Array.isArray(q.assigned_numbers) && q.assigned_numbers.length > 0
            ? q.assigned_numbers
            : null,
          response_count: perSurveyCounts[`${q.surveyor_id}::${q.survey_id}`] || 0,
          filled: filledCounts[`${q.surveyor_id}::${q.survey_id}`] || 0,
        });
      }
    }

    const result = surveyors.map((s) => ({
      id: s.id,
      name: s.name,
      email: s.email,
      is_active: s.is_active,
      created_at: s.created_at,
      response_count: responseCounts[s.id] || 0,
      quotas: quotasBySurveyor[s.id] || [],
      // Kunci perangkat: apakah akun sudah terikat ke sebuah perangkat.
      device_bound: !!s.device_id,
      device_label: s.device_label || null,
      device_bound_at: s.device_bound_at || null,
    }));

    res.json(result);
  } catch (error) {
    next(error);
  }
});

/**
 * POST /surveyors
 * Create a new TPD account
 */
router.post('/', async (req, res, next) => {
  try {
    const { password, survey_id, quota } = req.body;
    const name = typeof req.body.name === 'string' ? req.body.name.trim() : req.body.name;
    // Email disimpan ternormalisasi (trim + huruf kecil) — sama dengan jalur unggah file.
    const email = normalizeEmail(req.body.email);

    // Validate password
    if (!validatePassword(password)) {
      return res.status(422).json({
        error: 'Password harus minimal 8 karakter, mengandung huruf besar, huruf kecil, dan angka',
      });
    }

    if (!name || typeof name !== 'string') {
      return res.status(422).json({ error: 'Nama wajib diisi' });
    }
    if (!isValidEmail(email)) {
      return res.status(422).json({ error: 'Email tidak valid' });
    }

    // Validate quota if provided
    if (survey_id && quota !== undefined) {
      const q = Number(quota);
      if (!Number.isInteger(q) || q <= 0 || q > MAX_QUOTA) {
        return res.status(422).json({
          error: `Kuota harus berupa bilangan bulat 1–${MAX_QUOTA}`,
        });
      }
    }

    // Check for duplicate email — tanpa peduli huruf besar/kecil (data lama
    // bisa tersimpan "Budi@X.com"; unique index Postgres peka huruf).
    const existing = await User.findOne({ where: whereEmailCI(email) });
    if (existing) {
      return res.status(409).json({ error: 'Email sudah terdaftar' });
    }

    // If survey_id provided, verify it exists
    if (survey_id) {
      const survey = await Survey.findByPk(survey_id);
      if (!survey) {
        return res.status(404).json({ error: 'Survei tidak ditemukan' });
      }
    }

    // Hash password
    const password_hash = await bcrypt.hash(password, SALT_ROUNDS);

    // Create TPD
    const surveyor = await User.create({
      name,
      email,
      password_hash,
      role: 'surveyor',
      is_active: true,
    });

    // If survey_id and quota provided, create TPDQuota record
    if (survey_id && quota) {
      await SurveyorQuota.create({
        survey_id,
        surveyor_id: surveyor.id,
        quota: Number(quota),
      });
    }

    // Audit log
    await AuditLog.create({
      user_id: req.user.id,
      action: 'CREATE_SURVEYOR',
      entity_type: 'surveyor',
      entity_id: surveyor.id,
      old_value: null,
      new_value: { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active },
      ip_address: req.ip,
    });

    res.status(201).json({
      id: surveyor.id,
      name: surveyor.name,
      email: surveyor.email,
      is_active: surveyor.is_active,
      created_at: surveyor.created_at,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PUT /surveyors/:id
 * Update surveyor data (name, email, optionally password)
 */
router.put('/:id', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { name, email, password } = req.body;

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    // Save old values for audit log
    const oldValue = { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active };

    let nextName;
    if (name !== undefined) {
      nextName = typeof name === 'string' ? name.trim() : name;
      if (!nextName) return res.status(422).json({ error: 'Nama wajib diisi' });
    }

    // Email: dinormalisasi (trim + huruf kecil) & dicek duplikat tanpa peduli
    // huruf besar/kecil, mengecualikan TPD ini sendiri.
    let nextEmail;
    // Email lama berformat tak valid yang dikirim balik apa adanya dibiarkan
    // (akun lama tetap bisa disunting nama/sandinya). Email lama yang valid
    // tetap dinormalisasi seperti biasa (mis. huruf besar → kecil).
    const legacyInvalidUnchanged = email !== undefined && email !== null
      && String(email).trim() === surveyor.email && !isValidEmail(normalizeEmail(email));
    if (email !== undefined && email !== null && !legacyInvalidUnchanged) {
      const normalized = normalizeEmail(email);
      if (!isValidEmail(normalized)) {
        return res.status(422).json({ error: 'Email tidak valid' });
      }
      if (normalized !== surveyor.email) {
        const existing = await User.findOne({
          where: { [Op.and]: [whereEmailCI(normalized), { id: { [Op.ne]: surveyor.id } }] },
        });
        if (!existing) {
          nextEmail = normalized;
        } else if (normalized !== normalizeEmail(surveyor.email)) {
          return res.status(409).json({ error: 'Email sudah terdaftar' });
        }
        // else: hanya beda huruf besar/kecil dari email lama, tetapi ada akun
        // lama lain berhuruf berbeda → biarkan email tersimpan apa adanya.
      }
    }

    // Validate and hash new password if provided
    if (password !== undefined && password !== null && password !== '') {
      if (!validatePassword(password)) {
        return res.status(422).json({
          error: 'Password harus minimal 8 karakter, mengandung huruf besar, huruf kecil, dan angka',
        });
      }
      surveyor.password_hash = await bcrypt.hash(password, SALT_ROUNDS);
    }

    // Update fields
    if (nextName !== undefined) surveyor.name = nextName;
    if (nextEmail !== undefined) surveyor.email = nextEmail;

    await surveyor.save();

    // Audit log
    await AuditLog.create({
      user_id: req.user.id,
      action: 'UPDATE_SURVEYOR',
      entity_type: 'surveyor',
      entity_id: surveyor.id,
      old_value: oldValue,
      new_value: { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active },
      ip_address: req.ip,
    });

    res.json({
      id: surveyor.id,
      name: surveyor.name,
      email: surveyor.email,
      is_active: surveyor.is_active,
      created_at: surveyor.created_at,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /surveyors/:id/deactivate
 * Deactivate a surveyor account
 */
router.patch('/:id/deactivate', async (req, res, next) => {
  try {
    const { id } = req.params;

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    const oldValue = { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active };

    surveyor.is_active = false;
    await surveyor.save();

    // Audit log
    await AuditLog.create({
      user_id: req.user.id,
      action: 'DEACTIVATE_SURVEYOR',
      entity_type: 'surveyor',
      entity_id: surveyor.id,
      old_value: oldValue,
      new_value: { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active },
      ip_address: req.ip,
    });

    res.json({
      id: surveyor.id,
      name: surveyor.name,
      email: surveyor.email,
      is_active: surveyor.is_active,
      created_at: surveyor.created_at,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * PATCH /surveyors/:id/activate
 * Activate a surveyor account
 */
router.patch('/:id/activate', async (req, res, next) => {
  try {
    const { id } = req.params;

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    const oldValue = { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active };

    surveyor.is_active = true;
    await surveyor.save();

    // Audit log
    await AuditLog.create({
      user_id: req.user.id,
      action: 'ACTIVATE_SURVEYOR',
      entity_type: 'surveyor',
      entity_id: surveyor.id,
      old_value: oldValue,
      new_value: { name: surveyor.name, email: surveyor.email, is_active: surveyor.is_active },
      ip_address: req.ip,
    });

    res.json({
      id: surveyor.id,
      name: surveyor.name,
      email: surveyor.email,
      is_active: surveyor.is_active,
      created_at: surveyor.created_at,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /surveyors/:id/reset-device
 * Lepas ikatan perangkat TPD (kunci perangkat 1 user = 1 device).
 * Dipakai saat TPD ganti HP atau salah perangkat. Admin/supervisor.
 */
router.post('/:id/reset-device', async (req, res, next) => {
  try {
    const { id } = req.params;

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    const oldValue = { device_id: surveyor.device_id, device_label: surveyor.device_label };

    surveyor.device_id = null;
    surveyor.device_label = null;
    surveyor.device_bound_at = null;
    await surveyor.save();

    await AuditLog.create({
      user_id: req.user.id,
      action: 'RESET_SURVEYOR_DEVICE',
      entity_type: 'surveyor',
      entity_id: surveyor.id,
      old_value: oldValue,
      new_value: { device_id: null },
      ip_address: req.ip,
    });

    res.json({
      id: surveyor.id,
      device_bound: false,
      message: 'Ikatan perangkat direset. TPD dapat memakai perangkat baru saat mengisi berikutnya.',
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /surveyors/:id
 * Permanently delete a surveyor account (admin only)
 */
router.delete('/:id', requireRole('admin'), async (req, res, next) => {
  try {
    const { id } = req.params;

    // Self-delete guard
    if (req.user.id === id) {
      return res.status(403).json({ error: 'Tidak dapat menghapus akun sendiri' });
    }

    const user = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!user) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    // Snapshot old value before deletion
    const old_value = {
      name: user.name,
      email: user.email,
      role: user.role,
      is_active: user.is_active,
    };

    // Create audit log BEFORE deletion — if this fails, do NOT delete
    try {
      await AuditLog.create({
        user_id: req.user.id,
        action: 'DELETE_SURVEYOR',
        entity_type: 'surveyor',
        entity_id: user.id,
        old_value,
        new_value: null,
        ip_address: req.ip,
      });
    } catch {
      return res.status(500).json({ error: 'Terjadi kesalahan internal' });
    }

    // Permanently delete the user (surveyor_quotas cascade deleted automatically)
    try {
      await user.destroy();
    } catch (destroyError) {
      // Constraint violation — check by error name or PostgreSQL error code
      const pgCode = destroyError.parent?.code || destroyError.original?.code;
      const isFkError =
        destroyError.name === 'SequelizeForeignKeyConstraintError' ||
        pgCode === '23503' ||
        pgCode === '23001';
      if (isFkError) {
        return res.status(409).json({ error: 'Akun tidak dapat dihapus karena masih memiliki data terkait' });
      }
      throw destroyError;
    }

    res.json({ message: `Akun ${old_value.name} berhasil dihapus` });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /surveyors/:id/quota
 * Create or update quota for a surveyor on a specific survey (upsert)
 * Body: { survey_id, quota, assigned_numbers? }
 * assigned_numbers: array of string nomor kuesioner yang ditugaskan, e.g. ["001","002"]
 */
router.post('/:id/quota', async (req, res, next) => {
  try {
    const { id } = req.params;
    const { survey_id, quota, assigned_numbers } = req.body;

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' } });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    // Validate quota: must be a positive integer > 0
    if (!validateQuota(quota)) {
      return res.status(422).json({
        error: 'Kuota harus berupa bilangan bulat positif lebih dari 0',
      });
    }
    // Batas atas: INTEGER Postgres meluap di 2^31 (dulu 500).
    if (quota > MAX_QUOTA) {
      return res.status(422).json({ error: `Kuota maksimal ${MAX_QUOTA}` });
    }
    if (!survey_id) {
      return res.status(422).json({ error: 'survey_id wajib diisi' });
    }

    // Validate assigned_numbers if provided
    if (assigned_numbers !== undefined && assigned_numbers !== null) {
      if (!Array.isArray(assigned_numbers)) {
        return res.status(422).json({ error: 'assigned_numbers harus berupa array' });
      }
      for (const num of assigned_numbers) {
        if (typeof num !== 'string' || num.trim() === '') {
          return res.status(422).json({ error: 'Setiap nomor kuesioner harus berupa string tidak kosong' });
        }
      }
      // Duplikat dibandingkan dengan kunci S1: "1" dan "001" terbaca sama.
      const unique = new Set(assigned_numbers.map(numberKey));
      if (unique.size !== assigned_numbers.length) {
        return res.status(422).json({ error: 'Nomor kuesioner tidak boleh duplikat' });
      }
    }

    // Survei harus ada (dulu tak dicek → FK error 500 / penugasan yatim).
    const survey = isUUID(String(survey_id))
      ? await Survey.findOne({ where: { id: survey_id }, attributes: ['id'] })
      : null;
    if (!survey) {
      return res.status(404).json({ error: 'Survei tidak ditemukan' });
    }

    // Cegah bentrok: nomor kuesioner tak boleh dipakai TPD LAIN di survei sama.
    // Dibandingkan dengan kunci S1 (numberKey): "1" milik TPD A bentrok dengan
    // "001" untuk TPD B — dulu lolos (teks beda) lalu file ekspor survei itu tak
    // bisa diunggah ulang karena unggah file membandingkan secara numerik.
    if (Array.isArray(assigned_numbers) && assigned_numbers.length > 0) {
      const others = await SurveyorQuota.findAll({
        where: { survey_id, surveyor_id: { [Op.ne]: id } },
        attributes: ['assigned_numbers'],
        raw: true,
      });
      const used = new Set();
      for (const o of others) {
        if (Array.isArray(o.assigned_numbers)) {
          for (const n of o.assigned_numbers) used.add(numberKey(n));
        }
      }
      const conflicts = [...new Set(
        assigned_numbers.map((n) => String(n).trim()).filter((n) => used.has(numberKey(n)))
      )];
      if (conflicts.length > 0) {
        const shown = conflicts.slice(0, 20).join(', ');
        return res.status(409).json({
          error: `Nomor kuesioner sudah dipakai TPD lain di survei ini: ${shown}${conflicts.length > 20 ? ` (+${conflicts.length - 20} lagi)` : ''}`,
          conflicts,
        });
      }
    }

    // Upsert: create or update quota record
    const [quotaRecord, created] = await SurveyorQuota.findOrCreate({
      where: { survey_id, surveyor_id: id },
      defaults: {
        survey_id,
        surveyor_id: id,
        quota,
        assigned_numbers: assigned_numbers || null,
      },
    });

    if (!created) {
      quotaRecord.quota = quota;
      if (assigned_numbers !== undefined) {
        quotaRecord.assigned_numbers = assigned_numbers && assigned_numbers.length > 0
          ? assigned_numbers.map((n) => n.trim())
          : null;
      }
      await quotaRecord.save();
    }

    res.status(created ? 201 : 200).json({
      id: quotaRecord.id,
      survey_id: quotaRecord.survey_id,
      surveyor_id: quotaRecord.surveyor_id,
      quota: quotaRecord.quota,
      assigned_numbers: quotaRecord.assigned_numbers,
      created_at: quotaRecord.created_at,
    });
  } catch (error) {
    next(error);
  }
});

/**
 * DELETE /surveyors/:id/quota/:surveyId
 * Lepas penugasan satu TPD dari satu survei (hapus baris kuota saja).
 * Akun TPD TIDAK dihapus dan tetap bisa login / ditugaskan ke survei lain.
 * Respons yang sudah masuk tidak dihapus.
 */
router.delete('/:id/quota/:surveyId', requireRole(['admin', 'supervisor']), async (req, res, next) => {
  try {
    const { id, surveyId } = req.params;

    const surveyor = await User.findOne({ where: { id, role: 'surveyor' }, attributes: ['id', 'name'] });
    if (!surveyor) {
      return res.status(404).json({ error: 'TPD tidak ditemukan' });
    }

    const quota = await SurveyorQuota.findOne({ where: { surveyor_id: id, survey_id: surveyId } });
    if (!quota) {
      return res.status(404).json({ error: 'Penugasan TPD untuk survei ini tidak ditemukan' });
    }

    await quota.destroy();

    await AuditLog.create({
      user_id: req.user.id,
      action: 'UNASSIGN_SURVEYOR',
      entity_type: 'surveyor_quota',
      entity_id: surveyor.id,
      old_value: { surveyor_id: id, survey_id: surveyId },
      new_value: null,
      ip_address: req.ip,
    });

    res.json({ message: `TPD ${surveyor.name} dilepas dari survei ini` });
  } catch (error) {
    next(error);
  }
});

/**
 * GET /surveyors/assigned-numbers/:surveyId
 * Semua nomor kuesioner yang SUDAH ditugaskan pada survei ini, dikelompokkan
 * per TPD. Dipakai UI untuk: lanjut dari nomor terakhir + deteksi bentrok.
 */
router.get('/assigned-numbers/:surveyId', async (req, res, next) => {
  try {
    const { surveyId } = req.params;
    const rows = await SurveyorQuota.findAll({
      where: { survey_id: surveyId },
      attributes: ['surveyor_id', 'assigned_numbers'],
      raw: true,
    });
    const withNums = rows.filter(
      (r) => Array.isArray(r.assigned_numbers) && r.assigned_numbers.length > 0
    );
    const ids = [...new Set(withNums.map((r) => r.surveyor_id))];
    const users = ids.length
      ? await User.findAll({ where: { id: ids }, attributes: ['id', 'name'], raw: true })
      : [];
    const nameById = Object.fromEntries(users.map((u) => [u.id, u.name]));
    const assignments = withNums.map((r) => ({
      surveyor_id: r.surveyor_id,
      name: nameById[r.surveyor_id] || null,
      assigned_numbers: r.assigned_numbers,
    }));
    res.json({ survey_id: surveyId, assignments });
  } catch (error) {
    next(error);
  }
});

/**
 * POST /surveyors/bulk-upload
 * Buat banyak akun TPD dari file Excel (.xlsx) / CSV.
 * Kolom (urutan bebas, huruf besar/kecil bebas): nama|name, email, password.
 * Maks 500 baris. Atomik: semua baris valid → semua dibuat; satu salah → tidak ada.
 *
 * 201 { created_count, emails }
 * 422 { error, errors: [{ row, message }] } — row = nomor baris di Excel (judul = 1);
 *     masalah tingkat file → errors: [].
 */
router.post('/bulk-upload', withUploadedFile(async (req, res) => {
  const { rows, error } = await parseUploadFile(
    req.file.buffer,
    req.file.mimetype,
    TPD_COLUMNS,
    req.file.originalname
  );
  if (error) return fileError(res, error);
  const countError = rowCountError(rows);
  if (countError) return fileError(res, countError);

  // 1) Validasi tiap baris (nama, email aturan-model, contoh template, password).
  const checked = rows.map((row) => ({
    row: row._row,
    password: row.password,
    ...validateBulkSurveyorRow(row),
  }));
  const rowErrors = [];
  for (const c of checked) {
    c.errors.forEach((message) => rowErrors.push({ row: c.row, message }));
  }

  // 2) Email ganda di dalam file (tanpa peduli huruf besar/kecil).
  const usable = checked.filter((c) => c.email && !c.example && isValidEmail(c.email));
  rowErrors.push(...duplicateEmailErrors(usable.map((c) => ({ row: c.row, email: c.email }))));

  // 3) Email yang sudah dipakai akun mana pun — dibandingkan via lower(email)
  //    agar akun lama "Budi@X.com" tidak terduplikasi oleh "budi@x.com".
  const uniqueEmails = [...new Set(usable.map((c) => c.email))];
  if (uniqueEmails.length > 0) {
    const existingUsers = await User.findAll({
      where: whereEmailInCI(uniqueEmails),
      attributes: ['email'],
      raw: true,
    });
    const taken = new Set(existingUsers.map((u) => normalizeEmail(u.email)));
    for (const c of usable) {
      if (taken.has(c.email)) {
        rowErrors.push({ row: c.row, message: 'Email sudah terdaftar — akun dengan email ini sudah ada' });
      }
    }
  }

  if (rowErrors.length > 0) {
    return rowErrorResponse(res, rowErrors, 'Belum ada akun yang dibuat');
  }

  // 4) Hash password DI LUAR transaksi, paralel terbatas. Dulu hash berurutan
  //    (±0,23 dtk/baris) di dalam transaksi: 150 baris > 30 dtk → klien timeout
  //    padahal server tetap commit → unggah ulang gagal "Email sudah terdaftar".
  const hashes = await mapWithConcurrency(checked, HASH_CONCURRENCY, (c) => bcrypt.hash(c.password, SALT_ROUNDS));
  const records = checked.map((c, i) => ({
    name: c.nama,
    email: c.email,
    password_hash: hashes[i],
    role: 'surveyor',
    is_active: true,
  }));

  // Klien sudah memutus koneksi selama hashing (mis. batas waktu peramban) →
  // JANGAN simpan: pengguna melihat "gagal", jadi akun tak boleh diam-diam
  // terbuat lalu unggah ulang ditolak "Email sudah terdaftar".
  if (req.socket && req.socket.destroyed) {
    console.warn(`[bulk-upload] koneksi klien terputus sebelum simpan — ${records.length} akun TIDAK dibuat.`);
    return;
  }

  // 5) Simpan + jejak audit dalam satu transaksi singkat.
  try {
    await sequelize.transaction(async (t) => {
      await User.bulkCreate(records, { transaction: t, validate: true });
      await AuditLog.create({
        user_id: req.user.id,
        action: 'BULK_CREATE_SURVEYORS',
        entity_type: 'surveyor',
        entity_id: null,
        old_value: null,
        // JANGAN pernah mencatat password.
        new_value: { count: records.length, emails: records.map((r) => r.email) },
        ip_address: req.ip,
      }, { transaction: t });
    });
  } catch (err) {
    if (err && err.name === 'SequelizeUniqueConstraintError') {
      return fileError(res, 'Sebagian email baru saja didaftarkan lewat jalur lain. Tidak ada akun yang dibuat — unggah ulang file untuk melihat baris yang bentrok.');
    }
    throw err;
  }

  res.status(201).json({
    created_count: records.length,
    emails: records.map((r) => r.email),
  });
}));

const CONCURRENT_ASSIGN_MSG = 'Penugasan survei ini baru saja diubah lewat jalur lain. Tidak ada yang disimpan — unggah ulang file.';

/** Baris kuota yang hendak diubah lenyap di tengah transaksi (dilepas lewat jalur lain). */
class AssignmentChangedError extends Error {
  constructor() {
    super('Penugasan survei berubah bersamaan');
    this.name = 'AssignmentChangedError';
  }
}

/**
 * Inti unggah penugasan — dijalankan DI DALAM transaksi setelah baris survei
 * dikunci, sehingga pembacaan penugasan, cek bentrok, dan penulisan terjadi pada
 * keadaan yang sama (dua unggahan serentak untuk satu survei berjalan bergiliran).
 *
 * @param {{ surveyId: string, checked: object[], transaction: object,
 *   audit: { userId: string, ip: string } }} args
 * @returns {Promise<{ fileError: string } | { rowErrors: Array<{ row: number, message: string }> }
 *   | { created: number, updated: number, unchanged: number }>}
 */
async function runBulkAssign({ surveyId, checked, transaction: t, audit }) {
  // Penugasan yang sudah ada di survei ini (upsert, TPD nonaktif yang sudah
  // tertugas, cek bentrok) — dibaca DI DALAM transaksi berkunci.
  const existingQuotas = await SurveyorQuota.findAll({
    where: { survey_id: surveyId },
    attributes: ['id', 'surveyor_id', 'quota', 'assigned_numbers'],
    raw: true,
    transaction: t,
  });
  const existingBySurveyor = new Map(existingQuotas.map((q) => [q.surveyor_id, q]));
  const rowErrors = [];

  // 2) Cari akun TPD tanpa peduli huruf besar/kecil & karakter tak terlihat —
  //    juga untuk email contoh / berformat aneh (diputuskan di langkah 3).
  const uniqueEmails = [...new Set(checked.filter((c) => c.email).map((c) => c.email))];
  const tpdByEmail = new Map();
  if (uniqueEmails.length > 0) {
    const found = await User.findAll({
      where: { [Op.and]: [whereEmailInCI(uniqueEmails), { role: 'surveyor' }] },
      attributes: ['id', 'name', 'email', 'is_active'],
      raw: true,
      transaction: t,
    });
    for (const u of found) {
      const key = normalizeEmail(u.email);
      if (!tpdByEmail.has(key)) tpdByEmail.set(key, []);
      tpdByEmail.get(key).push(u);
    }
  }
  for (const c of checked) {
    c.candidates = (c.email && tpdByEmail.get(c.email)) || [];
    // Akun lama kembar beda huruf ("Budi@X.com" & "budi@x.com"): email yang
    // PERSIS sama dengan di file yang dipakai.
    c.exact = c.candidates.length > 1 ? c.candidates.find((u) => u.email === c.rawEmail) : null;
  }

  // 3) Galat validasi per baris. Email contoh template (@example.com) atau
  //    berformat tak valid hanya ditolak bila TIDAK cocok dengan akun TPD mana
  //    pun — akun uji/lama "tpd1@example.com" tetap bisa ditugaskan lewat file
  //    dan file ekspornya bisa diunggah ulang.
  for (const c of checked) {
    if (c.emailError && c.candidates.length === 0) {
      rowErrors.push({ row: c.row, message: c.emailError });
      if (c.example) continue; // baris contoh template: cukup satu pesan yang jelas
    }
    c.errors.forEach((message) => rowErrors.push({ row: c.row, message }));
  }
  const usable = checked.filter((c) => c.email && (!c.emailError || c.candidates.length > 0));

  // 4) Email ganda di dalam file — dulu diterima diam-diam (baris terakhir menang).
  //    Kunci = email ternormalisasi, kecuali baris yang menunjuk PERSIS salah satu
  //    akun kembar lama (agar file ekspor berisi keduanya tetap bisa diunggah ulang).
  rowErrors.push(...duplicateEmailErrors(usable.map((c) => ({
    row: c.row,
    email: c.exact ? `#${c.exact.id}` : c.email,
  }))));

  // 5) Cocokkan baris ke akun. TPD nonaktif hanya boleh bila SUDAH tertugas di
  //    survei ini (perbarui kuota/nomor) — file ekspor yang memuat TPD nonaktif
  //    tetap bisa diunggah ulang; penugasan BARU untuk akun nonaktif ditolak.
  for (const c of usable) {
    const { candidates } = c;
    const pick = c.exact || (candidates.length === 1 ? candidates[0] : null);
    if (candidates.length > 1 && !pick) {
      rowErrors.push({
        row: c.row,
        message: `Ada ${candidates.length} akun TPD dengan email ini yang hanya beda huruf besar/kecil `
          + `(${candidates.map((u) => u.email).join(', ')}). Tulis email persis seperti akun yang dimaksud.`,
      });
    } else if (!pick || (!pick.is_active && !existingBySurveyor.has(pick.id))) {
      rowErrors.push({ row: c.row, message: NOT_FOUND_TPD_MSG });
    } else {
      c.user = pick;
    }
  }

  // 6) Rentang yang SAMA dengan rentang TPD itu saat ini (awal & akhir sama secara
  //    numerik, lewat numbersAsRange) = "tanpa rentang": nomor lamanya dipertahankan
  //    dan tidak dicek bentrok terhadap dirinya sendiri. File ekspor yang tidak
  //    diubah selalu bisa diunggah ulang — juga bila data lama hanya berbeda
  //    nol-depan antar-TPD (A "1"–"3", B "001"–"003").
  for (const c of checked) {
    if (!c.user || !c.range) continue;
    const existing = existingBySurveyor.get(c.user.id);
    const current = existing ? numbersAsRange(existing.assigned_numbers) : null;
    if (current && current.start === c.range.start && current.end === c.range.end) c.range = null;
  }

  // Batas total nomor yang AKAN ditulis per unggahan: 500 baris × rentang panjang
  // bisa meledak menjadi puluhan juta nomor (memori & ukuran JSONB).
  const totalNumbers = checked.reduce((sum, c) => sum + (c.range ? c.range.end - c.range.start + 1 : 0), 0);
  if (totalNumbers > MAX_NUMBER_RANGE) {
    return {
      fileError: `Total rentang nomor kuesioner di file ini ${totalNumbers} nomor, melebihi batas ${MAX_NUMBER_RANGE} per unggahan. Periksa kolom nomor_awal/nomor_akhir atau bagi menjadi beberapa file.`,
    };
  }

  // 7) Cek bentrok nomor kuesioner terhadap TPD LAIN (keadaan akhir setelah
  //    file diterapkan), dengan kunci S1 ("1" = "001").
  const width = detectNumberWidth(existingQuotas.flatMap((q) => (
    Array.isArray(q.assigned_numbers) ? q.assigned_numbers : []
  )));

  const ranged = checked
    .filter((c) => c.user && c.range)
    .map((c) => ({ row: c.row, surveyorId: c.user.id, start: c.range.start, end: c.range.end }));
  if (ranged.length > 0) {
    const fileOwners = new Map(checked.filter((c) => c.user).map((c) => [c.user.id, c]));
    const otherIds = [...new Set(existingQuotas.map((q) => q.surveyor_id))]
      .filter((id) => !fileOwners.has(id));
    const owners = otherIds.length
      ? await User.findAll({ where: { id: otherIds }, attributes: ['id', 'name', 'email'], raw: true, transaction: t })
      : [];
    const ownerById = new Map(owners.map((u) => [u.id, u]));
    const describeOwner = (ownerId) => {
      const inFile = fileOwners.get(ownerId);
      if (inFile) return `${inFile.user.name} (baris ${inFile.row})`;
      const u = ownerById.get(ownerId);
      return u ? `${u.name} (${u.email})` : 'TPD lain';
    };
    rowErrors.push(...findNumberClashes(ranged, existingQuotas, width, describeOwner));
  }

  if (rowErrors.length > 0) return { rowErrors };

  // 8) Rencanakan perubahan: baru / berubah / tetap. Baris tanpa rentang nomor
  //    (atau rentangnya sama dengan yang sekarang) tidak menyentuh nomor lama.
  const toCreate = [];
  const toUpdate = [];
  let unchanged = 0;
  for (const c of checked) {
    const existing = existingBySurveyor.get(c.user.id);
    if (!existing) {
      toCreate.push({
        record: {
          survey_id: surveyId,
          surveyor_id: c.user.id,
          quota: c.kuota,
          assigned_numbers: c.range ? expandRange(c.range.start, c.range.end, width) : null,
        },
        email: c.user.email,
      });
      continue;
    }
    const changes = {};
    if (existing.quota !== c.kuota) changes.quota = c.kuota;
    if (c.range) changes.assigned_numbers = expandRange(c.range.start, c.range.end, width);
    if (Object.keys(changes).length === 0) {
      unchanged += 1;
    } else {
      toUpdate.push({ id: existing.id, changes, email: c.user.email });
    }
  }

  if (toCreate.length > 0) {
    await SurveyorQuota.bulkCreate(toCreate.map((c) => c.record), { transaction: t, validate: true });
  }
  for (const u of toUpdate) {
    const [affected] = await SurveyorQuota.update(u.changes, { where: { id: u.id }, transaction: t });
    // Baris lenyap (TPD dilepas lewat jalur lain di saat yang sama): jangan
    // dihitung "diperbarui" — batalkan seluruh unggahan.
    if (!affected) throw new AssignmentChangedError();
  }
  await AuditLog.create({
    user_id: audit.userId,
    action: 'BULK_ASSIGN_SURVEYORS',
    entity_type: 'survey',
    entity_id: surveyId,
    old_value: null,
    new_value: {
      survey_id: surveyId,
      created: toCreate.length,
      updated: toUpdate.length,
      unchanged,
      created_emails: toCreate.map((r) => r.email),
      updated_emails: toUpdate.map((r) => r.email),
    },
    ip_address: audit.ip,
  }, { transaction: t });

  return { created: toCreate.length, updated: toUpdate.length, unchanged };
}

/**
 * POST /surveyors/bulk-assign/:surveyId
 * Tugaskan banyak TPD ke satu survei dari file Excel (.xlsx) / CSV (upsert).
 * Kolom (urutan bebas): email_tpd|email_surveyor|email, kuota|kuota_per_tpd|quota,
 * opsional nomor_awal + nomor_akhir (rentang nomor kuesioner; keduanya atau
 * tidak sama sekali — kosong = nomor yang sudah ada dibiarkan). Kolom lain
 * (mis. nama, terisi dari file ekspor) diabaikan. Atomik: all-or-nothing.
 *
 * 201 { assigned_count, created, updated, unchanged }
 * 422 { error, errors: [{ row, message }] }
 */
router.post('/bulk-assign/:surveyId', withUploadedFile(async (req, res) => {
  const { surveyId } = req.params;

  const survey = isUUID(surveyId)
    ? await Survey.findOne({ where: { id: surveyId }, attributes: ['id', 'title', 'status'] })
    : null;
  if (!survey) {
    return res.status(404).json({ error: 'Survei tidak ditemukan' });
  }

  const { rows, columns, error } = await parseUploadFile(
    req.file.buffer,
    req.file.mimetype,
    ASSIGN_COLUMNS,
    req.file.originalname
  );
  if (error) return fileError(res, error);
  if (columns.includes('nomor_awal') !== columns.includes('nomor_akhir')) {
    return fileError(res, 'Kolom nomor_awal dan nomor_akhir harus ada keduanya (atau hapus keduanya).');
  }
  const countError = rowCountError(rows);
  if (countError) return fileError(res, countError);

  // 1) Validasi tiap baris (tanpa DB): email, kuota bulat ketat, rentang nomor.
  const checked = rows.map((row) => ({ row: row._row, ...validateBulkAssignRow(row) }));

  let outcome;
  try {
    outcome = await sequelize.transaction(async (t) => {
      // Kunci baris survei: unggahan penugasan untuk survei yang sama berjalan
      // bergiliran. Dulu penugasan dibaca & dicek bentrok DI LUAR transaksi, jadi
      // dua unggahan serentak bisa memberi nomor yang sama ke TPD berbeda.
      // NO KEY UPDATE: tidak menahan INSERT respons survei ini (cek FK cukup KEY SHARE).
      const locked = await Survey.findByPk(surveyId, {
        attributes: ['id'],
        lock: t.LOCK.NO_KEY_UPDATE,
        transaction: t,
      });
      if (!locked) return { notFound: true };
      return runBulkAssign({
        surveyId,
        checked,
        transaction: t,
        audit: { userId: req.user.id, ip: req.ip },
      });
    });
  } catch (err) {
    if (err && (err instanceof AssignmentChangedError || err.name === 'SequelizeUniqueConstraintError')) {
      return fileError(res, CONCURRENT_ASSIGN_MSG);
    }
    throw err;
  }

  if (outcome.notFound) return res.status(404).json({ error: 'Survei tidak ditemukan' });
  if (outcome.fileError) return fileError(res, outcome.fileError);
  if (outcome.rowErrors) {
    return rowErrorResponse(res, outcome.rowErrors, 'Belum ada penugasan yang disimpan');
  }

  res.status(201).json({
    assigned_count: checked.length,
    created: outcome.created,
    updated: outcome.updated,
    unchanged: outcome.unchanged,
  });
}));

/**
 * GET /surveyors/bulk-assign/:surveyId/export?format=xlsx|csv
 * Unduh penugasan TPD satu survei — kolom email_tpd, nama, kuota, nomor_awal,
 * nomor_akhir, terisi (urut nama). File ini sekaligus template: unggah ulang
 * tanpa perubahan → tidak ada yang berubah (nama & terisi diabaikan).
 * CSV memakai pemisah `;` + BOM UTF-8 agar langsung rapi di Excel Indonesia.
 */
router.get('/bulk-assign/:surveyId/export', async (req, res, next) => {
  try {
    const { surveyId } = req.params;
    const format = String(req.query.format || 'xlsx').toLowerCase();
    if (format !== 'xlsx' && format !== 'csv') {
      return res.status(422).json({ error: 'Format unduhan harus xlsx atau csv' });
    }

    const survey = isUUID(surveyId)
      ? await Survey.findOne({ where: { id: surveyId }, attributes: ['id', 'title'] })
      : null;
    if (!survey) {
      return res.status(404).json({ error: 'Survei tidak ditemukan' });
    }

    const quotas = await SurveyorQuota.findAll({
      where: { survey_id: surveyId },
      attributes: ['surveyor_id', 'quota', 'assigned_numbers'],
      raw: true,
    });
    const ids = [...new Set(quotas.map((q) => q.surveyor_id))];

    let users = [];
    const filledBySurveyor = {};
    if (ids.length > 0) {
      users = await User.findAll({ where: { id: ids }, attributes: ['id', 'name', 'email'], raw: true });
      // "terisi" = kuesioner yang memakan kuota (sama dengan gerbang kuota di
      // responses.js: bukan PENDING, bukan yang dikecualikan).
      const counts = await Response.findAll({
        where: {
          survey_id: surveyId,
          surveyor_id: { [Op.in]: ids },
          questionnaire_number: { [Op.notLike]: 'PENDING-%' },
          excluded: false,
        },
        attributes: [
          'surveyor_id',
          [Response.sequelize.fn('COUNT', Response.sequelize.col('id')), 'count'],
        ],
        group: ['surveyor_id'],
        raw: true,
      });
      counts.forEach((row) => {
        filledBySurveyor[row.surveyor_id] = parseInt(row.count, 10) || 0;
      });
    }
    const userById = new Map(users.map((u) => [u.id, u]));

    const exportRows = buildExportRows(quotas
      .filter((q) => userById.has(q.surveyor_id))
      .map((q) => ({
        email: userById.get(q.surveyor_id).email,
        name: userById.get(q.surveyor_id).name,
        quota: q.quota,
        assigned_numbers: q.assigned_numbers,
        filled: filledBySurveyor[q.surveyor_id] || 0,
      })));

    const filename = `penugasan-${slugify(survey.title)}.${format}`;
    const body = format === 'csv'
      ? buildAssignmentCsv(exportRows)
      : await buildAssignmentXlsx(exportRows, survey.title);

    res.setHeader('Content-Type', format === 'csv'
      ? 'text/csv; charset=utf-8'
      : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(body);
  } catch (error) {
    next(error);
  }
});

module.exports = router;
