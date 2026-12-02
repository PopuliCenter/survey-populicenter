/**
 * validatePptx.cjs — pemeriksaan struktural PPTX laporan v2 (theme §16.2,
 * PLAN WP3 #8). Dipakai smoke-render.cjs (WP3) dan smoke-pipeline.cjs (WP8).
 *
 *   validatePptxBuffer(buffer, deck) → Promise<{ ok, checks, errors, summary }>
 *
 * `checks` berisi { nama: boolean } (true = lolos); `errors` daftar pesan
 * pengembang (bahasa Inggris). Butuh jszip + saxes (devDependency) — hanya
 * untuk skrip/tes, bukan jalur produksi.
 */
'use strict';

const crypto = require('crypto');
const path = require('path');

const BACKEND = path.join(__dirname, '..', '..', '..');
const JSZip = require(path.join(BACKEND, 'node_modules', 'jszip'));
const { SaxesParser } = require(path.join(BACKEND, 'node_modules', 'saxes'));
const { MAP_CREDIT } = require(path.join(BACKEND, 'src', 'utils', 'report', 'contracts'));

const MAX_BYTES = 3 * 1024 * 1024;
const SLIDE_CX = 9906000;
const SLIDE_CY = 6858000;
const EMU = 914400;
const WEIGHTING_RE = /\bIPW\b|\braking\b|\bDEFF\b|design effect|effective n\b/i;

function wellFormed(xml) {
  const p = new SaxesParser({ xmlns: false });
  let err = null;
  p.on('error', (e) => { if (!err) err = e; });
  try {
    p.write(xml).close();
  } catch (e) {
    if (!err) err = e;
  }
  return err ? String(err.message || err).split('\n')[0] : null;
}

function xmlUnescape(s) {
  return s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
}

/** Semua teks <a:t> di satu bagian XML (untuk pencarian isi). */
function partText(xml) {
  const out = [];
  const re = /<a:t>([^<]*)<\/a:t>/g;
  let m;
  while ((m = re.exec(xml)) !== null) out.push(xmlUnescape(m[1]));
  return out.join(' ');
}

function chartPart(slideXml, relsXml, name) {
  const at = slideXml.indexOf(`name="${name}"`);
  if (at < 0) return null;
  const m = /<c:chart\b[^>]*\br:id="(rId\d+)"/.exec(slideXml.slice(at));
  if (!m) return null;
  const rel = new RegExp(`<Relationship\\b[^>]*\\bId="${m[1]}"[^>]*>`).exec(relsXml);
  const target = rel ? (/\bTarget="([^"]+)"/.exec(rel[0]) || [])[1] : null;
  if (!target) return null;
  return target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join('ppt/slides', target));
}

/** Ukuran label data per seri (sz/100) dari bagian grafik. */
function seriesLabelSizes(chartXml) {
  const out = [];
  const re = /<c:ser>[\s\S]*?<\/c:ser>/g;
  let m;
  while ((m = re.exec(chartXml)) !== null) {
    const d = m[0].indexOf('<c:dLbls>');
    const inner = d >= 0 ? m[0].slice(d) : '';
    // lewati dLbl per titik: ambil defRPr milik dLbls (setelah dLbl terakhir)
    const lastDl = inner.lastIndexOf('</c:dLbl>');
    const tail = lastDl >= 0 ? inner.slice(lastDl) : inner;
    const sz = /<a:defRPr\b[^>]*\bsz="(\d+)"/.exec(tail);
    const b = /<a:defRPr\b[^>]*\bb="(\d)"/.exec(tail);
    out.push({ size: sz ? Number(sz[1]) / 100 : null, bold: b ? b[1] === '1' : null });
  }
  return out;
}

function countDuplicatePPr(xml) {
  let n = 0;
  let pos = 0;
  for (;;) {
    const s = xml.indexOf('<a:p>', pos);
    if (s < 0) break;
    const e = xml.indexOf('</a:p>', s);
    if (e < 0) break;
    const m = xml.slice(s, e).match(/<a:pPr\b/g);
    if (m && m.length > 1) n += 1;
    pos = e + 6;
  }
  return n;
}

/**
 * @param {Buffer} buffer PPTX
 * @param {object} deck DeckSpec yang dirender
 * @returns {Promise<{ok: boolean, checks: object, errors: string[], summary: object}>}
 */
async function validatePptxBuffer(buffer, deck) {
  const errors = [];
  const checks = {};
  const fail = (name, msg) => { checks[name] = false; errors.push(`${name}: ${msg}`); };
  const pass = (name) => { if (checks[name] !== false) checks[name] = true; };

  if (!Buffer.isBuffer(buffer) || buffer.length < 4 || buffer.slice(0, 2).toString('latin1') !== 'PK') {
    fail('zip', 'buffer does not start with "PK"');
    return { ok: false, checks, errors, summary: {} };
  }
  pass('zip');
  if (buffer.length >= MAX_BYTES) fail('size', `${buffer.length} bytes >= 3 MB`); else pass('size');

  const zip = await JSZip.loadAsync(buffer);
  const files = Object.keys(zip.files).filter((f) => !zip.files[f].dir);
  const read = (f) => (zip.file(f) ? zip.file(f).async('string') : Promise.resolve(''));

  // Semua bagian XML well-formed
  for (const f of files.filter((x) => /\.(xml|rels)$/.test(x))) {
    const msg = wellFormed(await read(f));
    if (msg) fail('wellFormed', `${f}: ${msg}`);
  }
  pass('wellFormed');

  const pres = await read('ppt/presentation.xml');
  if (!new RegExp(`<p:sldSz\\b[^>]*cx="${SLIDE_CX}"[^>]*cy="${SLIDE_CY}"`).test(pres)) fail('slideSize', 'sldSz is not 9906000 x 6858000');
  else pass('slideSize');

  const slideFiles = files.filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
  const deckSlides = Array.isArray(deck && deck.slides) ? deck.slides : [];
  if (slideFiles.length !== deckSlides.length) fail('slideCount', `${slideFiles.length} slides, deck has ${deckSlides.length}`);
  else pass('slideCount');

  const layouts = files.filter((f) => /^ppt\/slideLayouts\/slideLayout\d+\.xml$/.test(f)).length;
  if (layouts !== 8) fail('layouts', `${layouts} layouts, expected 7 masters + 1 default`); else pass('layouts');

  let charts = 0;
  let tables = 0;
  for (let i = 0; i < Math.min(slideFiles.length, deckSlides.length); i++) {
    const spec = deckSlides[i];
    const no = i + 1;
    const xml = await read(`ppt/slides/slide${no}.xml`);
    const rels = await read(`ppt/slides/_rels/slide${no}.xml.rels`);
    const hasSldNum = /type="sldNum"/.test(xml);
    if (spec.master === 'PC_COVER' ? hasSldNum : !hasSldNum) fail('slideNumbers', `slide ${no} (${spec.master}) ${hasSldNum ? 'has' : 'lacks'} sldNum`);
    if (countDuplicatePPr(xml)) fail('singleParagraphProps', `slide ${no} has paragraphs with more than one <a:pPr>`);
    const text = partText(xml);
    if (WEIGHTING_RE.test(text)) fail('noWeightingTerms', `slide ${no} mentions weighting terms`);
    tables += (xml.match(/<a:tbl>/g) || []).length;

    for (const el of spec.elements || []) {
      if (el.type === 'chart') {
        charts += 1;
        const part = chartPart(xml, rels, el.name);
        const cx = part ? await read(part) : '';
        if (!cx) { fail('chartsResolved', `slide ${no}: ${el.name} has no chart part`); continue; }
        if (/<c:v><\/c:v>/.test(cx)) fail('noEmptyValues', `${part} still has empty <c:v>`);
        if (el.chart.kind !== 'line') {
          const got = seriesLabelSizes(cx);
          el.chart.series.forEach((s, k) => {
            const g = got[k];
            if (!g || g.size !== s.labels.size || g.bold !== !!s.labels.bold) {
              fail('seriesLabelStyle', `${el.name} series ${k}: got ${JSON.stringify(g)}, want ${s.labels.size}/${!!s.labels.bold}`);
            }
          });
        } else if (el.chart.dataLabels && el.chart.dataLabels.boxed) {
          const boxed = (cx.match(/<c:spPr><a:solidFill><a:srgbClr val="FFFFFF"\/><\/a:solidFill><a:ln w="28575">/g) || []).length;
          if (boxed < el.chart.series.length) fail('boxedLabels', `${el.name}: ${boxed} boxed label styles for ${el.chart.series.length} series`);
        }
        if (el.chart.blanks === 'gap' && !/<c:dispBlanksAs val="gap"\/>/.test(cx)) fail('blanksGap', `${el.name}: dispBlanksAs is not gap`);
      }
      if (el.type === 'ph' && el.box) {
        const off = `<a:off x="${Math.round(el.box.x * EMU)}" y="${Math.round(el.box.y * EMU)}"/>`;
        const ext = `<a:ext cx="${Math.round(el.box.w * EMU)}" cy="${Math.round(el.box.h * EMU)}"/>`;
        if (!xml.includes(off + ext)) fail('placeholderOverrides', `slide ${no}: ${el.ph} not moved to ${JSON.stringify(el.box)}`);
      }
      if (el.type === 'map' && !/<a:custGeom>/.test(xml)) fail('coverMap', `slide ${no}: map element but no custGeom shape`);
      if (el.type === 'text' && el.name === 'Kredit Peta' && !text.includes(MAP_CREDIT)) fail('mapCredit', `slide ${no}: credit text missing`);
      if (el.type === 'image' && el.asset === 'upload' && !/<p:pic>/.test(xml)) fail('uploadImage', `slide ${no}: uploaded cover image missing`);
    }
  }
  ['slideNumbers', 'singleParagraphProps', 'noWeightingTerms', 'chartsResolved', 'noEmptyValues', 'seriesLabelStyle',
    'boxedLabels', 'blanksGap', 'placeholderOverrides', 'coverMap', 'mapCredit', 'uploadImage'].forEach(pass);

  const media = files.filter((f) => f.startsWith('ppt/media/'));
  const hashes = new Set();
  for (const f of media) {
    const h = crypto.createHash('sha1').update(await zip.file(f).async('nodebuffer')).digest('hex');
    if (hashes.has(h)) fail('mediaUnique', `${f} duplicates another media file`);
    hashes.add(h);
  }
  pass('mediaUnique');

  const summary = { slides: slideFiles.length, charts, tables, media: media.length, bytes: buffer.length };
  return { ok: errors.length === 0, checks, errors, summary };
}

module.exports = {
  validatePptxBuffer, wellFormed, partText, chartPart, seriesLabelSizes, countDuplicatePPr, MAX_BYTES, WEIGHTING_RE,
};
