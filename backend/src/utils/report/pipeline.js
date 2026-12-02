/**
 * report/pipeline.js — orkestrasi laporan v2 (PLAN §2, §5 WP4.6):
 *
 *   survei → upgrade/normalisasi konfigurasi (+ draf editor, + override sekali-pakai)
 *   → buildReportData (WP1) → collectReportStats (WP2) → narrateAll → resolveCoverMap
 *   → resolveReportConfig (WP2) → composeMethodologyColumns (WP2) → buildReportModel
 *   → layoutDeck + validateDeckSpec (WP3) [→ renderReport (WP3)]
 *
 * Modul paket lain dimuat MALAS (saat dipanggil) agar app.js tetap bisa dimuat
 * walau paket itu belum ada, dan agar pptxgenjs tidak pernah dimuat di Jest.
 * Tes memakai createPipeline({...}) dengan tiruan.
 */
'use strict';

const crypto = require('crypto');
const { cleanText } = require('./format');
const {
  UUID_RE, REPORT_EDIT_ROLES, MESSAGES, COVER_IMAGE_MAX_BYTES, SLIDE_BLOCKS, REPORT_CONFIG_VERSION, isCoverImageKey, isNarrativeKey,
  slideKey,
} = require('./contracts');
const modelLib = require('./model');

const SURVEY_ATTRIBUTES = Object.freeze([
  'id', 'title', 'type', 'status', 'start_date', 'end_date', 'report_config', 'field_tools_settings', 'region_targets',
]);
/** Sama dengan bundle editor (WP2): auto_fill dipakai statistik desain (paritas gender). */
const QUESTION_ATTRIBUTES = Object.freeze(['id', 'text', 'type', 'order_index', 'options', 'allow_other', 'auto_fill']);
const DATA_INCLUDE = Object.freeze(['trends', 'crosstabs', 'history']);
const EXTRA_NOTES_MAX = 20;

const LOADERS = Object.freeze({
  models: () => require('../../models'),
  data: () => require('./data'),
  config: () => require('./config'),
  layout: () => require('./layout'),
  render: () => require('./render'),
  mediaStorage: () => require('../mediaStorage'),
  roleAllowed: () => require('../../middleware/auth').roleAllowed,
});

const isPlainObject = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const plain = (row) => (row && typeof row.get === 'function' ? row.get({ plain: true }) : row);

function httpError(status, message, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

const notFound = () => httpError(404, MESSAGES.SURVEY_NOT_FOUND, 'SURVEY_NOT_FOUND');

/** Nama berkas unduhan — aturan safeTitle lama: "<safeTitle>_laporan_<YYYY-MM-DD>.pptx". */
function reportFilename(title, now = new Date()) {
  const safeTitle = String(title || 'laporan').replace(/[^a-zA-Z0-9\s-]/g, '').replace(/\s+/g, '_').substring(0, 50);
  return `${safeTitle}_laporan_${now.toISOString().slice(0, 10)}.pptx`;
}

/**
 * Jumlah untuk header X-Report-Warnings: SEMUA Issue berlevel selain 'info' dari
 * setiap lapisan (data, konfigurasi, model, tata letak, render) — sama dengan
 * daftar `warnings` pratinjau. Bukan hanya peringatan tata letak; UI menyebutnya
 * "{k} catatan" secara umum. Info (mis. SERIES_TRUNCATED, I_TARGET) tidak dihitung.
 */
function warningCount(warnings) {
  return (Array.isArray(warnings) ? warnings : []).filter((w) => w && w.level !== 'info').length;
}

const ISSUE_LEVELS = new Set(['error', 'warning', 'info']);

/**
 * Buang Issue kembar (kode + slideKey + path + pesan sama), urutan dipertahankan.
 * Level di luar error|warning|info (mis. 'warn' lama dari lapisan data) → 'warning'.
 */
function dedupeIssues(list) {
  const seen = new Set();
  const out = [];
  for (const w of (Array.isArray(list) ? list : [])) {
    if (!w || typeof w !== 'object' || typeof w.code !== 'string' || !w.code) continue;
    const id = `${w.code}|${w.slideKey || ''}|${w.path || ''}|${w.message || ''}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(ISSUE_LEVELS.has(w.level) ? w : { ...w, level: 'warning' });
  }
  return out;
}

const issuesOf = (x) => (x && Array.isArray(x.warnings) ? x.warnings : []);

/**
 * Lengkapi `slideKey` Issue yang belum punya (PLAN §3.7), hanya bila slide itu
 * ADA di deck: context.question_id (+ breakdown_id) → 'xt:<qid>:<bd>' / 'q:<qid>';
 * path 'cover.…' → 'cover'. Issue lain dibiarkan apa adanya.
 */
function attachSlideKeys(list, deck) {
  const keys = new Set((deck && Array.isArray(deck.slides) ? deck.slides : []).map((s) => s && s.key).filter(Boolean));
  const idOf = (v) => (typeof v === 'string' && v ? v : (Number.isInteger(v) ? String(v) : null));
  return (Array.isArray(list) ? list : []).map((w) => {
    if (!w || typeof w !== 'object' || typeof w.slideKey === 'string') return w;
    const ctx = isPlainObject(w.context) ? w.context : {};
    const qid = idOf(ctx.question_id);
    if (qid) {
      const bd = idOf(ctx.breakdown_id);
      if (bd && keys.has(slideKey.crosstab(qid, bd))) return { ...w, slideKey: slideKey.crosstab(qid, bd) };
      if (keys.has(slideKey.question(qid))) return { ...w, slideKey: slideKey.question(qid) };
    }
    if (typeof w.path === 'string' && /^cover(\.|$)/.test(w.path) && keys.has(slideKey.cover)) return { ...w, slideKey: slideKey.cover };
    return w;
  });
}

/** Issue upgrade/normalisasi konfigurasi yang layak tampil (bukan info). */
const notInfo = (list) => (Array.isArray(list) ? list : []).filter((w) => w && w.level !== 'info');

/**
 * Override sekali-pakai dari body ekspor (kontrak lama, tanpa disimpan):
 *   narratives {key: teks} digabung di atas config.narratives ('' = pakai otomatis);
 *   methodology (string) menggantikan methodology_fields.extra_notes.
 */
function applyOverrides(config, overrides) {
  const out = { ...(isPlainObject(config) ? config : {}) };
  const o = isPlainObject(overrides) ? overrides : {};
  if (isPlainObject(o.narratives)) {
    const narratives = { ...(isPlainObject(out.narratives) ? out.narratives : {}) };
    const meta = { ...(isPlainObject(out.narrative_meta) ? out.narrative_meta : {}) };
    for (const [key, value] of Object.entries(o.narratives)) {
      if (!isNarrativeKey(key) || (typeof value !== 'string' && value !== null)) continue;
      const text = typeof value === 'string' ? cleanText(value) : '';
      if (text) narratives[key] = text;
      else delete narratives[key];
      delete meta[key];
    }
    out.narratives = narratives;
    out.narrative_meta = meta;
  }
  if (typeof o.methodology === 'string') {
    const lines = o.methodology.split('\n').map((l) => cleanText(l, { multiline: false })).filter(Boolean).slice(0, EXTRA_NOTES_MAX);
    const fields = { ...(isPlainObject(out.methodology_fields) ? out.methodology_fields : {}) };
    const entry = { ...(isPlainObject(fields.extra_notes) ? fields.extra_notes : {}) };
    if (lines.length) entry.value = lines;
    else delete entry.value;
    if (Object.keys(entry).length) fields.extra_notes = entry;
    else delete fields.extra_notes;
    out.methodology_fields = fields;
  }
  return out;
}

function blockOn(resolved, block) {
  const slides = resolved && isPlainObject(resolved.slides) ? resolved.slides : {};
  const order = Array.isArray(slides.order) && slides.order.length ? slides.order : SLIDE_BLOCKS;
  const enabled = isPlainObject(slides.enabled) ? slides.enabled : {};
  return order.includes(block) && enabled[block] !== false;
}

/** Kumpulkan stream menjadi Buffer dengan batas ukuran. */
function streamToBuffer(stream, maxBytes) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    stream.on('data', (c) => {
      const buf = Buffer.isBuffer(c) ? c : Buffer.from(c);
      total += buf.length;
      if (maxBytes && total > maxBytes) {
        if (typeof stream.destroy === 'function') stream.destroy();
        reject(new Error('Berkas gambar terlalu besar'));
        return;
      }
      chunks.push(buf);
    });
    stream.on('end', () => resolve(Buffer.concat(chunks)));
    stream.on('error', reject);
  });
}

const genId = () => `g_${crypto.randomBytes(4).toString('hex').slice(0, 6)}`;

/**
 * @param {object} [overrides]  tiruan dependensi untuk tes: models, data, config,
 *   layout, render, mediaStorage, roleAllowed, model, now.
 */
function createPipeline(overrides = {}) {
  const load = (name) => (Object.prototype.hasOwnProperty.call(overrides, name) ? overrides[name] : LOADERS[name]());
  const model = overrides.model || modelLib;
  const clock = typeof overrides.now === 'function' ? overrides.now : () => new Date();

  /**
   * Konfigurasi efektif (v2 ternormalisasi, toleran). Sumber: draf editor bila
   * pengguna editor mengirimnya, selain itu konfigurasi tersimpan. v1 di-upgrade;
   * versi masa depan (> 2) dinormalisasi toleran agar tetap bisa ditayangkan.
   * Draf editor selalu berbentuk v2: tanpa `version` pun ia dinormalisasi
   * sebagai v2 (bukan di-upgrade dari v1, yang akan membuang kunci v2).
   * `issues`: peringatan upgrade/normalisasi (mis. COVER_IMAGE_KEY → peta otomatis)
   * agar fallback toleran tidak terjadi diam-diam (PLAN §3.1); level info dibuang.
   * @returns {{config: object, issues: Issue[]}}
   */
  function effectiveConfig(cfgMod, survey, ctx, draftConfig, editor) {
    const useDraft = editor && isPlainObject(draftConfig);
    let raw = useDraft ? draftConfig : survey.report_config;
    if (useDraft && raw.version === undefined) raw = { ...raw, version: REPORT_CONFIG_VERSION };
    const up = cfgMod.upgradeReportConfig(isPlainObject(raw) ? raw : {}, ctx);
    let config = up && isPlainObject(up.config) ? up.config : cfgMod.emptyConfig();
    const issues = notInfo(up && up.warnings);
    if (up && up.future) {
      const n = cfgMod.normalizeReportConfig(config, ctx, { strict: false });
      config = n && isPlainObject(n.config) ? n.config : cfgMod.emptyConfig();
      issues.push(...notInfo(n && n.warnings));
    }
    return { config, issues };
  }

  /**
   * @param {string} surveyId
   * @param {{ user?: {id, role, email}, draftConfig?: object, questionIds?: string[],
   *           overrides?: { narratives?: object, methodology?: string } }} [opts]
   * @returns {Promise<{ deck, resolved, warnings, survey, model, generated_ms }>}
   */
  async function buildDeckForSurvey(surveyId, opts = {}) {
    const started = Date.now();
    const { user, draftConfig, questionIds, overrides: bodyOverrides } = opts || {};
    const { Survey, Question } = load('models');
    if (!UUID_RE.test(String(surveyId || ''))) throw notFound();

    const row = await Survey.findByPk(surveyId, { attributes: SURVEY_ATTRIBUTES.slice() });
    if (!row) throw notFound();
    const survey = plain(row);
    const editor = !!(user && load('roleAllowed')(user.role, REPORT_EDIT_ROLES));
    if (survey.status === 'draft' && !editor) throw notFound();

    const qRows = await Question.findAll({
      where: { survey_id: survey.id },
      attributes: QUESTION_ATTRIBUTES.slice(),
      order: [['order_index', 'ASC']],
    });
    const questions = (qRows || []).map(plain);
    const now = clock();
    const ctx = { surveyId: survey.id, questions, now, genId };

    const cfgMod = load('config');
    const eff = effectiveConfig(cfgMod, survey, ctx, draftConfig, editor);
    const config = applyOverrides(eff.config, bodyOverrides);

    const ids = Array.isArray(questionIds) ? questionIds.filter((x) => typeof x === 'string' && x) : [];
    const reportData = await load('data').buildReportData(survey.id, {
      config,
      include: DATA_INCLUDE.slice(),
      questionIds: ids.length ? ids : undefined,
    });
    const stats = await cfgMod.collectReportStats(survey, { reportData, questions, config });
    const narratives = model.narrateAll(reportData, config);
    const coverMap = model.resolveCoverMap({ map: isPlainObject(config.cover) ? config.cover.map : undefined, survey });

    const qById = new Map(questions.map((q) => [String(q.id), q]));
    const autoHidden = {};
    for (const mw of (Array.isArray(reportData.trends) ? reportData.trends : [])) {
      if (!mw) continue;
      autoHidden[mw.question_id] = model.autoHidden(qById.get(String(mw.question_id)) || { type: mw.type }, mw);
    }
    const resolved = cfgMod.resolveReportConfig({
      config,
      survey,
      stats,
      questions,
      autoNarratives: narratives.texts,
      autoHashes: narratives.hashes,
      autoHidden,
      suggestedWaveCode: reportData.current_wave && reportData.current_wave.code != null ? reportData.current_wave.code : null,
      now,
    });

    const coverOn = blockOn(resolved, 'cover');
    const methodology = blockOn(resolved, 'methodology')
      ? cfgMod.composeMethodologyColumns({
        mode: resolved.mode && resolved.mode.value,
        resolved,
        reportData,
        stats,
        demographics: resolved.outline && Array.isArray(resolved.outline.profile) ? resolved.outline.profile : [],
        mapCredit: coverOn && coverMap.kind === 'geo',
      })
      : null;

    const { model: reportModel, warnings: modelWarnings } = model.buildReportModel({
      survey, config, resolved, reportData, stats, methodology, coverMap, narratives, questions,
    });

    const layoutMod = load('layout');
    const laid = layoutMod.layoutDeck(reportModel) || {};
    const deck = laid.deck;
    const errs = deck ? layoutMod.validateDeckSpec(deck) : ['layoutDeck returned no deck'];
    if (Array.isArray(errs) && errs.length) {
      console.error('[report] validateDeckSpec gagal', { surveyId: survey.id, errors: errs.slice(0, 20) });
      const err = httpError(500, MESSAGES.REPORT_BUILD_FAILED, 'REPORT_BUILD_FAILED');
      err.details = errs;
      throw err;
    }
    // Satu daftar untuk pratinjau & header ekspor: data → konfigurasi → model → tata letak.
    // Issue tanpa slideKey yang menunjuk slide yang ada (q:/xt:/cover) diberi slideKey.
    const warnings = dedupeIssues(attachSlideKeys([
      ...issuesOf(reportData),
      ...eff.issues,
      ...issuesOf(resolved),
      ...(modelWarnings || []),
      ...issuesOf(laid),
      ...issuesOf(deck),
    ], deck));
    deck.warnings = warnings;
    return { deck, resolved, warnings, survey, model: reportModel, generated_ms: Date.now() - started };
  }

  /**
   * Bangun deck lalu render PPTX.
   * @returns {Promise<{ buffer: Buffer, warnings: Issue[], filename: string }>}
   */
  async function renderSurveyReport(surveyId, opts = {}) {
    const built = await buildDeckForSurvey(surveyId, opts);
    const media = load('mediaStorage');
    const loadUpload = async (key) => {
      if (!isCoverImageKey(key, String(built.survey.id))) throw new Error('Kunci gambar sampul tidak valid');
      const { stream } = await media.getStream(key);
      return streamToBuffer(stream, COVER_IMAGE_MAX_BYTES);
    };
    let out;
    try {
      out = await load('render').renderReport(built.deck, { loadUpload });
      if (!out || !Buffer.isBuffer(out.buffer)) throw new Error('renderReport tidak mengembalikan buffer');
    } catch (e) {
      // Galat render (pptxgenjs/pasca-proses) → 500 "Gagal menyusun laporan", bukan galat mentah.
      console.error('[report] render PPTX gagal', { surveyId: built.survey.id, code: e && e.code, error: e && e.message });
      const err = httpError(500, MESSAGES.REPORT_BUILD_FAILED, 'REPORT_BUILD_FAILED');
      err.cause = e;
      if (e && Array.isArray(e.details)) err.details = e.details;
      throw err;
    }
    const warnings = dedupeIssues([...built.warnings, ...(Array.isArray(out.warnings) ? out.warnings : [])]);
    return { buffer: out.buffer, warnings, filename: reportFilename(built.survey.title, clock()) };
  }

  return { buildDeckForSurvey, renderSurveyReport };
}

const defaultPipeline = createPipeline();

module.exports = {
  buildDeckForSurvey: (surveyId, opts) => defaultPipeline.buildDeckForSurvey(surveyId, opts),
  renderSurveyReport: (surveyId, opts) => defaultPipeline.renderSurveyReport(surveyId, opts),
  createPipeline,
  applyOverrides,
  reportFilename,
  warningCount,
  dedupeIssues,
  attachSlideKeys,
  streamToBuffer,
  SURVEY_ATTRIBUTES,
  QUESTION_ATTRIBUTES,
  DATA_INCLUDE,
};
