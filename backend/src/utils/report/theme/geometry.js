/**
 * report/theme/geometry.js — geometri grafik (theme §8.2–§8.5). Murni.
 *
 * Satuan inci; pecahan plotLayout relatif terhadap bingkai grafik. Urutan
 * kategori = urutan TAMPILAN (atas → bawah); hanya adaptor pptxgenjs yang
 * membalik (PLAN C7).
 */
'use strict';

const { textWidthIn, wrapLines } = require('./textFit');

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const r3 = (n) => Math.round(n * 1000) / 1000;

/** max(min, ceil(m/step)·step): 41,4 → 45; 2 → 10; 96 → 100. */
function niceAxisMax(maxVal, step = 5, min = 10) {
  const m = Number.isFinite(maxVal) ? maxVal : 0;
  return Math.max(min, Math.ceil(m / step - 1e-9) * step);
}

/** Perkiraan lebar legenda bawah (inci): kotak warna + jarak + teks per seri. */
function estLegendWidth(names, pt) {
  return (names || []).reduce((sum, n) => sum + textWidthIn(String(n), pt, 'body') + 0.35, 0);
}

/**
 * Geometri batang horizontal (pertanyaan / profil).
 *   region: area yang tersedia {x,y,w,h}; categories: label tampilan;
 *   brackets: ada kurung jumlah (batang dipersempit); catFontPt: ukuran label kategori.
 * Kembali: { labelW, frame, plotLayout, plot, legendH, labelLines }.
 */
function barChartGeometry({
  region, categories, seriesNames = [], legendShown = false, legendPt = 9, brackets = false, catFontPt = 10,
  barsW: barsWOpt, minX0 = 4.2, labelMax = 2.6, rightPad = 0.45, fill = false,
}) {
  const cats = (categories || []).map((c) => String(c == null ? '' : c));
  const maxW = cats.reduce((m, c) => Math.max(m, textWidthIn(c, catFontPt, 'body')), 0);
  const labelW = clamp(maxW + 0.12, 0.8, labelMax);
  // fill: batang mengisi seluruh region (panel profil); selain itu lebar templat.
  const barsW = fill
    ? Math.max(0.5, region.w - labelW - 0.05 - rightPad)
    : (barsWOpt || (brackets ? 3.0 : 3.6));
  const x0 = fill ? region.x + labelW + 0.05 : Math.max(region.x + labelW + 0.05, minX0);
  let frameX = x0 - labelW - 0.05;
  const frameW = labelW + 0.05 + barsW + rightPad;
  // Tetap di dalam region (geser ke kiri bila perlu).
  if (frameX + frameW > region.x + region.w) frameX = Math.max(region.x, region.x + region.w - frameW);
  const frame = { x: frameX, y: region.y, w: frameW, h: region.h };
  const legendH = !legendShown ? 0 : (estLegendWidth(seriesNames, legendPt) <= frame.w ? 0.3 : 0.5);
  const plotLayout = {
    x: (labelW + 0.05) / frame.w,
    y: 0.02,
    w: barsW / frame.w,
    h: Math.max(0.05, (frame.h - legendH - 0.05) / frame.h - 0.02),
  };
  const plot = {
    x: frame.x + plotLayout.x * frame.w,
    y: frame.y + plotLayout.y * frame.h,
    w: barsW,
    h: plotLayout.h * frame.h,
  };
  // Label kategori panjang dibungkus PowerPoint di kolom label.
  const labelLines = cats.reduce((m, c) => Math.max(m, wrapLines(c, labelW - 0.05, catFontPt, 'body')), 1);
  return { labelW, frame, plotLayout, plot, legendH, labelLines };
}

/**
 * Tinggi pita minimum per kategori: tebal batang × (nSeri + 1,82), minimal
 * 0,045 in per batang; satu seri minimal 0,18 in (muat label 10 pt). Label
 * kategori yang terbungkus beberapa baris juga harus muat.
 */
function minBandHeight(nSeries, labelLines = 1, catFontPt = 10) {
  const bars = nSeries <= 1 ? 0.18 : 0.045 * (nSeries + 1.82);
  const label = (labelLines * catFontPt * 1.2) / 72;
  return Math.max(bars, label);
}

/**
 * Kurung kanan + label jumlah untuk kategori from..to (indeks tampilan).
 * maxValInGroup = nilai terbesar di SEMUA seri pada from..to (batang terpanjang
 * bisa milik gelombang lama).
 */
function bracketBoxes({ plot, axisMax, nCat, from, to, maxValInGroup }) {
  const band = plot.h / nCat;
  const inset = 0.12 * band;
  const frac = axisMax > 0 ? clamp((maxValInGroup || 0) / axisMax, 0, 1) : 0;
  const bx = plot.x + plot.w * frac + 0.36; // 0,36 memberi ruang label outEnd 9 pt tebal
  const by = plot.y + band * from + inset;
  const bh = band * (to - from + 1) - 2 * inset;
  return {
    bracket: { x: bx, y: by, w: 0.079, h: bh },
    sum: { x: bx + 0.14, y: by + bh / 2 - 0.168, w: 0.7, h: 0.337 },
  };
}

/**
 * Sebar titik tengah vertikal agar berjarak ≥ minGap di dalam [top, bottom].
 *   items: [{ y (pusat yang diinginkan), h }]; kembali: pusat baru (urutan masukan).
 * Bila ruang tidak cukup, item tetap di dalam batas (jarak bisa < minGap).
 */
function spreadVertically(items, { minGap, top, bottom }) {
  const list = (items || []).map((it, i) => ({ i, want: it.y, h: it.h || 0 }));
  if (!list.length) return [];
  const order = list.slice().sort((a, b) => (a.want - b.want) || (a.i - b.i));
  const pos = order.map((o) => o.want);
  for (let k = 0; k < order.length; k++) {
    const lo = top + order[k].h / 2;
    pos[k] = Math.max(pos[k], k > 0 ? pos[k - 1] + minGap : lo, lo);
  }
  for (let k = order.length - 1; k >= 0; k--) {
    const hi = bottom - order[k].h / 2;
    pos[k] = Math.min(pos[k], k < order.length - 1 ? pos[k + 1] - minGap : hi, hi);
  }
  for (let k = 0; k < order.length; k++) pos[k] = Math.max(pos[k], top + order[k].h / 2);
  const out = new Array(list.length);
  order.forEach((o, k) => { out[o.i] = pos[k]; });
  return out;
}

function overlap(a, b) {
  return Math.max(0, Math.min(a[1], b[1]) - Math.max(a[0], b[0]));
}

/**
 * Posisi label garis tren (deterministik, theme §8.5).
 *   values: number|null [seri][titik]; plotH, frameH: inci.
 * Tiap titik kecuali terakhir: seri diurut menurun; coba 't' lalu 'b'; pilih
 * yang tidak bertumpuk (pad 0,02) dan di dalam plot, kalau tidak yang paling
 * sedikit bertumpuk. Titik terakhir selalu 'r' (11 pt tebal) dan disebar
 * vertikal (jarak min 0,26) lewat dy = (target − alami)/frameH.
 * @returns {{pointPositions: string[][], lastDy: number[], crowded: boolean, crowdedPoints: number}}
 */
function planLineLabels({ values, axisMax, plotH, frameH, labelH = 0.2, pad = 0.02, lastGap = 0.26 }) {
  const S = values.length;
  const P = S ? values[0].length : 0;
  const pos = values.map((row) => row.map(() => 't'));
  const yOf = (v) => plotH * (1 - clamp(v / (axisMax || 1), 0, 1));
  let crowdedPoints = 0;
  let labelled = 0;
  for (let p = 0; p < P - 1; p++) {
    const live = [];
    for (let s = 0; s < S; s++) if (Number.isFinite(values[s][p])) live.push(s);
    live.sort((a, b) => (values[b][p] - values[a][p]) || (a - b));
    const placed = [];
    for (const s of live) {
      labelled += 1;
      const y = yOf(values[s][p]);
      const cands = [['t', y - (0.06 + labelH / 2)], ['b', y + 0.06 + labelH / 2]].map(([k, c]) => {
        const iv = [c - labelH / 2 - pad, c + labelH / 2 + pad];
        const ov = placed.reduce((sum, q) => sum + overlap(iv, q), 0);
        const inside = c - labelH / 2 >= -0.05 && c + labelH / 2 <= plotH + 0.05;
        return { k, c, ov, inside };
      });
      const clean = cands.find((x) => x.ov === 0 && x.inside);
      const pick = clean || cands.slice().sort((a, b) => (Number(b.inside) - Number(a.inside)) || (a.ov - b.ov))[0];
      if (!clean && pick.ov > 0.05) crowdedPoints += 1;
      pos[s][p] = pick.k;
      placed.push([pick.c - labelH / 2, pick.c + labelH / 2]);
    }
  }
  const lastDy = new Array(S).fill(0);
  if (P > 0) {
    for (let s = 0; s < S; s++) pos[s][P - 1] = 'r';
    const live = [];
    for (let s = 0; s < S; s++) if (Number.isFinite(values[s][P - 1])) live.push(s);
    const natural = live.map((s) => yOf(values[s][P - 1]));
    const target = spreadVertically(natural.map((y) => ({ y, h: 0.2 })), { minGap: lastGap, top: 0, bottom: plotH });
    live.forEach((s, k) => {
      const dy = frameH > 0 ? (target[k] - natural[k]) / frameH : 0;
      lastDy[s] = Math.abs(dy) < 1e-4 ? 0 : Math.round(dy * 10000) / 10000;
    });
  }
  const crowded = labelled > 0 && crowdedPoints > 0.1 * labelled;
  return { pointPositions: pos, lastDy, crowded, crowdedPoints };
}

module.exports = {
  clamp,
  r3,
  niceAxisMax,
  estLegendWidth,
  barChartGeometry,
  minBandHeight,
  bracketBoxes,
  spreadVertically,
  planLineLabels,
};
