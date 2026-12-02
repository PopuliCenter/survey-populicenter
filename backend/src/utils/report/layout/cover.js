/**
 * report/layout/cover.js — sampul (PC_COVER), PLAN §3.10 + theme §12.1.
 *
 * Sampul dibangun ulang dari bagian (tanpa JPEG): peta siluet custGeom dari
 * reportGeo (nasional / provinsi / kab-kota), atau gambar unggahan ("contain"
 * di kotak yang sama), atau tanpa peta. Kegagalan peta → sampul tanpa peta +
 * MAP_FAILED; tidak pernah peta yang salah.
 */
'use strict';

const reportGeo = require('../../reportGeo');
const { MAP_CREDIT, MAP_LEVELS, COVER_ORANGE } = require('../contracts');
const { textWidthIn, wrapLines } = require('../theme/textFit');
const { box, clean, upper, run, para, phEl, textEl, ZERO_INSET } = require('./common');

const MAP_BOX = Object.freeze({ x: 1.0, y: 1.3, w: 8.75, h: 3.55 });
const TITLE_BOX = Object.freeze({ x: 3.999, y: 5.167, w: 6.834, h: 1.371 });
const TITLE_INNER_W = TITLE_BOX.w - 0.2;
const CREDIT_BOX = Object.freeze({ x: 5.6, y: 6.7, w: 5.13, h: 0.18 });

/** viewBox SVG pratinjau = ukuran kotak dalam poin (630 × 255,6 untuk kotak peta). */
function svgViewBox(b) {
  const f = (n) => String(Math.round(n * 72 * 10) / 10);
  return `0 0 ${f(b.w)} ${f(b.h)}`;
}

/** Elemen peta geo, atau null bila cakupan tidak menghasilkan siluet. */
function geoMapElement(map) {
  const level = MAP_LEVELS.includes(map.level) ? map.level : null;
  if (!level) return null;
  const codes = level === 'nasional' ? [] : (Array.isArray(map.codes) ? map.codes.map(String) : []);
  if (level !== 'nasional' && !codes.length) return null;
  const scope = { level, codes };
  const rings = reportGeo.scopeRings(scope);
  if (!rings || !rings.length) return null;
  const path = reportGeo.svgPath(rings, { w: MAP_BOX.w * 72, h: MAP_BOX.h * 72 });
  if (!path || /NaN|Infinity/.test(path)) return null;
  return {
    type: 'map',
    name: 'Peta Sampul',
    box: box(MAP_BOX.x, MAP_BOX.y, MAP_BOX.w, MAP_BOX.h),
    scope,
    fill: COVER_ORANGE,
    shadow: 'map',
    svg: { viewBox: svgViewBox(MAP_BOX), path },
  };
}

/** Kotak "contain" gambar w×h di dalam kotak peta, di tengah. */
function containBox(w, h, area = MAP_BOX) {
  const s = Math.min(area.w / w, area.h / h);
  const bw = w * s;
  const bh = h * s;
  return box(area.x + (area.w - bw) / 2, area.y + (area.h - bh) / 2, bw, bh);
}

/**
 * Baris judul sampul: 28 → 24 (tiap baris harus muat satu baris), lalu 20
 * dengan pembungkusan ≤ 3 baris total. Lebih dari itu → overflow (20).
 */
function fitCoverTitle(lines) {
  const list = lines.map(upper).filter(Boolean);
  for (const size of [28, 24]) {
    if (list.every((l) => textWidthIn(l, size, 'cover', true) <= TITLE_INNER_W)) return { lines: list, size, overflow: false };
  }
  const total = list.reduce((n, l) => n + wrapLines(l, TITLE_INNER_W, 20, 'cover', true), 0);
  return { lines: list, size: 20, overflow: total > 3 };
}

/**
 * Kotak judul sampul: master (3,999; 5,167; 6,834 × 1,371) bila muat; bila
 * label mode + judul + klien lebih tinggi, kotak tumbuh ke ATAS (tepi bawah
 * tetap 6,538, di atas pita alamat) dan tidak melewati bawah kotak peta.
 * null = posisi master.
 */
function titleBox({ modeLabel, fit, client }) {
  const lineH = (pt) => (pt * 1.2) / 72;
  const titleRows = fit.size === 20
    ? fit.lines.reduce((n, l) => n + wrapLines(l, TITLE_INNER_W, 20, 'cover', true), 0)
    : fit.lines.length;
  const need = (modeLabel ? lineH(20) : 0) + titleRows * lineH(fit.size) + (client ? lineH(14) : 0) + 0.1;
  if (need <= TITLE_BOX.h + 1e-9) return null;
  const bottom = TITLE_BOX.y + TITLE_BOX.h;
  const top = Math.max(MAP_BOX.y + MAP_BOX.h + 0.02, bottom - need);
  return box(TITLE_BOX.x, top, TITLE_BOX.w, bottom - top);
}

function layoutCover(slide, ctx) {
  const elements = [];
  const key = slide.key;
  const map = slide.map || null;

  if (map && map.kind === 'geo') {
    let el = null;
    try {
      el = geoMapElement(map);
    } catch {
      el = null;
    }
    if (el) elements.push(el);
    else ctx.warn('MAP_FAILED', key, {});
  } else if (map && map.kind === 'image') {
    const w = Number(map.w);
    const h = Number(map.h);
    if (typeof map.uploadKey === 'string' && map.uploadKey && w > 0 && h > 0) {
      elements.push({
        type: 'image', name: 'Peta Sampul', asset: 'upload', uploadKey: map.uploadKey,
        box: containBox(w, h), transparency: 0, sizing: 'contain',
      });
    } else ctx.warn('COVER_IMAGE_MISSING', key, {});
  }

  const periodText = clean(slide.periodText).trim();
  if (periodText) {
    elements.push(phEl('coverPeriod', [
      para(run(clean(slide.periodHeading).trim() || 'PERIODE SURVEI', { font: 'cover', size: 12, bold: true, color: '000000' })),
      para(run(periodText, { font: 'cover', size: 14, bold: true, color: 'C00000' })),
    ]));
  }

  const titleLines = Array.isArray(slide.titleLines) ? slide.titleLines : [];
  const fit = fitCoverTitle(titleLines);
  if (fit.overflow) ctx.warn('TEXT_OVERFLOW', key, { field: 'judul sampul', size: fit.size });
  const paras = [];
  const modeLabel = clean(slide.modeLabel).trim();
  if (modeLabel) paras.push(para(run(upper(modeLabel), { font: 'cover', size: 20, bold: true })));
  for (const l of fit.lines) paras.push(para(run(l, { font: 'cover', size: fit.size, bold: true })));
  const client = clean(slide.client).trim();
  if (client) paras.push(para(run(client, { font: 'cover', size: 14, bold: false })));
  if (paras.length) elements.push(phEl('coverTitle', paras, titleBox({ modeLabel, fit, client })));

  if (slide.mapCredit === true) {
    elements.push(textEl('Kredit Peta', box(CREDIT_BOX.x, CREDIT_BOX.y, CREDIT_BOX.w, CREDIT_BOX.h),
      [para(run(MAP_CREDIT, { size: 6, color: 'A6A6A6' }), { align: 'right' })],
      { size: 6, color: 'A6A6A6', align: 'right', valign: 'top', inset: { ...ZERO_INSET } }));
  }

  return [{
    master: 'PC_COVER',
    title: fit.lines.join(' ') || upper(modeLabel) || 'SAMPUL',
    elements,
  }];
}

module.exports = {
  layoutCover, geoMapElement, containBox, fitCoverTitle, titleBox, svgViewBox, MAP_BOX, TITLE_BOX, CREDIT_BOX,
};
