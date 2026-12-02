/**
 * report/model/slideKinds.js — pemilihan jenis slide per pertanyaan, seri yang
 * ditampilkan, kurung jumlah, dan sembunyi-otomatis (PLAN §5 WP4.1–4.3).
 *
 * Satu sumber keputusan untuk narasi (narrateAll) DAN model (buildReportModel),
 * agar narasi otomatis di editor = narasi di deck (PLAN G7).
 *
 * Murni: tanpa DB, tanpa pptxgenjs.
 */
'use strict';

const { issue, fillMessage, MESSAGES } = require('../contracts');
const { currentSeries, dataSeries, questionDataSeries, wavesLimits } = require('./roles');

const RATING_MIN = 1;
const RATING_MAX = 10;
/** Kurung jumlah hanya untuk grafik dengan kategori ≤ 7 (theme §8.3). */
const BRACKETS_MAX_CATEGORIES = 7;

const isInt = (s) => /^-?\d+$/.test(String(s));

/**
 * Skala penilaian 1–10: kategori angka bulat (tanpa tag) tepat mencakup 1..10.
 * Diturunkan dari MultiWave (data membangun kategori rating dari options.min..max),
 * sehingga narasi (tanpa daftar pertanyaan) dan model memutuskan hal yang sama.
 */
function isRating10(mw) {
  if (!mw || mw.type !== 'rating_scale' || !Array.isArray(mw.categories)) return false;
  const nums = mw.categories
    .filter((c) => c && (c.tag === null || c.tag === undefined) && isInt(c.key))
    .map((c) => Number(c.key));
  if (!nums.length) return false;
  const set = new Set(nums);
  if (Math.min(...nums) !== RATING_MIN || Math.max(...nums) !== RATING_MAX) return false;
  for (let v = RATING_MIN; v <= RATING_MAX; v++) if (!set.has(v)) return false;
  return true;
}

/**
 * Preferensi tampilan pertanyaan dari ResolvedQuestion ATAU dari config mentah.
 * @returns {{ chart: string, trend: boolean, brackets: string, role: 'profile'|'result' }}
 */
function questionPrefs(rq) {
  const r = rq && typeof rq === 'object' ? rq : {};
  return {
    chart: typeof r.chart === 'string' && r.chart ? r.chart : 'auto',
    trend: r.trend !== false,
    brackets: r.brackets === 'hide' ? 'hide' : 'auto',
    role: r.role === 'profile' ? 'profile' : 'result',
  };
}

/** Preferensi dari config v2 (questions[qid], demographics) — dipakai narrateAll. */
function prefsFromConfig(config, qid) {
  const cfg = config && typeof config === 'object' ? config : {};
  const q = cfg.questions && typeof cfg.questions === 'object' && cfg.questions[qid] && typeof cfg.questions[qid] === 'object'
    ? cfg.questions[qid]
    : {};
  const demo = Array.isArray(cfg.demographics) ? cfg.demographics : [];
  return questionPrefs({ ...q, role: demo.includes(qid) ? 'profile' : 'result' });
}

/**
 * Jenis slide pertanyaan (PLAN §5 WP4.1).
 *   matrix                                               → matrix (gelombang ini saja)
 *   rating_scale 1–10 dan chart ∈ {auto, rating_table}   → rating
 *   chart 'line' + trend + seri ≥ 2                      → trend
 *   chart 'line' dengan seri < 2                         → question + W_TREND_NO_WAVES
 *   selain itu                                           → question
 * Pertanyaan profil selalu panel batang (kind 'question', gelombang ini saja).
 * @returns {{ kind: 'question'|'trend'|'rating'|'matrix', warnings: Issue[] }}
 */
function resolveSlideKind(question, mw, rq, _wavesCfg) {
  const type = (question && question.type) || (mw && mw.type);
  const prefs = questionPrefs(rq);
  const warnings = [];
  if (type === 'matrix') return { kind: 'matrix', warnings };
  if (prefs.role === 'profile') return { kind: 'question', warnings };
  if (type === 'rating_scale' && isRating10(mw) && (prefs.chart === 'auto' || prefs.chart === 'rating_table')) {
    return { kind: 'rating', warnings };
  }
  if (prefs.chart === 'line') {
    const series = questionDataSeries(mw);
    if (prefs.trend && series.length >= 2) return { kind: 'trend', warnings };
    if (series.length < 2) {
      const qid = (question && question.id) || (mw && mw.question_id) || '';
      const text = (rq && rq.question_text) || (question && question.text) || (mw && mw.text) || '';
      warnings.push(issue('W_TREND_NO_WAVES', 'warning', fillMessage(MESSAGES.W_TREND_NO_WAVES, { q: text }), {
        path: `questions.${qid}.chart`,
        slideKey: `q:${qid}`,
        context: { question_id: qid },
      }));
    }
  }
  return { kind: 'question', warnings };
}

/**
 * Seri yang ditampilkan di slide, lama → baru (gelombang ini terakhir).
 *   question: trend ? seri data terakhir chart_max : [gelombang ini]; wilayah & profil: gelombang ini
 *   trend:    seri data terakhir line_max
 *   rating:   trend ? seri data terakhir line_max : [gelombang ini]
 *   matrix:   gelombang ini (per baris)
 */
function shownSeries(kind, mw, rq, wavesCfg) {
  const lim = wavesLimits(wavesCfg);
  const prefs = questionPrefs(rq);
  if (!mw) return [];
  if (kind === 'matrix') {
    const row = Array.isArray(mw.rows) ? mw.rows[0] : null;
    const cur = row ? currentSeries(row.series) : null;
    return cur ? [cur] : [];
  }
  const all = dataSeries(mw.series);
  const cur = currentSeries(mw.series);
  const single = cur ? [cur] : [];
  if (kind === 'trend') return all.slice(-lim.line_max);
  if (kind === 'rating') return prefs.trend ? all.slice(-lim.line_max) : single;
  if (prefs.role === 'profile' || mw.type === 'indonesia_region') return single;
  return prefs.trend ? all.slice(-lim.chart_max) : single;
}

/** Sembunyi-otomatis (PLAN §5 WP4.2): pertanyaan angka dengan terlalu banyak nilai. */
function autoHidden(question, mw) {
  const type = (question && question.type) || (mw && mw.type);
  return type === 'numeric_scale' && !!(mw && mw.too_many_categories);
}

function contiguousRange(idxs) {
  if (idxs.length < 2) return null;
  const sorted = [...idxs].sort((a, b) => a - b);
  for (let i = 1; i < sorted.length; i++) if (sorted[i] !== sorted[i - 1] + 1) return null;
  return { from: sorted[0], to: sorted[sorted.length - 1] };
}

/**
 * Kurung jumlah (PLAN §5 WP4.3): [{from,to}] atas kunci positif dan negatif
 * (indeks tampilan), bila order_mode likert, tiap kelompok ≥ 2 kunci yang
 * bersebelahan, kategori ≤ 7, bukan pilihan ganda, dan brackets ≠ 'hide'.
 * Selain itu [].
 */
function computeBrackets(question, mw, rq) {
  const type = (question && question.type) || (mw && mw.type);
  const prefs = questionPrefs(rq);
  if (!mw || mw.order_mode !== 'likert' || !mw.likert) return [];
  if (type === 'multiple_choice' || prefs.brackets === 'hide') return [];
  const cats = Array.isArray(mw.categories) ? mw.categories : [];
  if (!cats.length || cats.length > BRACKETS_MAX_CATEGORIES) return [];
  const idx = (keys) => (Array.isArray(keys) ? keys : []).map((k) => cats.findIndex((c) => String(c.key) === String(k)));
  const pos = idx(mw.likert.positive_keys);
  const neg = idx(mw.likert.negative_keys);
  if (pos.includes(-1) || neg.includes(-1)) return [];
  const a = contiguousRange(pos);
  const b = contiguousRange(neg);
  if (!a || !b) return [];
  return [a, b].sort((x, y) => x.from - y.from);
}

module.exports = {
  RATING_MIN,
  RATING_MAX,
  BRACKETS_MAX_CATEGORIES,
  isRating10,
  questionPrefs,
  prefsFromConfig,
  resolveSlideKind,
  shownSeries,
  autoHidden,
  computeBrackets,
};
