/**
 * report/theme/theme.js — token visual templat Populi (theme §4, PLAN §3.10).
 *
 * Satu objek beku. Tata letak (layout/*) dan renderer (render/*) membaca font,
 * warna, aset, dan geometri chrome dari sini; DeckSpec membawa salinannya di
 * `deck.theme` agar pratinjau web memakai nilai yang sama.
 *
 * Tidak ada override tema (PLAN §1.3): latar selalu titik-titik, font selalu
 * Franklin Gothic Medium / Calibri / Helvetica.
 */
'use strict';

const path = require('path');
const { COVER_ORANGE } = require('../contracts');

function deepFreeze(o) {
  Object.values(o).forEach((v) => { if (v && typeof v === 'object' && !Object.isFrozen(v)) deepFreeze(v); });
  return Object.freeze(o);
}

const THEME = deepFreeze({
  id: 'populi-2026',
  // A4 layar templat: 9906000 × 6858000 EMU. w dibulatkan 3 desimal untuk
  // geometri; renderer memakai nilai EMU persis agar sldSz sama dengan templat.
  slide: { w: 10.833, h: 7.5, layoutName: 'POPULI_A4', emu: { w: 9906000, h: 6858000 } },
  fonts: { title: 'Franklin Gothic Medium', body: 'Calibri', cover: 'Helvetica' },
  lang: 'id-ID',
  colors: {
    ink: '000000',
    confidential: 'C00000',
    footer: 'C00000',
    coverDate: 'C00000',
    coverOrange: COVER_ORANGE,
    coverBarGrey: 'E5E5E7',
    current: 'FF9300',
    pageNumber: 'FFC000',
    baseline: 'FF9900',
    currentTint: 'FCD5B5',
    rule: 'F79646',
    methodBlue: '0070C0',
    captionNavy: '003366',
    axisLine: 'D9D9D9',
    grid: 'D9D9D9',
    headerGrey: 'BFBFBF',
    subGrey: 'A6A6A6',
    cellGrey: 'F2F2F2',
    cellInk: '010205',
    bubble: '558ED5',
    bubbleCurrent: '0070C0',
    link: '0000FF',
    nonSubstantive: '808080',
    muted: '595959',
    credit: 'A6A6A6',
  },
  assets: { watermark: 'watermark-pc.png', dots: 'bg-dots.png', logo: 'populi-logo.png' },
  chrome: {
    watermark: { x: 3.363, y: 0, w: 7.47, h: 7.5, transparency: 65 },
    confidential: { x: 7.149, y: 0.114, w: 3.167, h: 0.303, size: 12 },
    confidentialCover: { x: 7.054, y: 0.114, w: 3.167, h: 0.303, size: 12 },
    // Teks footer sudah lengkap dari model ("PERIODE SURVEI: …"); prefix hanya dokumentasi.
    footer: { prefix: 'PERIODE SURVEI: ', x: 4.6, y: 7.047, w: 5.6, h: 0.316, size: 14, align: 'right' },
    slideNumber: { x: 9.724, y: 7.08, w: 0.899, h: 0.25, size: 12, color: 'FFC000', font: 'title', align: 'right' },
  },
  org: {
    web: 'www.populicenter.org',
    webUrl: 'https://www.populicenter.org',
    email: 'info@populicenter.org',
    address: ['Jl. Mampang Prapatan VIII No. 38', 'Jakarta Selatan'],
  },
  chart: { gapWidth: 182, numFmt: '0.0', maxBarSeries: 8, stackedHideBelow: 3, stackedGapWidth: 60 },
});

/** Folder aset laporan (watermark, titik latar, logo, peta). */
const ASSETS_DIR = path.join(__dirname, '..', '..', '..', 'assets', 'report');

/**
 * Aset publik untuk GET /public/report-assets/:name (endpoint #15). Nama tanpa
 * ekstensi agar regex statis nginx tidak menyambarnya.
 */
const PUBLIC_ASSETS = deepFreeze({
  watermark: { file: THEME.assets.watermark, type: 'image/png' },
  dots: { file: THEME.assets.dots, type: 'image/png' },
  logo: { file: THEME.assets.logo, type: 'image/png' },
});

/** Path absolut aset di ASSETS_DIR (atau folder lain untuk tes). */
function assetPath(file, dir = ASSETS_DIR) {
  return path.join(dir, file);
}

/** Kunci font tema ('title' | 'body' | 'cover') → nama font. */
function fontFace(key, theme = THEME) {
  return Object.prototype.hasOwnProperty.call(theme.fonts, key) ? theme.fonts[key] : theme.fonts.body;
}

module.exports = {
  THEME,
  ASSETS_DIR,
  PUBLIC_ASSETS,
  assetPath,
  fontFace,
  deepFreeze,
};
