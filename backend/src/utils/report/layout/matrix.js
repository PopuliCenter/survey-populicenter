/**
 * report/layout/matrix.js — matriks batang 100 % bertumpuk (PC_CONTENT),
 * theme §8.4 + §12.8. Baris matriks = kategori (atas → bawah), seri = opsi
 * jawaban (urutan opsi). Label < 3,0 dihapus per titik (post-process).
 * Lebih dari 10 baris → dipecah ke slide lanjutan.
 */
'use strict';

const { matrixColors, textOn } = require('../theme/palette');
const { estLegendWidth } = require('../theme/geometry');
const { textWidthIn } = require('../theme/textFit');
const { placeholderSpecs } = require('../theme/masters');
const {
  box, clamp, clean, phEl, chartName, fitTitle, fitQuestion, fitNarrative, chartSpec, chartEl, noDataEl,
} = require('./common');
const { normChart, continuationKey, NARRATIVE_FALLBACK } = require('./question');

const PH = placeholderSpecs().PC_CONTENT;
const MAX_ITEMS = 10;

function matrixSpec({ cats, series, frame, ctx }) {
  const catFont = 10;
  const labelW = clamp(cats.reduce((m, c) => Math.max(m, textWidthIn(c.label, catFont, 'body')), 0) + 0.12, 0.8, 2.6);
  const legendPt = 9;
  const legendH = estLegendWidth(series.map((s) => s.name), legendPt) <= frame.w ? 0.3 : 0.5;
  const px = (labelW + 0.05) / frame.w;
  const plotLayout = { x: px, y: 0.02, w: 1 - px - 0.03, h: Math.max(0.05, (frame.h - legendH - 0.05) / frame.h - 0.02) };
  const colors = matrixColors(series.map((s) => ({ name: s.name, role: s.role })));
  return chartSpec({
    kind: 'percentBar',
    categories: cats.map((c) => c.label),
    series: series.map((s, i) => ({ name: s.name, values: s.values, color: colors[i], labels: { size: 9, bold: false, color: textOn(colors[i]) } })),
    valueAxis: { min: 0, max: null },
    plotLayout,
    catAxis: { fontSize: catFont },
    legend: { show: true, fontSize: legendPt },
    dataLabels: { position: 'ctr', hideBelow: ctx.theme.chart.stackedHideBelow, boxed: false },
    gapWidth: ctx.theme.chart.stackedGapWidth,
  });
}

function layoutMatrix(slide, ctx) {
  const key = slide.key;
  const { cats, series } = normChart(slide.chart);
  const titleBase = clean(slide.title);
  const narrText = slide.narrative && typeof slide.narrative.text === 'string' ? slide.narrative.text : '';
  const hasData = cats.length && series.length && series.some((s) => s.values.some((v) => v !== null));

  const frameFor = (titleText, withNarrative) => {
    const t = fitTitle(titleText);
    if (t.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'judul', size: t.size });
    const q = fitQuestion(slide.question, { master: PH.question.box, wide: { x: 1.0, w: 8.8 }, shift: t.shift });
    if (q.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'pertanyaan', size: q.size });
    const n = withNarrative ? fitNarrative(narrText, { master: PH.narrative.box, fallback: NARRATIVE_FALLBACK }) : null;
    if (n && n.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'narasi', size: n.size });
    const top = q.bottom + 0.12;
    const bottom = (n ? n.top : PH.narrative.box.y) - 0.1;
    return {
      t,
      frame: { x: 0.9, y: top, w: 9.0, h: Math.max(0.5, bottom - top) },
      head: [phEl('title', t.paras, t.box), phEl('question', q.paras, q.box)],
      tail: n ? [phEl('narrative', n.paras, n.box)] : [],
    };
  };

  if (!hasData) {
    const f = frameFor(titleBase, true);
    ctx.warn('NO_DATA', key, {});
    return [{ master: 'PC_CONTENT', title: f.t.text, elements: [...f.head, noDataEl(f.frame), ...f.tail] }];
  }

  const k = Math.ceil(cats.length / MAX_ITEMS);
  const size = Math.ceil(cats.length / k);
  if (k > 1) ctx.warn('CATEGORIES_SPLIT', key, { k });
  const out = [];
  for (let part = 1; part <= k; part++) {
    const from = (part - 1) * size;
    const idxs = cats.map((_, i) => i).slice(from, from + size);
    const f = frameFor(part === 1 ? titleBase : `${titleBase} (LANJUTAN)`, part === 1);
    const subCats = idxs.map((i) => cats[i]);
    const subSeries = series.map((s) => ({ ...s, values: idxs.map((i) => s.values[i]) }));
    const partKey = continuationKey(key, part);
    const spec = matrixSpec({ cats: subCats, series: subSeries, frame: f.frame, ctx });
    out.push({
      key: partKey,
      continuation: part > 1,
      master: 'PC_CONTENT',
      title: f.t.text,
      elements: [...f.head, chartEl(chartName(partKey, 0), box(f.frame.x, f.frame.y, f.frame.w, f.frame.h), spec), ...f.tail],
    });
  }
  return out;
}

module.exports = { layoutMatrix, matrixSpec };
