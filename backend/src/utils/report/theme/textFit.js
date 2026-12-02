/**
 * report/theme/textFit.js — perkiraan lebar teks & penyesuaian ukuran huruf
 * (theme §9). PowerPoint hanya menjalankan normAutofit saat teks diedit, jadi
 * ukuran huruf dihitung di server. Deterministik (tanpa font nyata).
 *
 * Lebar rata-rata per karakter (em), dikalibrasi pada render templat:
 *   FGM 28 kapital 0,546; Calibri 16 0,438; Calibri 12 rata kiri-kanan 0,46;
 *   Helvetica tebal 28 kapital 0,632.
 */
'use strict';

const EM = Object.freeze({ body: 0.47, bodyBold: 0.5, bodyCaps: 0.62, bodyDigits: 0.5, title: 0.56, cover: 0.64 });
const DEFAULT_INSET = Object.freeze({ l: 0.1, r: 0.1, t: 0.05, b: 0.05 });

/** Lebar rata-rata per karakter (em) untuk font & isi teks. */
function emFor(fontKey, bold, text) {
  if (fontKey === 'title') return EM.title;
  if (fontKey === 'cover') return EM.cover;
  const s = String(text == null ? '' : text);
  if (/[a-z]/.test(s)) return bold ? EM.bodyBold : EM.body;
  if (/[A-Z]/.test(s)) return EM.bodyCaps;
  return EM.bodyDigits;
}

/** Lebar satu baris teks (inci). */
function textWidthIn(s, pt, fontKey = 'body', bold = false) {
  const t = String(s == null ? '' : s);
  return (t.length * emFor(fontKey, bold, t) * pt) / 72;
}

/**
 * Jumlah baris setelah dibungkus greedy per kata di lebar `widthIn`. Tiap '\n'
 * memulai paragraf baru; paragraf kosong = 1 baris; kata yang lebih lebar dari
 * satu baris dihitung ceil(lebar/baris) baris.
 */
function wrapLines(text, widthIn, pt, fontKey = 'body', bold = false) {
  const paras = String(text == null ? '' : text).split('\n');
  let total = 0;
  for (const p of paras) {
    const cw = (emFor(fontKey, bold, p) * pt) / 72;
    const cap = Math.max(1, widthIn / cw); // karakter per baris
    const words = p.split(/\s+/).filter(Boolean);
    if (!words.length) { total += 1; continue; }
    let lines = 1;
    let cur = 0;
    const place = (len) => {
      if (len <= cap) return len;
      const extra = Math.ceil(len / cap) - 1;
      lines += extra;
      return len - extra * cap;
    };
    for (const w of words) {
      const len = w.length;
      if (cur === 0) cur = place(len);
      else if (cur + 1 + len <= cap + 1e-9) cur += 1 + len;
      else { lines += 1; cur = place(len); }
    }
    total += lines;
  }
  return total;
}

/**
 * Pilih ukuran huruf terbesar dari `sizes` (menurun) yang muat di kotak.
 * @returns {{size:number, lines:number, overflow:boolean}}
 */
function fitText({ text, box, inset = DEFAULT_INSET, sizes, fontKey = 'body', bold = false, lineHeight = 1.2, maxLines = Infinity }) {
  const list = Array.isArray(sizes) && sizes.length ? sizes : [12];
  const w = Math.max(0.05, box.w - inset.l - inset.r);
  const h = Math.max(0, box.h - inset.t - inset.b);
  let lines = 0;
  for (const size of list) {
    lines = wrapLines(text, w, size, fontKey, bold);
    if (lines <= maxLines && (lines * size * lineHeight) / 72 <= h + 1e-9) return { size, lines, overflow: false };
  }
  return { size: list[list.length - 1], lines, overflow: true };
}

/** Tinggi teks (inci) untuk jumlah baris & ukuran tertentu. */
function textHeightIn(lines, pt, lineHeight = 1.2) {
  return (lines * pt * lineHeight) / 72;
}

/**
 * Bagi teks menjadi dua baris di batas kata yang meminimalkan baris terpanjang
 * (seri → baris atas lebih panjang). Satu kata → [teks, ''].
 */
function splitTwoLines(text, widthIn, pt, fontKey = 'body', bold = false) {
  const words = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  if (words.length < 2) return [words.join(' '), ''];
  let best = null;
  for (let k = 1; k < words.length; k++) {
    const a = words.slice(0, k).join(' ');
    const b = words.slice(k).join(' ');
    const wa = textWidthIn(a, pt, fontKey, bold);
    const wb = textWidthIn(b, pt, fontKey, bold);
    const score = Math.max(wa, wb);
    if (!best || score < best.score - 1e-9 || (Math.abs(score - best.score) <= 1e-9 && wa > best.wa)) best = { score, a, b, wa };
  }
  return [best.a, best.b];
}

module.exports = {
  EM,
  DEFAULT_INSET,
  emFor,
  textWidthIn,
  wrapLines,
  fitText,
  textHeightIn,
  splitTwoLines,
};
