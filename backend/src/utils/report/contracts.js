/**
 * report/contracts.js — kontrak bersama Laporan v2 yang DIBEKUKAN (PLAN §3).
 *
 * Semua paket (data, config, model, layout/render, rute) mengimpor konstanta,
 * kunci slide/narasi, bentuk Issue, dan validator dasar dari sini — jangan
 * menyalin nilainya. Perubahan butuh persetujuan lead + pembaruan PLAN dan
 * fixture WP0 (backend/tests/fixtures/report/).
 *
 * Murni: tanpa DB, tanpa pptxgenjs.
 */
'use strict';

// ── Mode survei ──────────────────────────────────────────────────────────────

const SURVEY_MODES = Object.freeze(['online', 'tatap_muka']);
/** Label mode di editor ("Jenis survei"). */
const MODE_LABELS = Object.freeze({ online: 'Survei online', tatap_muka: 'Survei tatap muka' });
/** Kolom "Metode" di tabel riwayat gelombang (data §3.9); mode tak diketahui → "Survei". */
const METHOD_LABELS = Object.freeze({ online: 'Survei Online', tatap_muka: 'Survei Tatap Muka' });
const DEFAULT_METHOD_LABEL = 'Survei';

/** cfg.mode ?? 'tatap_muka' (PLAN C24). */
function resolveMode(cfg) {
  const m = cfg && cfg.mode;
  return SURVEY_MODES.includes(m) ? m : 'tatap_muka';
}

// ── Blok slide, master, elemen ───────────────────────────────────────────────

/** Blok tengah yang bisa diurutkan; sampul selalu pertama, penutup selalu terakhir. */
const MIDDLE_BLOCKS = Object.freeze(['methodology', 'profile', 'results', 'crosstabs']);
const SLIDE_BLOCKS = Object.freeze(['cover', ...MIDDLE_BLOCKS, 'closing']);

/** Jenis slide ReportModel (§3.6) = jenis slide DeckSpec. */
const SLIDE_KINDS = Object.freeze([
  'cover', 'methodology', 'section', 'question', 'trend', 'rating', 'matrix', 'profile', 'crosstab', 'closing',
]);

/** 7 master DeckSpec (§3.7; PC_CONTENT_2 dihapus). */
const MASTER_NAMES = Object.freeze([
  'PC_COVER', 'PC_CONTENT', 'PC_TREND', 'PC_TABLE', 'PC_TITLE_ONLY', 'PC_SECTION', 'PC_CLOSING',
]);

/** Jenis elemen DeckSpec (§3.7). */
const ELEMENT_TYPES = Object.freeze(['ph', 'text', 'shape', 'chart', 'table', 'image', 'map']);
/** Aset gambar elemen `image` (upload wajib membawa uploadKey). */
const IMAGE_ASSETS = Object.freeze(['logo', 'watermark', 'upload']);
/** Nama aset di GET /public/report-assets/:name (tanpa ekstensi; endpoint #15). */
const REPORT_ASSET_NAMES = Object.freeze(['watermark', 'dots', 'logo']);

/** Preset bayangan (renderer + pratinjau). `map` dari PLAN §3.7. */
const SHADOW_PRESETS = Object.freeze({
  soft: Object.freeze({ type: 'outer', color: '000000', opacity: 0.35, blur: 3, offset: 1.5, angle: 45 }),
  chip: Object.freeze({ type: 'outer', color: '000000', opacity: 0.4, blur: 3, offset: 2, angle: 45 }),
  map: Object.freeze({ type: 'outer', color: '808080', opacity: 0.45, blur: 10, offset: 4, angle: 135 }),
});

// ── Peta sampul (§3.1, §3.10) ────────────────────────────────────────────────

const COVER_ORANGE = 'F16022';
const COVER_MAP_MODES = Object.freeze(['auto', 'nasional', 'provinsi', 'kabkota', 'none', 'custom']);
const MAP_LEVELS = Object.freeze(['nasional', 'provinsi', 'kabkota']);
const COVER_MAP_MAX_CODES = 10;
const COVER_IMAGE_MIMES = Object.freeze(['image/png', 'image/jpeg']);
const COVER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;
/** Teks kredit peta — string PERSIS (§3.10). */
const MAP_CREDIT = 'Peta: geoBoundaries — © kontributor OpenStreetMap (ODbL); BPS/OCHA (CC BY 3.0 IGO)';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Kunci gambar sampul kustom, terikat pada survei ini:
 * ^uploads/report-covers/<surveyId>/<uuid 36 karakter>.(png|jpg)$
 */
function isCoverImageKey(key, surveyId) {
  if (typeof key !== 'string' || typeof surveyId !== 'string' || !surveyId) return false;
  const re = new RegExp(`^uploads/report-covers/${escapeRe(surveyId)}/[0-9a-f-]{36}\\.(png|jpg)$`);
  return re.test(key);
}

// ── Kelas gabung PUT v2 (§3.1) ───────────────────────────────────────────────

const ENTRY_MERGE_KEYS = Object.freeze(['cover', 'methodology_fields', 'questions', 'narratives', 'narrative_meta']);
const REPLACE_KEYS = Object.freeze([
  'mode', 'confidential', 'demographics', 'section_groups', 'slides', 'waves', 'question_map', 'crosstabs',
]);
const SERVER_KEYS = Object.freeze(['version', 'rev', 'updated_at', 'updated_by', '_meta', 'sections', 'methodology']);
const REPORT_CONFIG_VERSION = 2;
const MAX_CONFIG_BYTES = 512 * 1024;
/** Batas body JSON khusus rute laporan (app.js); nginx mengizinkan 10M. */
const REPORT_BODY_LIMIT = '900kb';

/** Pilihan grafik & urutan per pertanyaan (selain 'auto'; izin per tipe dimiliki WP2). */
const CHART_CHOICES = Object.freeze(['auto', 'bar', 'line', 'rating_table']);
const SORT_CHOICES = Object.freeze(['auto', 'questionnaire', 'value']);

// ── Peran ────────────────────────────────────────────────────────────────────

/** + asisten_supervisor & partner_lokal lewat pewarisan (roleAllowed). */
const REPORT_READ_ROLES = Object.freeze(['admin', 'supervisor', 'viewer']);
/** + asisten_supervisor lewat pewarisan. */
const REPORT_EDIT_ROLES = Object.freeze(['admin', 'supervisor']);

// ── Kunci slide & narasi (§3.8) ──────────────────────────────────────────────

const SAFE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
const BREAKDOWN_ID_RE = /^[A-Za-z0-9_-]{1,40}$/;
const NARRATIVE_KEY_RE = /^(?:[A-Za-z0-9_-]{1,64}|xt:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,40})$/;
const NARRATIVE_HASH_RE = /^[0-9a-f]{12}$/;
const FORBIDDEN_KEYS = Object.freeze(['__proto__', 'constructor', 'prototype']);

/** Kunci peta aman (qid, id kelompok, dll.): tanpa __proto__/constructor/prototype. */
function isSafeKey(k) {
  return typeof k === 'string' && SAFE_ID_RE.test(k) && !FORBIDDEN_KEYS.includes(k);
}

function part(k) {
  return Number.isInteger(k) && k >= 2 ? `:p${k}` : '';
}

/**
 * Kunci slide. cover/methodology/closing adalah STRING; sisanya fungsi.
 *   question(qid, k?)      → 'q:<qid>' | 'q:<qid>:p<k>' (k ≥ 2 = lanjutan hasil pecah)
 *   crosstab(qid, bd, k?)  → 'xt:<qid>:<bd>' (+ ':p<k>')
 */
const slideKey = Object.freeze({
  cover: 'cover',
  methodology: 'methodology',
  closing: 'closing',
  profile: (k) => `profile:${k}`,
  section: (groupId) => `section:${groupId}`,
  question: (qid, k) => `q:${qid}${part(k)}`,
  xtDivider: (qid) => `xt-divider:${qid}`,
  crosstab: (qid, bd, k) => `xt:${qid}:${bd}${part(k)}`,
});

/** Kunci narasi: qid untuk slide pertanyaan, 'xt:<qid>:<bdId>' untuk tabel silang. */
const narrativeKey = Object.freeze({
  question: (qid) => String(qid),
  crosstab: (qid, bd) => `xt:${qid}:${bd}`,
});

/** Kunci narasi yang sah (regex §3.1) dan bukan kunci prototipe. */
function isNarrativeKey(k) {
  if (typeof k !== 'string' || !NARRATIVE_KEY_RE.test(k)) return false;
  return !k.split(':').some((p) => FORBIDDEN_KEYS.includes(p));
}

/** 'q-5' → {kind:'question', questionId}; 'xt:q-5:bd_jk' → {kind:'crosstab', questionId, breakdownId}; lainnya null. */
function parseNarrativeKey(k) {
  if (!isNarrativeKey(k)) return null;
  if (k.startsWith('xt:')) {
    const [, questionId, breakdownId] = k.split(':');
    return { kind: 'crosstab', questionId, breakdownId };
  }
  return { kind: 'question', questionId: k };
}

const SLIDE_KEY_PATTERNS = [
  [/^cover$/, () => ({ kind: 'cover' })],
  [/^methodology$/, () => ({ kind: 'methodology' })],
  [/^closing$/, () => ({ kind: 'closing' })],
  [/^profile:([1-9]\d*)$/, (m) => ({ kind: 'profile', index: Number(m[1]) })],
  [/^section:([A-Za-z0-9_-]{1,64})$/, (m) => ({ kind: 'section', groupId: m[1] })],
  [/^q:([A-Za-z0-9_-]{1,64})(?::p([2-9]|[1-9]\d+))?$/, (m) => ({ kind: 'question', questionId: m[1], part: m[2] ? Number(m[2]) : 1 })],
  [/^xt-divider:([A-Za-z0-9_-]{1,64})$/, (m) => ({ kind: 'xtDivider', questionId: m[1] })],
  [/^xt:([A-Za-z0-9_-]{1,64}):([A-Za-z0-9_-]{1,40})(?::p([2-9]|[1-9]\d+))?$/,
    (m) => ({ kind: 'crosstab', questionId: m[1], breakdownId: m[2], part: m[3] ? Number(m[3]) : 1 })],
];

/** Urai kunci slide → {kind, ...}; tidak dikenal → null. */
function parseSlideKey(key) {
  if (typeof key !== 'string') return null;
  for (const [re, build] of SLIDE_KEY_PATTERNS) {
    const m = re.exec(key);
    if (m) return build(m);
  }
  return null;
}

function isSlideKey(key) {
  return parseSlideKey(key) !== null;
}

// ── Peran kategori / seri (§3.6) ─────────────────────────────────────────────

const CATEGORY_ROLES = Object.freeze(['substantive', 'nonSubstantive', 'other']);
const SERIES_ROLES = Object.freeze(['previous', 'current']);
/** Tag kategori data (categories.js) yang dianggap jawaban non-substantif. */
const NON_SUBSTANTIVE_TAGS = Object.freeze(['DK', 'RF', 'DKRF', 'UND', 'NONE']);

/** Tag data → peran kategori: null → substantive, OTHER → other, DK|RF|DKRF|UND|NONE → nonSubstantive. */
function categoryRoleForTag(tag) {
  if (tag === null || tag === undefined || tag === '') return 'substantive';
  if (tag === 'OTHER') return 'other';
  if (NON_SUBSTANTIVE_TAGS.includes(tag)) return 'nonSubstantive';
  return 'substantive';
}

// ── Issue (§3.8) ─────────────────────────────────────────────────────────────

const ISSUE_LEVELS = Object.freeze(['error', 'warning', 'info']);

/**
 * Bentuk Issue tunggal di semua lapisan:
 *   { code, level: 'error'|'warning'|'info', message (id-ID), path?, slideKey?, context? }
 * extra: { path?, slideKey?, context? } — kunci lain diabaikan; nilai undefined tidak ditulis.
 */
function issue(code, level, message, extra) {
  if (typeof code !== 'string' || !code) throw new TypeError('issue: code wajib string');
  if (!ISSUE_LEVELS.includes(level)) throw new TypeError(`issue: level tidak dikenal "${level}"`);
  const out = { code, level, message: String(message == null ? '' : message) };
  if (extra && typeof extra === 'object') {
    if (typeof extra.path === 'string') out.path = extra.path;
    if (typeof extra.slideKey === 'string') out.slideKey = extra.slideKey;
    if (extra.context && typeof extra.context === 'object') out.context = extra.context;
  }
  return out;
}

function isIssue(x) {
  return !!x && typeof x === 'object' && typeof x.code === 'string' && x.code.length > 0
    && ISSUE_LEVELS.includes(x.level) && typeof x.message === 'string'
    && (x.path === undefined || typeof x.path === 'string')
    && (x.slideKey === undefined || typeof x.slideKey === 'string')
    && (x.context === undefined || (x.context !== null && typeof x.context === 'object'));
}

/** Isi templat pesan: fillMessage('Kode {c}.', {c: '99'}) → 'Kode 99.'; placeholder tanpa nilai dibiarkan. */
function fillMessage(template, params) {
  return String(template).replace(/\{(\w+)\}/g, (m, k) => (params && params[k] !== undefined && params[k] !== null ? String(params[k]) : m));
}

/**
 * Pesan (id-ID) untuk kode yang DIDEFINISIKAN di PLAN §3 / §4. Kode lain milik
 * paket masing-masing (methodology §5, data §4.7, theme §14).
 */
const MESSAGES = Object.freeze({
  // Peta sampul — normaliser strict (422)
  COVER_MAP_MODE: 'Pilihan peta sampul tidak dikenal.',
  COVER_MAP_CODES: 'Pilih minimal satu wilayah (maks. 10).',
  COVER_MAP_CODE_UNKNOWN: 'Kode wilayah tidak dikenal: {c}.',
  COVER_IMAGE_REQUIRED: 'Unggah gambar peta terlebih dahulu.',
  COVER_IMAGE_KEY: 'Gambar peta tidak valid.',
  COVER_IMAGE_INVALID: 'Berkas harus PNG atau JPG, maks. 5 MB.',
  COVER_IMAGE_TOO_LARGE: 'Gambar terlalu besar: maks. 8.000 piksel per sisi.',
  // Tata letak / render
  MAP_FAILED: 'Peta sampul gagal dibuat; sampul dibuat tanpa peta.',
  COVER_IMAGE_MISSING: 'Gambar peta sampul tidak ditemukan; sampul dibuat tanpa peta.',
  // Model
  W_TREND_NO_WAVES: 'Belum ada gelombang sebelumnya untuk "{q}"; grafik tren diganti grafik batang.',
  NUMERIC_SKIPPED: 'Pertanyaan angka "{q}" punya {k} nilai berbeda dan tidak dibuat grafik. Gunakan kelompok usia/angka di Tabel Silang, atau tampilkan paksa.',
  W_PROFILE_MATRIX: 'Pertanyaan matriks "{q}" tidak bisa tampil di Profil Responden; keluarkan dari demografi agar tampil sebagai slide hasil.',
  MAP_SCOPE_UNKNOWN: 'Wilayah {names} tidak dikenali untuk peta sampul; dipakai peta {label}.',
  // Konfigurasi (rute)
  CONFIG_TOO_LARGE: 'Konfigurasi laporan terlalu besar (maks. 512 KB).',
  REPORT_CONFIG_INVALID: 'Konfigurasi laporan tidak valid. Periksa isian yang ditandai.',
  REPORT_CONFIG_CONFLICT: 'Konfigurasi laporan sudah diubah pengguna lain. Muat ulang untuk melihat versi terbaru.',
  REPORT_CONFIG_FUTURE: 'Konfigurasi dibuat oleh versi aplikasi yang lebih baru.',
  SURVEY_NOT_FOUND: 'Survei tidak ditemukan',
  REPORT_BUILD_FAILED: 'Gagal menyusun laporan',
});

// ── Validator bentuk ReportModel (§3.6) ──────────────────────────────────────

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const isStr = (x) => typeof x === 'string';
const isStrOrNull = (x) => x === null || typeof x === 'string';
const isNumOrNull = (x) => x === null || (typeof x === 'number' && Number.isFinite(x));
const SOURCE_KINDS = ['fixed', 'section', 'question', 'crosstab'];
const NARRATIVE_KINDS = ['question', 'trend', 'rating', 'matrix', 'crosstab'];

function checkNarrative(n, at, errs) {
  if (n === undefined || n === null) return;
  if (!isObj(n)) { errs.push(`${at}.narrative must be an object`); return; }
  if (!isNarrativeKey(n.key)) errs.push(`${at}.narrative.key invalid`);
  if (!isStr(n.text)) errs.push(`${at}.narrative.text must be a string`);
  if (!isStr(n.auto)) errs.push(`${at}.narrative.auto must be a string`);
  if (typeof n.is_custom !== 'boolean') errs.push(`${at}.narrative.is_custom must be boolean`);
  if (typeof n.stale !== 'boolean') errs.push(`${at}.narrative.stale must be boolean`);
}

function checkChart(c, at, errs, { type } = {}) {
  if (!isObj(c)) { errs.push(`${at} must be a ChartModel`); return; }
  if (type && c.type !== type) errs.push(`${at}.type must be "${type}"`);
  if (!Array.isArray(c.categories) || c.categories.length === 0) { errs.push(`${at}.categories must be non-empty`); return; }
  c.categories.forEach((cat, i) => {
    if (!isObj(cat) || !isStr(cat.label)) errs.push(`${at}.categories[${i}].label must be a string`);
    else if (!CATEGORY_ROLES.includes(cat.role)) errs.push(`${at}.categories[${i}].role invalid`);
  });
  if (!Array.isArray(c.series) || c.series.length === 0) { errs.push(`${at}.series must be non-empty`); return; }
  const roles = c.type === 'matrix' ? CATEGORY_ROLES : SERIES_ROLES;
  c.series.forEach((s, i) => {
    if (!isObj(s) || !isStr(s.name)) { errs.push(`${at}.series[${i}].name must be a string`); return; }
    if (!roles.includes(s.role)) errs.push(`${at}.series[${i}].role invalid`);
    if (!Array.isArray(s.values) || s.values.length !== c.categories.length) errs.push(`${at}.series[${i}].values length must equal categories`);
    else if (!s.values.every(isNumOrNull)) errs.push(`${at}.series[${i}].values must be numbers or null`);
  });
  if (!isNumOrNull(c.axisMax)) errs.push(`${at}.axisMax must be a number or null`);
}

const KIND_CHECKS = {
  cover(s, at, errs) {
    if (!isStrOrNull(s.modeLabel)) errs.push(`${at}.modeLabel must be string|null`);
    if (!Array.isArray(s.titleLines) || s.titleLines.length < 1 || s.titleLines.length > 2 || !s.titleLines.every(isStr)) {
      errs.push(`${at}.titleLines must be string[1..2]`);
    }
    if (!isStrOrNull(s.client)) errs.push(`${at}.client must be string|null`);
    if (!isStr(s.periodHeading)) errs.push(`${at}.periodHeading must be a string`);
    if (!isStrOrNull(s.periodText)) errs.push(`${at}.periodText must be string|null`);
    if (typeof s.mapCredit !== 'boolean') errs.push(`${at}.mapCredit must be boolean`);
    const m = s.map;
    if (m !== null) {
      if (!isObj(m)) errs.push(`${at}.map must be CoverMapModel|null`);
      else if (m.kind === 'geo') {
        if (!MAP_LEVELS.includes(m.level)) errs.push(`${at}.map.level invalid`);
        if (!Array.isArray(m.codes)) errs.push(`${at}.map.codes must be an array`);
        if (!isStr(m.label)) errs.push(`${at}.map.label must be a string`);
      } else if (m.kind === 'image') {
        if (!isStr(m.uploadKey)) errs.push(`${at}.map.uploadKey must be a string`);
        if (!(m.w > 0) || !(m.h > 0)) errs.push(`${at}.map.w/h must be positive`);
      } else errs.push(`${at}.map.kind must be geo|image`);
    }
  },
  methodology(s, at, errs) {
    if (!isStr(s.title)) errs.push(`${at}.title must be a string`);
    if (!Array.isArray(s.columns) || s.columns.length !== 4 || !s.columns.every(Array.isArray)) {
      errs.push(`${at}.columns must be Block[4][]`);
    } else {
      s.columns.forEach((col, ci) => col.forEach((b, bi) => {
        if (!isObj(b) || !isStr(b.type)) errs.push(`${at}.columns[${ci}][${bi}].type must be a string`);
        else if (![1, 2, 3].includes(b.priority)) errs.push(`${at}.columns[${ci}][${bi}].priority must be 1|2|3`);
      }));
    }
    if (!Array.isArray(s.footnotes) || !s.footnotes.every(isStr)) errs.push(`${at}.footnotes must be string[]`);
  },
  section(s, at, errs) {
    if (!isStr(s.title)) errs.push(`${at}.title must be a string`);
    if (!isStrOrNull(s.subtitle)) errs.push(`${at}.subtitle must be string|null`);
    if (s.size !== 36 && s.size !== 32) errs.push(`${at}.size must be 36|32`);
  },
  question(s, at, errs) {
    if (!isStr(s.title) || !isStr(s.question)) errs.push(`${at}.title/question must be strings`);
    checkChart(s.chart, `${at}.chart`, errs, { type: 'bar' });
    if (!Array.isArray(s.brackets)) errs.push(`${at}.brackets must be an array`);
    else s.brackets.forEach((b, i) => {
      if (!isObj(b) || !Number.isInteger(b.from) || !Number.isInteger(b.to) || b.from > b.to) errs.push(`${at}.brackets[${i}] invalid`);
    });
  },
  trend(s, at, errs) {
    if (!isStr(s.title) || !isStr(s.question)) errs.push(`${at}.title/question must be strings`);
    if (!Array.isArray(s.waves) || s.waves.length < 2 || !s.waves.every(isStr)) errs.push(`${at}.waves must be string[≥2]`);
    const n = Array.isArray(s.waves) ? s.waves.length : 0;
    if (!Array.isArray(s.series) || s.series.length === 0) errs.push(`${at}.series must be non-empty`);
    else s.series.forEach((ser, i) => {
      if (!isObj(ser) || !isStr(ser.name)) errs.push(`${at}.series[${i}].name must be a string`);
      else if (!CATEGORY_ROLES.includes(ser.role)) errs.push(`${at}.series[${i}].role must be a category role`);
      else if (!Array.isArray(ser.values) || ser.values.length !== n || !ser.values.every(isNumOrNull)) {
        errs.push(`${at}.series[${i}].values must have one number|null per wave`);
      }
    });
    if (s.summary !== null && s.summary !== undefined) {
      const sm = s.summary;
      if (!isObj(sm) || !isStr(sm.label) || !Array.isArray(sm.values) || sm.values.length !== n) errs.push(`${at}.summary invalid`);
    }
  },
  rating(s, at, errs) {
    if (!isStr(s.title) || !isStr(s.question)) errs.push(`${at}.title/question must be strings`);
    const t = s.table;
    if (!isObj(t) || !Array.isArray(t.scale) || !Array.isArray(t.groups) || !Array.isArray(t.rows)) errs.push(`${at}.table must be a RatingTableModel`);
    else t.rows.forEach((r, i) => {
      if (!isObj(r) || !isStr(r.wave) || !isObj(r.values) || !Array.isArray(r.subtotals) || r.subtotals.length !== t.groups.length) {
        errs.push(`${at}.table.rows[${i}] invalid`);
      }
    });
    if (s.trend !== null && s.trend !== undefined) {
      const tr = s.trend;
      if (!isObj(tr) || !Array.isArray(tr.waves) || !Array.isArray(tr.series) || tr.series.length !== 2) errs.push(`${at}.trend invalid`);
      else tr.series.forEach((ser, i) => {
        if (!Array.isArray(ser.values) || ser.values.length !== tr.waves.length) errs.push(`${at}.trend.series[${i}].values length must equal waves`);
      });
    }
  },
  matrix(s, at, errs) {
    if (!isStr(s.title) || !isStr(s.question)) errs.push(`${at}.title/question must be strings`);
    checkChart(s.chart, `${at}.chart`, errs, { type: 'matrix' });
  },
  profile(s, at, errs) {
    if (!isStr(s.title)) errs.push(`${at}.title must be a string`);
    if (!Array.isArray(s.panels) || s.panels.length < 1 || s.panels.length > 4) errs.push(`${at}.panels must have 1..4 items`);
    else s.panels.forEach((p, i) => {
      if (!isObj(p) || !isStr(p.question)) errs.push(`${at}.panels[${i}].question must be a string`);
      else {
        checkChart(p.chart, `${at}.panels[${i}].chart`, errs, { type: 'bar' });
        if (p.chart && Array.isArray(p.chart.series) && p.chart.series.length !== 1) errs.push(`${at}.panels[${i}].chart must have one series`);
      }
    });
  },
  crosstab(s, at, errs) {
    if (!isStr(s.title)) errs.push(`${at}.title must be a string`);
    const n = Array.isArray(s.columns) ? s.columns.length : -1;
    if (n < 1 || !s.columns.every(isStr)) errs.push(`${at}.columns must be string[]`);
    if (!isObj(s.baseline) || s.baseline.label !== 'BASELINE' || !Array.isArray(s.baseline.values) || s.baseline.values.length !== n) {
      errs.push(`${at}.baseline must be {label:'BASELINE', values[columns]}`);
    }
    if (!Array.isArray(s.rows)) errs.push(`${at}.rows must be an array`);
    else s.rows.forEach((r, i) => {
      if (!isObj(r) || !isStr(r.label) || !isStrOrNull(r.sublabel) || typeof r.lowN !== 'boolean'
        || !Array.isArray(r.values) || r.values.length !== n || !r.values.every(isNumOrNull)) {
        errs.push(`${at}.rows[${i}] invalid`);
      }
    });
    if (!isStrOrNull(s.footnote)) errs.push(`${at}.footnote must be string|null`);
  },
  closing() {},
};

/**
 * Pemeriksa struktur ReportModel (§3.6) untuk tes & pipeline. Pesan untuk
 * pengembang (bahasa Inggris, seperti validateDeckSpec); [] berarti lolos.
 */
function validateReportModel(model) {
  const errs = [];
  if (!isObj(model)) return ['model must be an object'];
  if (model.version !== 2) errs.push('version must be 2');
  const sv = model.survey;
  if (!isObj(sv) || !isStr(sv.id) || !isStr(sv.title) || !SURVEY_MODES.includes(sv.mode) || !isStrOrNull(sv.waveCode)) {
    errs.push('survey must be {id, title, mode, waveCode}');
  }
  const ch = model.chrome;
  if (!isObj(ch) || !isStrOrNull(ch.footerText) || typeof ch.confidential !== 'boolean' || !isStr(ch.confidentialText)) {
    errs.push('chrome must be {footerText, confidential, confidentialText}');
  }
  if (!isObj(model.meta) || !isStr(model.meta.title) || !isStr(model.meta.subject)) errs.push('meta must be {title, subject}');
  if (!Array.isArray(model.slides)) return errs.concat('slides must be an array');
  const seen = new Set();
  model.slides.forEach((s, i) => {
    const at = `slides[${i}]`;
    if (!isObj(s)) { errs.push(`${at} must be an object`); return; }
    if (!SLIDE_KINDS.includes(s.kind)) { errs.push(`${at}.kind "${s.kind}" unknown`); return; }
    if (!isSlideKey(s.key)) errs.push(`${at}.key "${s.key}" invalid`);
    else if (seen.has(s.key)) errs.push(`${at}.key "${s.key}" duplicated`);
    seen.add(s.key);
    if (!isObj(s.source) || !SOURCE_KINDS.includes(s.source.kind)) errs.push(`${at}.source.kind invalid`);
    if (!isStrOrNull(s.notes)) errs.push(`${at}.notes must be string|null`);
    if (NARRATIVE_KINDS.includes(s.kind)) checkNarrative(s.narrative, at, errs);
    KIND_CHECKS[s.kind](s, at, errs);
  });
  return errs;
}

module.exports = {
  SURVEY_MODES,
  MODE_LABELS,
  METHOD_LABELS,
  DEFAULT_METHOD_LABEL,
  resolveMode,
  MIDDLE_BLOCKS,
  SLIDE_BLOCKS,
  SLIDE_KINDS,
  MASTER_NAMES,
  ELEMENT_TYPES,
  IMAGE_ASSETS,
  REPORT_ASSET_NAMES,
  SHADOW_PRESETS,
  COVER_ORANGE,
  COVER_MAP_MODES,
  MAP_LEVELS,
  COVER_MAP_MAX_CODES,
  COVER_IMAGE_MIMES,
  COVER_IMAGE_MAX_BYTES,
  MAP_CREDIT,
  UUID_RE,
  isCoverImageKey,
  ENTRY_MERGE_KEYS,
  REPLACE_KEYS,
  SERVER_KEYS,
  REPORT_CONFIG_VERSION,
  MAX_CONFIG_BYTES,
  REPORT_BODY_LIMIT,
  CHART_CHOICES,
  SORT_CHOICES,
  REPORT_READ_ROLES,
  REPORT_EDIT_ROLES,
  SAFE_ID_RE,
  BREAKDOWN_ID_RE,
  NARRATIVE_KEY_RE,
  NARRATIVE_HASH_RE,
  isSafeKey,
  slideKey,
  narrativeKey,
  isNarrativeKey,
  parseNarrativeKey,
  parseSlideKey,
  isSlideKey,
  CATEGORY_ROLES,
  SERIES_ROLES,
  NON_SUBSTANTIVE_TAGS,
  categoryRoleForTag,
  ISSUE_LEVELS,
  issue,
  isIssue,
  fillMessage,
  MESSAGES,
  validateReportModel,
};
