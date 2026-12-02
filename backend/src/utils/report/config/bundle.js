/**
 * report/config/bundle.js — bundel editor laporan (PLAN §4 #3):
 * GET /surveys/:id/report-config/editor memuat semuanya sekali.
 *
 * Alur: survei → pertanyaan → upgrade config → buildReportData (WP1, trends +
 * history) → ReportStats → narasi & auto-sembunyi & peta sampul (WP4) →
 * resolveReportConfig → konteks gelombang tertaut (WP1).
 *
 * Memakai DB; model & paket lain dimuat saat fungsi dipanggil.
 */
'use strict';

const {
  REPORT_EDIT_ROLES, MESSAGES, UUID_RE, issue, fillMessage,
} = require('../contracts');
const { joinId } = require('../format');
const {
  upgradeReportConfig, normalizeReportConfig, toStored, autoQuestionTitle,
} = require('./reportConfig');
const { resolveReportConfig } = require('./methodology');
const { collectReportStats, statsCacheKey, STATS_TTL_SECONDS } = require('./stats');
const {
  serializeFieldSpecs, chartOptionsFor, sortOptionsFor, isAggregatableType,
} = require('./fieldSpecs');

const SURVEY_ATTRS = Object.freeze([
  'id', 'title', 'type', 'status', 'start_date', 'end_date', 'report_config', 'field_tools_settings', 'region_targets',
]);
const QUESTION_ATTRS = Object.freeze(['id', 'text', 'type', 'order_index', 'options', 'allow_other', 'auto_fill']);
const COVER_SVG = Object.freeze({ w: 630, h: 255.6 });
const READ_ONLY_REASON = 'Konfigurasi dibuat oleh versi aplikasi yang lebih baru.';
const resolveCtxKey = (surveyId) => `rpt:resolvectx:${surveyId}`;

const DEMOGRAPHIC_RE = /\b(jenis kelamin|gender|usia|umur|pendidikan|agama|pekerjaan|penghasilan|pendapatan|pengeluaran|suku|etnis|status (perkawinan|pernikahan)|domisili|tempat tinggal|provinsi|kabupaten|kota)\b/i;

function models() {
  return require('../../../models');
}
function dataLayer() {
  return require('../data');
}
function modelLayer() {
  return require('../model');
}

/** Peran editor (admin/supervisor + pewarisan); auth.js dimuat malas (butuh JWT_SECRET & Redis). */
function canEditRole(role) {
  const { roleAllowed } = require('../../../middleware/auth');
  return roleAllowed(role, REPORT_EDIT_ROLES);
}

const plain = (x) => (x && typeof x.get === 'function' ? x.get({ plain: true }) : x);

function httpError(status, message) {
  const err = new Error(message);
  err.status = status;
  return err;
}

/** Semua pertanyaan survei (plain), urut order_index. */
async function loadQuestions(surveyId) {
  const { Question } = models();
  const rows = await Question.findAll({
    where: { survey_id: surveyId },
    attributes: [...QUESTION_ATTRS],
    order: [['order_index', 'ASC']],
  });
  return (Array.isArray(rows) ? rows : []).map(plain);
}

/** _meta untuk GET/bundle (methodology §4.1). */
function metaOf(up, canEdit, extra = {}) {
  const meta = {
    stored_version: up.stored_version,
    upgraded: !!up.upgraded,
    can_edit: !up.future && !!canEdit,
    legacy_keys: up.legacy_keys || [],
    warnings: up.warnings || [],
  };
  if (up.future) meta.read_only_reason = READ_ONLY_REASON;
  return { ...meta, ...extra };
}

/** Config efektif untuk resolusi: versi masa depan dibaca toleran (tak pernah crash). */
function effectiveConfig(up, ctx) {
  return up.future ? normalizeReportConfig(up.config, ctx, { strict: false }).config : up.config;
}

function suggestDemographic(q) {
  if (!q) return false;
  if (q.type === 'indonesia_region') return true;
  if (q.auto_fill && q.auto_fill.source === 'questionnaire_number_parity') return true;
  return DEMOGRAPHIC_RE.test(String(q.text || ''));
}

function currentSeries(trend) {
  const s = trend && Array.isArray(trend.series) ? trend.series : [];
  return s.find((x) => x && x.is_current) || s[s.length - 1] || null;
}

function questionSummary(q, trend) {
  if (!trend) return { n: 0, distribution: q.type === 'matrix' ? null : [], matched_waves: 0 };
  if (q.type === 'matrix') {
    const row = Array.isArray(trend.rows) ? trend.rows[0] : null;
    const cur = currentSeries(row);
    return { n: cur && Number.isInteger(cur.n) ? cur.n : 0, distribution: null, matched_waves: 0 };
  }
  const cur = currentSeries(trend);
  const cats = Array.isArray(trend.categories) ? trend.categories : [];
  const distribution = cur ? cats.map((c, i) => ({
    key: c.key,
    label: c.label,
    count: Array.isArray(cur.counts) && Number.isFinite(cur.counts[i]) ? cur.counts[i] : 0,
    pct: Array.isArray(cur.values) && Number.isFinite(cur.values[i]) ? cur.values[i] : null,
    tag: c.tag === undefined ? null : c.tag,
  })) : [];
  const series = Array.isArray(trend.series) ? trend.series : [];
  return {
    n: cur && Number.isInteger(cur.n) ? cur.n : 0,
    distribution,
    matched_waves: series.filter((s) => s && !s.is_current).length,
  };
}

/** Peta sampul untuk config tersimpan: {kind:'geo', level, label, codes, unknown, viewBox, path} | image | none. */
function coverMapFor(model, config, survey, warnings) {
  const map = (config.cover && config.cover.map) || { mode: 'auto', codes: [], image: null };
  const mapFailed = () => issue('MAP_FAILED', 'warning', MESSAGES.MAP_FAILED, { path: 'cover.map', slideKey: 'cover' });
  let resolved;
  try {
    resolved = model.resolveCoverMap({ map, survey });
  } catch {
    warnings.push(mapFailed());
    return { kind: 'none' };
  }
  const unknown = resolved && Array.isArray(resolved.unknown) ? resolved.unknown : [];
  if (resolved && Array.isArray(resolved.warnings)) {
    // WP4 sudah menyertakan Issue peta (MAP_SCOPE_UNKNOWN, MAP_FAILED, COVER_IMAGE_MISSING).
    warnings.push(...resolved.warnings);
  } else if (unknown.length) {
    warnings.push(issue('MAP_SCOPE_UNKNOWN', 'warning', fillMessage(MESSAGES.MAP_SCOPE_UNKNOWN, {
      names: joinId(unknown), label: resolved.label,
    }), { path: 'cover.map', slideKey: 'cover', context: { names: unknown, label: resolved.label } }));
  }
  if (!resolved || resolved.kind === 'none') return { kind: 'none' };
  if (resolved.kind === 'image') return { kind: 'image', key: resolved.key, w: resolved.w, h: resolved.h };
  if (resolved.kind !== 'geo') return { kind: 'none' };
  let preview = null;
  try {
    preview = model.coverMapPreview(resolved, COVER_SVG);
  } catch {
    preview = null;
  }
  if (!preview || !preview.path) {
    warnings.push(mapFailed());
    return { kind: 'none' };
  }
  return {
    kind: 'geo', level: resolved.level, label: resolved.label, codes: (resolved.codes || []).slice(), unknown: unknown.slice(),
    viewBox: preview.viewBox, path: preview.path,
  };
}

async function cacheResolveContext(surveyId, stats, ctx) {
  const { cacheSet } = require('../../cache');
  if (stats) await cacheSet(statsCacheKey(surveyId), stats, STATS_TTL_SECONDS);
  await cacheSet(resolveCtxKey(surveyId), ctx, STATS_TTL_SECONDS);
}

/** Revisi config (sidik konteks resolusi): konteks dari revisi lain dianggap basi. */
function configRev(config) {
  return config && Number.isInteger(config.rev) ? config.rev : 0;
}

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** Konteks resolusi yang sah untuk revisi `rev` (dari cache atau bundel). */
function isResolveContext(x, rev) {
  return isObj(x) && x.rev === rev && isObj(x.autoHidden) && isObj(x.autoNarratives) && isObj(x.autoHashes)
    && (x.suggestedWaveCode === null || typeof x.suggestedWaveCode === 'string');
}

/**
 * Konteks resolusi dari ReportData (trends + history) + config — dipakai bundel
 * DAN /resolve agar nilai otomatis (auto-sembunyi, narasi + hash, kode
 * gelombang saran) identik (G7).
 * @returns {{rev, autoHidden, autoNarratives, autoHashes, suggestedWaveCode}}
 */
function resolveContextFrom(reportData, questions, config) {
  const model = modelLayer();
  const qById = new Map((Array.isArray(questions) ? questions : []).map((q) => [q.id, q]));
  const trends = reportData && Array.isArray(reportData.trends) ? reportData.trends : [];
  const narr = model.narrateAll(reportData, config) || {};
  const autoHidden = {};
  for (const t of trends) {
    const q = qById.get(t.question_id);
    if (q) autoHidden[t.question_id] = !!model.autoHidden(q, t);
  }
  const cw = reportData && reportData.current_wave;
  return {
    rev: configRev(config),
    autoHidden,
    autoNarratives: narr.texts || {},
    autoHashes: narr.hashes || {},
    suggestedWaveCode: cw && typeof cw.code === 'string' && cw.code ? cw.code : null,
  };
}

/** Pembangunan konteks yang sedang berjalan, per survei + revisi (cegah hitung ganda serentak). */
const inflightContexts = new Map();

/**
 * Konteks resolusi untuk POST /resolve. Cache Redis hanya PERCEPATAN: bila
 * kosong (TTL habis, dihapus PUT, Redis mati) atau dari revisi lain, konteks
 * dibangun ulang dari data (buildReportData trends + history, seperti bundel)
 * lalu disimpan lagi — tidak pernah jatuh ke nilai kosong.
 * @param {object} survey   baris survei (plain)
 * @param {{questions: Array, config: object}} opts  config TERSIMPAN (efektif)
 * @returns {Promise<{context: object, reportData: object|null, rebuilt: boolean}>}
 */
async function loadResolveContext(survey, { questions, config }) {
  const surveyId = String(survey.id);
  const rev = configRev(config);
  const { cacheGet } = require('../../cache');
  const cached = await cacheGet(resolveCtxKey(surveyId));
  if (isResolveContext(cached, rev)) return { context: cached, reportData: null, rebuilt: false };

  const key = `${surveyId}:${rev}`;
  if (!inflightContexts.has(key)) {
    const job = (async () => {
      const reportData = await dataLayer().buildReportData(surveyId, { config, include: ['trends', 'history'] });
      const context = resolveContextFrom(reportData, questions, config);
      await cacheResolveContext(surveyId, null, context);
      return { context, reportData, rebuilt: true };
    })().finally(() => inflightContexts.delete(key));
    inflightContexts.set(key, job);
  }
  return inflightContexts.get(key);
}

/** Nama pengguna untuk `updated_by` (tanpa email); gagal-aman → null. */
async function userNameOf(id) {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null;
  try {
    const { User } = models();
    if (!User || typeof User.findByPk !== 'function') return null;
    const row = await User.findByPk(id, { attributes: ['id', 'name'] });
    const name = row && (typeof row.get === 'function' ? row.get('name') : row.name);
    return typeof name === 'string' && name.trim() ? name.trim() : null;
  } catch {
    return null;
  }
}

/**
 * Config untuk dikirim ke klien: peran hanya-baca (viewer / partner_lokal) tidak
 * menerima email staf di `updated_by` — hanya id + nama.
 */
async function forReader(config, canEdit) {
  if (canEdit || !isObj(config) || !isObj(config.updated_by)) return config;
  const by = config.updated_by;
  const id = typeof by.id === 'string' ? by.id : null;
  return { ...config, updated_by: { id, name: await userNameOf(id) } };
}

/**
 * Bundel editor (PLAN §4 #3).
 * @param {string} surveyId
 * @param {{id, role, email}} user
 * @param {{now?: Date}} [opts]
 * @throws {Error & {status: 404}} id bukan UUID, survei tidak ada, atau draf diminta non-editor
 */
async function buildEditorBundle(surveyId, user, { now = new Date() } = {}) {
  if (!UUID_RE.test(String(surveyId || ''))) throw httpError(404, MESSAGES.SURVEY_NOT_FOUND);
  const { Survey } = models();
  const row = await Survey.findByPk(surveyId, { attributes: [...SURVEY_ATTRS] });
  if (!row) throw httpError(404, MESSAGES.SURVEY_NOT_FOUND);
  const survey = plain(row);
  const canEdit = canEditRole(user && user.role);
  if (!canEdit && survey.status === 'draft') throw httpError(404, MESSAGES.SURVEY_NOT_FOUND);

  const questions = await loadQuestions(surveyId);
  const ctx = { questions, surveyId, now };
  const up = upgradeReportConfig(survey.report_config, ctx);
  const config = effectiveConfig(up, ctx);

  const data = dataLayer();
  const model = modelLayer();
  const reportData = await data.buildReportData(surveyId, { config, include: ['trends', 'history'] });
  const stats = await collectReportStats(survey, { reportData, questions, config });

  const trends = Array.isArray(reportData.trends) ? reportData.trends : [];
  const trendById = new Map(trends.map((t) => [t.question_id, t]));
  const rctx = resolveContextFrom(reportData, questions, config);
  const {
    autoNarratives, autoHashes, autoHidden, suggestedWaveCode,
  } = rctx;

  const warnings = [...(Array.isArray(reportData.warnings) ? reportData.warnings : [])];
  const coverMap = coverMapFor(model, config, survey, warnings);
  const resolved = resolveReportConfig({
    config, survey, stats, questions, autoNarratives, autoHashes, autoHidden, suggestedWaveCode, now,
  });
  warnings.push(...resolved.warnings);

  const items = config.waves && Array.isArray(config.waves.items) ? config.waves.items : [];
  const wavesContext = items.length ? await data.describeLinkedWaves(items, surveyId) : [];

  await cacheResolveContext(surveyId, stats, rctx);

  const groupOf = new Map();
  for (const g of resolved.outline.groups) for (const id of g.question_ids) groupOf.set(id, g);
  const bundleQuestions = questions
    .filter((q) => isAggregatableType(q.type))
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    .map((q) => {
      const rq = resolved.questions[q.id];
      const role = rq ? rq.role : 'result';
      return {
        id: q.id,
        order_index: q.order_index,
        text: q.text,
        type: q.type,
        options: q.options === undefined ? null : q.options,
        ...questionSummary(q, trendById.get(q.id)),
        chart_options: chartOptionsFor(q.type),
        sort_options: sortOptionsFor(q.type),
        suggest_demographic: suggestDemographic(q),
        auto: {
          title: autoQuestionTitle(role, groupOf.get(q.id)),
          narrative: typeof autoNarratives[q.id] === 'string' ? autoNarratives[q.id] : null,
          narrative_hash: typeof autoHashes[q.id] === 'string' ? autoHashes[q.id] : null,
          hidden: !!autoHidden[q.id],
        },
      };
    });

  return {
    survey: {
      id: survey.id, title: survey.title, status: survey.status, type: survey.type,
      start_date: survey.start_date === undefined ? null : survey.start_date,
      end_date: survey.end_date === undefined ? null : survey.end_date,
    },
    permissions: { can_edit: !up.future && canEdit },
    config: await forReader(up.future ? up.config : toStored(up.config), canEdit),
    _meta: metaOf(up, canEdit),
    field_specs: serializeFieldSpecs(),
    stats,
    resolved,
    questions: bundleQuestions,
    current_wave: reportData.current_wave || { code: suggestedWaveCode, code_suggested: true },
    waves_context: Array.isArray(wavesContext) ? wavesContext : [],
    cover_map: coverMap,
    warnings,
  };
}

module.exports = {
  SURVEY_ATTRS,
  QUESTION_ATTRS,
  READ_ONLY_REASON,
  resolveCtxKey,
  loadQuestions,
  metaOf,
  effectiveConfig,
  suggestDemographic,
  canEditRole,
  buildEditorBundle,
  configRev,
  isResolveContext,
  resolveContextFrom,
  loadResolveContext,
  forReader,
};
