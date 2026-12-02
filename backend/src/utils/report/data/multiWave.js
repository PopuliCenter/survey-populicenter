/**
 * report/data/multiWave.js — distribusi multi-gelombang per pertanyaan
 * (data §3.6, PLAN §3.3). Murni.
 *
 * Gelombang lalu diakumulasi LANGSUNG ke ruang kunci gelombang ini (pemetaan
 * diketahui sebelum pemindaian), sehingga pemetaan banyak-ke-satu pada pilihan
 * ganda dihitung sekali per responden (gabungan), bukan dijumlah.
 *
 * Warna seri & data grafik batang pptxgenjs BUKAN urusan lapisan ini (PLAN C6).
 */
'use strict';

const { pct1, displaySum, fmtDec, joinId } = require('../format');
const { issue, fillMessage } = require('../contracts');
const { toBucketKey } = require('../../aggregateResults');
const { normalizeProvince } = require('../../province');
const { questionCategories, orderCategories, kindOf, numericKey } = require('./categories');
const { THRESHOLDS } = require('./waveMatch');

const TOO_MANY_CATEGORIES = 15;

const MESSAGES = Object.freeze({
  option_unmatched: 'Opsi {labels} pada gelombang {code} ({pct}%) tidak punya padanan di "{q}".',
  wave_low_n: 'Gelombang {code} hanya {n} responden untuk pertanyaan "{q}".',
  mixed_modes: 'Tren "{q}" menggabungkan survei online dan tatap muka.',
});

function shortText(s, max = 80) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function bump(map, key, by = 1) {
  map.set(key, (map.get(key) || 0) + by);
}

function prevKeyOf(type, answer) {
  const a = answer || {};
  if (type === 'indonesia_region') {
    const obj = a.answer_json && typeof a.answer_json === 'object' ? a.answer_json : {};
    if (toBucketKey(obj.province_name) == null) return null;
    return normalizeProvince(obj.province_name) || null;
  }
  const raw = a.answer_value != null ? a.answer_value : a.answer_json;
  const k = toBucketKey(raw);
  if (k == null) return null;
  return type === 'rating_scale' || type === 'numeric_scale' ? numericKey(k) : k;
}

/**
 * Akumulator gelombang lalu, langsung ke kunci gelombang ini.
 * @param {{type: string}} prevQ
 * @param {{ toCur: Map<string,string> } | { identity: true } |
 *         { rows: Map<string, { prevRow: string, toCur: Map<string,string> }> }} mapping
 * @returns {{ add(answer): void, result(): { total, counts: Map, unmatched: Map,
 *             rows?: Map<string, {total, counts, unmatched}> } }}
 */
function createMappedAccumulator(prevQ, mapping) {
  const type = prevQ.type;
  const map = mapping || {};
  const identity = !!map.identity;
  const toCur = map.toCur instanceof Map ? map.toCur : new Map();
  let total = 0;
  const counts = new Map();
  const unmatched = new Map();
  const rowMap = map.rows instanceof Map ? map.rows : null;
  const rowState = rowMap ? new Map([...rowMap.keys()].map((r) => [r, { total: 0, counts: new Map(), unmatched: new Map() }])) : null;
  const target = (k) => (identity ? k : toCur.get(k));

  function add(answer) {
    const a = answer || {};
    if (rowMap) {
      const obj = a.answer_json && typeof a.answer_json === 'object' ? a.answer_json : {};
      for (const [curRow, { prevRow, toCur: rowToCur }] of rowMap) {
        const k = toBucketKey(obj[prevRow]);
        if (k == null) continue;
        const st = rowState.get(curRow);
        st.total += 1;
        const ck = rowToCur instanceof Map ? rowToCur.get(k) : undefined;
        if (ck !== undefined) bump(st.counts, ck);
        else bump(st.unmatched, k);
      }
      return;
    }
    total += 1;
    if (type === 'multiple_choice') {
      const vals = Array.isArray(a.answer_json) ? a.answer_json : [];
      const keys = new Set();
      for (const v of vals) {
        const k = toBucketKey(v);
        if (k != null) keys.add(k);
      }
      const set = new Set();
      for (const k of keys) {
        const ck = target(k);
        if (ck !== undefined) set.add(ck);
        else bump(unmatched, k);
      }
      for (const ck of set) bump(counts, ck);
      return;
    }
    const k = prevKeyOf(type, a);
    if (k == null) return;
    const ck = target(k);
    if (ck !== undefined) bump(counts, ck);
    else bump(unmatched, k);
  }

  function result() {
    if (rowMap) return { total: 0, counts: new Map(), unmatched: new Map(), rows: rowState };
    return { total, counts, unmatched };
  }

  return { add, result };
}

function normalizeCounts(counts, kind) {
  const out = new Map();
  if (!(counts instanceof Map)) return out;
  for (const [k, v] of counts) {
    const key = kind === 'scale' || kind === 'numeric' ? numericKey(k) : k;
    bump(out, key, v);
  }
  return out;
}

function avgFromCounts(counts, keys) {
  let sum = 0;
  let n = 0;
  for (const k of keys) {
    const c = counts.get(k) || 0;
    const v = Number(k);
    if (!c || k === '' || !Number.isFinite(v)) continue;
    sum += v * c;
    n += c;
  }
  return n > 0 ? Math.round((sum / n) * 100) / 100 : null;
}

function likertBlock(categories, series) {
  const posIdx = [];
  const negIdx = [];
  categories.forEach((c, i) => {
    if (c.polarity > 0) posIdx.push(i);
    else if (c.polarity < 0) negIdx.push(i);
  });
  if (!posIdx.length || !negIdx.length) return null;
  return {
    positive_keys: posIdx.map((i) => categories[i].key),
    negative_keys: negIdx.map((i) => categories[i].key),
    positive_sum: series.map((s) => displaySum(s.values, posIdx)),
    negative_sum: series.map((s) => displaySum(s.values, negIdx)),
  };
}

function seriesFor({ keys, counts, total, mappedKeys, meta }) {
  const isMapped = (k) => !mappedKeys || mappedKeys.has(k);
  return {
    ...meta,
    n: total,
    values: keys.map((k) => (isMapped(k) ? pct1(counts.get(k) || 0, total) : null)),
    counts: keys.map((k) => (isMapped(k) ? counts.get(k) || 0 : null)),
  };
}

function prevWarnings(question, pw, unmatched, total, regionLike) {
  const out = [];
  const q = shortText(question.text);
  if (!regionLike && unmatched && unmatched.size > 0) {
    let sumU = 0;
    for (const v of unmatched.values()) sumU += v;
    const label = typeof pw.prevLabel === 'function' ? pw.prevLabel : (k) => k;
    const labels = [...unmatched.keys()].map((k) => `"${label(k)}"`);
    const pct = pct1(sumU, total);
    out.push(issue('option_unmatched', 'warning', fillMessage(MESSAGES.option_unmatched, {
      labels: joinId(labels), code: pw.code, pct: fmtDec(pct), q,
    }), { context: { question_id: question.id, survey_id: pw.survey_id, code: pw.code, keys: [...unmatched.keys()], pct } }));
  }
  if (total < THRESHOLDS.waveLowN) {
    out.push(issue('wave_low_n', 'info', fillMessage(MESSAGES.wave_low_n, { code: pw.code, n: total, q }), {
      context: { question_id: question.id, survey_id: pw.survey_id, code: pw.code, n: total },
    }));
  }
  return out;
}

function mixedModes(series) {
  const modes = new Set(series.map((s) => s.mode).filter((m) => m === 'online' || m === 'tatap_muka'));
  return modes.size > 1;
}

function publicCategory(c) {
  return { key: c.key, label: c.label, tag: c.tag == null ? null : c.tag, polarity: c.polarity == null ? null : c.polarity };
}

/**
 * MultiWave satu pertanyaan (data §4.3). Kategori ATAS → BAWAH; seri TERLAMA →
 * TERBARU dengan gelombang ini terakhir; null = kategori tidak ada di gelombang itu.
 * @param {object} p
 * @param {object} p.question definisi pertanyaan kini
 * @param {object} p.current  createQuestionAccumulator(q, {regionKey:'normalized'}).raw()
 * @param {Array<{ code, survey_id, mode, match: {question_id,status,score}, agg, mappedKeys?: Set|null,
 *                 prevLabel?: Function }>} [p.previous] sudah difilter (cocok dipakai, agg.total > 0), TERLAMA → TERBARU
 * @param {{ code: string, survey_id?: string, mode: string|null }} p.currentWave
 * @param {{ sort?: 'auto'|'questionnaire'|'value' }} [p.prefs]
 */
function buildMultiWave(p) {
  const { question } = p;
  const current = p.current || { total: 0, counts: new Map(), rows: null, sum: 0, nNumeric: 0 };
  const previous = Array.isArray(p.previous) ? p.previous : [];
  const cw = p.currentWave || { code: 'Gelombang ini', mode: null };
  const prefs = p.prefs || {};
  const kind = kindOf(question.type);
  const curMeta = { wave_code: cw.code, survey_id: cw.survey_id != null ? cw.survey_id : null, is_current: true, mode: cw.mode || null };
  const prevMeta = (pw) => ({
    wave_code: pw.code,
    survey_id: pw.survey_id,
    is_current: false,
    mode: pw.mode || null,
  });
  const matchOf = (pw) => (pw.match ? { question_id: pw.match.question_id, status: pw.match.status, score: pw.match.score == null ? null : pw.match.score } : null);

  if (kind === 'matrix') return buildMatrixMultiWave(question, current, previous, curMeta, prevMeta, matchOf, prefs);

  const curCounts = normalizeCounts(current.counts, kind);
  const { categories: cats } = questionCategories(question, curCounts);
  const ordered = orderCategories(cats, { mode: prefs.sort || 'auto', kind, currentCounts: curCounts });
  const categories = ordered.categories;
  const keys = categories.map((c) => c.key);
  const warnings = [];
  const series = [];
  const keySet = new Set(keys);
  for (const pw of previous) {
    const agg = pw.agg || { total: 0, counts: new Map(), unmatched: new Map() };
    const s = seriesFor({ keys, counts: agg.counts, total: agg.total, mappedKeys: pw.mappedKeys || null, meta: prevMeta(pw) });
    s.match = matchOf(pw);
    series.push(s);
    // Pemetaan identitas (angka): nilai lama yang tidak ada di gelombang ini juga "tanpa padanan".
    const unmatched = new Map(agg.unmatched instanceof Map ? agg.unmatched : []);
    if (agg.counts instanceof Map) {
      for (const [k, v] of agg.counts) if (!keySet.has(k)) bump(unmatched, k, v);
    }
    warnings.push(...prevWarnings(question, pw, unmatched, agg.total, kind === 'region'));
  }
  const curSeries = seriesFor({ keys, counts: curCounts, total: current.total, mappedKeys: null, meta: curMeta });
  curSeries.match = null;
  series.push(curSeries);

  const isMixed = mixedModes(series);
  if (isMixed) {
    warnings.push(issue('mixed_modes', 'info', fillMessage(MESSAGES.mixed_modes, { q: shortText(question.text) }), {
      context: { question_id: question.id },
    }));
  }
  const isScale = question.type === 'rating_scale' || question.type === 'numeric_scale';
  const likert = ordered.order_mode === 'likert' || ordered.order_mode === 'questionnaire' ? likertBlock(categories, series) : null;
  let average = null;
  if (isScale) {
    average = [
      ...previous.map((pw) => avgFromCounts((pw.agg && pw.agg.counts) || new Map(), keys.filter((k) => !pw.mappedKeys || pw.mappedKeys.has(k)))),
      current.nNumeric > 0 ? Math.round((current.sum / current.nNumeric) * 100) / 100 : null,
    ];
  }
  return {
    question_id: question.id,
    type: question.type,
    text: question.text,
    order_mode: ordered.order_mode,
    multi: question.type === 'multiple_choice',
    empty: current.total === 0,
    too_many_categories: categories.length > TOO_MANY_CATEGORIES,
    mixed_modes: isMixed,
    categories: categories.map(publicCategory),
    series,
    likert,
    average,
    warnings,
  };
}

function buildMatrixMultiWave(question, current, previous, curMeta, prevMeta, matchOf, prefs) {
  const rowsCur = current.rows instanceof Map ? current.rows : new Map();
  const observed = new Map();
  for (const st of rowsCur.values()) for (const [k, v] of st.counts) bump(observed, k, v);
  const qc = questionCategories(question, observed);
  const mode = prefs.sort === 'value' ? 'questionnaire' : (prefs.sort || 'auto');
  const ordered = orderCategories(qc.categories, { mode, kind: 'matrix' });
  const categories = ordered.categories;
  const keys = categories.map((c) => c.key);
  const allWarnings = [];
  const rows = (qc.rows || []).map((rowName) => {
    const st = rowsCur.get(rowName) || { total: 0, counts: new Map() };
    const warnings = [];
    const series = [];
    for (const pw of previous) {
      const prow = pw.agg && pw.agg.rows instanceof Map ? pw.agg.rows.get(rowName) : null;
      if (!prow || prow.total <= 0) continue;
      const s = seriesFor({ keys, counts: prow.counts, total: prow.total, mappedKeys: pw.mappedKeys || null, meta: prevMeta(pw) });
      s.match = matchOf(pw);
      series.push(s);
      warnings.push(...prevWarnings({ ...question, text: `${question.text} — ${rowName}` }, pw, prow.unmatched, prow.total, false));
    }
    const cs = seriesFor({ keys, counts: st.counts, total: st.total, mappedKeys: null, meta: curMeta });
    cs.match = null;
    series.push(cs);
    allWarnings.push(...warnings);
    return {
      row: rowName,
      categories: categories.map(publicCategory),
      series,
      likert: ordered.order_mode === 'likert' || ordered.order_mode === 'questionnaire' ? likertBlock(categories, series) : null,
      average: null,
      warnings,
    };
  });
  const isMixed = rows.some((r) => mixedModes(r.series));
  return {
    question_id: question.id,
    type: question.type,
    text: question.text,
    order_mode: ordered.order_mode,
    multi: false,
    empty: current.total === 0,
    too_many_categories: categories.length > TOO_MANY_CATEGORIES,
    mixed_modes: isMixed,
    rows,
    warnings: isMixed
      ? [issue('mixed_modes', 'info', fillMessage(MESSAGES.mixed_modes, { q: shortText(question.text) }), { context: { question_id: question.id } })]
      : [],
  };
}

function sourceOf(mw, row) {
  if (row != null && Array.isArray(mw.rows)) return mw.rows.find((r) => r.row === row) || null;
  return mw;
}

/**
 * Grafik garis (gelombang di sumbu x), TERLAMA → TERBARU.
 * @returns {{ labels: string[], series: Array<{ name, key, tag, polarity, values: Array<number|null> }> }}
 */
function toLineChartData(mw, { maxWaves = 12, keys = null, row = null } = {}) {
  const src = mw ? sourceOf(mw, row) : null;
  if (!src || !Array.isArray(src.series) || !Array.isArray(src.categories)) return { labels: [], series: [] };
  const ser = src.series.slice(-Math.max(1, maxWaves));
  const wanted = Array.isArray(keys) ? new Set(keys.map(String)) : null;
  return {
    labels: ser.map((s) => s.wave_code),
    series: src.categories
      .map((c, i) => ({ c, i }))
      .filter(({ c }) => !wanted || wanted.has(c.key))
      .map(({ c, i }) => ({ name: c.label, key: c.key, tag: c.tag, polarity: c.polarity, values: ser.map((s) => s.values[i]) })),
  };
}

/**
 * Gelembung tren top-box (jumlah kategori positif) per gelombang, TERLAMA → TERBARU.
 * null bila bukan Likert.
 * @returns {Array<{ wave_code: string, value: number|null, is_current: boolean }>|null}
 */
function toTopBoxTrend(mw, { maxWaves = 12, row = null } = {}) {
  const src = mw ? sourceOf(mw, row) : null;
  if (!src || !src.likert || !Array.isArray(src.series)) return null;
  const start = Math.max(0, src.series.length - Math.max(1, maxWaves));
  return src.series.slice(start).map((s, i) => ({
    wave_code: s.wave_code,
    value: src.likert.positive_sum[start + i],
    is_current: !!s.is_current,
  }));
}

/**
 * Tabel skala per gelombang (slide rating): baris TERBARU dulu; kolom nilai skala
 * menaik dengan subtotal kelompok setelah anggota terakhirnya; subtotal mengikuti
 * aturan jumlah tampilan (PLAN C8); n = total seri.
 * @param {{ maxWaves?: number, groups?: Array<{label, from, to}> }} [opts]
 *        kelompok bawaan (1-5)/(6-10) hanya bila skalanya 1..10
 * @returns {{ columns: Array<{key, label, group?: true}>, rows: Array<{wave_code, is_current, n, values}> }}
 */
function scaleWaveTable(mw, opts = {}) {
  const maxWaves = Number.isInteger(opts.maxWaves) && opts.maxWaves > 0 ? opts.maxWaves : 12;
  if (!mw || !Array.isArray(mw.categories) || !Array.isArray(mw.series)) return { columns: [], rows: [] };
  const indexed = mw.categories.map((c, i) => ({ c, i, v: c.key !== '' ? Number(c.key) : NaN }));
  const numeric = indexed.filter((x) => Number.isFinite(x.v)).sort((a, b) => a.v - b.v);
  const other = indexed.filter((x) => !Number.isFinite(x.v));
  let groups = Array.isArray(opts.groups) ? opts.groups : null;
  if (!groups) {
    const vals = numeric.map((x) => x.v);
    groups = vals.length && Math.min(...vals) === 1 && Math.max(...vals) === 10
      ? [{ label: '(1-5)', from: 1, to: 5 }, { label: '(6-10)', from: 6, to: 10 }]
      : [];
  }
  const cols = [];
  for (const x of numeric) {
    cols.push({ key: x.c.key, label: x.c.label, idx: [x.i] });
    for (const g of groups) {
      const members = numeric.filter((y) => y.v >= g.from && y.v <= g.to);
      if (members.length && members[members.length - 1] === x) {
        cols.push({ key: `group:${g.from}-${g.to}`, label: g.label, group: true, idx: members.map((y) => y.i) });
      }
    }
  }
  for (const x of other) cols.push({ key: x.c.key, label: x.c.label, idx: [x.i] });
  const ser = mw.series.slice(-maxWaves).reverse();
  return {
    columns: cols.map((c) => (c.group ? { key: c.key, label: c.label, group: true } : { key: c.key, label: c.label })),
    rows: ser.map((s) => ({
      wave_code: s.wave_code,
      is_current: !!s.is_current,
      n: s.n,
      values: cols.map((c) => (c.group ? displaySum(s.values, c.idx) : (s.values[c.idx[0]] == null ? null : s.values[c.idx[0]]))),
    })),
  };
}

module.exports = {
  createMappedAccumulator,
  buildMultiWave,
  toLineChartData,
  toTopBoxTrend,
  scaleWaveTable,
  TOO_MANY_CATEGORIES,
};
