/**
 * report/layout/question.js — slide pertanyaan batang (PC_CONTENT), theme
 * §8.2–§8.3 + §12.3.
 *
 * Kategori dalam urutan TAMPILAN (atas → bawah); seri terlama → gelombang ini
 * (terakhir). Kurung jumlah datang eksplisit dari model (indeks tampilan) dan
 * hanya dipakai bila kategori ≤ 7. Kapasitas: bila pita kategori terlalu tipis,
 * gelombang terlama dibuang sampai 2 seri (SERIES_TRUNCATED), lalu kategori
 * dipecah ke slide lanjutan `q:<id>:p<k>` (CATEGORIES_SPLIT).
 */
'use strict';

const { parseSlideKey, slideKey } = require('../contracts');
const { displaySum, fmtDec } = require('../format');
const { waveSeriesColors } = require('../theme/palette');
const { niceAxisMax, barChartGeometry, minBandHeight, bracketBoxes } = require('../theme/geometry');
const { placeholderSpecs } = require('../theme/masters');
const {
  box, clean, run, para, phEl, textEl, shapeEl, chartName, numOrNull, fitTitle, fitQuestion, fitNarrative, chartSpec, chartEl, noDataEl,
} = require('./common');

const PH = placeholderSpecs().PC_CONTENT;
const NARRATIVE_FALLBACK = Object.freeze({ x: 1.249, y: 5.6, w: 8.426, h: 1.3 });
const WIDE_QUESTION = Object.freeze({ x: 1.0, w: 8.8 });
const MAX_BRACKET_CATEGORIES = 7;

/** Normalisasi data grafik model → {cats:[{label,role}], series:[{name,role,values}]}. */
function normChart(chart) {
  const cats = (chart && Array.isArray(chart.categories) ? chart.categories : [])
    .map((c) => ({ label: clean(c && c.label), role: (c && c.role) || 'substantive' }));
  const series = (chart && Array.isArray(chart.series) ? chart.series : []).map((s) => ({
    name: clean(s && s.name),
    role: s && s.role,
    values: cats.map((_, i) => numOrNull(s && Array.isArray(s.values) ? s.values[i] : null)),
  }));
  return { cats, series };
}

function hasAnyValue(series) {
  return series.some((s) => s.values.some((v) => v !== null));
}

function maxValue(series) {
  return series.reduce((m, s) => s.values.reduce((a, v) => (v !== null && v > a ? v : a), m), 0);
}

/**
 * Spesifikasi batang + geometri untuk satu potongan kategori.
 *   labelMode 'question' (label gelombang ini 9 tebal; satu seri 10 tebal) |
 *   'profile' (9 reguler).
 */
function barChart({ cats, series, axisMax, region, brackets = false, labelMode = 'question', catFont, legendShown, geomOpts = {} }) {
  const n = series.length;
  const colors = waveSeriesColors(n);
  const legend = legendShown === undefined ? n > 1 : legendShown;
  const legendPt = n >= 6 ? 8 : 9;
  const geom = barChartGeometry({
    region, categories: cats.map((c) => c.label), seriesNames: series.map((s) => s.name), legendShown: legend, legendPt, brackets, catFontPt: catFont,
    ...(geomOpts.panel ? { fill: true, labelMax: geomOpts.labelMax || 2.0 } : {}),
  });
  const labels = (i) => {
    if (labelMode === 'profile') return { size: 9, bold: false, color: '000000' };
    if (n === 1) return { size: 10, bold: true, color: '000000' };
    return i === n - 1 ? { size: 9, bold: true, color: '000000' } : { size: n <= 5 ? 7 : 6, bold: false, color: '000000' };
  };
  const spec = chartSpec({
    kind: 'bar',
    categories: cats.map((c) => c.label),
    series: series.map((s, i) => ({ name: s.name, values: s.values, color: colors[i], labels: labels(i) })),
    valueAxis: { min: 0, max: axisMax },
    plotLayout: geom.plotLayout,
    catAxis: { fontSize: catFont },
    legend: { show: legend, fontSize: legendPt },
    dataLabels: { position: 'outEnd', hideBelow: null, boxed: false },
    gapWidth: 182,
  });
  return { spec, geom };
}

/** Kurung + label jumlah (aturan jumlah tampilan, PLAN C8). */
function bracketElements(brackets, { cats, series, axisMax, plot }) {
  const out = [];
  const current = series[series.length - 1].values;
  let k = 0;
  for (const b of brackets) {
    const idxs = [];
    for (let i = b.from; i <= b.to; i++) idxs.push(i);
    const sum = displaySum(current, idxs);
    if (sum === null) continue;
    let maxIn = 0;
    for (const s of series) for (const i of idxs) if (s.values[i] !== null && s.values[i] > maxIn) maxIn = s.values[i];
    const bb = bracketBoxes({ plot, axisMax, nCat: cats.length, from: b.from, to: b.to, maxValInGroup: maxIn });
    k += 1;
    out.push(shapeEl({
      name: `Bracket ${k}`, shape: 'rightBracket', box: box(bb.bracket.x, bb.bracket.y, bb.bracket.w, bb.bracket.h),
      line: { color: '000000', width: 2 }, shadow: 'soft',
    }));
    out.push(textEl(`Bracket Sum ${k}`, box(bb.sum.x, bb.sum.y, bb.sum.w, bb.sum.h), [para(run(fmtDec(sum), { size: 14, bold: true }))],
      { size: 14, bold: true, valign: 'middle', inset: { l: 0, r: 0, t: 0, b: 0 } }));
  }
  return out;
}

function validBrackets(brackets, nCat) {
  if (!Array.isArray(brackets) || nCat > MAX_BRACKET_CATEGORIES) return [];
  return brackets.filter((b) => b && Number.isInteger(b.from) && Number.isInteger(b.to) && b.from >= 0 && b.to < nCat && b.from <= b.to);
}

function chunk(list, size) {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
}

/** Kunci slide lanjutan (k ≥ 2) untuk slide berkunci q:<qid>. */
function continuationKey(key, k) {
  if (k <= 1) return key;
  const p = parseSlideKey(key);
  if (p && p.kind === 'question') return slideKey.question(p.questionId, k);
  if (p && p.kind === 'crosstab') return slideKey.crosstab(p.questionId, p.breakdownId, k);
  return `${key}:p${k}`;
}

/**
 * Tata letak satu slide berisi grafik batang (dipakai juga oleh tren satu
 * gelombang). Mengembalikan daftar SlideSpec parsial (lebih dari satu bila dipecah).
 */
function layoutBarSlides(slide, ctx, { master = 'PC_CONTENT', chartModel } = {}) {
  const key = slide.key;
  const { cats, series: allSeries } = normChart(chartModel || slide.chart);
  const titleBase = clean(slide.title);
  const narrText = slide.narrative && typeof slide.narrative.text === 'string' ? slide.narrative.text : '';

  const frame = (titleText, { withNarrative }) => {
    const t = fitTitle(titleText);
    if (t.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'judul', size: t.size });
    const q = fitQuestion(slide.question, { master: PH.question.box, wide: { x: WIDE_QUESTION.x, w: WIDE_QUESTION.w }, shift: t.shift });
    if (q.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'pertanyaan', size: q.size });
    const n = withNarrative ? fitNarrative(narrText, { master: PH.narrative.box, fallback: NARRATIVE_FALLBACK }) : null;
    if (n && n.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'narasi', size: n.size });
    const top = q.bottom + 0.12;
    const bottom = (n ? n.top : PH.narrative.box.y) - 0.1;
    const region = { x: 0.9, y: top, w: 9.0, h: Math.max(0.5, bottom - top) };
    const head = [phEl('title', t.paras, t.box), phEl('question', q.paras, q.box)];
    const tail = n ? [phEl('narrative', n.paras, n.box)] : [];
    return { t, region, head, tail };
  };

  if (!cats.length || !allSeries.length || !hasAnyValue(allSeries)) {
    const f = frame(titleBase, { withNarrative: true });
    ctx.warn('NO_DATA', key, {});
    return [{ master, title: f.t.text, elements: [...f.head, noDataEl(f.region), ...f.tail] }];
  }

  let series = allSeries;
  const total = series.length;
  const maxSeries = ctx.theme.chart.maxBarSeries;
  if (series.length > maxSeries) series = series.slice(-maxSeries);
  const cm = chartModel || slide.chart || {};
  const axisMax = Number.isFinite(cm.axisMax) && cm.axisMax > 0 ? cm.axisMax : niceAxisMax(maxValue(series) * 1.08);
  const catFont = cats.length > 8 ? 9 : 10;

  const first = frame(titleBase, { withNarrative: true });
  const fits = (ser, catsSubset, brackets) => {
    const { geom } = barChart({ cats: catsSubset, series: ser, axisMax, region: first.region, brackets: brackets.length > 0, catFont });
    return geom.plot.h / catsSubset.length >= minBandHeight(ser.length, geom.labelLines, catFont) - 1e-9;
  };

  let brackets = validBrackets(slide.brackets, cats.length);
  if (!fits(series, cats, brackets)) {
    while (series.length > 2 && !fits(series, cats, brackets)) series = series.slice(1);
  }
  if (series.length < total) ctx.warn('SERIES_TRUNCATED', key, { n: series.length, total });

  let chunks = [cats.map((c, i) => i)];
  if (!fits(series, cats, brackets)) {
    brackets = [];
    const probe = barChart({ cats, series, axisMax, region: first.region, catFont });
    // Label panjang dibungkus ≤ 3 baris; pita harus memuatnya, kalau tidak
    // PowerPoint memotong label dengan "…" alih-alih membungkusnya.
    const labelLines = Math.min(3, probe.geom.labelLines);
    const per = Math.max(1, Math.floor(probe.geom.plot.h / minBandHeight(series.length, labelLines, catFont)));
    const k = Math.ceil(cats.length / per);
    const size = Math.ceil(cats.length / k);
    chunks = chunk(cats.map((c, i) => i), size);
    ctx.warn('CATEGORIES_SPLIT', key, { k: chunks.length });
  }

  return chunks.map((idxs, ci) => {
    const part = ci + 1;
    const f = part === 1 ? first : frame(`${titleBase} (LANJUTAN)`, { withNarrative: false });
    const subCats = idxs.map((i) => cats[i]);
    const subSeries = series.map((s) => ({ ...s, values: idxs.map((i) => s.values[i]) }));
    // Ukuran label kategori sama di semua potongan (dihitung dari daftar penuh).
    const { spec, geom } = barChart({ cats: subCats, series: subSeries, axisMax, region: f.region, brackets: brackets.length > 0, catFont });
    const slideKeyPart = continuationKey(key, part);
    const els = [...f.head, chartEl(chartName(slideKeyPart, 0), box(geom.frame.x, geom.frame.y, geom.frame.w, geom.frame.h), spec)];
    if (part === 1 && brackets.length) els.push(...bracketElements(brackets, { cats: subCats, series: subSeries, axisMax, plot: geom.plot }));
    els.push(...f.tail);
    return {
      key: slideKeyPart,
      continuation: part > 1,
      master,
      title: f.t.text,
      elements: els,
    };
  });
}

function layoutQuestion(slide, ctx) {
  return layoutBarSlides(slide, ctx, { master: 'PC_CONTENT' });
}

module.exports = {
  layoutQuestion,
  layoutBarSlides,
  barChart,
  bracketElements,
  normChart,
  continuationKey,
  validBrackets,
  NARRATIVE_FALLBACK,
};
