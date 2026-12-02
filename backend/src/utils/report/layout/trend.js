/**
 * report/layout/trend.js — tren garis (PC_TREND), theme §8.5 + §12.5.
 *
 * Seri = kategori jawaban (warna semantik + peran), titik = gelombang (lama →
 * baru). Chip berwarna menggantikan legenda bila seri ≤ 9, diurutkan menurut
 * nilai terakhir. Gelembung ringkasan opsional (summary). Hanya satu gelombang
 * → diturunkan menjadi grafik batang (kind slide tetap 'trend').
 */
'use strict';

const { fmtDec, toUpperId } = require('../format');
const { trendSeriesColors, textOn } = require('../theme/palette');
const {
  niceAxisMax, planLineLabels, spreadVertically, estLegendWidth,
} = require('../theme/geometry');
const { placeholderSpecs } = require('../theme/masters');
const {
  box, clean, run, para, phEl, textEl, shapeEl, chartName, numOrNull, fitTitle, fitQuestion, fitNarrative, chartSpec, chartEl, noDataEl, ZERO_INSET,
} = require('./common');
const { layoutBarSlides } = require('./question');

const PH = placeholderSpecs().PC_TREND;
const CHIP_H = 0.236;

function lastValue(values) {
  for (let i = values.length - 1; i >= 0; i--) if (values[i] !== null) return values[i];
  return null;
}

/**
 * Chip label seri di kanan grafik: pusat di y nilai terakhir, disebar ≥ 0,30.
 *   items: [{ name, color, label }]
 */
function chipElements(items, { x, w, frame, plotTop, plotH, axisMax }) {
  const order = items
    .map((it, i) => ({ ...it, i, v: lastValue(it.values) }))
    .sort((a, b) => ((b.v === null ? -1 : b.v) - (a.v === null ? -1 : a.v)) || (a.i - b.i));
  const want = order.map((o) => ({ y: o.v === null ? frame.y + frame.h : plotTop + plotH * (1 - Math.min(1, Math.max(0, o.v / axisMax))), h: CHIP_H }));
  const ys = spreadVertically(want, { minGap: 0.3, top: frame.y, bottom: frame.y + frame.h });
  return order.map((o, k) => shapeEl({
    name: `Chip ${o.name}`,
    shape: 'rect',
    box: box(x, ys[k] - CHIP_H / 2, w, CHIP_H),
    fill: o.color,
    line: { color: 'FFFFFF', width: 3 },
    shadow: 'chip',
    paras: [para(run(o.label, { size: 8, bold: true, color: textOn(o.color) }), { align: 'center' })],
    style: { size: 8, bold: true, color: textOn(o.color), align: 'center', valign: 'middle', inset: { ...ZERO_INSET } },
  }));
}

/** Spesifikasi grafik garis + rencana label. */
/**
 * Tinggi plot (pecahan bingkai) untuk grafik garis: 0,80 tanpa legenda; dengan
 * legenda bawah, sisakan ruang label sumbu (0,3 in) + baris legenda (perkiraan
 * lebar 9 pt; PowerPoint membungkus legenda ke beberapa baris).
 */
function linePlotHeight(frame, names, legendShown) {
  if (!legendShown) return 0.8;
  const rows = Math.max(1, Math.ceil(estLegendWidth(names, 9) / Math.max(0.5, frame.w * 0.9)));
  const legendH = 0.12 + rows * 0.19;
  return Math.max(0.35, Math.min(0.72, 1 - 0.06 - (0.3 + legendH) / frame.h));
}

function lineChart({ categories, series, colors, frame, legendShown, axisMax, ctx, key }) {
  const plotLayout = { x: 0.03, y: 0.06, w: 0.86, h: linePlotHeight(frame, series.map((s) => s.name), legendShown) };
  const plotH = plotLayout.h * frame.h;
  const plan = planLineLabels({ values: series.map((s) => s.values), axisMax, plotH, frameH: frame.h });
  if (plan.crowded) ctx.warn('LABELS_CROWDED', key, {});
  const spec = chartSpec({
    kind: 'line',
    categories,
    series: series.map((s, i) => ({ name: s.name, values: s.values, color: colors[i], labels: { size: 9, bold: false, color: '000000' } })),
    valueAxis: { min: 0, max: axisMax },
    plotLayout,
    catAxis: { fontSize: categories.length > 10 ? 8 : 9 },
    legend: { show: legendShown, fontSize: 9 },
    dataLabels: {
      position: 't', hideBelow: null, boxed: true,
      pointPositions: plan.pointPositions,
      lastPoint: { size: 11, bold: true, position: 'r', dy: plan.lastDy },
    },
    gapWidth: 182,
    line: { width: 2.25, marker: 'circle', markerSize: 5 },
    gridlines: { value: { color: 'D9D9D9', width: 0.75 } },
  });
  return { spec, plotLayout, plotH };
}

function lineAxisMax(series) {
  const m = series.reduce((a, s) => s.values.reduce((b, v) => (v !== null && v > b ? v : b), a), 0);
  return Math.min(100, niceAxisMax(m * 1.15));
}

function layoutTrend(slide, ctx) {
  const key = slide.key;
  const waves = (Array.isArray(slide.waves) ? slide.waves : []).map((w) => clean(w));
  const series = (Array.isArray(slide.series) ? slide.series : []).map((s) => ({
    name: clean(s && s.name),
    role: (s && s.role) || 'substantive',
    values: waves.map((_, i) => numOrNull(s && Array.isArray(s.values) ? s.values[i] : null)),
  }));

  if (waves.length < 2) {
    const chartModel = {
      type: 'bar',
      categories: series.map((s) => ({ label: s.name, role: s.role })),
      series: [{ name: waves[0] || 'Hasil', role: 'current', values: series.map((s) => s.values[0] === undefined ? null : s.values[0]) }],
      axisMax: null,
    };
    return layoutBarSlides(slide, ctx, { master: 'PC_CONTENT', chartModel });
  }

  const t = fitTitle(slide.title);
  if (t.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'judul', size: t.size });
  const shift = t.shift;
  const q = fitQuestion(slide.question, { master: PH.question.box, sizes: [14, 13, 12], shift, minH: PH.question.box.h, maxH: PH.question.box.h });
  if (q.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'pertanyaan', size: q.size });
  const els = [phEl('title', t.paras, t.box), phEl('question', q.paras, q.box)];

  const summary = slide.summary && Array.isArray(slide.summary.values) && slide.summary.values.length === waves.length ? slide.summary : null;
  const frame = summary
    ? { x: 0.9, y: 2.95 + shift, w: 7.7, h: 3.1 - shift }
    : { x: 0.9, y: 2.35 + shift, w: 7.7, h: 3.7 - shift };

  if (summary) {
    els.push(textEl('Keterangan Tren', box(0.724, 2.413 + shift, 1.331, 0.404), [
      para(run(clean(summary.label) || 'Tren gabungan', { size: 10, bold: true }), { align: 'center' }),
      ...(summary.sublabel ? [para(run(clean(summary.sublabel), { size: 8 }), { align: 'center' })] : []),
    ], { size: 10, align: 'center', valign: 'middle' }));
    const n = waves.length;
    const step = Math.min(0.55, 8.4 / n);
    const d = Math.min(0.5, step - 0.05);
    summary.values.forEach((raw, i) => {
      const v = numOrNull(raw);
      const fill = i === n - 1 ? ctx.theme.colors.bubbleCurrent : ctx.theme.colors.bubble;
      els.push(shapeEl({
        name: `Gelembung ${i + 1}`, shape: 'ellipse', box: box(2.0 + i * step, 2.38 + shift, d, d),
        fill, line: { color: '000000', width: 0.75 }, shadow: 'soft',
        paras: [
          para(run(fmtDec(v), { size: 10, bold: true, color: 'FFFFFF' }), { align: 'center' }),
          para(run(`(${waves[i]})`, { size: 5, bold: true, color: 'FFFFFF' }), { align: 'center' }),
        ],
        style: { size: 10, bold: true, color: 'FFFFFF', align: 'center', valign: 'middle', inset: { ...ZERO_INSET } },
      }));
    });
  }

  const hasData = series.length && series.some((s) => s.values.some((v) => v !== null));
  const narr = fitNarrative(slide.narrative && slide.narrative.text, { master: PH.narrative.box });
  if (narr && narr.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'narasi', size: narr.size });

  if (!hasData) {
    ctx.warn('NO_DATA', key, {});
    els.push(noDataEl(frame));
  } else {
    const chips = series.length <= 9;
    const axisMax = lineAxisMax(series);
    const colors = trendSeriesColors(series);
    const { spec, plotLayout, plotH } = lineChart({ categories: waves, series, colors, frame, legendShown: !chips, axisMax, ctx, key });
    els.push(chartEl(chartName(key, 0), box(frame.x, frame.y, frame.w, frame.h), spec));
    if (chips) {
      const short = series.every((s) => s.name.length <= 10);
      els.push(...chipElements(
        series.map((s, i) => ({ name: s.name, label: toUpperId(s.name), color: colors[i], values: s.values })),
        { x: frame.x + frame.w + 0.15, w: short ? 0.787 : 1.26, frame, plotTop: frame.y + plotLayout.y * frame.h, plotH, axisMax },
      ));
    }
  }
  if (narr) els.push(phEl('narrative', narr.paras, narr.box));
  return [{ master: 'PC_TREND', title: t.text, elements: els }];
}

module.exports = {
  layoutTrend, lineChart, linePlotHeight, chipElements, lineAxisMax, lastValue,
};
