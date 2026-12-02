/**
 * Rute data laporan v2 (PLAN §4 #5–#8; data §5). Dipasang di app.js setelah
 * router reports: app.use('/reports', require('./routes/reportData')).
 *
 *   GET  /reports/surveys/:id/waves/candidates?q=&limit=   EDIT  kandidat survei gelombang lalu
 *   POST /reports/surveys/:id/waves/match                  READ  MatchReport (body {waves?, question_map?} hanya editor)
 *   GET  /reports/surveys/:id/crosstab-sources             READ  sumber kategori pembanding + saran
 *   POST /reports/surveys/:id/crosstab-preview             READ  pratinjau tabel silang (body {crosstabs?} hanya editor)
 *
 * READ = admin/supervisor/viewer (+ asisten_supervisor, partner_lokal lewat pewarisan);
 * EDIT = admin/supervisor (+ asisten_supervisor). Surveyor selalu 403.
 * Non-editor: body DIABAIKAN (konfigurasi tersimpan saja) dan survei draf → 404.
 * Galat validasi body editor → 422 { error, code, details: [{ path, code, message }] }.
 * Semua jalur di bawah ^/reports/surveys yang sudah diproksikan nginx.
 */
'use strict';

const express = require('express');
const { Op, json } = require('sequelize');
const { authMiddleware, requireRole, roleAllowed } = require('../middleware/auth');
const {
  REPORT_READ_ROLES, REPORT_EDIT_ROLES, UUID_RE, MESSAGES, narrativeKey,
} = require('../utils/report/contracts');
const data = require('../utils/report/data');
const { resolveCodes } = require('../utils/report/data/buildReportData');
const configSchema = require('../utils/report/data/configSchema');
const { normalizeQuestionText } = require('../utils/report/data/textMatch');
const { matrixRows } = require('../utils/report/data/categories');

const router = express.Router();

const SURVEY_ATTRS = Object.freeze(['id', 'title', 'type', 'status', 'start_date', 'end_date', 'report_config']);
/**
 * Atribut kandidat: report_config TIDAK dimuat utuh (hingga 200 baris × config
 * besar) — hanya mode-nya lewat ekstraksi JSON ("report_config"#>>'{mode}').
 */
const CANDIDATE_ATTRS = Object.freeze(['id', 'title', 'type', 'status', 'start_date', 'end_date']);
const CANDIDATE_MODE_ATTR = 'report_mode';
/** Id baris gelombang sementara untuk kandidat yang belum ditautkan (bukan pola id sah → tak bertabrakan). */
const CANDIDATE_ITEM_ID = '__kandidat__';
const DRAFT_REASON = 'Survei draf tidak bisa ditautkan';
const AGE_TEXT_RE = /usia|umur|tanggal lahir|tgl lahir/;

function models() {
  return require('../models');
}
function modelLayer() {
  return require('../utils/report/model');
}

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
const plain = (row) => (row && typeof row.get === 'function' ? row.get({ plain: true }) : row);

function canEdit(req) {
  return !!(req.user && roleAllowed(req.user.role, REPORT_EDIT_ROLES));
}

function notFound(res) {
  return res.status(404).json({ error: MESSAGES.SURVEY_NOT_FOUND });
}

function invalid(res, issues) {
  return res.status(422).json({
    error: MESSAGES.REPORT_CONFIG_INVALID,
    code: 'REPORT_CONFIG_INVALID',
    details: issues.map((i) => ({ path: i.path || '', code: i.code, message: i.message })),
  });
}

function fail(res, next, error) {
  if (error && error.status === 404) return notFound(res);
  return next(error);
}

/** Survei untuk rute laporan; null bila tidak ada / id bukan UUID / draf bagi non-editor. */
async function loadSurveyFor(req) {
  const id = String(req.params.id || '');
  if (!UUID_RE.test(id)) return null;
  const row = await models().Survey.findByPk(id, { attributes: SURVEY_ATTRS.slice() });
  if (!row) return null;
  const sv = plain(row);
  if (sv.status === 'draft' && !canEdit(req)) return null;
  return sv;
}

function storedConfig(sv) {
  return isObj(sv.report_config) ? sv.report_config : {};
}

/**
 * Normalisasi strict bagian data dari body editor. `waves` dulu karena
 * question_map dipangkas terhadap gelombang yang ditautkan.
 * @returns {{ values: object, errors: Issue[] }}
 */
function normalizeBodySections(body, keys, stored, ctx) {
  const values = {};
  const errors = [];
  let waves;
  if (keys.includes('waves')) {
    const r = configSchema.normalizeDataSection('waves', body.waves, ctx, { strict: true });
    errors.push(...r.errors);
    values.waves = r.value;
    waves = r.value;
  } else {
    waves = configSchema.normalizeDataSection('waves', stored.waves, ctx, { strict: false }).value;
  }
  if (keys.includes('question_map')) {
    const r = configSchema.normalizeDataSection('question_map', body.question_map, { ...ctx, waves }, { strict: true });
    errors.push(...r.errors);
    values.question_map = r.value;
  }
  if (keys.includes('crosstabs')) {
    const r = configSchema.normalizeDataSection('crosstabs', body.crosstabs, ctx, { strict: true });
    errors.push(...r.errors);
    values.crosstabs = r.value;
  }
  return { values, errors };
}

/**
 * Konfigurasi efektif: tersimpan, ditimpa bagian body (hanya editor; kunci
 * yang tidak ada di body tetap dari tersimpan).
 * @returns {Promise<{ config: object } | { errors: Issue[] }>}
 */
async function effectiveConfig(req, sv, keys) {
  const stored = storedConfig(sv);
  if (!canEdit(req) || !isObj(req.body)) return { config: stored };
  const present = keys.filter((k) => own(req.body, k));
  if (!present.length) return { config: stored };
  const questions = await data.loadQuestions([sv.id]);
  const r = normalizeBodySections(req.body, present, stored, { surveyId: sv.id, questions });
  if (r.errors.length) return { errors: r.errors };
  return { config: { ...stored, ...r.values } };
}

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

function escapeLike(s) {
  return String(s).replace(/[\\%_]/g, (c) => `\\${c}`);
}

function fieldworkOf(days, s) {
  return data.summarizeFieldwork(days.get(String(s.id)) || [], { fallbackStart: s.start_date || null, fallbackEnd: s.end_date || null });
}

/**
 * Kode gelombang yang AKAN dipakai laporan bila kandidat ditautkan: aturan yang
 * sama dengan buildReportData (resolveCodes) atas survei ini + gelombang yang
 * sudah tertaut + kandidat itu saja (kandidat lain tidak ikut menggeser angka
 * Romawi). Kandidat yang sudah tertaut → kode barisnya sekarang.
 */
function candidateCodes({ sv, waves, linkedById, fwBy, candidates }) {
  const base = { surveyId: String(sv.id), waves };
  const now = resolveCodes(base, fwBy, linkedById);
  const itemBySurvey = new Map(waves.items.filter((it) => it.survey_id).map((it) => [it.survey_id, it]));
  const byCandidate = new Map();
  for (const r of candidates) {
    const id = String(r.id);
    if (itemBySurvey.has(id)) {
      byCandidate.set(id, now.codeFor(itemBySurvey.get(id)));
      continue;
    }
    const item = {
      id: CANDIDATE_ITEM_ID, survey_id: id, code: null, order: waves.items.length,
    };
    const withCandidate = resolveCodes(
      { surveyId: base.surveyId, waves: { ...waves, items: [...waves.items, item] } },
      fwBy,
      new Map([...linkedById, [id, r]]),
    );
    byCandidate.set(id, withCandidate.codeFor(item));
  }
  return {
    current: now.currentSuggested ? now.current : (now.suggested.get(base.surveyId) || null),
    byCandidate,
  };
}

// ── #5 Kandidat gelombang ───────────────────────────────────────────────────

router.get('/surveys/:id/waves/candidates', authMiddleware, requireRole(REPORT_EDIT_ROLES.slice()), async (req, res, next) => {
  try {
    const sv = await loadSurveyFor(req);
    if (!sv) return notFound(res);
    const q = typeof req.query.q === 'string' ? req.query.q.trim().slice(0, 100) : '';
    const limit = clampInt(req.query.limit, 1, 200, 50);
    const where = { id: { [Op.ne]: sv.id } };
    if (q) where.title = { [Op.iLike]: `%${escapeLike(q)}%` };
    const rows = (await models().Survey.findAll({
      where,
      attributes: [...CANDIDATE_ATTRS, [json('report_config.mode'), CANDIDATE_MODE_ATTR]],
      order: [['created_at', 'DESC']],
      limit,
      raw: true,
    }) || []).map(plain);

    // Gelombang yang sudah tertaut (toleran) + baris surveinya yang tidak ada di daftar kandidat.
    const waves = configSchema.normalizeDataSection('waves', storedConfig(sv).waves, { surveyId: sv.id }, { strict: false }).value;
    const linked = new Set(waves.items.map((it) => it.survey_id).filter(Boolean));
    const rowById = new Map(rows.map((r) => [String(r.id), r]));
    const missing = [...linked].filter((id) => !rowById.has(id));
    const extra = missing.length ? ((await models().Survey.findAll({
      where: { id: missing },
      attributes: ['id', 'status', 'start_date', 'end_date'],
      raw: true,
    })) || []).map(plain) : [];
    const linkedById = new Map([...extra, ...rows].filter((r) => linked.has(String(r.id))).map((r) => [String(r.id), r]));

    const days = await data.loadFieldworkDays([sv.id, ...rows.map((r) => String(r.id)), ...extra.map((r) => String(r.id))]);
    const curFw = fieldworkOf(days, sv);
    const fwBy = new Map([[String(sv.id), curFw]]);
    for (const r of [...rows, ...extra]) fwBy.set(String(r.id), fieldworkOf(days, r));
    const codes = candidateCodes({
      sv, waves, linkedById, fwBy, candidates: rows.filter((r) => r.status !== 'draft'),
    });

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      current: {
        survey_id: sv.id,
        fieldwork: { start_date: curFw.start_date, end_date: curFw.end_date },
        suggested_code: codes.current || null,
      },
      candidates: rows.map((r) => {
        const fw = fwBy.get(String(r.id));
        const draft = r.status === 'draft';
        return {
          survey_id: r.id,
          title: r.title,
          status: r.status,
          type: r.type != null ? r.type : null,
          mode: data.modeOf({ mode: r[CANDIDATE_MODE_ATTR] }),
          response_count: fw.n,
          fieldwork: { start_date: fw.start_date, end_date: fw.end_date },
          suggested_code: codes.byCandidate.get(String(r.id)) || null,
          linked: linked.has(String(r.id).toLowerCase()),
          linkable: !draft,
          reason: draft ? DRAFT_REASON : null,
        };
      }),
    });
  } catch (error) {
    return fail(res, next, error);
  }
});

// ── #6 Pencocokan pertanyaan ────────────────────────────────────────────────

router.post('/surveys/:id/waves/match', authMiddleware, requireRole(REPORT_READ_ROLES.slice()), async (req, res, next) => {
  try {
    const sv = await loadSurveyFor(req);
    if (!sv) return notFound(res);
    const eff = await effectiveConfig(req, sv, ['waves', 'question_map']);
    if (eff.errors) return invalid(res, eff.errors);
    const report = await data.loadMatchReport(sv.id, { config: eff.config, survey: sv });
    res.set('Cache-Control', 'private, no-store');
    return res.json(report);
  } catch (error) {
    return fail(res, next, error);
  }
});

// ── #7 Sumber tabel silang ──────────────────────────────────────────────────

function sourceKinds(q) {
  switch (q.type) {
    case 'single_choice': return data.isProvinceList(q) ? ['question', 'province_region'] : ['question'];
    case 'rating_scale': return ['question'];
    case 'indonesia_region': return ['province_region'];
    case 'numeric_scale':
    case 'date': return ['age_bands'];
    // Isian singkat hanya bila teksnya jelas soal usia (selain itu "Nama", "Alamat", … ikut terdaftar).
    case 'short_text': return AGE_TEXT_RE.test(normalizeQuestionText(q.text)) ? ['age_bands'] : [];
    default: return [];
  }
}

function plainOptions(q) {
  if (Array.isArray(q.options)) return q.options.filter((o) => o && typeof o === 'object' && 'value' in o).map((o) => ({ value: String(o.value), label: String(o.label != null ? o.label : o.value) }));
  return q.options == null ? null : q.options;
}

router.get('/surveys/:id/crosstab-sources', authMiddleware, requireRole(REPORT_READ_ROLES.slice()), async (req, res, next) => {
  try {
    const sv = await loadSurveyFor(req);
    if (!sv) return notFound(res);
    const questions = (await data.loadQuestions([sv.id])).map(plain);
    const cfg = storedConfig(sv);
    const demographics = Array.isArray(cfg.demographics) ? cfg.demographics.filter((x) => typeof x === 'string') : [];
    const suggestions = new Map(data.suggestBreakdowns(questions, { demographics })
      .map((s) => [String(s.question_id), { id: s.id, label: s.label, source: s.source }]));

    const sources = [];
    for (const q of questions) {
      const kinds = sourceKinds(q);
      if (!kinds.length) continue;
      sources.push({
        question_id: q.id,
        text: q.text,
        type: q.type,
        options: plainOptions(q),
        kinds,
        suggestion: suggestions.get(String(q.id)) || null,
      });
    }
    const targets = questions
      .filter((q) => data.TARGET_TYPES.includes(q.type))
      .map((q) => ({ question_id: q.id, text: q.text, type: q.type, matrix_rows: q.type === 'matrix' ? matrixRows(q.options) : null }));
    const provinces = data.PROVINCES_38
      .map((key) => ({ key, label: data.provinceDisplay(key) }))
      .sort((a, b) => a.label.localeCompare(b.label, 'id'));

    res.set('Cache-Control', 'private, no-store');
    return res.json({
      sources,
      targets,
      region_schemes: JSON.parse(JSON.stringify(data.REGION_SCHEMES)),
      default_age_bands: data.DEFAULT_AGE_BANDS.map((b) => ({ ...b })),
      provinces,
    });
  } catch (error) {
    return fail(res, next, error);
  }
});

// ── #8 Pratinjau tabel silang ───────────────────────────────────────────────

/** Narasi otomatis tabel silang dari WP4 (sama dengan deck & bundel — G7). Gagal → tanpa narasi. */
function crosstabNarratives(reportData, config) {
  try {
    const out = modelLayer().narrateAll({ crosstabs: reportData.crosstabs, waves_config: reportData.waves_config }, config);
    return { texts: (out && out.texts) || {}, hashes: (out && out.hashes) || {} };
  } catch (error) {
    console.error('[reportData] narasi tabel silang gagal:', error && error.message);
    return { texts: {}, hashes: {} };
  }
}

router.post('/surveys/:id/crosstab-preview', authMiddleware, requireRole(REPORT_READ_ROLES.slice()), async (req, res, next) => {
  try {
    const sv = await loadSurveyFor(req);
    if (!sv) return notFound(res);
    const eff = await effectiveConfig(req, sv, ['crosstabs']);
    if (eff.errors) return invalid(res, eff.errors);
    const rd = await data.buildReportData(sv.id, { config: eff.config, include: ['crosstabs'], survey: sv });
    const { texts, hashes } = crosstabNarratives(rd, eff.config);
    const tables = (rd.crosstabs || []).map((t) => {
      const key = narrativeKey.crosstab(t.target.question_id, t.breakdown.id);
      return {
        ...t,
        narrative_key: key,
        narrative_auto: typeof texts[key] === 'string' ? texts[key] : null,
        narrative_hash: typeof hashes[key] === 'string' ? hashes[key] : null,
      };
    });
    res.set('Cache-Control', 'private, no-store');
    return res.json({
      total_n: rd.n_valid,
      breakdowns: rd.breakdown_counts || [],
      tables,
      warnings: rd.warnings || [],
    });
  } catch (error) {
    return fail(res, next, error);
  }
});

module.exports = router;
