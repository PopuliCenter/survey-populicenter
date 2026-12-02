/**
 * report/theme/masters.js — 7 slide master (theme §10.1, PLAN §3.7, §3.10). Murni.
 *
 * Dua pandangan atas data yang sama:
 *   - masterDefs(theme, chrome) → bentuk `deck.theme.masters` (dibaca pratinjau
 *     web): { background, watermark, confidential, footer, slideNumber,
 *     objects[], placeholders{} }.
 *   - masterLayers(theme, chrome) → urutan lapisan (z-order) yang diteruskan
 *     renderer ke pptxgenjs.defineSlideMaster. Indeks placeholder pptxgenjs =
 *     100 + posisi di daftar objek (aturan _placeholderIdx), sehingga dihitung
 *     SETELAH chrome opsional dimasukkan/dibuang — placeholderIndex() memakainya.
 *
 * Chrome non-sampul (z-order): watermark → CONFIDENTIAL → footer → placeholder.
 * Sampul: pita alamat → alamat → kontak → bilah sisi → logo → CONFIDENTIAL → placeholder.
 */
'use strict';

const { MASTER_NAMES, COVER_ORANGE } = require('../contracts');

const r3 = (n) => Math.round(n * 1000) / 1000;
const box = (x, y, w, h) => ({ x: r3(x), y: r3(y), w: r3(w), h: r3(h) });
const ZERO = Object.freeze({ l: 0, r: 0, t: 0, b: 0 });

const COVER_ADDRESS = 'Jl. Mampang Prapatan VIII No.38, Jakarta Selatan';
const COVER_CONTACTS = 'www.populicenter.org     info@populicenter.org';
const DEFAULT_CONFIDENTIAL_TEXT = 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI';

/** Placeholder per master: [nama, tipe pptx, kotak, gaya, prompt (id-ID)]. */
function placeholderSpecs() {
  const title = { box: box(0.692, 0.6, 9.54, 0.64), font: 'title', size: 28, bold: true, align: 'left', valign: 'middle', type: 'title', prompt: 'Judul slide' };
  const ph = (b, font, size, bold, align, valign, type, prompt) => ({ box: b, font, size, bold, align, valign, type, prompt });
  return {
    PC_COVER: {
      coverPeriod: ph(box(0.377, 0.285, 3.859, 0.443), 'cover', 12, true, 'left', 'middle', 'body', 'Periode survei'),
      // Tidak tebal di master: baris klien 14 pt harus reguler, dan pptxgenjs tidak
      // bisa menulis b="0" pada run. Label mode & judul memberi bold:true sendiri.
      coverTitle: ph(box(3.999, 5.167, 6.834, 1.371), 'cover', 28, false, 'left', 'middle', 'title', 'Judul survei'),
    },
    PC_CONTENT: {
      title,
      question: ph(box(1.997, 1.582, 6.93, 0.64), 'body', 16, false, 'center', 'middle', 'body', 'Teks pertanyaan (%)'),
      narrative: ph(box(1.249, 5.967, 8.426, 0.909), 'body', 12, false, 'justify', 'top', 'body', 'Tulis narasi di sini'),
    },
    PC_TREND: {
      title,
      question: ph(box(1.0, 1.45, 8.8, 0.8), 'body', 14, false, 'center', 'middle', 'body', 'Teks pertanyaan (%)'),
      narrative: ph(box(0.634, 6.13, 9.54, 0.909), 'body', 12, false, 'justify', 'top', 'body', 'Tulis narasi di sini'),
    },
    PC_TABLE: {
      title,
      narrative: ph(box(0.928, 5.6, 8.9, 0.9), 'body', 12, false, 'justify', 'top', 'body', 'Tulis narasi di sini'),
    },
    PC_TITLE_ONLY: { title },
    PC_SECTION: {
      title: ph(box(0.77, 3.208, 9.214, 1.083), 'title', 36, true, 'left', 'middle', 'title', 'Judul bagian'),
    },
    PC_CLOSING: {
      title: ph(box(0.903, 3.292, 9.4, 0.917), 'title', 40, true, 'left', 'middle', 'title', 'Judul slide'),
      contacts: ph(box(0.917, 4.443, 5.403, 1.75), 'body', 14, false, 'left', 'top', 'body', 'Kontak'),
    },
  };
}

/** Objek tetap master sampul (PLAN §3.10), dalam bentuk elemen DeckSpec. */
function coverObjects(theme) {
  const white = { font: 'cover', size: 12, color: 'FFFFFF', bold: false, valign: 'middle', inset: { ...ZERO }, fill: null };
  const orange = theme.colors.coverOrange || COVER_ORANGE;
  return [
    { type: 'shape', name: 'Pita Alamat', shape: 'rect', box: box(0, 6.91, theme.slide.w, 0.59), fill: orange, line: null, shadow: null, paras: null, style: null },
    { type: 'text', name: 'Alamat', box: box(0.15, 6.91, 5.6, 0.59), paras: [{ runs: [{ text: COVER_ADDRESS }] }],
      style: { ...white, align: 'left' } },
    { type: 'text', name: 'Kontak', box: box(5.9, 6.91, 4.78, 0.59), paras: [{ runs: [{ text: COVER_CONTACTS }], align: 'right' }],
      style: { ...white, align: 'right' } },
    { type: 'shape', name: 'Bilah Sisi 1', shape: 'rect', box: box(10.57, 0.93, 0.1, 0.56), fill: orange, line: null, shadow: null, paras: null, style: null },
    { type: 'shape', name: 'Bilah Sisi 2', shape: 'rect', box: box(10.57, 1.49, 0.1, 0.54), fill: theme.colors.coverBarGrey || 'E5E5E7', line: null, shadow: null, paras: null, style: null },
    { type: 'image', name: 'Logo', asset: 'logo', box: box(0.54, 5.2, 2.55, 1.09), transparency: 0, sizing: 'contain' },
  ];
}

function normChrome(chrome) {
  const c = chrome || {};
  return {
    footerText: typeof c.footerText === 'string' && c.footerText.trim() ? c.footerText : null,
    confidential: c.confidential !== false,
    confidentialText: typeof c.confidentialText === 'string' && c.confidentialText.trim() ? c.confidentialText : DEFAULT_CONFIDENTIAL_TEXT,
  };
}

const publicPh = (p) => ({ box: { ...p.box }, font: p.font, size: p.size, bold: p.bold, align: p.align, valign: p.valign, prompt: p.prompt });

/**
 * Bentuk `deck.theme.masters` (dibaca pratinjau web & validateDeckSpec).
 * @returns {Object<string, {background, watermark, confidential, footer, slideNumber, objects, placeholders}>}
 */
function masterDefs(theme, chrome) {
  const ch = normChrome(chrome);
  const specs = placeholderSpecs();
  const out = {};
  for (const name of MASTER_NAMES) {
    const isCover = name === 'PC_COVER';
    const phs = {};
    for (const [k, p] of Object.entries(specs[name])) phs[k] = publicPh(p);
    out[name] = {
      background: isCover ? { color: 'FFFFFF' } : { image: 'dots' },
      watermark: !isCover,
      confidential: ch.confidential,
      footer: !isCover && !!ch.footerText,
      slideNumber: !isCover,
      objects: isCover ? coverObjects(theme) : [],
      placeholders: phs,
    };
  }
  return out;
}

/**
 * Lapisan per master untuk renderer, dalam z-order pptxgenjs:
 *   {kind:'element', el}              — elemen DeckSpec (text/shape/image)
 *   {kind:'placeholder', name, spec}  — placeholder layout
 * @returns {Object<string, {background, slideNumber, layers: object[]}>}
 */
function masterLayers(theme, chrome) {
  const ch = normChrome(chrome);
  const specs = placeholderSpecs();
  const textLayer = (name, b, text, style) => ({
    kind: 'element',
    el: { type: 'text', name, box: b, paras: [{ runs: [{ text }] }], style: { inset: { ...ZERO }, fill: null, ...style } },
  });
  const conf = (x, y) => textLayer('Confidential', box(x, y, theme.chrome.confidential.w, theme.chrome.confidential.h), ch.confidentialText,
    { font: 'body', size: theme.chrome.confidential.size, color: theme.colors.confidential, bold: true, align: 'center', valign: 'middle' });
  const out = {};
  for (const name of MASTER_NAMES) {
    const isCover = name === 'PC_COVER';
    const layers = [];
    if (isCover) {
      for (const el of coverObjects(theme)) layers.push({ kind: 'element', el });
      if (ch.confidential) layers.push(conf(theme.chrome.confidentialCover.x, theme.chrome.confidentialCover.y));
    } else {
      const wm = theme.chrome.watermark;
      layers.push({ kind: 'element', el: { type: 'image', name: 'Watermark', asset: 'watermark', box: box(wm.x, wm.y, wm.w, wm.h), transparency: wm.transparency } });
      if (ch.confidential) layers.push(conf(theme.chrome.confidential.x, theme.chrome.confidential.y));
      if (ch.footerText) {
        const f = theme.chrome.footer;
        layers.push(textLayer('Footer Periode', box(f.x, f.y, f.w, f.h), ch.footerText,
          { font: 'body', size: f.size, color: theme.colors.footer, bold: true, align: f.align, valign: 'top' }));
      }
    }
    for (const [phName, spec] of Object.entries(specs[name])) layers.push({ kind: 'placeholder', name: phName, spec });
    const sn = theme.chrome.slideNumber;
    out[name] = {
      background: isCover ? { color: 'FFFFFF' } : { image: 'dots' },
      slideNumber: isCover ? null : { x: sn.x, y: sn.y, w: sn.w, h: sn.h, font: sn.font, size: sn.size, color: sn.color, align: sn.align },
      layers,
    };
  }
  return out;
}

/** idx placeholder pptxgenjs: { [master]: { [ph]: 100 + posisi lapisan } }. */
function placeholderIndex(theme, chrome) {
  const layersBy = masterLayers(theme, chrome);
  const out = {};
  for (const [name, def] of Object.entries(layersBy)) {
    out[name] = {};
    def.layers.forEach((l, i) => { if (l.kind === 'placeholder') out[name][l.name] = 100 + i; });
  }
  return out;
}

module.exports = {
  COVER_ADDRESS,
  COVER_CONTACTS,
  DEFAULT_CONFIDENTIAL_TEXT,
  placeholderSpecs,
  coverObjects,
  normChrome,
  masterDefs,
  masterLayers,
  placeholderIndex,
};
