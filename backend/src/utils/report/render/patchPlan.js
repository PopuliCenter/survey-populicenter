/**
 * report/render/patchPlan.js — rencana post-process dari DeckSpec (theme §11.1).
 * Murni: hanya membaca deck + indeks placeholder master.
 *
 *   buildPatchPlan(deck, masterIndex) → {
 *     slides: [{ slideNo, phOverrides: [{ idx, box }] }],   // slideNo 1-based = urutan deck
 *     charts: { [pc-chart name]: ChartPatch },
 *     dedupeMedia: true,
 *     expectPptxgenjs: '4.0.'
 *   }
 *   ChartPatch = { kind, series: [{size, bold, color}], boxed, pointPositions,
 *                  lastPoint, hideBelow, blanks, numFmt }
 */
'use strict';

const EXPECT_PPTXGENJS = '4.0.';

function chartPatch(spec) {
  const dl = spec.dataLabels || {};
  return {
    kind: spec.kind,
    series: spec.series.map((s) => ({
      size: (s.labels && s.labels.size) || 9,
      bold: !!(s.labels && s.labels.bold),
      color: (s.labels && s.labels.color) || '000000',
    })),
    boxed: !!dl.boxed,
    pointPositions: Array.isArray(dl.pointPositions) ? dl.pointPositions.map((row) => row.slice()) : null,
    lastPoint: dl.lastPoint ? { size: dl.lastPoint.size, bold: !!dl.lastPoint.bold, position: dl.lastPoint.position || 'r', dy: (dl.lastPoint.dy || []).slice() } : null,
    hideBelow: Number.isFinite(dl.hideBelow) ? dl.hideBelow : null,
    blanks: spec.blanks === 'gap' ? 'gap' : null,
    numFmt: dl.numFmt || '0.0',
  };
}

/**
 * @param {object} deck DeckSpec
 * @param {object} masterIndex { [master]: { [ph]: idx } } dari renderDeck
 */
function buildPatchPlan(deck, masterIndex) {
  const slides = [];
  const charts = {};
  (deck.slides || []).forEach((s, i) => {
    const idxs = (masterIndex && masterIndex[s.master]) || {};
    const phOverrides = [];
    for (const el of s.elements || []) {
      if (el.type === 'ph' && el.box && Number.isInteger(idxs[el.ph])) phOverrides.push({ idx: idxs[el.ph], box: { ...el.box } });
      if (el.type === 'chart' && el.chart) charts[el.name] = chartPatch(el.chart);
    }
    if (phOverrides.length) slides.push({ slideNo: i + 1, phOverrides });
  });
  return { slides, charts, dedupeMedia: true, expectPptxgenjs: EXPECT_PPTXGENJS };
}

module.exports = { buildPatchPlan, chartPatch, EXPECT_PPTXGENJS };
