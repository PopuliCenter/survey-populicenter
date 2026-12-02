/**
 * report/layout/index.js — ReportModel (PLAN §3.6) → DeckSpec (PLAN §3.7). Murni.
 *
 *   layoutDeck(model) → { deck, warnings }
 *   validateDeckSpec(deck) → string[]
 *
 * Tiap slide model diletakkan oleh fungsi per jenis (cover, methodology, …);
 * satu slide model bisa menjadi beberapa slide deck (pecahan `:p<k>`). Setelah
 * semua slide tersusun: nomor urut (1-based), hash (sha1 JSON slide tanpa hash,
 * 12 heks; urutan kunci key, kind, master, number, title, source, narrative,
 * notes, elements), lalu pesan peringatan diisi dengan nomor slide akhir.
 */
'use strict';

const { issue, fillMessage, MESSAGES } = require('../contracts');
const { THEME } = require('../theme/theme');
const { masterDefs, normChrome } = require('../theme/masters');
const { clean, makeWarnings } = require('./common');
const { validateDeckSpec, sha12 } = require('./validate');
const { layoutCover } = require('./cover');
const { layoutSection } = require('./section');
const { layoutClosing } = require('./closing');
const { layoutQuestion } = require('./question');
const { layoutTrend } = require('./trend');
const { layoutRating } = require('./rating');
const { layoutMatrix } = require('./matrix');
const { layoutProfile } = require('./profile');
const { layoutCrosstab } = require('./crosstab');
const { layoutMethodology } = require('./methodology');

const LAYOUTS = Object.freeze({
  cover: layoutCover,
  methodology: layoutMethodology,
  section: layoutSection,
  question: layoutQuestion,
  trend: layoutTrend,
  rating: layoutRating,
  matrix: layoutMatrix,
  profile: layoutProfile,
  crosstab: layoutCrosstab,
  closing: layoutClosing,
});

/** Pesan peringatan tata letak & render (theme §14 + PLAN §3.8). */
const LAYOUT_MESSAGES = Object.freeze({
  TEXT_OVERFLOW: 'Teks {field} pada slide {no} terlalu panjang; huruf sudah diperkecil sampai {size} pt dan masih terpotong. Persingkat teksnya.',
  SERIES_TRUNCATED: 'Grafik slide {no} hanya menampilkan {n} gelombang terbaru dari {total}.',
  CATEGORIES_SPLIT: 'Pilihan jawaban terlalu banyak; grafik slide {no} dibagi menjadi {k} slide.',
  CROSSTAB_SPLIT: 'Tabel silang slide {no} dibagi menjadi {k} slide.',
  CROSSTAB_TOO_WIDE: 'Tabel silang slide {no} memiliki {n} kolom; huruf diperkecil. Pertimbangkan menggabungkan kategori.',
  METHOD_OVERFLOW: 'Slide metodologi terlalu padat; bagian berikut tidak ditampilkan: {list}.',
  NO_DATA: 'Belum ada data jawaban untuk slide {no}.',
  LABELS_CROWDED: 'Label grafik tren slide {no} padat; sebagian label mungkin bertumpuk.',
  ASSET_MISSING: 'Gambar {name} tidak ditemukan; slide dibuat tanpa gambar tersebut.',
  PATCH_FAILED: 'Sebagian gaya grafik tidak dapat diterapkan; isi data tetap benar.',
  PATCH_SKIPPED_VERSION: 'Sebagian gaya grafik tidak dapat diterapkan; isi data tetap benar.',
  MAP_FAILED: MESSAGES.MAP_FAILED,
  COVER_IMAGE_MISSING: MESSAGES.COVER_IMAGE_MISSING,
  UNKNOWN_KIND: 'Jenis slide "{kind}" tidak dikenal; slide dilewati.',
});

/** Pecahan & pemotongan seri hanya informasi; sisanya peringatan. */
const INFO_CODES = Object.freeze(['SERIES_TRUNCATED', 'CATEGORIES_SPLIT', 'CROSSTAB_SPLIT']);

/** Issue tata letak/render dengan pesan terisi. */
function layoutIssue(code, params = {}, slideKey) {
  const message = fillMessage(LAYOUT_MESSAGES[code] || code, params);
  const extra = { context: { ...params } };
  if (slideKey) extra.slideKey = slideKey;
  return issue(code, INFO_CODES.includes(code) ? 'info' : 'warning', message, extra);
}

function cloneJson(x) {
  return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
}

function narrativeInfo(n) {
  if (!n || typeof n !== 'object') return null;
  const out = cloneJson(n);
  if (typeof out.text === 'string') out.text = clean(out.text);
  if (typeof out.auto === 'string') out.auto = clean(out.auto);
  return out;
}

/**
 * @param {object} model ReportModel (PLAN §3.6)
 * @returns {{deck: object, warnings: object[]}}
 */
function layoutDeck(model) {
  if (!model || typeof model !== 'object' || !Array.isArray(model.slides)) throw new TypeError('layoutDeck: model.slides must be an array');
  const theme = THEME;
  const mc = model.chrome || {};
  const nc = normChrome(mc);
  const chrome = {
    footerText: nc.footerText === null ? null : clean(nc.footerText),
    confidential: nc.confidential,
    confidentialText: clean(nc.confidentialText),
  };
  const w = makeWarnings();
  const ctx = { theme, warn: w.warn };
  const parts = [];
  for (const s of model.slides) {
    const fn = s && LAYOUTS[s.kind];
    if (!fn) { w.warn('UNKNOWN_KIND', s && s.key, { kind: s && s.kind }); continue; }
    for (const p of fn(s, ctx)) parts.push({ src: s, p });
  }

  const firstNumber = new Map();
  const slides = parts.map(({ src, p }, i) => {
    if (!firstNumber.has(src.key)) firstNumber.set(src.key, i + 1);
    const base = {
      key: p.key || src.key,
      kind: src.kind,
      master: p.master,
      number: i + 1,
      title: clean(p.title),
      source: cloneJson(src.source) || { kind: 'fixed' },
      narrative: p.continuation ? null : narrativeInfo(src.narrative),
      notes: typeof src.notes === 'string' ? clean(src.notes) : null,
      elements: p.elements,
    };
    return { ...base, hash: sha12(JSON.stringify(base)) };
  });

  const warnings = w.list.map(({ code, slideKey, params }) => {
    const no = firstNumber.get(slideKey);
    return layoutIssue(code, no ? { no, ...params } : params, typeof slideKey === 'string' ? slideKey : undefined);
  });

  const meta = model.meta || {};
  const deck = {
    version: 2,
    meta: {
      title: clean(meta.title) || 'Laporan Survei',
      subject: clean(meta.subject) || 'Laporan Survei',
      author: 'Populi Center',
      company: 'Populi Center',
      lang: theme.lang,
    },
    theme: { ...cloneJson(theme), masters: masterDefs(theme, chrome) },
    chrome,
    slides,
    warnings,
  };
  return { deck, warnings };
}

module.exports = { layoutDeck, validateDeckSpec, layoutIssue, LAYOUT_MESSAGES, LAYOUTS };
