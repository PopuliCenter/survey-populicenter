/**
 * report/layout/validate.js — invarian DeckSpec (theme §7 + PLAN §3.7).
 * Pesan untuk pengembang (bahasa Inggris); [] berarti lolos. Rute deck-spec /
 * ekspor membalas 500 "Gagal menyusun laporan" bila ada yang gagal.
 */
'use strict';

const crypto = require('crypto');
const {
  MASTER_NAMES, ELEMENT_TYPES, IMAGE_ASSETS, MAP_LEVELS, SHADOW_PRESETS, isSlideKey,
} = require('../contracts');

const HEX6 = /^[0-9A-F]{6}$/;
const SHAPES = Object.freeze(['rightBracket', 'ellipse', 'rect', 'line']);
const CHART_KINDS = Object.freeze(['bar', 'percentBar', 'line']);
const POSITIONS = Object.freeze(['t', 'b', 'l', 'r', 'ctr']);
const BOUNDS = Object.freeze({ minX: -0.2, minY: -0.2, maxX: 10.85, maxY: 7.7 });
const EPS = 1e-6;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const fin = (n) => typeof n === 'number' && Number.isFinite(n);

function sha12(s) {
  return crypto.createHash('sha1').update(s).digest('hex').slice(0, 12);
}

/** Hash slide: sha1(JSON slide tanpa `hash`) 12 heks (urutan kunci dipertahankan). */
function slideHash(slide) {
  const { hash, ...rest } = slide; // eslint-disable-line no-unused-vars
  return sha12(JSON.stringify(rest));
}

function boxErrors(b, at) {
  if (!isObj(b) || ![b.x, b.y, b.w, b.h].every(fin)) return [`${at}: box must have finite x/y/w/h`];
  const errs = [];
  if (b.w < 0 || b.h < 0) errs.push(`${at}: box w/h must be >= 0`);
  if (b.x < BOUNDS.minX - EPS || b.y < BOUNDS.minY - EPS || b.x + b.w > BOUNDS.maxX + EPS || b.y + b.h > BOUNDS.maxY + EPS) {
    errs.push(`${at}: box outside slide bounds`);
  }
  return errs;
}

function parasErrors(paras, at) {
  if (!Array.isArray(paras)) return [`${at}: paras must be an array`];
  const errs = [];
  paras.forEach((p, i) => {
    if (!isObj(p) || !Array.isArray(p.runs)) errs.push(`${at}.paras[${i}]: runs must be an array`);
    else p.runs.forEach((r, j) => { if (!isObj(r) || typeof r.text !== 'string') errs.push(`${at}.paras[${i}].runs[${j}]: text must be a string`); });
  });
  return errs;
}

/** Galat grid tabel: lebar baris (menghitung span) dan null = sel tertutup span. */
function gridErrors(rows, width, at) {
  const errs = [];
  const covered = new Set();
  rows.forEach((row, r) => {
    if (!Array.isArray(row)) { errs.push(`${at}: row ${r} must be an array`); return; }
    if (row.length !== width) errs.push(`${at}: row ${r} has ${row.length} cells, expected ${width}`);
    row.forEach((c, k) => {
      const isCovered = covered.has(`${r}:${k}`);
      if (c === null) {
        if (!isCovered) errs.push(`${at}: cell ${r}:${k} is null but not covered by a span`);
        return;
      }
      if (isCovered) errs.push(`${at}: cell ${r}:${k} is covered by a span but not null`);
      if (!isObj(c)) { errs.push(`${at}: cell ${r}:${k} must be an object`); return; }
      const rs = c.rowspan || 1;
      const cs = c.colspan || 1;
      if (!Number.isInteger(rs) || rs < 1 || !Number.isInteger(cs) || cs < 1) errs.push(`${at}: cell ${r}:${k} has an invalid span`);
      if (k + cs > width) errs.push(`${at}: cell ${r}:${k} colspan exceeds the grid`);
      if (r + rs > rows.length) errs.push(`${at}: cell ${r}:${k} rowspan exceeds the grid`);
      for (let dr = 0; dr < rs; dr++) for (let dc = 0; dc < cs; dc++) if (dr || dc) covered.add(`${r + dr}:${k + dc}`);
      if (c.paras !== null && c.paras !== undefined) errs.push(...parasErrors(c.paras, `${at}.cell ${r}:${k}`));
      else if (typeof c.text !== 'string') errs.push(`${at}: cell ${r}:${k} needs text or paras`);
    });
  });
  return errs;
}

function chartErrors(chart, at) {
  if (!isObj(chart)) return [`${at}: chart must be an object`];
  const errs = [];
  if (!CHART_KINDS.includes(chart.kind)) errs.push(`${at}: chart.kind "${chart.kind}" invalid`);
  if (!Array.isArray(chart.categories) || !chart.categories.every((c) => typeof c === 'string')) errs.push(`${at}: categories must be string[]`);
  const nCat = Array.isArray(chart.categories) ? chart.categories.length : 0;
  if (!Array.isArray(chart.series) || !chart.series.length) errs.push(`${at}: series must be non-empty`);
  else chart.series.forEach((s, i) => {
    if (!isObj(s) || typeof s.name !== 'string') { errs.push(`${at}.series[${i}]: name must be a string`); return; }
    if (!Array.isArray(s.values) || s.values.length !== nCat) errs.push(`${at}.series[${i}]: values length must equal categories`);
    else if (!s.values.every((v) => v === null || fin(v))) errs.push(`${at}.series[${i}]: values must be numbers or null`);
    if (!Array.isArray(s.displayValues) || s.displayValues.length !== nCat) errs.push(`${at}.series[${i}]: displayValues length must equal categories`);
    if (!HEX6.test(s.color || '')) errs.push(`${at}.series[${i}]: color must be 6-hex`);
    if (!isObj(s.labels) || !fin(s.labels.size)) errs.push(`${at}.series[${i}]: labels.size required`);
  });
  const pl = chart.plotLayout;
  if (!isObj(pl) || !['x', 'y', 'w', 'h'].every((k) => fin(pl[k]) && pl[k] >= 0 && pl[k] <= 1)) errs.push(`${at}: plotLayout fractions must be within [0,1]`);
  else if (pl.x + pl.w > 1 + 1e-3 || pl.y + pl.h > 1 + 1e-3) errs.push(`${at}: plotLayout exceeds the frame`);
  const dl = chart.dataLabels;
  if (!isObj(dl)) errs.push(`${at}: dataLabels required`);
  else {
    if (dl.pointPositions !== null && dl.pointPositions !== undefined) {
      const pp = dl.pointPositions;
      const nSer = Array.isArray(chart.series) ? chart.series.length : 0;
      if (!Array.isArray(pp) || pp.length !== nSer || !pp.every((row) => Array.isArray(row) && row.length === nCat && row.every((p) => POSITIONS.includes(p)))) {
        errs.push(`${at}: pointPositions must be [series][categories] of positions`);
      }
    }
    if (dl.lastPoint && (!Array.isArray(dl.lastPoint.dy) || dl.lastPoint.dy.length !== (chart.series || []).length)) errs.push(`${at}: lastPoint.dy must have one entry per series`);
  }
  if (!isObj(chart.valueAxis) || !fin(chart.valueAxis.min)) errs.push(`${at}: valueAxis.min required`);
  return errs;
}

function tableErrors(el, at) {
  const t = el.table;
  if (!isObj(t) || !Array.isArray(t.colW) || !Array.isArray(t.rowH) || !Array.isArray(t.rows)) return [`${at}: table must have colW/rowH/rows`];
  const errs = [];
  if (!t.colW.every((w) => fin(w) && w > 0)) errs.push(`${at}: colW must be positive numbers`);
  if (!t.rowH.every((h) => fin(h) && h > 0)) errs.push(`${at}: rowH must be positive numbers`);
  if (t.rowH.length !== t.rows.length) errs.push(`${at}: rowH length must equal rows`);
  const sumW = t.colW.reduce((a, b) => a + b, 0);
  if (Math.abs(sumW - el.box.w) > 0.01) errs.push(`${at}: sum(colW)=${sumW.toFixed(3)} differs from box.w=${el.box.w}`);
  const sumH = t.rowH.reduce((a, b) => a + b, 0);
  if (Math.abs(sumH - el.box.h) > 0.01) errs.push(`${at}: sum(rowH)=${sumH.toFixed(3)} differs from box.h=${el.box.h}`);
  errs.push(...gridErrors(t.rows, t.colW.length, at));
  return errs;
}

function elementErrors(el, at, placeholders) {
  if (!isObj(el)) return [`${at}: element must be an object`];
  if (!ELEMENT_TYPES.includes(el.type)) return [`${at}: element type "${el.type}" unknown`];
  const errs = [];
  if (el.type === 'ph') {
    if (!placeholders || !Object.prototype.hasOwnProperty.call(placeholders, el.ph)) errs.push(`${at}: placeholder "${el.ph}" not in master`);
    if (el.box !== null) errs.push(...boxErrors(el.box, at));
    errs.push(...parasErrors(el.paras, at));
    return errs;
  }
  errs.push(...boxErrors(el.box, at));
  if (el.shadow !== undefined && el.shadow !== null && !Object.prototype.hasOwnProperty.call(SHADOW_PRESETS, el.shadow)) errs.push(`${at}: shadow "${el.shadow}" unknown`);
  switch (el.type) {
    case 'text':
      errs.push(...parasErrors(el.paras, at));
      if (!isObj(el.style)) errs.push(`${at}: text style required`);
      break;
    case 'shape':
      if (!SHAPES.includes(el.shape)) errs.push(`${at}: shape "${el.shape}" unknown`);
      if (el.paras !== null && el.paras !== undefined) errs.push(...parasErrors(el.paras, at));
      break;
    case 'chart':
      errs.push(...chartErrors(el.chart, at));
      if (typeof el.name !== 'string' || !el.name.startsWith('pc-chart:')) errs.push(`${at}: chart name must start with "pc-chart:"`);
      break;
    case 'table':
      errs.push(...tableErrors(el, at));
      break;
    case 'image':
      if (!IMAGE_ASSETS.includes(el.asset)) errs.push(`${at}: image asset "${el.asset}" unknown`);
      if (el.asset === 'upload' && (typeof el.uploadKey !== 'string' || !el.uploadKey)) errs.push(`${at}: upload image needs uploadKey`);
      break;
    case 'map':
      if (!isObj(el.scope) || !MAP_LEVELS.includes(el.scope.level)) errs.push(`${at}: map.scope.level invalid`);
      if (!isObj(el.svg) || typeof el.svg.path !== 'string' || !el.svg.path.length) errs.push(`${at}: map.svg.path must be a non-empty string`);
      else if (typeof el.svg.viewBox !== 'string' || !/^0 0 [\d.]+ [\d.]+$/.test(el.svg.viewBox)) errs.push(`${at}: map.svg.viewBox invalid`);
      if (!HEX6.test(el.fill || '')) errs.push(`${at}: map.fill must be 6-hex`);
      break;
    default:
      break;
  }
  return errs;
}

/**
 * Periksa DeckSpec. @returns {string[]} daftar galat (kosong = valid).
 */
function validateDeckSpec(deck) {
  if (!isObj(deck)) return ['deck must be an object'];
  const errs = [];
  if (deck.version !== 2) errs.push('deck.version must be 2');
  const masters = deck.theme && deck.theme.masters;
  if (!isObj(masters)) errs.push('deck.theme.masters required');
  if (!isObj(deck.chrome)) errs.push('deck.chrome required');
  if (!Array.isArray(deck.slides)) return errs.concat('deck.slides must be an array');
  if (!Array.isArray(deck.warnings)) errs.push('deck.warnings must be an array');
  const seen = new Set();
  deck.slides.forEach((s, i) => {
    const at = `slides[${i}]`;
    if (!isObj(s)) { errs.push(`${at}: slide must be an object`); return; }
    if (!isSlideKey(s.key)) errs.push(`${at}: key "${s.key}" invalid`);
    else if (seen.has(s.key)) errs.push(`${at}: key "${s.key}" duplicated`);
    seen.add(s.key);
    if (!MASTER_NAMES.includes(s.master)) errs.push(`${at}: master "${s.master}" unknown`);
    if (s.number !== i + 1) errs.push(`${at}: number must be ${i + 1}`);
    if (typeof s.title !== 'string') errs.push(`${at}: title must be a string`);
    if (Object.prototype.hasOwnProperty.call(s, 'hidden')) errs.push(`${at}: hidden is not supported`);
    if (typeof s.hash !== 'string' || !/^[0-9a-f]{12}$/.test(s.hash)) errs.push(`${at}: hash must be 12 hex`);
    else if (s.hash !== slideHash(s)) errs.push(`${at}: hash does not match the slide content`);
    if (!Array.isArray(s.elements)) { errs.push(`${at}: elements must be an array`); return; }
    const phs = isObj(masters) && isObj(masters[s.master]) ? masters[s.master].placeholders : null;
    s.elements.forEach((el, k) => errs.push(...elementErrors(el, `${at}.elements[${k}]`, phs)));
  });
  return errs;
}

module.exports = { validateDeckSpec, slideHash, sha12, gridErrors, BOUNDS };
