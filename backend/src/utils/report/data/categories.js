/**
 * report/data/categories.js — semesta kategori sebuah pertanyaan, polaritas
 * Likert, dan urutan tampil (data §3.3). Murni.
 *
 * Konvensi urutan: TAMPIL (atas → bawah). Hanya adaptor pptxgenjs yang
 * membalik (PLAN C7).
 */
'use strict';

const { normalizeLabel, nonsubstantiveTag } = require('./textMatch');
const { provinceDisplay } = require('./regions');

const OTHER_KEY = '__other__';
const OTHER_LABEL = 'Lainnya';
/** Jawaban non-substantif dipaku di bawah, urut ini ("Menolak menjawab" paling bawah). */
const BOTTOM_TAGS = Object.freeze(['NONE', 'UND', 'DK', 'DKRF', 'RF']);
const MAX_RATING_VALUES = 101;

/** 'single'… → jenis semesta kategori. */
function kindOf(type) {
  switch (type) {
    case 'rating_scale': return 'scale';
    case 'numeric_scale': return 'numeric';
    case 'indonesia_region': return 'region';
    case 'matrix': return 'matrix';
    default: return 'choice';
  }
}

/** Kunci angka dinormalkan ("05" → "5", "5.0" → "5"); bukan angka → apa adanya. */
function numericKey(k) {
  if (k === null || k === undefined || k === '' || k === OTHER_KEY) return k;
  const n = Number(k);
  return Number.isFinite(n) ? String(n) : String(k);
}

function makeCategory(key, label, order, extra = {}) {
  const lbl = String(label == null ? key : label);
  const norm = normalizeLabel(lbl);
  const numeric = extra.numeric !== undefined ? extra.numeric : null;
  return {
    key: String(key),
    label: lbl,
    norm,
    tag: nonsubstantiveTag(norm, String(key)),
    order,
    numeric,
    orphan: !!extra.orphan,
  };
}

function choiceOptions(options) {
  if (!Array.isArray(options)) return [];
  const out = [];
  for (const o of options) {
    if (o && typeof o === 'object' && 'value' in o) {
      out.push({ key: String(o.value), label: o.label != null ? String(o.label) : String(o.value) });
    } else if (typeof o === 'string' || typeof o === 'number') {
      out.push({ key: String(o), label: String(o) });
    }
  }
  return out;
}

function ratingLabel(options, value, index) {
  const labels = options && options.labels;
  if (Array.isArray(labels) && labels[index] != null && labels[index] !== '') return String(labels[index]);
  if (labels && typeof labels === 'object' && !Array.isArray(labels) && labels[value] != null && labels[value] !== '') {
    return String(labels[value]);
  }
  return String(value);
}

function matrixColumns(options) {
  const cols = options && Array.isArray(options.columns) ? options.columns : [];
  return cols.map((c) => (c && typeof c === 'object'
    ? { key: String(c.value != null ? c.value : c.label), label: String(c.label != null ? c.label : c.value) }
    : { key: String(c), label: String(c) }));
}

function matrixRows(options) {
  const rows = options && Array.isArray(options.rows) ? options.rows : [];
  return rows.map((r) => (r && typeof r === 'object' ? String(r.label != null ? r.label : r.value) : String(r)));
}

function observedKeys(observed) {
  if (!observed) return [];
  if (observed instanceof Map) return [...observed.keys()].map(String);
  if (Array.isArray(observed)) return observed.map(String);
  return Object.keys(observed);
}

/**
 * Semesta kategori sebuah pertanyaan.
 * @param {{type:string, options:any, allow_other?:boolean}} question
 * @param {Map<string,number>|string[]} [observed] kunci yang terlihat di data (yatim & tipe berbasis data)
 * @returns {{ kind: 'choice'|'scale'|'numeric'|'region'|'matrix',
 *             categories: Array<{key,label,norm,tag,order,numeric,orphan}>, rows: string[]|null }}
 */
function questionCategories(question, observed) {
  const q = question || {};
  const kind = kindOf(q.type);
  const seen = observedKeys(observed);
  const categories = [];
  const have = new Set();
  const push = (key, label, extra) => {
    const k = String(key);
    if (have.has(k)) return;
    have.add(k);
    categories.push(makeCategory(k, label, categories.length, extra));
  };
  let rows = null;

  if (kind === 'choice') {
    for (const o of choiceOptions(q.options)) push(o.key, o.label);
    if (q.allow_other || seen.includes(OTHER_KEY)) push(OTHER_KEY, OTHER_LABEL);
    for (const k of seen) if (!have.has(k)) push(k, k, { orphan: true });
  } else if (kind === 'scale') {
    const min = q.options && Number(q.options.min);
    const max = q.options && Number(q.options.max);
    if (Number.isInteger(min) && Number.isInteger(max) && max >= min && max - min + 1 <= MAX_RATING_VALUES) {
      for (let v = min; v <= max; v++) push(String(v), ratingLabel(q.options, v, v - min), { numeric: v });
    }
    const definedCount = categories.length;
    const extra = seen.map(numericKey).filter((k) => !have.has(k));
    extra.sort((a, b) => sortNumericKeys(a, b));
    for (const k of extra) {
      const n = Number(k);
      push(k, k, { numeric: Number.isFinite(n) ? n : null, orphan: definedCount > 0 || k === OTHER_KEY || !Number.isFinite(n) });
    }
  } else if (kind === 'numeric') {
    const keys = [...new Set(seen.map(numericKey))];
    keys.sort((a, b) => sortNumericKeys(a, b));
    for (const k of keys) {
      const n = Number(k);
      push(k, k === OTHER_KEY ? OTHER_LABEL : k, { numeric: Number.isFinite(n) ? n : null, orphan: !Number.isFinite(n) });
    }
  } else if (kind === 'region') {
    for (const k of seen) push(k, provinceDisplay(k));
  } else if (kind === 'matrix') {
    for (const c of matrixColumns(q.options)) push(c.key, c.label);
    for (const k of seen) if (!have.has(k)) push(k, k === OTHER_KEY ? OTHER_LABEL : k, { orphan: true });
    rows = matrixRows(q.options);
  }
  return { kind, categories, rows };
}

function sortNumericKeys(a, b) {
  const na = Number(a);
  const nb = Number(b);
  const fa = Number.isFinite(na);
  const fb = Number.isFinite(nb);
  if (fa && fb) return na - nb;
  if (fa) return -1;
  if (fb) return 1;
  return String(a).localeCompare(String(b));
}

// ── Polaritas Likert ────────────────────────────────────────────────────────

const STRONG = new Set(['sangat', 'jauh', 'amat', 'paling']);
const WEAK = new Set(['sedikit', 'agak', 'cukup', 'lumayan', 'terlalu']);
const NEGATE = new Set(['tidak', 'tak', 'kurang', 'belum', 'bukan']);
const POS = new Set(['puas', 'setuju', 'baik', 'lebih baik', 'membaik', 'meningkat', 'naik', 'yakin', 'percaya', 'mendukung', 'senang',
  'mampu', 'layak', 'tepat', 'berhasil', 'optimis', 'bagus', 'efektif', 'adil', 'aman', 'mudah', 'penting', 'bermanfaat', 'positif', 'suka', 'benar', 'sesuai']);
const NEG = new Set(['buruk', 'lebih buruk', 'memburuk', 'menurun', 'turun', 'pesimis', 'sulit', 'gagal', 'jelek', 'berat', 'negatif']);
const NEUTRAL = new Set(['biasa saja', 'biasa', 'sama saja', 'sama', 'tetap', 'tidak berubah', 'netral', 'sedang', 'tidak ada perubahan']);

/**
 * Polaritas −2..+2 atau null dari label ternormalisasi.
 *   "sangat tidak puas" → −2, "kurang puas" → −1, "cukup puas" → +1,
 *   "jauh meningkat" → +2, "sedikit menurun" → −1, "sama saja" → 0, "ya" → null.
 */
function polarity(norm) {
  let s = String(norm == null ? '' : norm).trim();
  if (!s) return null;
  if (NEUTRAL.has(s)) return 0;
  s = s.replace(/^sama sekali tidak\b/, 'sangat tidak');
  const tokens = s.split(' ');
  let strength = 1;
  let negated = false;
  let i = 0;
  while (i < tokens.length) {
    const t = tokens[i];
    if (STRONG.has(t)) strength = 2;
    else if (WEAK.has(t)) strength = 1;
    else if (NEGATE.has(t)) negated = !negated;
    else break;
    i += 1;
  }
  let rest = tokens.slice(i);
  if (rest.length > 1 && rest[rest.length - 1] === 'sekali') {
    strength = 2;
    rest = rest.slice(0, -1);
  }
  const body = rest.join(' ');
  let base = null;
  if (POS.has(body)) base = 1;
  else if (NEG.has(body)) base = -1;
  if (base === null) return null;
  return base * strength * (negated ? -1 : 1);
}

/**
 * Deteksi Likert atas kategori SUBSTANTIF (tag null) dalam urutan kuesioner.
 * Butuh ≥ 2 polaritas diketahui, ada yang > 0 dan < 0, dan monoton.
 * @returns {{ positiveFirst: boolean, polarity: Array<number|null> }|null}
 */
function detectLikert(categories) {
  const list = Array.isArray(categories) ? categories : [];
  const pol = list.map((c) => (c && c.tag == null ? polarity(c.norm != null ? c.norm : normalizeLabel(c.label)) : null));
  const known = pol.filter((p) => p !== null);
  if (known.length < 2) return null;
  if (!known.some((p) => p > 0) || !known.some((p) => p < 0)) return null;
  let nonIncreasing = true;
  let nonDecreasing = true;
  for (let i = 1; i < known.length; i++) {
    if (known[i] > known[i - 1]) nonIncreasing = false;
    if (known[i] < known[i - 1]) nonDecreasing = false;
  }
  if (nonIncreasing) return { positiveFirst: true, polarity: pol };
  if (nonDecreasing) return { positiveFirst: false, polarity: pol };
  return null;
}

function splitGroups(categories) {
  const sub = [];
  const other = [];
  const bottom = [];
  for (const c of categories) {
    if (c.tag == null) sub.push(c);
    else if (c.tag === 'OTHER') other.push(c);
    else if (BOTTOM_TAGS.includes(c.tag)) bottom.push(c);
    else sub.push(c);
  }
  bottom.sort((a, b) => (BOTTOM_TAGS.indexOf(a.tag) - BOTTOM_TAGS.indexOf(b.tag)) || (a.order - b.order));
  return { sub, other, bottom };
}

function countOf(counts, key) {
  if (!counts) return 0;
  if (counts instanceof Map) return counts.get(key) || 0;
  return counts[key] || 0;
}

/**
 * Urutan tampil ATAS → BAWAH.
 * @param {Array} categories hasil questionCategories().categories
 * @param {{ mode?: 'auto'|'questionnaire'|'value', kind: string, currentCounts?: Map<string,number> }} opts
 * @returns {{ order_mode: 'likert'|'scale'|'value'|'questionnaire', categories: Array }} kategori diberi .polarity
 */
function orderCategories(categories, opts = {}) {
  const mode = opts.mode || 'auto';
  const kind = opts.kind || 'choice';
  const { sub, other, bottom } = splitGroups(Array.isArray(categories) ? categories : []);
  const likert = detectLikert(sub);
  let orderMode;
  if (mode === 'questionnaire' || mode === 'value') orderMode = mode;
  else if (kind === 'scale' || kind === 'numeric') orderMode = 'scale';
  else if (likert) orderMode = 'likert';
  else if (kind === 'matrix') orderMode = 'questionnaire';
  else orderMode = 'value';

  const withPol = (c, p) => ({ ...c, polarity: p === undefined ? null : p });
  const polOf = new Map(sub.map((c, i) => [c.key, likert ? likert.polarity[i] : null]));
  const keepPolarity = !!likert && (orderMode === 'likert' || orderMode === 'questionnaire');
  let ordered;
  if (orderMode === 'scale') {
    ordered = [...sub].sort((a, b) => {
      const fa = Number.isFinite(a.numeric);
      const fb = Number.isFinite(b.numeric);
      if (fa && fb) return (b.numeric - a.numeric) || (a.order - b.order);
      if (fa) return -1;
      if (fb) return 1;
      return a.order - b.order;
    });
  } else if (orderMode === 'likert') {
    ordered = likert.positiveFirst ? [...sub] : [...sub].reverse();
  } else if (orderMode === 'value') {
    const counts = opts.currentCounts;
    ordered = [...sub].sort((a, b) => (countOf(counts, b.key) - countOf(counts, a.key)) || (a.order - b.order));
  } else {
    ordered = [...sub];
  }
  const out = [
    ...ordered.map((c) => withPol(c, keepPolarity ? polOf.get(c.key) : null)),
    ...other.map((c) => withPol(c, null)),
    ...bottom.map((c) => withPol(c, null)),
  ];
  return { order_mode: orderMode, categories: out };
}

/**
 * Urutan kolom tabel silang KIRI → KANAN: Likert positif dulu; skala menaik;
 * nominal sesuai kuesioner; lalu OTHER, lalu BOTTOM_TAGS ("Menolak menjawab"
 * paling kanan, sebelum TOTAL).
 * @returns {{ order_mode: 'likert'|'scale'|'questionnaire', categories: Array }}
 */
function orderColumns(categories, kind) {
  const { sub, other, bottom } = splitGroups(Array.isArray(categories) ? categories : []);
  const likert = kind === 'scale' || kind === 'numeric' ? null : detectLikert(sub);
  let orderMode;
  let ordered;
  if (kind === 'scale' || kind === 'numeric') {
    orderMode = 'scale';
    ordered = [...sub].sort((a, b) => {
      const fa = Number.isFinite(a.numeric);
      const fb = Number.isFinite(b.numeric);
      if (fa && fb) return (a.numeric - b.numeric) || (a.order - b.order);
      if (fa) return -1;
      if (fb) return 1;
      return a.order - b.order;
    });
  } else if (likert) {
    orderMode = 'likert';
    ordered = likert.positiveFirst ? [...sub] : [...sub].reverse();
  } else {
    orderMode = 'questionnaire';
    ordered = [...sub];
  }
  const polOf = new Map(sub.map((c, i) => [c.key, likert ? likert.polarity[i] : null]));
  return {
    order_mode: orderMode,
    categories: [
      ...ordered.map((c) => ({ ...c, polarity: likert ? polOf.get(c.key) : null })),
      ...other.map((c) => ({ ...c, polarity: null })),
      ...bottom.map((c) => ({ ...c, polarity: null })),
    ],
  };
}

module.exports = {
  OTHER_KEY,
  OTHER_LABEL,
  BOTTOM_TAGS,
  kindOf,
  numericKey,
  questionCategories,
  matrixRows,
  polarity,
  detectLikert,
  orderCategories,
  orderColumns,
};
