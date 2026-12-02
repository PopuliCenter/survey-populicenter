/**
 * report/config/reportConfig.js — model `report_config` v2 (PLAN §3.1):
 * upgrade v1→v2, normaliser (strict/tolerant), patch PUT (kelas gabung),
 * cermin legacy, ringkasan audit, outline, blok slide, dan carry-over clone.
 *
 * Murni: tanpa DB. Bagian data (`waves`, `question_map`, `crosstabs`) didelegasikan
 * ke WP1 `report/data` (normalizeDataSection) yang dimuat malas agar modul ini
 * tetap bisa di-require walau lapisan data belum terpasang.
 */
'use strict';

const crypto = require('crypto');
const {
  cleanText, flattenMarkup, toUpperId, fmtCount,
} = require('../format');
const {
  SURVEY_MODES, MIDDLE_BLOCKS, SLIDE_BLOCKS, ENTRY_MERGE_KEYS, REPLACE_KEYS, SERVER_KEYS,
  REPORT_CONFIG_VERSION, MAX_CONFIG_BYTES, CHART_CHOICES, SORT_CHOICES, COVER_MAP_MODES,
  COVER_MAP_MAX_CODES, COVER_IMAGE_MIMES, COVER_IMAGE_MAX_BYTES, NARRATIVE_HASH_RE, UUID_RE,
  isSafeKey, isNarrativeKey, parseNarrativeKey, isCoverImageKey, issue, fillMessage, MESSAGES,
} = require('../contracts');
const {
  specFor, groupPath, autoKindFor, validateFieldValue, isAggregatableType,
  CHARTS_BY_TYPE, SORTS_BY_TYPE, TYPE_LABELS, CHART_LABELS, SORT_LABELS,
} = require('./fieldSpecs');
const { DEFAULT_TEXTS, CONFIG_MESSAGES } = require('./defaultTexts');
const reportGeo = require('../../reportGeo');

/** Lapisan data WP1 (dimuat saat dibutuhkan). */
function dataLayer() {
  return require('../data');
}

const DATA_KEYS = Object.freeze(['waves', 'question_map', 'crosstabs']);
const TOP_ORDER = Object.freeze([
  'version', 'rev', 'updated_at', 'updated_by', 'mode', 'cover', 'confidential', 'methodology_fields',
  'demographics', 'section_groups', 'questions', 'narratives', 'narrative_meta', 'slides',
  'waves', 'question_map', 'crosstabs',
]);
const CONTENT_KEYS = Object.freeze(TOP_ORDER.filter((k) => !SERVER_KEYS.includes(k)));
const QUESTION_SETTING_KEYS = Object.freeze(['title', 'question_text', 'hidden', 'chart', 'sort', 'trend', 'brackets']);
const GROUP_ID_RE = /^g_[a-z0-9]{4,16}$/;
const MAX_GROUPS = 30;
const MAX_DEMOGRAPHICS = 30;
const MAX_V1_NOTES = 20;
const MAX_WAVE_ITEMS = 24;
const MAX_QUESTION_MAP_KEYS = 500;
const NARRATIVE_MAX = 2000;
/** Isian metodologi yang ikut tersalin saat clone (sisanya bergantung data). */
const CLONE_METHOD_KEYS = Object.freeze([
  'title', 'design_notes', 'population_sources', 'population', 'sampling_method', 'confidence_level',
  'coverage', 'interview_method', 'quality_control', 'weighting_note', 'extra_notes',
  'wave_history', 'sample_profile', 'province_table',
]);
const CLONE_COVER_KEYS = Object.freeze(['mode_label', 'title_lines', 'client']);

// ── Utilitas ─────────────────────────────────────────────────────────────────

function isPlainObject(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return false;
  const p = Object.getPrototypeOf(x);
  return p === Object.prototype || p === null;
}

const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function clone(x) {
  return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
}

/** Perbandingan struktural JSON (urutan kunci objek diabaikan). */
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  const ka = Object.keys(a).filter((k) => a[k] !== undefined);
  const kb = Object.keys(b).filter((k) => b[k] !== undefined);
  return ka.length === kb.length && ka.every((k) => hasOwn(b, k) && deepEqual(a[k], b[k]));
}

/** Kembalikan objek dengan kunci tingkat atas dalam urutan kanonik. */
function orderTop(cfg) {
  const out = {};
  for (const k of TOP_ORDER) if (cfg[k] !== undefined) out[k] = cfg[k];
  for (const k of Object.keys(cfg)) if (!hasOwn(out, k) && cfg[k] !== undefined) out[k] = cfg[k];
  return out;
}

function message(code, params) {
  const tpl = CONFIG_MESSAGES[code] || MESSAGES[code] || code;
  return fillMessage(tpl, params);
}

function shortHash(s, len = 10) {
  return crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, len);
}

function randomId(prefix) {
  const alphabet = 'abcdefghijklmnopqrstuvwxyz0123456789';
  const bytes = crypto.randomBytes(8);
  let s = '';
  for (const b of bytes) s += alphabet[b % alphabet.length];
  return `${prefix}_${s}`;
}

/** Id bagian baru: 'g_' + 8 karakter [a-z0-9]. */
function genGroupId() {
  return randomId('g');
}

/** Id gelombang baru: 'w_' + 8 karakter. */
function genWaveId() {
  return randomId('w');
}

function emptyConfig() {
  return { version: REPORT_CONFIG_VERSION, rev: 0 };
}

/** Pelapor issue: strict → error, tolerant → warning (kode sama). */
function makeReporter(strict) {
  const errors = [];
  const warnings = [];
  return {
    errors,
    warnings,
    bad(code, path, params, context) {
      const it = issue(code, strict ? 'error' : 'warning', message(code, params), { path, context });
      (strict ? errors : warnings).push(it);
    },
    warn(code, path, params, level = 'warning') {
      warnings.push(issue(code, level, message(code, params), { path }));
    },
    pushIssue(it) {
      if (it.level === 'error' && strict) errors.push(it);
      else warnings.push(it.level === 'error' ? { ...it, level: 'warning' } : it);
    },
  };
}

function questionIndex(questions) {
  const list = Array.isArray(questions) ? questions.filter((q) => q && typeof q.id === 'string') : [];
  const typeOf = new Map(list.map((q) => [q.id, q.type]));
  return {
    list,
    known: list.length > 0,
    typeOf,
    isAggregatable: (id) => isAggregatableType(typeOf.get(id)),
  };
}

/** Urutan blok tengah: entri dikenal & unik dipertahankan, yang hilang ditambahkan dalam urutan bawaan. */
/** Nilai bawaan bagian data (data §1) — tidak disimpan. */
const DATA_DEFAULTS = Object.freeze({
  waves: Object.freeze({ current_code: null, chart_max: 7, line_max: 12, history_max: 12, items: Object.freeze([]) }),
  question_map: Object.freeze({}),
  crosstabs: Object.freeze({ low_n_threshold: 30, min_n_display: 0, mark_low_n: true, breakdowns: Object.freeze([]), targets: Object.freeze([]) }),
});

function isDefaultDataValue(key, value) {
  return hasOwn(DATA_DEFAULTS, key) && deepEqual(value, DATA_DEFAULTS[key]);
}

function normalizeOrder(order) {
  const out = [];
  for (const b of Array.isArray(order) ? order : []) {
    if (MIDDLE_BLOCKS.includes(b) && !out.includes(b)) out.push(b);
  }
  for (const b of MIDDLE_BLOCKS) if (!out.includes(b)) out.push(b);
  return out;
}

// ── Entry (cover / methodology_fields) ───────────────────────────────────────

/** "" disimpan hanya bila bermakna beda dari otomatis (mis. label mode kosong = tanpa label). */
function storesEmpty(spec) {
  return spec.allowEmpty && (spec.kind === 'text' || spec.kind === 'textarea')
    && autoKindFor(spec, 'tatap_muka') !== 'none' && autoKindFor(spec, 'online') !== 'none';
}

function normalizeEntry(spec, raw, path, rep, { strict, mode, now }) {
  if (raw === null || raw === undefined) return undefined;
  if (!isPlainObject(raw)) {
    rep.bad('ENTRY_INVALID', path);
    return undefined;
  }
  const entry = {};
  if (raw.value !== undefined && raw.value !== null) {
    const r = validateFieldValue(spec, raw.value, { path: `${path}.value`, mode, now });
    if (r.error) {
      rep.pushIssue(strict ? r.error : { ...r.error, level: 'warning' });
    } else if (r.empty) {
      if (storesEmpty(spec)) entry.value = '';
    } else {
      entry.value = r.value;
    }
  }
  if (raw.hidden === true && spec.hideable) entry.hidden = true;
  return Object.keys(entry).length ? entry : undefined;
}

// ── Peta sampul (CoverMapConfig) ─────────────────────────────────────────────

const LOOSE_COVER_KEY_RE = /^uploads\/report-covers\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(png|jpg)$/;

function validCoverImage(img, surveyId) {
  if (!isPlainObject(img)) return null;
  const key = typeof img.key === 'string' ? img.key : '';
  const keyOk = surveyId ? isCoverImageKey(key, surveyId) : LOOSE_COVER_KEY_RE.test(key);
  if (!keyOk) return null;
  if (!COVER_IMAGE_MIMES.includes(img.mime)) return null;
  const ext = key.slice(key.lastIndexOf('.') + 1);
  if ((img.mime === 'image/png') !== (ext === 'png')) return null;
  const posInt = (n, max) => Number.isInteger(n) && n > 0 && n <= max;
  if (!posInt(img.w, 20000) || !posInt(img.h, 20000) || !posInt(img.bytes, COVER_IMAGE_MAX_BYTES)) return null;
  return { key, mime: img.mime, w: img.w, h: img.h, bytes: img.bytes };
}

/**
 * Normalisasi cover.map (PLAN §3.1). Nama wilayah dikonversi ke kode BPS.
 * Hasil `undefined` berarti otomatis (default tidak disimpan).
 */
function normalizeCoverMap(raw, { surveyId }, rep) {
  if (raw === null || raw === undefined) return undefined;
  const base = 'cover.map';
  if (!isPlainObject(raw)) {
    rep.bad('COVER_MAP_MODE', `${base}.mode`);
    return undefined;
  }
  const mode = raw.mode === undefined || raw.mode === null ? 'auto' : raw.mode;
  if (!COVER_MAP_MODES.includes(mode)) {
    rep.bad('COVER_MAP_MODE', `${base}.mode`);
    return undefined;
  }
  if (mode === 'auto') return undefined;
  if (mode === 'provinsi' || mode === 'kabkota') {
    const list = Array.isArray(raw.codes) ? raw.codes.filter((c) => (typeof c === 'string' && c.trim()) || Number.isInteger(c)) : [];
    if (list.length < 1 || list.length > COVER_MAP_MAX_CODES) {
      rep.bad('COVER_MAP_CODES', `${base}.codes`);
      return undefined;
    }
    const finder = mode === 'kabkota' ? reportGeo.findRegencyCode : reportGeo.findProvinceCode;
    const codes = [];
    for (const c of list) {
      const s = String(c).trim();
      const code = finder(s);
      if (!code) {
        rep.bad('COVER_MAP_CODE_UNKNOWN', `${base}.codes`, { c: s });
        return undefined;
      }
      if (!codes.includes(code)) codes.push(code);
    }
    return { mode, codes, image: null };
  }
  if (mode === 'custom') {
    if (raw.image === null || raw.image === undefined) {
      rep.bad('COVER_IMAGE_REQUIRED', `${base}.image`);
      return undefined;
    }
    const image = validCoverImage(raw.image, surveyId);
    if (!image) {
      rep.bad('COVER_IMAGE_KEY', `${base}.image`);
      return undefined;
    }
    return { mode, codes: [], image };
  }
  return { mode, codes: [], image: null }; // nasional | none
}

// ── Normaliser ───────────────────────────────────────────────────────────────

function normalizeEntryGroup(group, input, rep, opts) {
  const pathBase = groupPath(group);
  if (input === null || input === undefined) return undefined;
  if (!isPlainObject(input)) {
    rep.bad('ENTRY_MAP_INVALID', pathBase);
    return undefined;
  }
  const out = {};
  for (const [k, raw] of Object.entries(input)) {
    if (group === 'cover' && k === 'map') {
      const m = normalizeCoverMap(raw, opts, rep);
      if (m) out.map = m;
      continue;
    }
    const spec = specFor(group, k);
    if (!spec || !isSafeKey(k)) {
      rep.warn('UNKNOWN_FIELD', `${pathBase}.${k}`, { key: k });
      continue;
    }
    const e = normalizeEntry(spec, raw, `${pathBase}.${k}`, rep, opts);
    if (e) out[k] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeConfidential(input, rep) {
  if (input === null || input === undefined) return undefined;
  if (!isPlainObject(input)) {
    rep.bad('ENTRY_INVALID', 'confidential');
    return undefined;
  }
  const out = {};
  if (input.enabled === false) out.enabled = false;
  if (typeof input.text === 'string') {
    const t = cleanText(input.text, { multiline: false });
    if (t.length > 60) rep.bad('CONFIDENTIAL_TOO_LONG', 'confidential.text', { len: t.length });
    else if (t && t !== DEFAULT_TEXTS.confidential) out.text = t;
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeDemographics(input, rep, qi, strict) {
  if (input === null || input === undefined) return undefined;
  if (!Array.isArray(input)) {
    rep.bad('ENTRY_INVALID', 'demographics');
    return undefined;
  }
  const out = [];
  for (const id of input) {
    if (!isSafeKey(id)) {
      rep.bad('UNSAFE_KEY', 'demographics');
      continue;
    }
    if (out.includes(id)) continue;
    if (qi.known && !qi.typeOf.has(id)) {
      rep.warn('QUESTION_MISSING', 'demographics', { key: id });
      continue;
    }
    if (qi.known && !qi.isAggregatable(id)) {
      rep.warn('DEMO_NOT_AGGREGATABLE', 'demographics', { key: id });
      continue;
    }
    out.push(id);
  }
  if (out.length > MAX_DEMOGRAPHICS) {
    rep.bad('DEMO_TOO_MANY', 'demographics');
    if (strict) return undefined;
    out.length = MAX_DEMOGRAPHICS;
  }
  return out.length ? out : undefined;
}

function normalizeGroups(input, rep, qi, demographics, { strict, genId }) {
  if (input === null || input === undefined) return undefined;
  if (!Array.isArray(input)) {
    rep.bad('ENTRY_INVALID', 'section_groups');
    return undefined;
  }
  let list = input;
  if (list.length > MAX_GROUPS) {
    rep.bad('TOO_MANY_GROUPS', 'section_groups');
    if (strict) return undefined;
    list = list.slice(0, MAX_GROUPS);
  }
  const demo = new Set(demographics || []);
  const taken = new Set();
  const usedIds = new Set();
  const out = [];
  list.forEach((g, i) => {
    const at = `section_groups[${i}]`;
    if (!isPlainObject(g)) {
      rep.bad('ENTRY_INVALID', at);
      return;
    }
    let id = typeof g.id === 'string' && GROUP_ID_RE.test(g.id) && !usedIds.has(g.id) ? g.id : null;
    // genId pemanggil dicoba beberapa kali; bila terus bentrok (mis. genId tetap di
    // tes/klien) dipakai id acak kriptografis — normaliser tidak boleh macet.
    for (let tries = 0; !id || usedIds.has(id) || !GROUP_ID_RE.test(id); tries += 1) {
      id = tries < 5 ? String(genId()) : genGroupId();
    }
    usedIds.add(id);
    let title = typeof g.title === 'string' || typeof g.title === 'number' ? cleanText(String(g.title), { multiline: false }) : '';
    if (!title) {
      rep.bad('GROUP_TITLE_REQUIRED', `${at}.title`);
      if (strict) return;
      title = DEFAULT_TEXTS.implicit_group_title;
    } else if (title.length > 80) {
      rep.bad('GROUP_TITLE_TOO_LONG', `${at}.title`, { len: title.length });
      if (strict) return;
      title = title.slice(0, 80).trim();
    }
    const group = { id, title };
    if (typeof g.subtitle === 'string') {
      let sub = cleanText(g.subtitle, { multiline: false });
      if (sub.length > 120) {
        rep.bad('GROUP_SUBTITLE_TOO_LONG', `${at}.subtitle`, { len: sub.length });
        sub = strict ? '' : sub.slice(0, 120).trim();
      }
      if (sub) group.subtitle = sub;
    }
    if (g.show_divider === false) group.show_divider = false;
    if (g.hidden === true) group.hidden = true;
    const ids = [];
    for (const qid of Array.isArray(g.question_ids) ? g.question_ids : []) {
      if (!isSafeKey(qid)) {
        rep.bad('UNSAFE_KEY', `${at}.question_ids`);
        continue;
      }
      if (demo.has(qid)) {
        rep.warn('DEMO_IN_GROUP', `${at}.question_ids`, { key: qid, title });
        continue;
      }
      if (qi.known && !qi.isAggregatable(qid)) {
        rep.warn('QUESTION_MISSING', `${at}.question_ids`, { key: qid });
        continue;
      }
      if (taken.has(qid)) {
        if (!ids.includes(qid)) rep.warn('DUP_IN_GROUPS', `${at}.question_ids`, { key: qid });
        continue;
      }
      taken.add(qid);
      ids.push(qid);
    }
    group.question_ids = ids;
    out.push(group);
  });
  return out.length ? out : undefined;
}

function normalizeQuestions(input, rep, qi) {
  if (input === null || input === undefined) return undefined;
  if (!isPlainObject(input)) {
    rep.bad('ENTRY_MAP_INVALID', 'questions');
    return undefined;
  }
  const out = {};
  for (const [qid, s] of Object.entries(input)) {
    const at = `questions.${qid}`;
    if (!isSafeKey(qid)) {
      rep.bad('UNSAFE_KEY', at);
      continue;
    }
    if (qi.known && !qi.isAggregatable(qid)) {
      rep.warn('QUESTION_MISSING', at, { key: qid });
      continue;
    }
    if (s === null || s === undefined) continue;
    if (!isPlainObject(s)) {
      rep.bad('ENTRY_INVALID', at);
      continue;
    }
    const type = qi.typeOf.get(qid);
    const e = {};
    if (typeof s.title === 'string') {
      const t = cleanText(s.title, { multiline: false });
      if (t.length > 120) rep.bad('QUESTION_TITLE_TOO_LONG', `${at}.title`, { len: t.length });
      else if (t) e.title = t;
    }
    if (typeof s.question_text === 'string') {
      const t = cleanText(s.question_text, { multiline: false });
      if (t.length > 500) rep.bad('QUESTION_TEXT_TOO_LONG', `${at}.question_text`, { len: t.length });
      else if (t) e.question_text = t;
    }
    if (typeof s.hidden === 'boolean') e.hidden = s.hidden;
    if (s.chart !== undefined && s.chart !== null && s.chart !== 'auto') {
      const ok = CHART_CHOICES.includes(s.chart) && (!type || (CHARTS_BY_TYPE[type] || []).includes(s.chart));
      if (ok) e.chart = s.chart;
      else {
        rep.bad('CHART_NOT_ALLOWED', `${at}.chart`, {
          chart: CHART_LABELS[s.chart] || String(s.chart), type: TYPE_LABELS[type] || 'ini',
        });
      }
    }
    if (s.sort !== undefined && s.sort !== null && s.sort !== 'auto') {
      const ok = SORT_CHOICES.includes(s.sort) && (!type || (SORTS_BY_TYPE[type] || []).includes(s.sort));
      if (ok) e.sort = s.sort;
      else {
        rep.bad('SORT_NOT_ALLOWED', `${at}.sort`, {
          sort: SORT_LABELS[s.sort] || String(s.sort), type: TYPE_LABELS[type] || 'ini',
        });
      }
    }
    if (s.trend === false) e.trend = false;
    if (s.brackets === 'hide') e.brackets = 'hide';
    for (const k of Object.keys(s)) {
      if (!QUESTION_SETTING_KEYS.includes(k)) rep.warn('UNKNOWN_FIELD', `${at}.${k}`, { key: k });
    }
    if (Object.keys(e).length) out[qid] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

function narrativeQuestionOk(key, qi) {
  if (!qi.known) return true;
  const p = parseNarrativeKey(key);
  return !!p && qi.isAggregatable(p.questionId);
}

function normalizeNarratives(input, rep, qi, strict) {
  if (input === null || input === undefined) return undefined;
  if (!isPlainObject(input)) {
    rep.bad('ENTRY_MAP_INVALID', 'narratives');
    return undefined;
  }
  const out = {};
  for (const [k, v] of Object.entries(input)) {
    const at = `narratives.${k}`;
    if (!isNarrativeKey(k)) {
      rep.bad('UNSAFE_KEY', at);
      continue;
    }
    if (!narrativeQuestionOk(k, qi)) {
      rep.warn('QUESTION_MISSING', at, { key: k });
      continue;
    }
    if (v === null || v === undefined) continue;
    if (typeof v !== 'string') {
      rep.bad('ENTRY_INVALID', at);
      continue;
    }
    let t = cleanText(v, { multiline: true });
    if (!t) continue;
    if (t.length > NARRATIVE_MAX) {
      rep.bad('NARRATIVE_TOO_LONG', at, { len: fmtCount(t.length) });
      if (strict) continue;
      t = t.slice(0, NARRATIVE_MAX).trim();
    }
    out[k] = t;
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeNarrativeMeta(input, rep, narratives) {
  if (input === null || input === undefined) return undefined;
  if (!isPlainObject(input)) {
    rep.bad('ENTRY_MAP_INVALID', 'narrative_meta');
    return undefined;
  }
  const out = {};
  for (const [k, m] of Object.entries(input)) {
    if (!isNarrativeKey(k)) {
      rep.bad('UNSAFE_KEY', `narrative_meta.${k}`);
      continue;
    }
    if (!narratives || !hasOwn(narratives, k)) continue;
    if (m === null || m === undefined) continue;
    if (!isPlainObject(m) || typeof m.basis_hash !== 'string' || !NARRATIVE_HASH_RE.test(m.basis_hash)) {
      rep.warn('NARRATIVE_META_INVALID', `narrative_meta.${k}`, { key: k });
      continue;
    }
    const e = { basis_hash: m.basis_hash };
    if (typeof m.edited_at === 'string' && !Number.isNaN(Date.parse(m.edited_at))) e.edited_at = m.edited_at;
    out[k] = e;
  }
  return Object.keys(out).length ? out : undefined;
}

function normalizeSlides(input, rep) {
  if (input === null || input === undefined) return undefined;
  if (!isPlainObject(input)) {
    rep.bad('ENTRY_INVALID', 'slides');
    return undefined;
  }
  const out = {};
  if (Array.isArray(input.order)) {
    const order = normalizeOrder(input.order);
    if (!deepEqual(order, [...MIDDLE_BLOCKS])) out.order = order;
  }
  if (isPlainObject(input.enabled)) {
    const en = {};
    for (const b of SLIDE_BLOCKS) if (typeof input.enabled[b] === 'boolean') en[b] = input.enabled[b];
    if (Object.keys(en).length) out.enabled = en;
  }
  return Object.keys(out).length ? out : undefined;
}

/**
 * Normalisasi config v2 (methodology §3.12, PLAN §3.1).
 * @param {*} input
 * @param {{questions?: Array<{id,type,order_index,options}>, surveyId?: string, now?: Date, genId?: () => string}} ctx
 *   Pemangkasan terhadap pertanyaan HANYA bila daftar pertanyaan tidak kosong.
 * @param {{strict?: boolean}} opts  strict (PUT/resolve) → nilai tidak valid = errors;
 *   tolerant (data tersimpan) → dibuang + warnings.
 * @returns {{config: object, errors: Issue[], warnings: Issue[]}}
 */
function normalizeReportConfig(input, ctx = {}, { strict = false } = {}) {
  const rep = makeReporter(strict);
  const qi = questionIndex(ctx.questions);
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const genId = typeof ctx.genId === 'function' ? ctx.genId : genGroupId;
  const surveyId = typeof ctx.surveyId === 'string' ? ctx.surveyId : null;

  if (!isPlainObject(input)) {
    rep.bad('CONFIG_NOT_OBJECT', '');
    return { config: emptyConfig(), errors: rep.errors, warnings: rep.warnings };
  }

  const out = emptyConfig();
  const rev = Number(input.rev);
  out.rev = Number.isInteger(rev) && rev >= 0 ? rev : 0;
  if (typeof input.updated_at === 'string') out.updated_at = input.updated_at;
  if (isPlainObject(input.updated_by) && typeof input.updated_by.id === 'string') {
    out.updated_by = { id: input.updated_by.id, email: typeof input.updated_by.email === 'string' ? input.updated_by.email : null };
  }

  if (input.mode !== undefined && input.mode !== null) {
    if (SURVEY_MODES.includes(input.mode)) out.mode = input.mode;
    else rep.bad('MODE_INVALID', 'mode');
  }
  const mode = out.mode || 'tatap_muka';
  const entryOpts = { strict, mode, now, surveyId };

  const cover = normalizeEntryGroup('cover', input.cover, rep, entryOpts);
  if (cover) out.cover = cover;
  const conf = normalizeConfidential(input.confidential, rep);
  if (conf) out.confidential = conf;
  const mf = normalizeEntryGroup('methodology', input.methodology_fields, rep, entryOpts);
  if (mf) out.methodology_fields = mf;
  const demo = normalizeDemographics(input.demographics, rep, qi, strict);
  if (demo) out.demographics = demo;
  const groups = normalizeGroups(input.section_groups, rep, qi, demo, { strict, genId });
  if (groups) out.section_groups = groups;
  const qs = normalizeQuestions(input.questions, rep, qi);
  if (qs) out.questions = qs;
  const narr = normalizeNarratives(input.narratives, rep, qi, strict);
  if (narr) out.narratives = narr;
  const meta = normalizeNarrativeMeta(input.narrative_meta, rep, narr);
  if (meta) out.narrative_meta = meta;
  const slides = normalizeSlides(input.slides, rep);
  if (slides) out.slides = slides;

  // Bagian data (WP1). question_map dipangkas terhadap waves HASIL normalisasi
  // (survei yang tidak lagi ditautkan dibuang); nilai yang sama dengan bawaan
  // tidak disimpan ("default tidak pernah disimpan").
  const dataValues = {};
  for (const key of DATA_KEYS) {
    const raw = input[key];
    if (raw === undefined || raw === null) continue;
    const dctx = { surveyId, questions: qi.list, waves: dataValues.waves || { items: [] } };
    const r = dataLayer().normalizeDataSection(key, raw, dctx, { strict });
    for (const it of (r && r.errors) || []) rep.pushIssue(it);
    for (const it of (r && r.warnings) || []) rep.warnings.push(it.level === 'error' ? { ...it, level: 'warning' } : it);
    if (!r || r.value === undefined || r.value === null) continue;
    dataValues[key] = r.value;
    if (!isDefaultDataValue(key, r.value)) out[key] = r.value;
  }

  if (Buffer.byteLength(JSON.stringify(out)) > MAX_CONFIG_BYTES) rep.bad('CONFIG_TOO_LARGE', '');

  return { config: orderTop(out), errors: rep.errors, warnings: rep.warnings };
}

// ── Upgrade v1 → v2 ──────────────────────────────────────────────────────────

/** Bersihkan peta sections v1: label string non-kosong (trim), kunci aman. */
function cleanSections(map) {
  const out = {};
  if (!isPlainObject(map)) return out;
  for (const [k, v] of Object.entries(map)) {
    if (!isSafeKey(k) || typeof v !== 'string') continue;
    const t = cleanText(v, { multiline: false });
    if (t) out[k] = t;
  }
  return out;
}

function v1GroupId(index, title) {
  return `g_${shortHash(`${index}:${title}`, 10)}`;
}

/**
 * Bagian v2 dari peta sections v1, mereproduksi pembatas v1 persis
 * (buildReportPptx.js lama): label baru (beda dari label pembatas terakhir, peka
 * huruf) → bagian baru; pertanyaan tanpa label di awal → bagian tanpa pembatas.
 * Daftar pertanyaan kosong (konteks unit) → kelompokkan per label, urutan kunci.
 */
function groupsFromV1Sections(map, questions, demographics, warnings) {
  const labels = cleanSections(map);
  const groups = [];
  const qi = questionIndex(questions);
  if (!qi.known) {
    const byLabel = new Map();
    for (const [qid, label] of Object.entries(labels)) {
      if (!byLabel.has(label)) {
        const g = { id: v1GroupId(groups.length, label), title: label, question_ids: [] };
        byLabel.set(label, g);
        groups.push(g);
      }
      byLabel.get(label).question_ids.push(qid);
    }
  } else {
    const demo = new Set(demographics || []);
    const resultQs = qi.list
      .filter((q) => isAggregatableType(q.type) && !demo.has(q.id))
      .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
    let current = null;
    let currentLabel = null;
    for (const q of resultQs) {
      const label = labels[q.id] || '';
      if (label && label !== currentLabel) {
        current = { id: v1GroupId(groups.length, label), title: label, question_ids: [] };
        groups.push(current);
        currentLabel = label;
      } else if (!current) {
        current = {
          id: v1GroupId(groups.length, ''), title: DEFAULT_TEXTS.implicit_group_title, show_divider: false, question_ids: [],
        };
        groups.push(current);
      }
      current.question_ids.push(q.id);
    }
  }
  if (Array.isArray(warnings)) {
    const seen = new Map();
    for (const g of groups) {
      if (g.show_divider === false) continue;
      const k = g.title.toLocaleLowerCase('id-ID');
      if (seen.has(k) && seen.get(k) !== g.title) {
        warnings.push(issue('I_SIMILAR_SECTIONS', 'info', message('I_SIMILAR_SECTIONS', { a: seen.get(k), b: g.title }), { path: 'section_groups' }));
      } else if (!seen.has(k)) seen.set(k, g.title);
    }
  }
  return groups;
}

const V1_KEYS = Object.freeze(['methodology', 'narratives', 'demographics', 'sections']);

function v1NotesFromString(s, warnings) {
  let lines = String(s).split('\n').map((l) => cleanText(l, { multiline: false })).filter(Boolean);
  if (lines.length > MAX_V1_NOTES) {
    if (warnings) warnings.push(issue('V1_NOTES_TRUNCATED', 'warning', message('V1_NOTES_TRUNCATED', { max: MAX_V1_NOTES }), { path: 'methodology_fields.extra_notes' }));
    lines = lines.slice(0, MAX_V1_NOTES);
  }
  return lines.map((l) => {
    if (l.length <= 400) return l;
    if (warnings) warnings.push(issue('V1_NOTE_SHORTENED', 'warning', message('V1_NOTE_SHORTENED'), { path: 'methodology_fields.extra_notes' }));
    return l.slice(0, 400).trim();
  });
}

function cleanV1Narratives(map) {
  const out = {};
  if (!isPlainObject(map)) return out;
  for (const [k, v] of Object.entries(map)) {
    if (!isNarrativeKey(k) || typeof v !== 'string') continue;
    const t = cleanText(v, { multiline: true });
    if (t) out[k] = t;
  }
  return out;
}

function cleanV1Demographics(list) {
  const out = [];
  for (const id of Array.isArray(list) ? list : []) {
    if (typeof id === 'string' && isSafeKey(id) && !out.includes(id)) out.push(id);
  }
  return out;
}

/**
 * Baca report_config tersimpan sebagai v2 (methodology §3.11).
 * @returns {{config, upgraded: boolean, stored_version: 1|2|number|null, future: boolean,
 *            warnings: Issue[], legacy_keys: string[]}}
 */
function upgradeReportConfig(raw, ctx = {}) {
  const base = { upgraded: false, future: false, warnings: [], legacy_keys: [] };
  if (!isPlainObject(raw)) return { ...base, config: emptyConfig(), stored_version: null };
  if (typeof raw.version === 'number' && raw.version > REPORT_CONFIG_VERSION) {
    return { ...base, config: raw, stored_version: raw.version, future: true };
  }
  if (raw.version === REPORT_CONFIG_VERSION) {
    const r = normalizeReportConfig(raw, ctx, { strict: false });
    return { ...base, config: r.config, stored_version: 2, warnings: r.warnings };
  }
  const keys = Object.keys(raw).filter((k) => raw[k] !== undefined && raw[k] !== null);
  if (!keys.length) return { ...base, config: emptyConfig(), stored_version: null };

  const warnings = [];
  const c = emptyConfig();
  for (const k of ['mode', ...DATA_KEYS]) if (raw[k] !== undefined) c[k] = raw[k];
  if (typeof raw.methodology === 'string') {
    const lines = v1NotesFromString(raw.methodology, warnings);
    if (lines.length) {
      c.methodology_fields = { extra_notes: { value: lines } };
      warnings.push(issue('I_V1_METHODOLOGY_MOVED', 'info', message('I_V1_METHODOLOGY_MOVED'), { path: 'methodology_fields.extra_notes' }));
    }
  }
  const narr = cleanV1Narratives(raw.narratives);
  if (Object.keys(narr).length) c.narratives = narr;
  const demo = cleanV1Demographics(raw.demographics);
  if (demo.length) c.demographics = demo;
  const sections = cleanSections(raw.sections);
  if (Object.keys(sections).length) {
    c.section_groups = groupsFromV1Sections(sections, ctx.questions, demo, warnings);
  }
  const r = normalizeReportConfig(c, ctx, { strict: false });
  return {
    ...base,
    config: r.config,
    upgraded: true,
    stored_version: 1,
    warnings: [...warnings, ...r.warnings],
    legacy_keys: V1_KEYS.filter((k) => raw[k] !== undefined),
  };
}

// ── Cermin legacy & penyimpanan ──────────────────────────────────────────────

/**
 * Salinan v1 untuk rollback (D2): sections {qid: judul} dari bagian ber-pembatas,
 * methodology = extra_notes tanpa markup, digabung baris baru. Kunci kosong dihilangkan.
 */
function legacyMirror(cfg) {
  const out = {};
  const sections = {};
  for (const g of (cfg && Array.isArray(cfg.section_groups)) ? cfg.section_groups : []) {
    if (!g || g.show_divider === false) continue;
    for (const qid of g.question_ids || []) sections[qid] = g.title;
  }
  if (Object.keys(sections).length) out.sections = sections;
  const notes = cfg && cfg.methodology_fields && cfg.methodology_fields.extra_notes
    && Array.isArray(cfg.methodology_fields.extra_notes.value) ? cfg.methodology_fields.extra_notes.value : [];
  if (notes.length) out.methodology = notes.map((n) => flattenMarkup(n)).join('\n');
  return out;
}

/** Bentuk tersimpan = config v2 + cermin legacy (config versi masa depan dibiarkan apa adanya). */
function toStored(cfg) {
  if (!isPlainObject(cfg)) return emptyConfig();
  if (typeof cfg.version === 'number' && cfg.version > REPORT_CONFIG_VERSION) return cfg;
  const rest = {};
  for (const [k, v] of Object.entries(cfg)) if (k !== 'sections' && k !== 'methodology' && k !== '_meta') rest[k] = v;
  return { ...orderTop(rest), ...legacyMirror(cfg) };
}

function stripServerKeys(cfg) {
  const out = {};
  for (const [k, v] of Object.entries(cfg || {})) if (!SERVER_KEYS.includes(k)) out[k] = v;
  return out;
}

// ── PUT ──────────────────────────────────────────────────────────────────────

function mergeKeyOk(mapKey, id) {
  if (mapKey === 'narratives' || mapKey === 'narrative_meta') return isNarrativeKey(id);
  return isSafeKey(id);
}

function cleanLegacyMethodology(s) {
  return String(s).split('\n').map((l) => cleanText(l, { multiline: false })).filter(Boolean);
}

/**
 * Terapkan body PUT ke config tersimpan (methodology §3.14 dengan kelas PLAN §3.1).
 * @param {{config, future?}} stored  hasil upgradeReportConfig
 * @param {object} body               v2 {version:2, base_rev, ...} atau legacy {methodology?, narratives?, demographics?, sections?}
 * @param {{questions?, surveyId?, now?, genId?, user?: {id, email}}} ctx
 * @returns {{config, errors: Issue[], warnings: Issue[], conflict: boolean, future: boolean, legacy: boolean, changed: boolean}}
 */
function applyReportConfigPatch(stored, body, ctx = {}) {
  const now = ctx.now instanceof Date ? ctx.now : new Date();
  const base = stored && stored.config ? stored.config : emptyConfig();
  const result = (extra) => ({
    config: base, errors: [], warnings: [], conflict: false, future: false, legacy: false, changed: false, ...extra,
  });
  const err = (code, path) => issue(code, 'error', message(code), { path });

  if (stored && stored.future) return result({ future: true });
  if (!isPlainObject(body)) return result({ errors: [err('CONFIG_NOT_OBJECT', '')] });

  let next;
  let legacy = false;
  const errors = [];
  if (body.version === REPORT_CONFIG_VERSION) {
    if (!Number.isInteger(body.base_rev)) return result({ errors: [err('BASE_REV_REQUIRED', 'base_rev')] });
    if (body.base_rev !== base.rev) return result({ conflict: true });
    next = clone(base);
    for (const k of REPLACE_KEYS) {
      if (!hasOwn(body, k)) continue;
      if (body[k] === null) delete next[k];
      else next[k] = clone(body[k]);
    }
    for (const k of ENTRY_MERGE_KEYS) {
      if (!hasOwn(body, k)) continue;
      if (body[k] === null) {
        delete next[k];
        continue;
      }
      if (!isPlainObject(body[k])) {
        errors.push(err('ENTRY_MAP_INVALID', k));
        continue;
      }
      const target = isPlainObject(next[k]) ? next[k] : {};
      for (const [id, v] of Object.entries(body[k])) {
        if (!mergeKeyOk(k, id)) {
          errors.push(issue('UNSAFE_KEY', 'error', message('UNSAFE_KEY'), { path: `${k}.${id}` }));
          continue;
        }
        if (v === null) delete target[id];
        else if (k === 'narrative_meta' && isPlainObject(v)) target[id] = { ...clone(v), edited_at: now.toISOString() };
        else target[id] = clone(v);
      }
      next[k] = target;
    }
  } else {
    legacy = true;
    next = clone(base);
    const mirror = legacyMirror(base);
    if (typeof body.methodology === 'string' && body.methodology !== (mirror.methodology || '')) {
      const lines = cleanLegacyMethodology(body.methodology);
      if (!deepEqual(lines, cleanLegacyMethodology(mirror.methodology || ''))) {
        const mf = isPlainObject(next.methodology_fields) ? next.methodology_fields : {};
        if (lines.length) mf.extra_notes = { value: lines.slice(0, MAX_V1_NOTES).map((l) => l.slice(0, 400)) };
        else delete mf.extra_notes;
        if (Object.keys(mf).length) next.methodology_fields = mf;
        else delete next.methodology_fields;
      }
    }
    if (isPlainObject(body.narratives)) {
      const n = cleanV1Narratives(body.narratives);
      if (!deepEqual(n, base.narratives || {})) {
        if (Object.keys(n).length) next.narratives = n;
        else delete next.narratives;
      }
    }
    if (Array.isArray(body.demographics)) {
      const d = cleanV1Demographics(body.demographics);
      if (!deepEqual(d, base.demographics || [])) {
        if (d.length) next.demographics = d;
        else delete next.demographics;
      }
    }
    if (isPlainObject(body.sections)) {
      const cs = cleanSections(body.sections);
      if (!deepEqual(cs, mirror.sections || {})) {
        const groups = groupsFromV1Sections(cs, ctx.questions, next.demographics || []);
        if (groups.length) next.section_groups = groups;
        else delete next.section_groups;
      }
    }
  }
  if (errors.length) return result({ errors, legacy });

  const r = normalizeReportConfig(next, ctx, { strict: true });
  if (r.errors.length) return result({ errors: r.errors, warnings: r.warnings, legacy });
  const changed = !deepEqual(stripServerKeys(r.config), stripServerKeys(base));
  if (!changed) return result({ warnings: r.warnings, legacy });
  const config = r.config;
  config.rev = (Number.isInteger(base.rev) ? base.rev : 0) + 1;
  config.updated_at = now.toISOString();
  const user = ctx.user || {};
  config.updated_by = { id: user.id != null ? String(user.id) : null, email: typeof user.email === 'string' ? user.email : null };
  return result({ config: orderTop(config), warnings: r.warnings, legacy, changed: true });
}

// ── Ringkasan audit ──────────────────────────────────────────────────────────

const AUDIT_CUT = 120;

function cut(s) {
  const t = String(s);
  return t.length > AUDIT_CUT ? `${t.slice(0, AUDIT_CUT - 1)}…` : t;
}

function auditValue(entry) {
  if (entry === undefined || entry === null) return null;
  if (isPlainObject(entry) && hasOwn(entry, 'mode')) {
    const codes = Array.isArray(entry.codes) && entry.codes.length ? `:${entry.codes.join(',')}` : '';
    return `${entry.mode}${codes}`;
  }
  let v = null;
  if (isPlainObject(entry) && entry.value !== undefined) {
    const x = entry.value;
    if (Array.isArray(x)) v = cut(x.join(' | '));
    else if (isPlainObject(x)) v = cut(`${x.start || ''}..${x.end || ''}`);
    else if (typeof x === 'string') v = cut(x);
    else v = x;
  }
  if (isPlainObject(entry) && entry.hidden) return v === null ? '(disembunyikan)' : `${v} (disembunyikan)`;
  return v;
}

/**
 * Ringkasan perubahan untuk AuditLog (methodology §4.2). Teks narasi TIDAK pernah ditulis.
 */
function computeChangeSummary(prev, next, { legacy = false } = {}) {
  const p = prev || {};
  const n = next || {};
  const keys = CONTENT_KEYS.filter((k) => !deepEqual(p[k], n[k]));
  const out = { rev: n.rev, legacy_input: !!legacy, keys };
  if (keys.includes('mode')) out.mode = { from: p.mode || null, to: n.mode || null };
  for (const g of ['cover', 'methodology_fields']) {
    if (!keys.includes(g)) continue;
    const a = p[g] || {};
    const b = n[g] || {};
    const diff = {};
    for (const id of new Set([...Object.keys(a), ...Object.keys(b)])) {
      if (!deepEqual(a[id], b[id])) diff[id] = { from: auditValue(a[id]), to: auditValue(b[id]) };
    }
    out[g] = diff;
  }
  const na = p.narratives || {};
  const nb = n.narratives || {};
  const qa = p.questions || {};
  const qb = n.questions || {};
  out.counts = {
    narratives_set: Object.keys(nb).filter((k) => na[k] !== nb[k]).length,
    narratives_cleared: Object.keys(na).filter((k) => !hasOwn(nb, k)).length,
    questions_changed: [...new Set([...Object.keys(qa), ...Object.keys(qb)])].filter((k) => !deepEqual(qa[k], qb[k])).length,
    section_groups: Array.isArray(n.section_groups) ? n.section_groups.length : 0,
    demographics: Array.isArray(n.demographics) ? n.demographics.length : 0,
  };
  if (keys.includes('waves')) out.counts.wave_items = n.waves && Array.isArray(n.waves.items) ? n.waves.items.length : 0;
  if (keys.includes('question_map')) out.counts.question_map = n.question_map ? Object.keys(n.question_map).length : 0;
  if (keys.includes('crosstabs')) out.counts.crosstab_targets = n.crosstabs && Array.isArray(n.crosstabs.targets) ? n.crosstabs.targets.length : 0;
  return out;
}

// ── Outline, pertanyaan, slide ───────────────────────────────────────────────

function sortedAggregatable(questions) {
  return questionIndex(questions).list
    .filter((q) => isAggregatableType(q.type))
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0));
}

/**
 * Outline (methodology §3.8): profil = demografi yang bisa diagregasi; hasil dikelompokkan
 * per bagian; tanpa bagian → satu kelompok implisit '_all' "Hasil Survei"; pertanyaan
 * yang belum masuk bagian → '_rest' "Hasil Lainnya".
 */
function resolveOutline(config, questions) {
  const cfg = config || {};
  const agg = sortedAggregatable(questions);
  const aggIds = new Set(agg.map((q) => q.id));
  const profile = (cfg.demographics || []).filter((id) => aggIds.has(id));
  const profileSet = new Set(profile);
  const resultQs = agg.filter((q) => !profileSet.has(q.id)).map((q) => q.id);
  const groups = [];
  const userGroups = Array.isArray(cfg.section_groups) ? cfg.section_groups : [];
  if (!userGroups.length) {
    groups.push({
      id: '_all', title: DEFAULT_TEXTS.implicit_group_title, subtitle: null, show_divider: true, hidden: false,
      implicit: true, question_ids: resultQs,
    });
  } else {
    const resultSet = new Set(resultQs);
    const taken = new Set();
    for (const g of userGroups) {
      const ids = [];
      for (const id of g.question_ids || []) {
        if (resultSet.has(id) && !taken.has(id)) {
          taken.add(id);
          ids.push(id);
        }
      }
      groups.push({
        id: g.id, title: g.title, subtitle: g.subtitle || null, show_divider: g.show_divider !== false,
        hidden: g.hidden === true, implicit: false, question_ids: ids,
      });
    }
    const rest = resultQs.filter((id) => !taken.has(id));
    if (rest.length) {
      groups.push({
        id: '_rest', title: DEFAULT_TEXTS.rest_group_title, subtitle: null, show_divider: true, hidden: false,
        implicit: true, question_ids: rest,
      });
    }
  }
  return { profile, groups };
}

/** Judul slide otomatis: profil → PROFIL RESPONDEN; hasil → UPPER(judul bagian). */
function autoQuestionTitle(role, group) {
  if (role === 'profile') return DEFAULT_TEXTS.profile_title;
  return toUpperId(group && group.title ? group.title : DEFAULT_TEXTS.implicit_group_title);
}

function narrativeWarnings(key, text, meta, hash, warnings) {
  if (typeof text !== 'string') return false;
  const stale = !!meta && typeof hash === 'string' && !!hash && meta.basis_hash !== hash;
  if (stale) warnings.push(issue('W_NARRATIVE_STALE', 'warning', message('W_NARRATIVE_STALE'), { path: `narratives.${key}` }));
  if (text.length > 700) warnings.push(issue('W_NARRATIVE_LONG', 'warning', message('W_NARRATIVE_LONG'), { path: `narratives.${key}` }));
  return stale;
}

/**
 * ResolvedQuestion per pertanyaan agregat (PLAN §3.4).
 * @returns {{questions: Object<string, ResolvedQuestion>, warnings: Issue[]}}
 */
function resolveQuestionSettings(config, questions, outline, { autoNarratives = {}, autoHashes = {}, autoHidden = {} } = {}) {
  const cfg = config || {};
  const warnings = [];
  const groupOf = new Map();
  for (const g of outline.groups) for (const id of g.question_ids) groupOf.set(id, g);
  const profileSet = new Set(outline.profile);
  const narratives = cfg.narratives || {};
  const metas = cfg.narrative_meta || {};
  const out = {};
  for (const q of sortedAggregatable(questions)) {
    const role = profileSet.has(q.id) ? 'profile' : 'result';
    const group = role === 'result' ? groupOf.get(q.id) || null : null;
    const s = (cfg.questions && cfg.questions[q.id]) || {};
    const autoHid = !!(autoHidden && autoHidden[q.id]);
    const manual = hasOwn(narratives, q.id) ? narratives[q.id] : undefined;
    const auto = autoNarratives && typeof autoNarratives[q.id] === 'string' ? autoNarratives[q.id] : null;
    const hash = autoHashes && typeof autoHashes[q.id] === 'string' ? autoHashes[q.id] : null;
    const stale = manual !== undefined ? narrativeWarnings(q.id, manual, metas[q.id], hash, warnings) : false;
    out[q.id] = {
      id: q.id,
      type: q.type,
      role,
      group_id: group ? group.id : null,
      hidden: typeof s.hidden === 'boolean' ? s.hidden : autoHid,
      hidden_is_auto: typeof s.hidden !== 'boolean',
      title: s.title || autoQuestionTitle(role, group),
      title_is_auto: !s.title,
      question_text: s.question_text || (typeof q.text === 'string' ? q.text : ''),
      question_text_is_auto: !s.question_text,
      chart: s.chart || 'auto',
      sort: s.sort || 'auto',
      trend: s.trend !== false,
      brackets: s.brackets === 'hide' ? 'hide' : 'auto',
      narrative: manual !== undefined ? manual : auto,
      narrative_is_auto: manual === undefined,
      auto_narrative: auto,
      auto_narrative_hash: hash,
      narrative_stale: stale,
    };
  }
  // Narasi tabel silang (xt:<qid>:<bd>) — deteksi basi bila hash otomatis tersedia.
  for (const [key, text] of Object.entries(narratives)) {
    if (!key.startsWith('xt:')) continue;
    narrativeWarnings(key, text, metas[key], autoHashes ? autoHashes[key] : null, warnings);
  }
  return { questions: out, warnings };
}

/**
 * Urutan & status blok slide (methodology §3.9, PLAN §3.1).
 * flags: {hasDemographics, hasCrosstab}
 */
function resolveSlides(config, { hasDemographics = false, hasCrosstab = false } = {}) {
  const cfg = config || {};
  const warnings = [];
  const order = ['cover', ...normalizeOrder(cfg.slides && cfg.slides.order), 'closing'];
  const auto = {
    cover: true, methodology: true, profile: !!hasDemographics, results: true, crosstabs: !!hasCrosstab, closing: true,
  };
  const explicit = (cfg.slides && cfg.slides.enabled) || {};
  const enabled = {};
  for (const b of SLIDE_BLOCKS) {
    enabled[b] = typeof explicit[b] === 'boolean' ? explicit[b] : auto[b];
    if (b === 'profile' && explicit[b] === true && !hasDemographics) {
      enabled[b] = false;
      warnings.push(issue('W_PROFILE_EMPTY', 'warning', message('W_PROFILE_EMPTY'), { path: 'slides.enabled.profile' }));
    }
  }
  return { order, enabled, warnings };
}

function hasCrosstabConfig(config) {
  const x = config && config.crosstabs;
  return !!x && Array.isArray(x.targets) && x.targets.length > 0 && Array.isArray(x.breakdowns) && x.breakdowns.length > 0;
}

/**
 * Perkiraan jumlah slide (ditampilkan di editor): sampul + metodologi + profil
 * (⌈k/4⌉, tanpa matriks — matriks tidak punya panel profil) + Σ bagian terlihat
 * (pembatas + pertanyaan terlihat) + tabel silang (pembatas per target + satu
 * slide per kategori) + penutup.
 */
function estimateSlideCount({ slides, outline, questions, config }) {
  let n = 0;
  const isVisible = (id) => questions[id] && !questions[id].hidden;
  const isProfilePanel = (id) => isVisible(id) && questions[id].type !== 'matrix';
  for (const block of slides.order) {
    if (!slides.enabled[block]) continue;
    if (block === 'cover' || block === 'methodology' || block === 'closing') n += 1;
    else if (block === 'profile') n += Math.ceil(outline.profile.filter(isProfilePanel).length / 4);
    else if (block === 'results') {
      for (const g of outline.groups) {
        if (g.hidden) continue;
        const k = g.question_ids.filter(isVisible).length;
        if (k) n += k + (g.show_divider ? 1 : 0);
      }
    } else if (block === 'crosstabs') {
      const x = (config && config.crosstabs) || {};
      const bdIds = (x.breakdowns || []).map((b) => b && b.id).filter(Boolean);
      for (const t of x.targets || []) {
        if (!t || (Object.keys(questions).length && !questions[t.question_id])) continue;
        const ids = Array.isArray(t.breakdown_ids) ? t.breakdown_ids.filter((id) => bdIds.includes(id)) : bdIds;
        if (!ids.length) continue;
        n += ids.length + (x.show_dividers === false ? 0 : 1);
      }
    }
  }
  return n;
}

// ── Clone carry-over (PLAN WP2 §8; methodology §3.15) ────────────────────────

/**
 * Config survei hasil clone: pengaturan disalin dengan id pertanyaan dipetakan
 * ulang; nilai yang bergantung data dan narasi dibuang; survei sumber ditautkan
 * sebagai gelombang sebelumnya dengan question_map persis.
 * @param {object} cfg             config v2 sumber (hasil upgrade)
 * @param {Object<string,string>|Map} idMap  id pertanyaan lama → baru
 * @param {string|null} sourceSurveyId  null → tanpa tautan gelombang (mis. sumber masih draf)
 * @param {string|null} cloneId    id survei baru (tautan ke dirinya sendiri dibuang)
 * @param {{questions?: Array<{id,type}>, genWaveId?: () => string}} [opts]  pertanyaan SUMBER
 */
function cloneReportConfig(cfg, idMap, sourceSurveyId, cloneId, opts = {}) {
  const src = isPlainObject(cfg) ? cfg : emptyConfig();
  const map = idMap instanceof Map ? Object.fromEntries(idMap) : (isPlainObject(idMap) ? idMap : {});
  const remap = (id) => (typeof id === 'string' && hasOwn(map, id) ? map[id] : null);
  const srcTypes = new Map((Array.isArray(opts.questions) ? opts.questions : []).map((q) => [q.id, q.type]));
  const nextWaveId = typeof opts.genWaveId === 'function' ? opts.genWaveId : genWaveId;
  const out = emptyConfig();

  if (src.mode) out.mode = src.mode;
  if (isPlainObject(src.cover)) {
    const cover = {};
    for (const k of CLONE_COVER_KEYS) if (src.cover[k]) cover[k] = clone(src.cover[k]);
    if (isPlainObject(src.cover.map) && src.cover.map.mode !== 'custom') cover.map = clone(src.cover.map);
    if (Object.keys(cover).length) out.cover = cover;
  }
  if (src.confidential) out.confidential = clone(src.confidential);
  if (isPlainObject(src.methodology_fields)) {
    const mf = {};
    for (const k of CLONE_METHOD_KEYS) if (src.methodology_fields[k]) mf[k] = clone(src.methodology_fields[k]);
    if (Object.keys(mf).length) out.methodology_fields = mf;
  }
  const demo = (src.demographics || []).map(remap).filter(Boolean);
  if (demo.length) out.demographics = demo;
  if (Array.isArray(src.section_groups) && src.section_groups.length) {
    out.section_groups = src.section_groups.map((g) => ({ ...clone(g), question_ids: (g.question_ids || []).map(remap).filter(Boolean) }));
  }
  if (isPlainObject(src.questions)) {
    const qs = {};
    for (const [qid, s] of Object.entries(src.questions)) {
      const nid = remap(qid);
      if (nid) qs[nid] = clone(s);
    }
    if (Object.keys(qs).length) out.questions = qs;
  }
  if (src.slides) out.slides = clone(src.slides);

  // Gelombang: item lama dipertahankan, survei sumber ditambahkan sebagai gelombang terbaru.
  const wv = isPlainObject(src.waves) ? clone(src.waves) : null;
  let items = (wv && Array.isArray(wv.items) ? wv.items : []).filter((it) => it && (!cloneId || it.survey_id !== cloneId));
  if (sourceSurveyId && !items.some((it) => it.survey_id === sourceSurveyId)) {
    const maxOrder = items.reduce((m, it) => (Number.isInteger(it.order) && it.order > m ? it.order : m), -1);
    items.push({
      id: nextWaveId(), survey_id: sourceSurveyId, code: null, order: maxOrder + 1, in_charts: true, in_history: true,
      period_override: null, mode_override: null,
    });
  }
  if (items.length > MAX_WAVE_ITEMS) {
    items = items.slice().sort((a, b) => (a.order ?? 0) - (b.order ?? 0)).slice(items.length - MAX_WAVE_ITEMS);
  }
  if (items.length) {
    out.waves = {
      current_code: null,
      chart_max: wv && Number.isInteger(wv.chart_max) ? wv.chart_max : 7,
      line_max: wv && Number.isInteger(wv.line_max) ? wv.line_max : 12,
      history_max: wv && Number.isInteger(wv.history_max) ? wv.history_max : 12,
      items,
    };
  }
  const linked = new Set(items.map((it) => it.survey_id).filter(Boolean));

  // Peta pertanyaan: kunci lama dipetakan ulang; sumber → padanan persis.
  const qm = {};
  if (isPlainObject(src.question_map)) {
    for (const [cur, inner] of Object.entries(src.question_map)) {
      const nid = remap(cur);
      if (!nid || !isPlainObject(inner)) continue;
      const kept = {};
      for (const [sid, v] of Object.entries(inner)) if (linked.has(sid) && sid !== sourceSurveyId) kept[sid] = clone(v);
      if (Object.keys(kept).length) qm[nid] = kept;
    }
  }
  if (sourceSurveyId && linked.has(sourceSurveyId)) {
    for (const [oldId, newId] of Object.entries(map)) {
      if (Object.keys(qm).length >= MAX_QUESTION_MAP_KEYS && !qm[newId]) break;
      if (srcTypes.size && !isAggregatableType(srcTypes.get(oldId))) continue;
      if (typeof newId !== 'string' || !isSafeKey(newId)) continue;
      qm[newId] = { ...(qm[newId] || {}), [sourceSurveyId]: oldId };
    }
  }
  if (Object.keys(qm).length) out.question_map = qm;

  if (isPlainObject(src.crosstabs)) {
    const x = clone(src.crosstabs);
    const breakdowns = (Array.isArray(x.breakdowns) ? x.breakdowns : []).filter((b) => {
      if (!b || !isPlainObject(b.source)) return false;
      const nid = remap(b.source.question_id);
      if (!nid) return false;
      b.source.question_id = nid;
      return true;
    });
    const bdIds = new Set(breakdowns.map((b) => b.id));
    const targets = (Array.isArray(x.targets) ? x.targets : []).filter((t) => {
      if (!t) return false;
      const nid = remap(t.question_id);
      if (!nid) return false;
      t.question_id = nid;
      if (Array.isArray(t.breakdown_ids)) t.breakdown_ids = t.breakdown_ids.filter((id) => bdIds.has(id));
      return true;
    });
    out.crosstabs = { ...x, breakdowns, targets };
  }
  return orderTop(out);
}

/** Kunci gambar sampul kustom yang tersimpan (untuk hapus berkas lama saat diganti). */
function coverImageKeyOf(cfg) {
  const m = cfg && cfg.cover && cfg.cover.map;
  return m && m.mode === 'custom' && m.image && typeof m.image.key === 'string' ? m.image.key : null;
}

module.exports = {
  DATA_KEYS,
  TOP_ORDER,
  CONTENT_KEYS,
  GROUP_ID_RE,
  UUID_RE,
  isPlainObject,
  deepEqual,
  genGroupId,
  genWaveId,
  emptyConfig,
  normalizeOrder,
  normalizeCoverMap,
  normalizeReportConfig,
  cleanSections,
  groupsFromV1Sections,
  upgradeReportConfig,
  legacyMirror,
  toStored,
  stripServerKeys,
  applyReportConfigPatch,
  computeChangeSummary,
  resolveOutline,
  autoQuestionTitle,
  resolveQuestionSettings,
  resolveSlides,
  hasCrosstabConfig,
  estimateSlideCount,
  cloneReportConfig,
  coverImageKeyOf,
};
