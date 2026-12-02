/**
 * report/layout/profile.js — profil responden (PC_TITLE_ONLY), theme §12.9.
 * Hingga 4 panel 2 × 2 (4,85 × 2,65 in): judul panel + batang satu seri
 * (FF9300, label 9 reguler, sumbu kategori 9, tanpa legenda/kurung).
 */
'use strict';

const { fitText } = require('../theme/textFit');
const { niceAxisMax } = require('../theme/geometry');
const {
  box, clean, upper, run, para, phEl, textEl, chartName, fitTitle, chartEl, noDataEl,
} = require('./common');
const { barChart, normChart } = require('./question');

const PANELS = Object.freeze([
  { x: 0.5, y: 1.35 }, { x: 5.5, y: 1.35 }, { x: 0.5, y: 4.15 }, { x: 5.5, y: 4.15 },
]);
const PANEL_W = 4.85;
const PANEL_H = 2.65;
const CAPTION_H = 0.45;

function layoutProfile(slide, ctx) {
  const key = slide.key;
  const t = fitTitle(slide.title || 'PROFIL RESPONDEN');
  const els = [phEl('title', t.paras, t.box)];
  const panels = (Array.isArray(slide.panels) ? slide.panels : []).slice(0, 4);
  panels.forEach((p, i) => {
    const pos = PANELS[i];
    const y = pos.y + t.shift * (i < 2 ? 1 : 0.5);
    const capText = clean(p && p.question).trim();
    const cap = fitText({ text: capText, box: { x: pos.x, y, w: PANEL_W, h: CAPTION_H }, sizes: [11, 10, 9], bold: true });
    els.push(textEl(`Pertanyaan Profil ${i + 1}`, box(pos.x, y, PANEL_W, CAPTION_H),
      [para(run(capText, { size: cap.size, bold: true }))], { size: cap.size, bold: true }));
    const region = { x: pos.x, y: y + CAPTION_H, w: PANEL_W, h: PANEL_H - CAPTION_H - (i < 2 ? t.shift * 0.5 : 0) };
    const { cats, series } = normChart(p && p.chart);
    const one = series.length ? [series[series.length - 1]] : [];
    if (!cats.length || !one.length || !one[0].values.some((v) => v !== null)) {
      ctx.warn('NO_DATA', key, {});
      els.push(noDataEl(region));
      return;
    }
    const max = one[0].values.reduce((m, v) => (v !== null && v > m ? v : m), 0);
    const axisMax = Number.isFinite(p.chart && p.chart.axisMax) && p.chart.axisMax > 0 ? p.chart.axisMax : niceAxisMax(max * 1.08);
    const catFont = cats.length > 8 ? 8 : 9;
    const { spec, geom } = barChart({
      cats, series: one, axisMax, region, labelMode: 'profile', catFont, legendShown: false,
      geomOpts: { minX0: region.x, labelMax: 2.0, barsW: null, panel: true },
    });
    els.push(chartEl(chartName(key, i), box(geom.frame.x, geom.frame.y, geom.frame.w, geom.frame.h), spec));
  });
  return [{ master: 'PC_TITLE_ONLY', title: t.text || upper('Profil Responden'), elements: els }];
}

module.exports = { layoutProfile, PANELS };
