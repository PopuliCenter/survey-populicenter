/**
 * report/layout/crosstab.js — tabel silang (PC_TABLE), theme §12.7
 * (templat s26/s27): judul abu BFBFBF, baris BASELINE FF9900, label baris
 * BFBFBF, sel F2F2F2, garis putih. Terlalu banyak baris → dipecah ke slide
 * lanjutan dengan kepala & baseline diulang (CROSSTAB_SPLIT).
 */
'use strict';

const { fmtPct } = require('../format');
const { textWidthIn, wrapLines } = require('../theme/textFit');
const { placeholderSpecs } = require('../theme/masters');
const {
  box, r3, clamp, clean, upper, run, para, phEl, textEl, tableName, numOrNull, fitTitle, fitNarrative,
} = require('./common');
const { continuationKey } = require('./question');

const PH = placeholderSpecs().PC_TABLE;
const TABLE_X = 0.928;
const TABLE_Y = 1.55;
const TABLE_BOTTOM = 5.45;
const BASELINE_H = 0.45;
const INSET = Object.freeze({ l: 0.014, r: 0.014, t: 0.01, b: 0.01 });

const cell = (text, fill, o = {}) => ({ text, paras: null, fill, color: '000000', size: 10, bold: true, align: 'center', valign: 'middle', ...o });

/** Ukuran huruf kepala & isi menurut jumlah kolom nilai (> 13 → 7 pt + peringatan). */
function fontsFor(nCols) {
  if (nCols > 13) return { head: 7, body: 7, label: 8 };
  if (nCols > 10) return { head: 8, body: 8, label: 9 };
  if (nCols > 8) return { head: 9, body: 9, label: 10 };
  return { head: 10, body: 9, label: 10 };
}

const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const MIN_VAL_W = 0.5;
const MAX_ROW_H = 1.11;
const SUB_PT = 7;

/**
 * Lebar kolom: kolom label = label terpanjang (10 pt tebal) + 0,2, dalam
 * [1,5; 2,94]; dilebarkan untuk sublabel panjang (≤ 3 baris bila bisa) tetapi
 * tidak sampai kolom nilai < 0,5 in. Lebar total 8,82 (8,977 bila kolom label > 2,4).
 */
function columnWidths(rows, nCols) {
  const labelW = Math.max(textWidthIn('BASELINE', 10, 'body', true), ...rows.map((r) => textWidthIn(r.label, 10, 'body', true))) + 0.2;
  const subW = Math.max(0, ...rows.filter((r) => r.sublabel).map((r) => 1.0 + textWidthIn(r.sublabel, SUB_PT, 'body') / 3));
  let firstW = clamp(Math.max(labelW, subW), 1.5, 2.94);
  const totalFor = (fw) => (fw > 2.4 ? 8.977 : 8.82);
  const cap = Math.max(1.5, 8.82 - Math.max(1, nCols) * MIN_VAL_W);
  firstW = r3(Math.min(firstW, cap));
  const totalW = totalFor(firstW);
  const valW = r3((totalW - firstW) / Math.max(1, nCols));
  const colW = [firstW, ...Array(nCols).fill(valW)];
  return { firstW, valW, colW, tableW: sum(colW) };
}

/** Tinggi minimum baris: baris label (pt·1,2) + baris sublabel 7 pt + inset. */
function labelNeed(r, f, firstW) {
  const inner = firstW - INSET.l - INSET.r - 0.04;
  const l1 = wrapLines(r.label, inner, f.label, 'body', true);
  const l2 = r.sublabel ? wrapLines(r.sublabel, inner, SUB_PT, 'body', false) : 0;
  return (l1 * f.label * 1.2) / 72 + (l2 * SUB_PT * 1.2) / 72 + 0.1;
}

/**
 * Kelompokkan baris (indeks) ke potongan yang muat `avail` dengan beban
 * seimbang: jumlah potongan = hasil isian rakus, lalu baris dibagi mendekati
 * rata-rata per potongan (mis. 7 baris → 2/3/2, bukan 3/3/1).
 */
function packRows(rows, needs, avail) {
  if (!rows.length) return [[]];
  const pack = (limit) => {
    const out = [];
    let cur = [];
    let h = 0;
    needs.forEach((n, i) => {
      if (cur.length && h + n > limit + 1e-9) { out.push(cur); cur = []; h = 0; }
      cur.push(i);
      h += n;
    });
    if (cur.length) out.push(cur);
    return out;
  };
  const greedy = pack(avail);
  if (greedy.length <= 1) return greedy;
  // Seimbangkan: k potongan tetap; tiap potongan berhenti saat menambah baris
  // menjauhkannya dari rata-rata sisa (tetap ≤ avail).
  const k = greedy.length;
  const out = [];
  let i = 0;
  for (let c = 0; c < k && i < needs.length; c++) {
    const target = sum(needs.slice(i)) / (k - c);
    const cur = [];
    let h = 0;
    while (i < needs.length) {
      const n = needs[i];
      if (cur.length && h + n > avail + 1e-9) break;
      if (cur.length && c < k - 1 && Math.abs(h + n - target) > Math.abs(h - target) + 1e-9) break;
      cur.push(i);
      h += n;
      i += 1;
    }
    out.push(cur);
  }
  return i < needs.length ? greedy : out;
}

/**
 * Tinggi baris isi dalam satu potongan: seragam bila bisa (templat), kalau
 * tidak menurut kebutuhan tiap baris + sisa ruang dibagi rata; maks 1,11 in.
 */
function rowHeights(needs, avail) {
  if (!needs.length) return [];
  const maxNeed = Math.max(...needs);
  if (maxNeed * needs.length <= avail + 1e-9) {
    const h = r3(clamp(avail / needs.length, maxNeed, MAX_ROW_H));
    return needs.map(() => h);
  }
  const extra = Math.max(0, (avail - sum(needs)) / needs.length);
  return needs.map((n) => r3(Math.min(MAX_ROW_H, n + extra)));
}

function layoutCrosstab(slide, ctx) {
  const key = slide.key;
  const columns = (Array.isArray(slide.columns) ? slide.columns : []).map((c) => upper(c));
  const nCols = columns.length;
  if (nCols > 13) ctx.warn('CROSSTAB_TOO_WIDE', key, { n: nCols });
  const baseVals = columns.map((_, i) => numOrNull(slide.baseline && Array.isArray(slide.baseline.values) ? slide.baseline.values[i] : null));
  const rows = (Array.isArray(slide.rows) ? slide.rows : []).map((r) => ({
    label: upper(r && r.label),
    sublabel: clean(r && r.sublabel).trim() || null,
    values: columns.map((_, i) => numOrNull(r && Array.isArray(r.values) ? r.values[i] : null)),
  }));

  let fonts = fontsFor(nCols);
  const { firstW, colW, tableW, valW } = columnWidths(rows, nCols);

  const headLines = Math.max(1, ...columns.map((c) => wrapLines(c, valW - INSET.l - INSET.r, fonts.head, 'body', true)));
  const headerH = clamp(0.18 * headLines + 0.2, 0.62, 0.93);

  const t0 = fitTitle(slide.title);
  const titleBase = clean(slide.title);
  const tCont = fitTitle(`${titleBase} (LANJUTAN)`);
  // Ruang baris isi; pakai pergeseran judul terbesar agar potongan lanjutan juga muat.
  const avail = TABLE_BOTTOM - (TABLE_Y + Math.max(t0.shift, tCont.shift) + headerH + BASELINE_H);
  let needs = rows.map((r) => Math.max(0.3, labelNeed(r, fonts, firstW)));
  if (sum(needs) > avail + 1e-9) {
    fonts = { head: Math.min(fonts.head, 9), body: Math.min(fonts.body, 8), label: Math.min(fonts.label, 9) };
    needs = rows.map((r) => Math.max(0.25, labelNeed(r, fonts, firstW)));
  }
  const chunks = packRows(rows, needs, avail);
  if (chunks.length > 1) ctx.warn('CROSSTAB_SPLIT', key, { k: chunks.length });

  const header = [cell('', 'BFBFBF', { size: fonts.head }), ...columns.map((c) => cell(c, 'BFBFBF', { size: fonts.head }))];
  const baseline = [cell('BASELINE', 'FF9900', { size: fonts.label }), ...baseVals.map((v) => cell(fmtPct(v), 'FF9900', { size: fonts.label }))];
  const footnote = clean(slide.footnote).trim();

  return chunks.map((chunk, ci) => {
    const part = chunk.map((i) => rows[i]);
    const t = ci === 0 ? t0 : tCont;
    if (t.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'judul', size: t.size });
    const y = TABLE_Y + t.shift;
    const availHere = TABLE_BOTTOM - (y + headerH + BASELINE_H);
    const rowHs0 = rowHeights(chunk.map((i) => needs[i]), availHere);
    const body = part.map((r) => [
      r.sublabel
        ? cell(null, 'BFBFBF', {
          size: fonts.label,
          paras: [para(run(r.label, { size: fonts.label, bold: true })), para(run(r.sublabel, { size: 7, bold: false }))],
          text: null,
        })
        : cell(r.label, 'BFBFBF', { size: fonts.label }),
      ...r.values.map((v) => cell(fmtPct(v), 'F2F2F2', { size: fonts.body, bold: false, color: '010205' })),
    ]);
    const rowHs = [r3(headerH), BASELINE_H, ...rowHs0];
    const tableH = rowHs.reduce((a, b) => a + b, 0);
    const partKey = continuationKey(key, ci + 1);
    const els = [
      phEl('title', t.paras, t.box),
      {
        type: 'table',
        name: tableName(partKey, 0),
        box: box(TABLE_X, y, tableW, tableH),
        table: { colW, rowH: rowHs, font: 'body', border: { color: 'FFFFFF', width: 1 }, inset: { ...INSET }, rows: [header, baseline, ...body] },
      },
    ];
    let below = y + tableH + 0.15;
    if (footnote && ci === chunks.length - 1) {
      els.push(textEl('Catatan Tabel', box(TABLE_X, y + tableH + 0.04, tableW, 0.2),
        [para(run(footnote, { size: 8, italic: true, color: '595959' }))],
        { size: 8, color: '595959', inset: { l: 0, r: 0, t: 0, b: 0 } }));
      below += 0.2;
    }
    if (ci === 0) {
      const nb = { x: TABLE_X, y: below, w: tableW, h: Math.max(0.3, Math.min(0.9, 6.95 - below)) };
      const n = fitNarrative(slide.narrative && slide.narrative.text, { master: PH.narrative.box, override: nb });
      if (n && n.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'narasi', size: n.size });
      if (n) els.push(phEl('narrative', n.paras, n.box || box(nb.x, nb.y, nb.w, nb.h)));
    }
    return { key: partKey, continuation: ci > 0, master: 'PC_TABLE', title: t.text, elements: els };
  });
}

module.exports = {
  layoutCrosstab, fontsFor, columnWidths, labelNeed, packRows, rowHeights,
};
