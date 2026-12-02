/**
 * report/layout/common.js — pembantu tata letak bersama (theme §7, §12). Murni.
 *
 * Bentuk elemen DeckSpec (urutan kunci mengikuti fixture WP0, karena hash slide
 * = sha1(JSON.stringify(slide))):
 *   ph    { type, ph, box|null, paras }
 *   text  { type, name, box, paras, style }
 *   shape { type, name, shape, box, fill, line, shadow, paras, style }
 *   chart { type, name, box, chart }
 *   table { type, name, box, table }
 *   image { type, name, asset, [uploadKey], box, transparency, sizing }
 *   map   { type, name, box, scope, fill, shadow, svg }
 */
'use strict';

const { sanitizeText, toUpperId, fmtDec } = require('../format');
const { textWidthIn, wrapLines, fitText } = require('../theme/textFit');

const r3 = (n) => Math.round(n * 1000) / 1000;
const r4 = (n) => Math.round(n * 10000) / 10000;
const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const box = (x, y, w, h) => ({ x: r3(x), y: r3(y), w: r3(Math.max(0, w)), h: r3(Math.max(0, h)) });
const ZERO_INSET = Object.freeze({ l: 0, r: 0, t: 0, b: 0 });
const DEFAULT_INSET = Object.freeze({ l: 0.1, r: 0.1, t: 0.05, b: 0.05 });
const LINE_H = 1.2;

/** Bersihkan string pengguna (idempoten). */
function clean(s) {
  return sanitizeText(s == null ? '' : s);
}

/** Bersihkan + huruf kapital gaya Indonesia. */
function upper(s) {
  return toUpperId(clean(s)).trim();
}

/** Buang kunci bernilai undefined (agar JSON & hash stabil). */
function compact(o) {
  const out = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out;
}

function run(text, o = {}) {
  return compact({ text: clean(text), ...o });
}

function para(runs, o = {}) {
  return compact({ runs: Array.isArray(runs) ? runs : [runs], ...o });
}

function style(o = {}) {
  return {
    font: 'body', size: 12, color: '000000', bold: false, align: 'left', valign: 'top',
    inset: { ...DEFAULT_INSET }, fill: null, ...o,
  };
}

function phEl(name, paras, b = null) {
  return { type: 'ph', ph: name, box: b, paras };
}

function textEl(name, b, paras, st) {
  return { type: 'text', name, box: b, paras, style: style(st) };
}

function shapeEl({ name, shape, box: b, fill = null, line = null, shadow = null, paras = null, style: st = null }) {
  return { type: 'shape', name, shape, box: b, fill, line, shadow, paras, style: st ? style(st) : null };
}

const chartName = (slideKey, n) => `pc-chart:${slideKey}:${n}`;
const tableName = (slideKey, n) => `pc-table:${slideKey}:${n}`;

/** Teks pertanyaan + satuan templat " (%)" bila belum ada. */
function withPercent(q) {
  const t = clean(q).trim();
  if (!t) return '(%)';
  return /\(%\)\s*$/.test(t) ? t : `${t} (%)`;
}

/** Nilai tampilan label grafik (pratinjau web): "38,3"; null → "". */
function displayValues(values) {
  return values.map((v) => (Number.isFinite(v) ? fmtDec(v) : ''));
}

/** null untuk nilai bukan angka hingga (NaN/undefined → null). */
function numOrNull(v) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function sameBox(a, b) {
  return !!a && !!b && ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < 0.0005);
}

// ── Penyesuaian teks ──────────────────────────────────────────────────────────

const TITLE_BOX = Object.freeze({ x: 0.692, y: 0.6, w: 9.54, h: 0.64 });
const TITLE_TWO_LINE_BOX = Object.freeze({ x: 0.692, y: 0.45, w: 9.54, h: 1.0 });

/**
 * Judul slide (theme §12): satu baris 28 → 26 → 24; bila tetap tidak muat,
 * dua baris 28 (lalu 24) di kotak (0,692; 0,45; 9,54 × 1,0) dan konten bawah
 * bergeser 0,30. Run tanpa `size` = ukuran master (28).
 * @returns {{text, paras, box, shift, size, overflow}}
 */
function fitTitle(rawTitle, { baseBox = TITLE_BOX, masterSize = 28 } = {}) {
  const text = upper(rawTitle);
  const inner = baseBox.w - 0.2;
  const mk = (size) => [para(run(text, size === masterSize ? {} : { size }))];
  for (const size of [28, 26, 24]) {
    if (textWidthIn(text, size, 'title', true) <= inner) return { text, paras: mk(size), box: null, shift: 0, size, overflow: false };
  }
  for (const size of [28, 26, 24]) {
    const lines = wrapLines(text, TITLE_TWO_LINE_BOX.w - 0.2, size, 'title', true);
    if (lines <= 2) return { text, paras: mk(size), box: box(TITLE_TWO_LINE_BOX.x, TITLE_TWO_LINE_BOX.y, TITLE_TWO_LINE_BOX.w, TITLE_TWO_LINE_BOX.h), shift: 0.3, size, overflow: false };
  }
  return { text, paras: mk(24), box: box(TITLE_TWO_LINE_BOX.x, TITLE_TWO_LINE_BOX.y, TITLE_TWO_LINE_BOX.w, TITLE_TWO_LINE_BOX.h), shift: 0.3, size: 24, overflow: true };
}

/**
 * Kotak pertanyaan (theme §12.3). Ukuran [16..12]; > 2 baris pada 16 di kotak
 * sempit → lebarkan ke (1,0; y; 8,8). Tinggi = clamp(baris·ukuran·1,2/72 + 0,1,
 * minH, maxH). Kembali box null bila sama dengan kotak master.
 */
function fitQuestion(question, {
  master, wide = null, sizes = [16, 15, 14, 13, 12], shift = 0, minH = master.h, maxH = 1.0, maxNarrowLines = 2,
}) {
  const text = withPercent(question);
  const y = master.y + shift;
  const tryBox = (x, w) => {
    for (const size of sizes) {
      const lines = wrapLines(text, w - 0.2, size, 'body', false);
      const need = (lines * size * LINE_H) / 72 + 0.1;
      if (need <= maxH + 1e-9) return { size, lines, h: clamp(need, minH, maxH), overflow: false };
    }
    const size = sizes[sizes.length - 1];
    const lines = wrapLines(text, w - 0.2, size, 'body', false);
    return { size, lines, h: maxH, overflow: true };
  };
  let x = master.x;
  let w = master.w;
  let fit;
  const narrowLines = wrapLines(text, master.w - 0.2, sizes[0], 'body', false);
  if (wide && narrowLines > maxNarrowLines) {
    x = wide.x;
    w = wide.w;
    fit = tryBox(x, w);
  } else {
    fit = tryBox(x, w);
    if (fit.overflow && wide) { x = wide.x; w = wide.w; fit = tryBox(x, w); }
  }
  const b = box(x, y, w, fit.h);
  return {
    text,
    size: fit.size,
    lines: fit.lines,
    overflow: fit.overflow,
    box: sameBox(b, master) ? null : b,
    bottom: y + fit.h,
    paras: [para(run(text, { size: fit.size }), { align: 'center' })],
  };
}

/**
 * Narasi (placeholder). Ukuran [12, 11, 10] di kotak master; bila meluap,
 * coba kotak cadangan (fallback). Teks kosong → null (placeholder dibiarkan
 * kosong; PowerPoint menampilkan prompt saat edit).
 */
function fitNarrative(text, { master, fallback = null, sizes = [12, 11, 10], override = null }) {
  const t = clean(text).trim();
  if (!t) return null;
  const first = override || master;
  let fit = fitText({ text: t, box: first, sizes });
  let b = override ? override : null;
  if (fit.overflow && fallback) {
    const f2 = fitText({ text: t, box: fallback, sizes });
    fit = f2;
    b = fallback;
  }
  const used = b || master;
  return {
    size: fit.size,
    overflow: fit.overflow,
    box: b && !sameBox(b, master) ? box(b.x, b.y, b.w, b.h) : null,
    top: used.y,
    paras: [para(run(t, { size: fit.size }), { align: 'justify' })],
  };
}

// ── Grafik ───────────────────────────────────────────────────────────────────

/** ChartSpec (urutan kunci = fixture WP0). */
function chartSpec({
  kind, categories, series, valueAxis, plotLayout, catAxis, legend, dataLabels, gapWidth = 182, line = null, gridlines = { value: null }, blanks = 'gap',
}) {
  return {
    kind,
    categories,
    series: series.map((s) => ({
      name: clean(s.name),
      values: s.values.map(numOrNull),
      displayValues: displayValues(s.values.map(numOrNull)),
      color: s.color,
      labels: { size: s.labels.size, bold: !!s.labels.bold, color: s.labels.color || '000000' },
    })),
    valueAxis,
    plotLayout: { x: r3(plotLayout.x), y: r3(plotLayout.y), w: r3(plotLayout.w), h: r3(plotLayout.h) },
    catAxis: { fontSize: catAxis.fontSize, color: '000000', lineColor: 'D9D9D9', lineWidth: 0.75 },
    legend: { show: !!legend.show, pos: 'b', fontSize: legend.fontSize },
    dataLabels: {
      numFmt: '0.0',
      position: dataLabels.position,
      hideBelow: dataLabels.hideBelow == null ? null : dataLabels.hideBelow,
      boxed: !!dataLabels.boxed,
      pointPositions: dataLabels.pointPositions || null,
      lastPoint: dataLabels.lastPoint || null,
    },
    gapWidth,
    line,
    gridlines,
    blanks,
  };
}

function chartEl(name, b, chart) {
  return { type: 'chart', name, box: b, chart };
}

function noDataEl(region) {
  return textEl('Belum Ada Data', box(region.x, region.y, region.w, region.h),
    [para(run('(belum ada data)', { size: 12, italic: true, color: '595959' }), { align: 'center' })],
    { size: 12, color: '595959', align: 'center', valign: 'middle' });
}

// ── Peringatan ───────────────────────────────────────────────────────────────

/**
 * Pengumpul peringatan tata letak. Pesan diisi SETELAH penomoran slide
 * (placeholder {no} = nomor slide akhir).
 */
function makeWarnings() {
  const list = [];
  return {
    warn(code, slideKey, params = {}) { list.push({ code, slideKey, params }); },
    list,
  };
}

module.exports = {
  r3,
  r4,
  clamp,
  box,
  ZERO_INSET,
  DEFAULT_INSET,
  LINE_H,
  clean,
  upper,
  compact,
  run,
  para,
  style,
  phEl,
  textEl,
  shapeEl,
  chartName,
  tableName,
  withPercent,
  displayValues,
  numOrNull,
  sameBox,
  TITLE_BOX,
  TITLE_TWO_LINE_BOX,
  fitTitle,
  fitQuestion,
  fitNarrative,
  chartSpec,
  chartEl,
  noDataEl,
  makeWarnings,
};
