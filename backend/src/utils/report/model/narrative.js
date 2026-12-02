/**
 * report/model/narrative.js — narasi otomatis bergaya templat (PLAN §5 WP4.4).
 *
 * Murni, berbahasa Indonesia. Angka lewat fmtNarrNum + " persen"; jumlah grup
 * lewat displaySum (aturan jumlah tampilan, PLAN C8); setiap keluaran melewati
 * sanitizeText. narrateAll dipakai editor (bundle), deck, dan crosstab-preview
 * dengan masukan yang sama sehingga hasilnya identik (PLAN G7).
 */
'use strict';

const crypto = require('crypto');
const { displaySum, fmtNarrNum, fmtDec, round1, sanitizeText } = require('../format');
const { narrativeKey, isNarrativeKey } = require('../contracts');
const { categoryRole, currentSeries, wavesLimits, isNum } = require('./roles');
const { resolveSlideKind, shownSeries, prefsFromConfig, isRating10, RATING_MIN, RATING_MAX } = require('./slideKinds');

const PERSEN = 'persen';
const MATRIX_MAX_ROWS = 4;
const TOP_N = 3;
/** Selisih minimum agar disebut naik/turun (nilai 1 desimal → praktis ≠ 0). */
const TREND_EPS = 0.05;

const num = (x) => `${fmtNarrNum(x)} ${PERSEN}`;
const quote = (s) => `"${s}"`;

/** sha1 teks yang dinormalisasi spasinya, 12 heksadesimal pertama (methodology §3.8). */
function narrativeHash(text) {
  const norm = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return crypto.createHash('sha1').update(norm).digest('hex').slice(0, 12);
}

/** ['A'] → '"A"'; ['A','B'] → '"A" atau "B"'; ['A','B','C'] → '"A", "B", atau "C"'. */
function quotedList(labels, conj) {
  const q = labels.map(quote);
  if (q.length <= 1) return q[0] || '';
  if (q.length === 2) return `${q[0]} ${conj} ${q[1]}`;
  return `${q.slice(0, -1).join(', ')}, ${conj} ${q[q.length - 1]}`;
}

function label(cat) {
  return String(cat && cat.label != null ? cat.label : (cat && cat.key) || '');
}

/** Indeks kategori substantif dengan nilai > 0, urut nilai turun (seri → urutan tampilan). */
function topSubstantive(categories, values, limit = TOP_N) {
  return categories
    .map((c, i) => ({ i, v: values[i], role: categoryRole(c) }))
    .filter((x) => x.role === 'substantive' && isNum(x.v) && x.v > 0)
    .sort((a, b) => (b.v - a.v) || (a.i - b.i))
    .slice(0, limit)
    .map((x) => x.i);
}

/** S4: "Sisanya, {r} persen, menjawab "{A / B}"." atas kategori non-substantif + lainnya > 0. */
function restSentence(categories, values, { includeIdx = null } = {}) {
  const idxs = categories
    .map((c, i) => i)
    .filter((i) => (includeIdx ? includeIdx(i) : categoryRole(categories[i]) !== 'substantive'))
    .filter((i) => isNum(values[i]) && values[i] > 0);
  if (!idxs.length) return null;
  const r = displaySum(values, idxs);
  if (!isNum(r) || r <= 0) return null;
  return `Sisanya, ${num(r)}, menjawab ${quote(idxs.map((i) => label(categories[i])).join(' / '))}.`;
}

function averageSentence(mw, seriesIndex) {
  const avg = Array.isArray(mw.average) ? mw.average[seriesIndex] : null;
  return isNum(avg) ? `Rata-rata penilaian ${fmtDec(avg)}.` : null;
}

/** Kalimat tren: bandingkan metrik gelombang ini dengan seri tampil sebelumnya. */
function trendSentence(cur, prev, prevCode) {
  if (!isNum(cur) || !isNum(prev)) return null;
  const delta = round1(cur - prev);
  const code = prevCode ? String(prevCode) : 'sebelumnya';
  if (Math.abs(delta) >= TREND_EPS) {
    return `Dibandingkan survei ${code}, angka ini ${delta > 0 ? 'naik' : 'turun'} ${fmtNarrNum(Math.abs(delta))} poin dari ${num(prev)}.`;
  }
  return `Angka ini relatif sama dengan survei ${code} (${num(prev)}).`;
}

function groupSentence(prefix, total, idxs, categories, values) {
  if (!idxs.length) return null;
  if (idxs.length === 1) {
    const i = idxs[0];
    return `${prefix} ${num(values[i])}${prefix === 'Sebanyak' ? ' responden' : ''} memilih ${quote(label(categories[i]))}.`;
  }
  const parts = idxs.map((i) => `${label(categories[i])} ${num(values[i])}`).join('; ');
  const who = prefix === 'Sebanyak' ? ' responden' : '';
  return `${prefix} ${num(total)}${who} memilih ${quotedList(idxs.map((i) => label(categories[i])), 'atau')} (${parts}).`;
}

function likertIndices(mw) {
  const cats = mw.categories;
  const map = (keys) => (Array.isArray(keys) ? keys : [])
    .map((k) => cats.findIndex((c) => String(c.key) === String(k)))
    .filter((i) => i >= 0);
  return { pos: map(mw.likert && mw.likert.positive_keys), neg: map(mw.likert && mw.likert.negative_keys) };
}

function narrateLikert(mw, cur) {
  const cats = mw.categories;
  const v = cur.values;
  const { pos, neg } = likertIndices(mw);
  const out = [];
  out.push(groupSentence('Sebanyak', displaySum(v, pos), pos, cats, v));
  out.push(groupSentence('Sementara itu,', displaySum(v, neg), neg, cats, v));
  const inGroup = new Set([...pos, ...neg]);
  cats.forEach((c, i) => {
    if (inGroup.has(i) || categoryRole(c) !== 'substantive') return;
    if (isNum(v[i]) && v[i] > 0) out.push(`Adapun ${num(v[i])} menjawab ${quote(label(c))}.`);
  });
  out.push(restSentence(cats, v));
  return { sentences: out, metric: (vals) => displaySum(vals, pos) };
}

function narrateSingle(mw, cur, seriesIndex) {
  const cats = mw.categories;
  const v = cur.values;
  const top = topSubstantive(cats, v);
  const out = [];
  if (top.length) {
    const [a, b, c] = top;
    let s = `Sebanyak ${num(v[a])} responden menjawab ${quote(label(cats[a]))}`;
    if (b !== undefined && c !== undefined) {
      s += `, diikuti ${quote(label(cats[b]))} (${num(v[b])}) dan ${quote(label(cats[c]))} (${num(v[c])})`;
    } else if (b !== undefined) {
      s += `, diikuti ${quote(label(cats[b]))} (${num(v[b])})`;
    }
    out.push(`${s}.`);
  }
  out.push(restSentence(cats, v));
  if (mw.type === 'rating_scale' || mw.type === 'numeric_scale') out.push(averageSentence(mw, seriesIndex));
  const ti = top.length ? top[0] : -1;
  return { sentences: out, metric: (vals) => (ti >= 0 ? vals[ti] : null) };
}

function narrateMultiple(mw, cur) {
  const cats = mw.categories;
  const v = cur.values;
  const top = topSubstantive(cats, v);
  const out = [];
  if (top.length) {
    const [a, b, c] = top;
    let s = `Jawaban yang paling banyak dipilih adalah ${quote(label(cats[a]))} (${num(v[a])})`;
    if (b !== undefined && c !== undefined) {
      s += `, diikuti ${quote(label(cats[b]))} (${num(v[b])}) dan ${quote(label(cats[c]))} (${num(v[c])})`;
    } else if (b !== undefined) {
      s += `, diikuti ${quote(label(cats[b]))} (${num(v[b])})`;
    }
    out.push(`${s}. Responden dapat memilih lebih dari satu jawaban.`);
  }
  const ti = top.length ? top[0] : -1;
  return { sentences: out, metric: (vals) => (ti >= 0 ? vals[ti] : null) };
}

/** Indeks kategori skala 1–10 per kelompok: rendah (1–5) & tinggi (6–10). */
function ratingGroups(categories) {
  const low = [];
  const high = [];
  categories.forEach((c, i) => {
    if (c.tag !== null && c.tag !== undefined) return;
    const k = Number(c.key);
    if (!Number.isInteger(k) || String(k) !== String(c.key).trim()) return;
    if (k >= RATING_MIN && k <= 5) low.push(i);
    else if (k >= 6 && k <= RATING_MAX) high.push(i);
  });
  return { low, high };
}

function narrateRating(mw, cur, seriesIndex) {
  const cats = mw.categories;
  const v = cur.values;
  const { low, high } = ratingGroups(cats);
  const inScale = new Set([...low, ...high]);
  const out = [
    `Sebanyak ${num(displaySum(v, high))} responden memberi nilai 6–10 dan ${num(displaySum(v, low))} memberi nilai 1–5.`,
    restSentence(cats, v, { includeIdx: (i) => !inScale.has(i) }),
    averageSentence(mw, seriesIndex),
  ];
  return { sentences: out, metric: null };
}

function narrateMatrix(mw) {
  const out = [];
  for (const row of (Array.isArray(mw.rows) ? mw.rows : [])) {
    if (out.length >= MATRIX_MAX_ROWS) break;
    const cur = currentSeries(row.series);
    if (!cur || !(cur.n > 0) || !Array.isArray(row.categories)) continue;
    let best = -1;
    row.categories.forEach((c, i) => {
      if (categoryRole(c) === 'nonSubstantive') return;
      const x = cur.values[i];
      if (isNum(x) && x > 0 && (best < 0 || x > cur.values[best])) best = i;
    });
    if (best < 0) continue;
    out.push(`Pada ${quote(String(row.row))}, jawaban terbanyak adalah ${quote(label(row.categories[best]))} (${num(cur.values[best])}).`);
  }
  return { sentences: out, metric: null };
}

const joinSentences = (list) => sanitizeText(list.filter((s) => typeof s === 'string' && s).join(' '));

/**
 * Narasi satu pertanyaan.
 * @param {object} mw        MultiWave (data §4.3)
 * @param {object} [opts]    { kind, series } — kind & seri tampil dari slideKinds;
 *                           bila tak diberikan dihitung dari prefs/wavesCfg.
 */
function narrateQuestion(mw, opts = {}) {
  if (!mw || typeof mw !== 'object') return '';
  const prefs = opts.prefs || {};
  const wavesCfg = opts.wavesCfg;
  const kind = opts.kind || resolveSlideKind({ type: mw.type, id: mw.question_id }, mw, prefs, wavesCfg).kind;
  if (kind === 'matrix' || mw.type === 'matrix') return joinSentences(narrateMatrix(mw).sentences);
  if (!Array.isArray(mw.categories) || !Array.isArray(mw.series)) return '';
  const cur = currentSeries(mw.series);
  if (!cur || !(cur.n > 0) || !Array.isArray(cur.values)) return '';
  const seriesIndex = mw.series.indexOf(cur);
  const shown = opts.series || shownSeries(kind, mw, prefs, wavesCfg);

  let res;
  if (kind === 'rating' && isRating10(mw)) res = narrateRating(mw, cur, seriesIndex);
  else if (mw.type === 'multiple_choice') res = narrateMultiple(mw, cur);
  else if (mw.order_mode === 'likert' && mw.likert) res = narrateLikert(mw, cur);
  else res = narrateSingle(mw, cur, seriesIndex);

  const sentences = res.sentences.slice();
  if (res.metric && (kind === 'question' || kind === 'trend') && shown.length >= 2) {
    const prev = shown[shown.length - 2];
    sentences.push(trendSentence(res.metric(cur.values), Array.isArray(prev.values) ? res.metric(prev.values) : null, prev.wave_code));
  }
  return joinSentences(sentences);
}

/**
 * Narasi tabel silang. Metrik: kelompok positif Likert, atau kolom pertama.
 * Baris low_n dikecualikan kecuali semua baris low_n; baris tanpa nilai dilewati.
 */
function narrateCrosstab(table) {
  if (!table || typeof table !== 'object' || !Array.isArray(table.columns)) return '';
  const base = table.baseline || {};
  if (!(base.n > 0) || !Array.isArray(base.values)) return '';
  const cols = table.columns;
  const posKeys = table.likert && Array.isArray(table.likert.positive_keys) ? table.likert.positive_keys : [];
  const posIdx = posKeys.map((k) => cols.findIndex((c) => String(c.key) === String(k))).filter((i) => i >= 0);
  const useLikert = posIdx.length > 0;
  const metricName = useLikert ? posIdx.map((i) => label(cols[i])).join(' + ') : label(cols[0]);
  const metric = (vals) => {
    if (!Array.isArray(vals)) return null;
    return useLikert ? displaySum(vals, posIdx) : (isNum(vals[0]) ? vals[0] : null);
  };
  const rows = (Array.isArray(table.rows) ? table.rows : [])
    .map((r) => ({ label: String(r.label == null ? '' : r.label), low: !!r.low_n, v: metric(r.values) }))
    .filter((r) => isNum(r.v));
  const notLow = rows.filter((r) => !r.low);
  const pool = notLow.length ? notLow : rows;
  const baseV = metric(base.values);
  if (pool.length < 2 || !isNum(baseV)) return '';
  let max = pool[0];
  let min = pool[0];
  for (const r of pool) {
    if (r.v > max.v) max = r;
    if (r.v < min.v) min = r;
  }
  if (max === min) min = pool.find((r) => r !== max);
  return sanitizeText(`Persentase ${quote(metricName)} tertinggi pada kategori ${max.label} (${num(max.v)}) dan terendah pada ${min.label} (${num(min.v)}), dibandingkan ${num(baseV)} secara keseluruhan. Hasil ini bersifat indikatif karena jumlah responden per kategori terbatas.`);
}

/**
 * Narasi otomatis + hash untuk setiap pertanyaan (kunci qid) dan setiap tabel
 * silang (kunci 'xt:<qid>:<bdId>'; kemunculan pertama menang).
 * @param {object} reportData  ReportData (§3.3) — boleh hanya {crosstabs}
 * @param {object} config      report_config v2 (ternormalisasi) atau v1
 * @returns {{ texts: Object<string,string>, hashes: Object<string,string> }}
 */
function narrateAll(reportData, config) {
  const rd = reportData && typeof reportData === 'object' ? reportData : {};
  const cfg = config && typeof config === 'object' ? config : {};
  const wavesCfg = wavesLimits(rd.waves_config, cfg.waves);
  const texts = {};
  const hashes = {};
  for (const mw of (Array.isArray(rd.trends) ? rd.trends : [])) {
    if (!mw || !isNarrativeKey(String(mw.question_id))) continue;
    const key = narrativeKey.question(mw.question_id);
    if (Object.prototype.hasOwnProperty.call(texts, key)) continue;
    const prefs = prefsFromConfig(cfg, mw.question_id);
    const { kind } = resolveSlideKind({ id: mw.question_id, type: mw.type, text: mw.text }, mw, prefs, wavesCfg);
    texts[key] = narrateQuestion(mw, { kind, prefs, wavesCfg, series: shownSeries(kind, mw, prefs, wavesCfg) });
    hashes[key] = narrativeHash(texts[key]);
  }
  for (const table of (Array.isArray(rd.crosstabs) ? rd.crosstabs : [])) {
    const qid = table && table.target && table.target.question_id;
    const bd = table && table.breakdown && table.breakdown.id;
    if (!qid || !bd) continue;
    const key = narrativeKey.crosstab(qid, bd);
    if (!isNarrativeKey(key) || Object.prototype.hasOwnProperty.call(texts, key)) continue;
    texts[key] = narrateCrosstab(table);
    hashes[key] = narrativeHash(texts[key]);
  }
  return { texts, hashes };
}

module.exports = {
  narrativeHash,
  narrateQuestion,
  narrateCrosstab,
  narrateAll,
  quotedList,
};
