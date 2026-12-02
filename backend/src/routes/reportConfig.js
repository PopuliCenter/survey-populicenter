/**
 * Rute konfigurasi laporan v2 (PLAN §4 #1–#4), dipasang di /surveys SEBELUM
 * routes/surveys.js:
 *   GET  /surveys/:id/report-config            baca (READ)  → {...config tersimpan, _meta}
 *   PUT  /surveys/:id/report-config            simpan (EDIT) → body v2 {version:2, base_rev, …} atau legacy v1
 *   GET  /surveys/:id/report-config/editor     bundel editor (READ)
 *   POST /surveys/:id/report-config/resolve    pratinjau resolusi draf (READ; body diabaikan bagi non-editor)
 *
 * Peran: READ = admin, supervisor, viewer (+ asisten_supervisor & partner_lokal lewat
 * pewarisan); EDIT = admin, supervisor (+ asisten_supervisor). Viewer/partner_lokal
 * yang meminta survei DRAF → 404; id bukan UUID → 404 (editor & resolve: dicek UUID_RE; GET/PUT
 * lama: galat Postgres 22P02 dipetakan ke 404 agar kontrak lama tetap utuh). Galat validasi → 422 {error, code, details[]}.
 * Peran hanya-baca menerima `updated_by` tanpa email (id + nama saja).
 *
 * Simpan (PUT) aman terhadap simpan serentak: rencana dihitung dari baris yang
 * dibaca, lalu ditulis di dalam transaksi dengan kunci baris (SELECT … FOR UPDATE)
 * HANYA bila config tersimpan belum berubah sejak dibaca; bila berubah, rencana
 * dihitung ulang dari versi terbaru (body v2 dengan base_rev basi → 409).
 *
 * Kompatibilitas: jalur & bentuk body lama (PUT {methodology?, narratives?,
 * demographics?, sections?}) tetap diterima; respons GET menaruh config di tingkat
 * atas (termasuk cermin v1 `sections`/`methodology`) agar bundel PWA lama tetap jalan.
 */
'use strict';

const express = require('express');
const {
  Survey, Question, AuditLog, sequelize,
} = require('../models');
const { authMiddleware, requireRole, roleAllowed } = require('../middleware/auth');
const { cacheDel } = require('../utils/cache');
const {
  REPORT_READ_ROLES, REPORT_EDIT_ROLES, MESSAGES, UUID_RE, issue,
} = require('../utils/report/contracts');
const {
  upgradeReportConfig, normalizeReportConfig, applyReportConfigPatch, toStored, stripServerKeys,
  computeChangeSummary, resolveReportConfig, buildEditorBundle, loadStatsCached, statsCacheKey,
  loadQuestions, metaOf, effectiveConfig, resolveCtxKey, coverImageKeyOf, deepEqual, isPlainObject,
  loadResolveContext, forReader, SURVEY_ATTRS, CONFIG_MESSAGES,
} = require('../utils/report/config');

const router = express.Router();

const READ = [...REPORT_READ_ROLES];
const EDIT = [...REPORT_EDIT_ROLES];
/** Atribut pertanyaan untuk GET/PUT (pemangkasan rujukan + validasi bagian data; `text` untuk pesan 422). */
const LIGHT_QUESTION_ATTRS = ['id', 'text', 'type', 'order_index', 'options'];
const SAVE_ATTRS = Object.freeze(['id', 'status', 'report_config']);
/** Percobaan simpan bila config berubah antara dibaca dan dikunci (simpan serentak). */
const MAX_SAVE_ATTEMPTS = 3;
const FORMAT_INVALID = CONFIG_MESSAGES.CONFIG_NOT_OBJECT; // 'Format konfigurasi tidak valid.'

/** Lapisan data WP1 (validateReportConfigRefs) — dimuat saat dibutuhkan. */
const dataLayer = () => require('../utils/report/data');
const mediaStorage = () => require('../utils/mediaStorage');

const plain = (x) => (x && typeof x.get === 'function' ? x.get({ plain: true }) : x);
const notFound = (res) => res.status(404).json({ error: MESSAGES.SURVEY_NOT_FOUND });
/** Id survei berbentuk UUID (selain itu Postgres melempar 22P02 → 500). */
const validId = (id) => UUID_RE.test(String(id || ''));
/** Postgres 22P02 (invalid_text_representation) — mis. id survei bukan UUID → 404, bukan 500. */
function isBadIdError(err) {
  const code = err && ((err.parent && err.parent.code) || (err.original && err.original.code));
  return code === '22P02';
}
const cloneJson = (x) => (x === undefined || x === null ? null : JSON.parse(JSON.stringify(x)));

function invalidBody(details, error = MESSAGES.REPORT_CONFIG_INVALID) {
  return { status: 422, body: { error, code: 'REPORT_CONFIG_INVALID', details } };
}

function invalid(res, details, error = MESSAGES.REPORT_CONFIG_INVALID) {
  const r = invalidBody(details, error);
  return res.status(r.status).json(r.body);
}

function formatInvalid(res) {
  return invalid(res, [issue('CONFIG_NOT_OBJECT', 'error', FORMAT_INVALID, { path: '' })], FORMAT_INVALID);
}

async function loadLightQuestions(surveyId) {
  const rows = await Question.findAll({
    where: { survey_id: surveyId },
    attributes: LIGHT_QUESTION_ATTRS,
    order: [['order_index', 'ASC']],
  });
  return (Array.isArray(rows) ? rows : []).map(plain);
}

/** Survei yang boleh dibaca: ada, dan bukan draf bagi non-editor (viewer / partner_lokal). */
function readable(survey, canEdit) {
  return !!survey && (canEdit || survey.status !== 'draft');
}

/** Bentuk respons config: tersimpan di tingkat atas + _meta. */
function configBody(up, cfg, meta) {
  return { ...(up.future ? up.config : toStored(cfg)), _meta: meta };
}

/** Bagian data yang dirujuk lintas survei berubah? (gelombang tertaut / pemetaan pertanyaan). */
function refsChanged(prev, next) {
  return !deepEqual(prev.waves, next.waves) || !deepEqual(prev.question_map, next.question_map);
}

/**
 * GET /surveys/:id/report-config — config v2 (v1 di-upgrade saat dibaca).
 */
router.get('/:id/report-config', authMiddleware, requireRole(READ), async (req, res, next) => {
  try {
    const canEdit = roleAllowed(req.user.role, EDIT);
    const survey = await Survey.findByPk(req.params.id, { attributes: SAVE_ATTRS.slice() });
    if (!readable(survey, canEdit)) return notFound(res);
    const questions = await loadLightQuestions(survey.id);
    const up = upgradeReportConfig(survey.report_config, { questions, surveyId: survey.id });
    return res.json(await forReader(configBody(up, up.config, metaOf(up, canEdit)), canEdit));
  } catch (error) {
    if (isBadIdError(error)) return notFound(res);
    return next(error);
  }
});

/**
 * Rencana simpan dari satu pembacaan baris survei (belum menulis apa pun).
 * @returns {Promise<{response: {status, body}} | {write: {stored, config, r, warnings}}>}
 */
async function planSave(req, survey, body, questions) {
  const ctx = {
    questions, surveyId: survey.id, now: new Date(), user: { id: req.user.id, email: req.user.email || null },
  };
  const stored = upgradeReportConfig(survey.report_config, ctx);
  if (stored.future) {
    return { response: { status: 409, body: { error: MESSAGES.REPORT_CONFIG_FUTURE, code: 'REPORT_CONFIG_FUTURE' } } };
  }

  const r = applyReportConfigPatch(stored, body, ctx);
  if (r.conflict) {
    return {
      response: {
        status: 409,
        body: {
          error: MESSAGES.REPORT_CONFIG_CONFLICT,
          code: 'REPORT_CONFIG_CONFLICT',
          current: configBody(stored, stored.config, metaOf(stored, true)),
        },
      },
    };
  }
  if (r.errors.length) return { response: invalidBody(r.errors) };

  let config = r.config;
  let changed = r.changed;
  const warnings = [...r.warnings];

  // Rujukan lintas survei: hanya tautan/pemetaan BARU yang bisa menggagalkan simpan
  // (survei draf / tidak ada); rujukan lama yang basi dipangkas dengan peringatan.
  if (changed && refsChanged(stored.config, config)) {
    const refs = await dataLayer().validateReportConfigRefs(config, survey.id, { newOnly: true, stored: stored.config });
    const list = Array.isArray(refs) ? refs : [];
    const errs = list.filter((it) => it && it.level === 'error');
    if (errs.length) return { response: invalidBody(errs) };
    warnings.push(...list.filter((it) => it && it.level !== 'error'));
    if (isPlainObject(config.question_map) && !Object.keys(config.question_map).length) delete config.question_map;
    if (deepEqual(stripServerKeys(config), stripServerKeys(stored.config))) {
      changed = false;
      config = stored.config;
    }
  }

  if (!changed) {
    return { response: { status: 200, body: configBody(stored, stored.config, { ...metaOf(stored, true), changed: false, warnings }) } };
  }
  return {
    write: {
      stored, config, r, warnings,
    },
  };
}

/**
 * Tulis rencana di dalam transaksi dengan kunci baris (SELECT … FOR UPDATE).
 * Config tersimpan yang sudah berubah sejak dibaca (simpan lain menang lebih
 * dulu) → 'stale', tanpa menulis. Audit ditulis di transaksi yang sama.
 * @returns {Promise<'ok'|'stale'|'gone'>}
 */
function commitSave(req, surveyId, readConfig, plan) {
  return sequelize.transaction(async (t) => {
    const locked = await Survey.findByPk(surveyId, { attributes: SAVE_ATTRS.slice(), transaction: t, lock: t.LOCK.UPDATE });
    if (!locked) return 'gone';
    if (!deepEqual(cloneJson(locked.report_config), readConfig)) return 'stale';
    const { stored, config, r } = plan;
    await locked.update({ report_config: toStored(config) }, { transaction: t });
    await AuditLog.create({
      user_id: req.user.id,
      action: 'UPDATE_REPORT_CONFIG',
      entity_type: 'survey',
      entity_id: surveyId,
      old_value: { rev: Number.isInteger(stored.config.rev) ? stored.config.rev : 0 },
      new_value: computeChangeSummary(stored.config, config, { legacy: r.legacy }),
      ip_address: req.ip,
    }, { transaction: t });
    return 'ok';
  });
}

/** Setelah commit: buang cache turunan config, hapus gambar sampul lama (best-effort). */
async function afterSave(surveyId, stored, config) {
  // Konteks resolusi (provinsi, narasi otomatis) bisa bergantung pada config.
  await cacheDel(statsCacheKey(surveyId));
  await cacheDel(resolveCtxKey(surveyId));

  // Gambar peta sampul kustom yang diganti/dilepas: hapus berkas lama (best-effort).
  const oldKey = coverImageKeyOf(stored.config);
  if (oldKey && oldKey !== coverImageKeyOf(config)) {
    try {
      const removed = await mediaStorage().remove(oldKey);
      if (!removed) console.warn('[report-config] gambar sampul lama tidak ditemukan saat dihapus:', oldKey);
    } catch (err) {
      console.warn('[report-config] gagal menghapus gambar sampul lama:', oldKey, err && err.message);
    }
  }
}

/**
 * PUT /surveys/:id/report-config — simpan eksplisit.
 *   v2: {version:2, base_rev, <kunci REPLACE>, <peta ENTRY_MERGE>} — base_rev basi → 409 + versi terkini.
 *   legacy: {methodology?, narratives?, demographics?, sections?} — tanpa cek rev, dengan pengaman kesetaraan.
 * Simpan tanpa perubahan efektif → 200 `_meta.changed:false`, tanpa audit.
 * Simpan serentak: yang kalah dihitung ulang dari versi pemenang — v2 dengan
 * base_rev lama selalu 409 REPORT_CONFIG_CONFLICT; legacy diterapkan di atasnya.
 */
router.put('/:id/report-config', authMiddleware, requireRole(EDIT), async (req, res, next) => {
  try {
    const body = req.body;
    let questions = null;
    for (let attempt = 0; attempt < MAX_SAVE_ATTEMPTS; attempt += 1) {
      const survey = await Survey.findByPk(req.params.id, { attributes: SAVE_ATTRS.slice() });
      if (!survey) return notFound(res);
      if (!isPlainObject(body)) return formatInvalid(res);
      if (!questions) questions = await loadLightQuestions(survey.id);

      const readConfig = cloneJson(survey.report_config);
      const plan = await planSave(req, survey, body, questions);
      if (plan.response) return res.status(plan.response.status).json(plan.response.body);

      const outcome = await commitSave(req, survey.id, readConfig, plan.write);
      if (outcome === 'gone') return notFound(res);
      if (outcome !== 'ok') continue; // 'stale': simpan lain menang lebih dulu → hitung ulang dari versi terbaru

      const { stored, config, warnings } = plan.write;
      await afterSave(survey.id, stored, config);
      const meta = {
        stored_version: 2, upgraded: false, can_edit: true, legacy_keys: [], warnings, changed: true,
      };
      return res.json({ ...toStored(config), _meta: meta });
    }
    // Terus kalah balapan simpan (sangat jarang): kirim versi terkini, minta pengguna memuat ulang.
    const latest = await Survey.findByPk(req.params.id, { attributes: SAVE_ATTRS.slice() });
    if (!latest) return notFound(res);
    const up = upgradeReportConfig(latest.report_config, { questions: questions || [], surveyId: latest.id });
    return res.status(409).json({
      error: MESSAGES.REPORT_CONFIG_CONFLICT,
      code: 'REPORT_CONFIG_CONFLICT',
      current: configBody(up, up.config, metaOf(up, true)),
    });
  } catch (error) {
    if (isBadIdError(error)) return notFound(res);
    return next(error);
  }
});

/**
 * GET /surveys/:id/report-config/editor — bundel editor (PLAN §4 #3).
 */
router.get('/:id/report-config/editor', authMiddleware, requireRole(READ), async (req, res, next) => {
  try {
    const bundle = await buildEditorBundle(req.params.id, req.user);
    res.set('Cache-Control', 'private, no-store');
    return res.json(bundle);
  } catch (error) {
    if ((error && error.status === 404) || isBadIdError(error)) return notFound(res);
    return next(error);
  }
});

/**
 * POST /surveys/:id/report-config/resolve — resolusi draf tanpa menyimpan.
 * Body {config: <draf tanpa narratives/narrative_meta>}. Galat normaliser (strict)
 * dikembalikan sebagai DATA (`errors`), bukan 422; resolusi memakai draf versi
 * toleran. Non-editor: body diabaikan (config tersimpan).
 */
router.post('/:id/report-config/resolve', authMiddleware, requireRole(READ), async (req, res, next) => {
  try {
    if (!validId(req.params.id)) return notFound(res);
    const canEdit = roleAllowed(req.user.role, EDIT);
    const row = await Survey.findByPk(req.params.id, { attributes: [...SURVEY_ATTRS] });
    if (!readable(row, canEdit)) return notFound(res);
    const survey = plain(row);
    const now = new Date();
    const questions = await loadQuestions(survey.id);
    const ctx = { questions, surveyId: survey.id, now };
    const saved = upgradeReportConfig(survey.report_config, ctx);
    const savedConfig = effectiveConfig(saved, ctx);

    let config = savedConfig;
    let errors = [];
    let warnings = [];
    const body = isPlainObject(req.body) ? req.body : {};
    if (canEdit && body.config !== undefined) {
      if (!isPlainObject(body.config)) return formatInvalid(res);
      // Narasi tidak memengaruhi sampul/metodologi; yang tersimpan dipakai apa adanya.
      const draft = { ...body.config };
      delete draft.narratives;
      delete draft.narrative_meta;
      if (savedConfig.narratives) draft.narratives = savedConfig.narratives;
      if (savedConfig.narrative_meta) draft.narrative_meta = savedConfig.narrative_meta;
      const strict = normalizeReportConfig(draft, ctx, { strict: true });
      errors = strict.errors;
      warnings = strict.warnings;
      config = errors.length ? normalizeReportConfig(draft, ctx, { strict: false }).config : strict.config;
    }

    // Konteks resolusi (auto-sembunyi, narasi otomatis + hash, kode gelombang saran) dari
    // config TERSIMPAN: cache bundel bila masih untuk revisi ini, selain itu dibangun ulang
    // dari data (bukan nilai kosong) — cache hanya percepatan.
    const { context: rctx, reportData } = await loadResolveContext(survey, { questions, config: savedConfig });
    const stats = await loadStatsCached(survey, { questions, config, reportData });
    const resolved = resolveReportConfig({
      config,
      survey,
      stats,
      questions,
      autoNarratives: rctx.autoNarratives,
      autoHashes: rctx.autoHashes,
      autoHidden: rctx.autoHidden,
      suggestedWaveCode: rctx.suggestedWaveCode,
      now,
    });
    res.set('Cache-Control', 'private, no-store');
    return res.json({ resolved, errors, warnings });
  } catch (error) {
    if (isBadIdError(error)) return notFound(res);
    return next(error);
  }
});

module.exports = router;
