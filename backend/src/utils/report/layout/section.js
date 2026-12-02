/**
 * report/layout/section.js — pembatas bagian (PC_SECTION), theme §12.2.
 *
 * Judul FGM 36 (pembatas tabel silang: 32), subjudul tebal 8 pt lebih kecil
 * (dan tetap ≥ 4 pt lebih kecil bila judul mengecil).
 * Judul dicoba satu baris (ukuran → ukuran−4), lalu dua baris; bila teks lebih
 * tinggi dari kotak master, kotak diperbesar di sekitar pusat yang sama.
 */
'use strict';

const { textWidthIn, wrapLines } = require('../theme/textFit');
const { box, upper, run, para, phEl } = require('./common');

const SECTION_BOX = Object.freeze({ x: 0.77, y: 3.208, w: 9.214, h: 1.083 });

function layoutSection(slide, ctx) {
  const base = slide.size === 32 ? 32 : 36;
  const title = upper(slide.title) || 'HASIL SURVEI';
  const subtitle = upper(slide.subtitle);
  const inner = SECTION_BOX.w - 0.2;
  let size = base;
  let lines = 1;
  if (textWidthIn(title, base, 'title', true) > inner) {
    size = base - 4;
    lines = wrapLines(title, inner, size, 'title', true);
    if (lines > 2) {
      size = base - 8;
      lines = wrapLines(title, inner, size, 'title', true);
      if (lines > 2) ctx.warn('TEXT_OVERFLOW', slide.key, { field: 'judul bagian', size });
    }
  }
  // Subjudul 28 pt di bawah judul 36 (theme §12.2), selalu ≥ 4 pt lebih kecil dari judul.
  const subSize = Math.max(16, Math.min(base - 8, size - 4));
  const subLines = subtitle ? wrapLines(subtitle, inner, subSize, 'title', true) : 0;
  const paras = [para(run(title, { size }))];
  if (subtitle) paras.push(para(run(subtitle, { size: subSize, bold: true })));

  const need = ((lines * size + subLines * subSize) * 1.2) / 72 + 0.1;
  let b = null;
  if (need > SECTION_BOX.h + 0.01) {
    const h = Math.min(need, 3.0);
    const cy = SECTION_BOX.y + SECTION_BOX.h / 2;
    b = box(SECTION_BOX.x, cy - h / 2, SECTION_BOX.w, h);
  }
  return [{ master: 'PC_SECTION', title, elements: [phEl('title', paras, b)] }];
}

module.exports = { layoutSection, SECTION_BOX };
