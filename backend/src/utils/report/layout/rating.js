/**
 * report/layout/rating.js — skala penilaian 1–10 (PC_TREND), theme §12.6
 * (templat slide 11): tabel skala (sel gabung) + tren Baik/Tidak Baik opsional.
 */
'use strict';

const { fmtDec, fmtCount, toUpperId } = require('../format');
const { placeholderSpecs } = require('../theme/masters');
const {
  box, r3, clean, phEl, tableName, chartName, numOrNull, fitTitle, fitQuestion, fitNarrative, chartEl,
} = require('./common');
const { lineChart, chipElements, lineAxisMax } = require('./trend');

const PH = placeholderSpecs().PC_TREND;
const QUESTION_BOX = Object.freeze({ x: 1.0, y: 1.45, w: 8.8, h: 0.75 });
const NARRATIVE_SIDE = Object.freeze({ x: 6.125, y: 5.184, w: 4.016, h: 1.313 });

const TONES = Object.freeze({
  low: { head: '953735', sumHead: 'FF0000', cell: 'F2DCDB', sumCell: 'E6B9B8' },
  high: { head: '376092', sumHead: '0070C0', cell: 'C6D9F1', sumCell: '8EB4E3' },
});

const cell = (text, fill, o = {}) => ({ text, paras: null, fill, color: '000000', size: 7, bold: false, align: 'center', valign: 'middle', ...o });

/**
 * Tabel skala penilaian. Kolom: [label, (nilai grup 1), (subtotal 1), …, n?].
 * Baris 0–1 judul bersel gabung (sel tertutup = null); baris isi terbaru dulu.
 */
function ratingTable(model, { x, y, w, fontPt, rowH, name }) {
  const scale = Array.isArray(model.scale) ? model.scale : [];
  const groups = Array.isArray(model.groups) && model.groups.length
    ? model.groups
    : [{ label: `(${scale[0]}-${scale[scale.length - 1]})`, from: scale[0], to: scale[scale.length - 1], tone: 'high' }];
  const showN = model.showN === true;
  const cols = []; // { kind:'value'|'sum', v?, g }
  groups.forEach((g, gi) => {
    for (const v of scale) if (v >= g.from && v <= g.to) cols.push({ kind: 'value', v, g: gi });
    cols.push({ kind: 'sum', g: gi });
  });
  const nData = cols.length + (showN ? 1 : 0);
  const firstW = showN ? 0.752 : 1.133;
  const other = r3((w - firstW) / nData);
  // Selisih pembulatan masuk ke kolom label agar jumlah colW = w persis.
  const colW = [r3(w - other * nData), ...Array(nData).fill(other)];
  const size = fontPt;
  const tone = (gi) => (Object.prototype.hasOwnProperty.call(TONES, groups[gi].tone)
    ? TONES[groups[gi].tone]
    : TONES[gi === 0 && groups.length > 1 ? 'low' : 'high']);

  const row0 = [cell('PERIODE SURVEI', 'BFBFBF', { bold: true, size, rowspan: 2 }), cell('SKALA PENILAIAN', 'A6A6A6', { bold: true, size, colspan: cols.length })];
  for (let i = 1; i < cols.length; i++) row0.push(null);
  if (showN) row0.push(cell('n', 'A6A6A6', { bold: true, size, rowspan: 2 }));
  const row1 = [null, ...cols.map((c) => (c.kind === 'value'
    ? cell(String(c.v), tone(c.g).head, { bold: true, color: 'FFFFFF', size })
    : cell(clean(groups[c.g].label) || '', tone(c.g).sumHead, { bold: true, color: 'FFFFFF', size })))];
  if (showN) row1.push(null);
  const body = (Array.isArray(model.rows) ? model.rows : []).map((r) => {
    const vals = r && r.values && typeof r.values === 'object' ? r.values : {};
    const subs = Array.isArray(r && r.subtotals) ? r.subtotals : [];
    const row = [cell(toUpperId(clean(r && r.wave)), 'F2F2F2', { bold: true, size }),
      ...cols.map((c) => (c.kind === 'value'
        ? cell(fmtDec(numOrNull(vals[String(c.v)])), tone(c.g).cell, { size })
        : cell(fmtDec(numOrNull(subs[c.g])), tone(c.g).sumCell, { bold: true, size })))];
    if (showN) row.push(cell(fmtCount(numOrNull(r && r.n)) || '–', 'F2F2F2', { size }));
    return row;
  });
  const rows = [row0, row1, ...body];
  const rowHs = rows.map(() => r3(rowH));
  return {
    type: 'table',
    name,
    box: box(x, y, colW.reduce((a, b) => a + b, 0), rowHs.reduce((a, b) => a + b, 0)),
    table: {
      colW, rowH: rowHs, font: 'body', border: { color: 'FFFFFF', width: 0.75 },
      inset: { l: 0.007, r: 0.007, t: 0.007, b: 0.007 }, rows,
    },
  };
}

function layoutRating(slide, ctx) {
  const key = slide.key;
  const t = fitTitle(slide.title);
  if (t.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'judul', size: t.size });
  const shift = t.shift;
  const qMaster = { ...QUESTION_BOX };
  const q = fitQuestion(slide.question, { master: qMaster, sizes: [14, 13, 12], shift, minH: QUESTION_BOX.h, maxH: QUESTION_BOX.h });
  if (q.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'pertanyaan', size: q.size });
  // Kotak pertanyaan rating selalu berbeda dari master PC_TREND (h 0,75).
  const qBox = box(QUESTION_BOX.x, QUESTION_BOX.y + shift, QUESTION_BOX.w, QUESTION_BOX.h);
  const els = [phEl('title', t.paras, t.box), phEl('question', q.paras, qBox)];

  const table = slide.table || {};
  const rowsN = Array.isArray(table.rows) ? table.rows.length : 0;
  const tr = slide.trend;
  const hasTrend = !!tr && Array.isArray(tr.waves) && tr.waves.length >= 2 && Array.isArray(tr.series) && tr.series.length === 2
    && tr.series.some((s) => Array.isArray(s.values) && s.values.some((v) => numOrNull(v) !== null));

  if (hasTrend) {
    const waves = tr.waves.map((w) => clean(w));
    const series = tr.series.map((s, i) => ({
      name: clean(s.name) || (i === 0 ? 'Tidak Baik' : 'Baik'),
      values: waves.map((_, k) => numOrNull(s.values[k])),
    }));
    const colors = ['FF0000', '0070C0'];
    const frame = { x: 2.345, y: 2.184 + shift, w: 5.544, h: 2.78 - shift };
    const axisMax = lineAxisMax(series);
    const { spec, plotLayout, plotH } = lineChart({ categories: waves, series, colors, frame, legendShown: true, axisMax, ctx, key });
    els.push(chartEl(chartName(key, 0), box(frame.x, frame.y, frame.w, frame.h), spec));
    const labels = Array.isArray(tr.chipLabels) && tr.chipLabels.length === 2 ? tr.chipLabels : ['BURUK', 'BAIK'];
    els.push(...chipElements(
      series.map((s, i) => ({ name: clean(labels[i]), label: toUpperId(clean(labels[i])), color: colors[i], values: s.values })),
      { x: 8.124, w: 1.26, frame, plotTop: frame.y + plotLayout.y * frame.h, plotH, axisMax },
    ));
    const y = 4.98;
    const rowH = Math.min(rowsN <= 8 ? 0.25 : 0.145, (6.95 - y) / (rowsN + 2));
    els.push(ratingTable(table, { x: 0.284, y, w: 5.448, fontPt: rowsN <= 8 ? 7 : 6, rowH, name: `${tableName(key, 0)}` }));
    const n = fitNarrative(slide.narrative && slide.narrative.text, { master: PH.narrative.box, override: NARRATIVE_SIDE });
    if (n && n.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'narasi', size: n.size });
    if (n) els.push(phEl('narrative', n.paras, n.box || box(NARRATIVE_SIDE.x, NARRATIVE_SIDE.y, NARRATIVE_SIDE.w, NARRATIVE_SIDE.h)));
  } else {
    const y = 2.4 + shift;
    const rowH = Math.min(0.3, (PH.narrative.box.y - 0.15 - y) / (rowsN + 2));
    els.push(ratingTable(table, { x: 0.9, y, w: 9.0, fontPt: 9, rowH, name: `${tableName(key, 0)}` }));
    const n = fitNarrative(slide.narrative && slide.narrative.text, { master: PH.narrative.box });
    if (n && n.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'narasi', size: n.size });
    if (n) els.push(phEl('narrative', n.paras, n.box));
  }
  return [{ master: 'PC_TREND', title: t.text, elements: els }];
}

module.exports = { layoutRating, ratingTable, TONES };
