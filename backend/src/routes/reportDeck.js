/**
 * Rute deck laporan v2 (PLAN §4 #9–#13), dipasang di /reports:
 *
 *   POST /reports/surveys/:id/deck-spec          READ  {config?} (editor saja) → {deck, warnings, generated_ms}
 *   GET  /reports/surveys/:id/cover-map          READ  ?mode=&codes= (tanpa query → konfigurasi tersimpan)
 *   GET  /reports/surveys/:id/cover-map/options  READ  → {provinces, regencies}
 *   POST /reports/surveys/:id/cover-image        EDIT  multipart "image" (PNG/JPG ≤ 5 MB, ≤ 8000 px/sisi) → 201 {image}
 *   GET  /reports/surveys/:id/cover-image?key=   READ  → aliran gambar
 *
 * READ = admin, supervisor, viewer (+ asisten_supervisor, partner_lokal lewat pewarisan);
 * EDIT = admin, supervisor (+ asisten_supervisor). Survei draf → 404 bagi non-editor.
 * Semua jalur ada di bawah `^/reports/surveys` yang sudah diproksikan nginx.
 */
'use strict';

const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { Survey } = require('../models');
const { authMiddleware, requireRole, roleAllowed } = require('../middleware/auth');
const {
  REPORT_READ_ROLES, REPORT_EDIT_ROLES, MESSAGES, UUID_RE, COVER_MAP_MODES, COVER_MAP_MAX_CODES, COVER_IMAGE_MAX_BYTES,
} = require('../utils/report/contracts');
const pipeline = require('../utils/report/pipeline');
const { resolveCoverMap, coverMapPayload, coverMapOptions } = require('../utils/report/model');
const {
  inspectImage, coverImageKey, isCoverImageKey, mimeForKey,
} = require('../utils/report/coverImage');
const mediaStorage = require('../utils/mediaStorage');

const router = express.Router();

const READ = requireRole(REPORT_READ_ROLES.slice());
const EDIT = requireRole(REPORT_EDIT_ROLES.slice());

const isPlainObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const isEditor = (req) => !!(req.user && roleAllowed(req.user.role, REPORT_EDIT_ROLES));
const plain = (row) => (row && typeof row.get === 'function' ? row.get({ plain: true }) : row);

function notFound(res) {
  return res.status(404).json({ error: MESSAGES.SURVEY_NOT_FOUND });
}

function invalid(res, code, path, message, error = message) {
  return res.status(422).json({ error, code, details: [{ path, code, message }] });
}

/** Survei untuk rute READ: 404 bila id bukan UUID, tidak ada, atau draf bagi non-editor. */
async function readableSurvey(req, attributes) {
  const { id } = req.params;
  if (!UUID_RE.test(String(id || ''))) return null;
  const row = await Survey.findByPk(id, { attributes: ['id', 'status', ...attributes] });
  if (!row) return null;
  const survey = plain(row);
  if (survey.status === 'draft' && !isEditor(req)) return null;
  return survey;
}

function handleError(res, next, err) {
  if (err && err.status === 404) return notFound(res);
  if (err && err.code === 'REPORT_BUILD_FAILED') return res.status(500).json({ error: MESSAGES.REPORT_BUILD_FAILED });
  return next(err);
}

// ── #9 DeckSpec untuk pratinjau ──────────────────────────────────────────────

router.post('/surveys/:id/deck-spec', authMiddleware, READ, async (req, res, next) => {
  try {
    const started = Date.now();
    let draftConfig;
    // Body hanya dihormati untuk editor; viewer selalu melihat konfigurasi tersimpan.
    if (isEditor(req) && req.body && req.body.config !== undefined && req.body.config !== null) {
      if (!isPlainObject(req.body.config)) {
        return invalid(res, 'REPORT_CONFIG_INVALID', 'config', 'Konfigurasi harus berupa objek.', MESSAGES.REPORT_CONFIG_INVALID);
      }
      draftConfig = req.body.config;
    }
    const { deck, warnings } = await pipeline.buildDeckForSurvey(req.params.id, { user: req.user, draftConfig });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ deck, warnings, generated_ms: Date.now() - started });
  } catch (err) {
    return handleError(res, next, err);
  }
});

// ── #10 Peta sampul (pratinjau SVG) ─────────────────────────────────────────

function queryList(v) {
  const raw = Array.isArray(v) ? v.join(',') : (typeof v === 'string' ? v : '');
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

router.get('/surveys/:id/cover-map', authMiddleware, READ, async (req, res, next) => {
  try {
    const survey = await readableSurvey(req, ['type', 'region_targets', 'report_config']);
    if (!survey) return notFound(res);
    const rc = isPlainObject(survey.report_config) ? survey.report_config : {};
    const saved = isPlainObject(rc.cover) && isPlainObject(rc.cover.map) ? rc.cover.map : undefined;
    let map = saved;
    if (req.query.mode !== undefined || req.query.codes !== undefined) {
      const mode = typeof req.query.mode === 'string' && req.query.mode ? req.query.mode : 'auto';
      if (!COVER_MAP_MODES.includes(mode)) return invalid(res, 'COVER_MAP_MODE', 'mode', MESSAGES.COVER_MAP_MODE);
      const codes = queryList(req.query.codes);
      const needsCodes = mode === 'provinsi' || mode === 'kabkota';
      if (codes.length > COVER_MAP_MAX_CODES || (needsCodes && codes.length === 0)) {
        return invalid(res, 'COVER_MAP_CODES', 'codes', MESSAGES.COVER_MAP_CODES);
      }
      map = { mode, codes, image: mode === 'custom' && saved ? saved.image || null : null };
    }
    const resolved = resolveCoverMap({ map, survey });
    res.set('Cache-Control', 'private, no-store');
    return res.json(coverMapPayload(resolved));
  } catch (err) {
    return handleError(res, next, err);
  }
});

// ── #11 Pilihan wilayah peta ─────────────────────────────────────────────────

router.get('/surveys/:id/cover-map/options', authMiddleware, READ, async (req, res, next) => {
  try {
    const survey = await readableSurvey(req, []);
    if (!survey) return notFound(res);
    res.set('Cache-Control', 'private, max-age=86400');
    return res.json(coverMapOptions());
  } catch (err) {
    return handleError(res, next, err);
  }
});

// ── #12 Unggah gambar sampul ─────────────────────────────────────────────────

const coverUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: COVER_IMAGE_MAX_BYTES, files: 1 },
}).single('image');

/** 422 COVER_IMAGE_INVALID; dimensi > 8000 px memakai pesan yang menyebut batasnya. */
const invalidImage = (res, reason) => invalid(res, 'COVER_IMAGE_INVALID', 'image',
  reason === 'dimension' ? MESSAGES.COVER_IMAGE_TOO_LARGE : MESSAGES.COVER_IMAGE_INVALID);

/** Jalankan multer; galatnya (mis. > 5 MB, field salah) menjadi 422 yang ramah. */
function withCoverImage(req, res, next) {
  coverUpload(req, res, (err) => {
    if (err) return invalidImage(res);
    return next();
  });
}

router.post('/surveys/:id/cover-image', authMiddleware, EDIT, withCoverImage, async (req, res, next) => {
  try {
    const { id } = req.params;
    if (!UUID_RE.test(String(id || ''))) return notFound(res);
    const row = await Survey.findByPk(id, { attributes: ['id', 'status'] });
    if (!row) return notFound(res);
    const file = req.file;
    if (!file || !Buffer.isBuffer(file.buffer)) return invalidImage(res);
    const { info, reason } = inspectImage(file.buffer); // MIME klien diabaikan — isi berkas yang menentukan.
    if (!info) return invalidImage(res, reason);
    const key = coverImageKey(String(plain(row).id), crypto.randomUUID(), info.ext);
    await mediaStorage.saveBuffer(key, file.buffer, info.mime);
    // Konfigurasi TIDAK diubah; klien mengisi cover.map lalu menyimpan.
    return res.status(201).json({ image: { key, mime: info.mime, w: info.w, h: info.h, bytes: file.buffer.length } });
  } catch (err) {
    return handleError(res, next, err);
  }
});

// ── #13 Ambil gambar sampul ──────────────────────────────────────────────────

router.get('/surveys/:id/cover-image', authMiddleware, READ, async (req, res, next) => {
  try {
    const key = typeof req.query.key === 'string' ? req.query.key : '';
    if (!isCoverImageKey(key, String(req.params.id || ''))) return res.status(404).json({ error: 'Gambar tidak ditemukan' });
    const survey = await readableSurvey(req, []);
    if (!survey) return notFound(res);
    let media;
    try {
      media = await mediaStorage.getStream(key);
    } catch (e) {
      if (e && (e.code === 'MEDIA_NOT_FOUND' || e.code === 'MEDIA_BAD_PATH')) {
        return res.status(404).json({ error: 'Gambar tidak ditemukan' });
      }
      throw e;
    }
    res.set('Content-Type', mimeForKey(key));
    res.set('Cache-Control', 'private, max-age=3600');
    res.set('X-Content-Type-Options', 'nosniff');
    if (media.size) res.set('Content-Length', String(media.size));
    media.stream.on('error', (e) => {
      if (!res.headersSent) return next(e);
      return res.destroy(e);
    });
    return media.stream.pipe(res);
  } catch (err) {
    return handleError(res, next, err);
  }
});

module.exports = router;
