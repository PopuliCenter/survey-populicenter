/**
 * report/model/roles.js — peran kategori & seri, dan pembantu MultiWave yang
 * dipakai bersama oleh narasi dan pembangun model (WP4).
 *
 * Murni: tanpa DB, tanpa pptxgenjs.
 */
'use strict';

const { categoryRoleForTag } = require('../contracts');

/** Batas bawaan gelombang (data §1): chart_max 1..8, line_max 2..24, history_max 1..24. */
const WAVE_DEFAULTS = Object.freeze({ chart_max: 7, line_max: 12, history_max: 12 });

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

function clampInt(v, lo, hi, dflt) {
  const n = Number.parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(hi, Math.max(lo, n));
}

/**
 * Batas gelombang efektif. Sumber: reportData.waves_config (dibangun dari
 * konfigurasi yang sama), lalu config.waves, lalu bawaan.
 */
function wavesLimits(...sources) {
  const src = sources.find((s) => s && typeof s === 'object') || {};
  return {
    chart_max: clampInt(src.chart_max, 1, 8, WAVE_DEFAULTS.chart_max),
    line_max: clampInt(src.line_max, 2, 24, WAVE_DEFAULTS.line_max),
    history_max: clampInt(src.history_max, 1, 24, WAVE_DEFAULTS.history_max),
  };
}

/** Peran kategori dari objek kategori MultiWave ({tag}). */
function categoryRole(cat) {
  return categoryRoleForTag(cat ? cat.tag : null);
}

/** Peran seri grafik batang: gelombang ini = 'current', lainnya 'previous'. */
function seriesRole(series) {
  return series && series.is_current ? 'current' : 'previous';
}

/** Seri gelombang ini (is_current), atau seri terakhir bila tidak ditandai. */
function currentSeries(seriesList) {
  const list = Array.isArray(seriesList) ? seriesList : [];
  return list.find((s) => s && s.is_current) || list[list.length - 1] || null;
}

/**
 * Seri MultiWave yang "punya data", lama → baru, gelombang ini selalu terakhir.
 * Seri sebelumnya tanpa responden (n = 0) atau tanpa satu pun nilai dibuang.
 */
function dataSeries(seriesList) {
  const list = Array.isArray(seriesList) ? seriesList.filter(Boolean) : [];
  const cur = currentSeries(list);
  const prev = list.filter((s) => s !== cur && isNum(s.n) && s.n > 0
    && Array.isArray(s.values) && s.values.some(isNum));
  return cur ? [...prev, cur] : prev;
}

/** Seri data pertanyaan (matriks: baris pertama sebagai acuan gelombang). */
function questionDataSeries(mw) {
  if (!mw) return [];
  if (mw.type === 'matrix') {
    const row = Array.isArray(mw.rows) ? mw.rows[0] : null;
    return row ? dataSeries(row.series) : [];
  }
  return dataSeries(mw.series);
}

/** n gelombang ini (matriks: n terbesar antarbaris). */
function currentN(mw) {
  if (!mw) return 0;
  if (mw.type === 'matrix') {
    const ns = (Array.isArray(mw.rows) ? mw.rows : [])
      .map((r) => currentSeries(r.series))
      .map((s) => (s && isNum(s.n) ? s.n : 0));
    return ns.length ? Math.max(...ns) : 0;
  }
  const cur = currentSeries(mw.series);
  return cur && isNum(cur.n) ? cur.n : 0;
}

/** Indeks kategori berdasarkan kunci (−1 bila tidak ada). */
function indexOfKey(categories, key) {
  return (Array.isArray(categories) ? categories : []).findIndex((c) => c && String(c.key) === String(key));
}

module.exports = {
  WAVE_DEFAULTS,
  wavesLimits,
  categoryRole,
  seriesRole,
  currentSeries,
  dataSeries,
  questionDataSeries,
  currentN,
  indexOfKey,
  isNum,
};
