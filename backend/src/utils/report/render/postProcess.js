/**
 * report/render/postProcess.js — penyempurna PPTX keluaran pptxgenjs 4.0.1
 * (theme §11). Transformasi string murni (diuji di Jest pada XML sintetis) +
 * driver JSZip.
 *
 * Yang tidak bisa diatur pptxgenjs dan dikerjakan di sini:
 *   - ukuran/tebal/warna label data per seri; label garis berkotak putih;
 *     posisi label per titik & titik terakhir (+ geser dy); hapus label kecil
 *     di batang bertumpuk; buang titik kosong; dispBlanksAs gap;
 *   - pindah kotak placeholder per idx (pptxgenjs selalu memakai posisi layout);
 *   - satu <a:pPr> per paragraf (pptxgenjs menulis pPr untuk SETIAP run, yang
 *     tidak sah menurut skema CT_TextParagraph);
 *   - de-duplikasi media (latar & watermark tersalin per layout).
 * Pemindaian memakai indexOf per elemen, bukan regex global lintas dokumen.
 * Setiap tambalan dibungkus try/catch: gagal → XML asli + PATCH_FAILED.
 */
'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const EMU_PER_IN = 914400;
const FALLBACK_COLOR = '000000';

// ── Utilitas string ──────────────────────────────────────────────────────────

/** Potongan pertama <tag …>…</tag> mulai `from`: {start, end (eksklusif), inner} atau null. */
function findElement(xml, tag, from = 0, limit = xml.length) {
  const open = `<${tag}`;
  let s = xml.indexOf(open, from);
  while (s >= 0 && s < limit) {
    const ch = xml[s + open.length];
    if (ch === '>' || ch === ' ' || ch === '/' || ch === '\n' || ch === '\t' || ch === '\r') break;
    s = xml.indexOf(open, s + 1);
  }
  if (s < 0 || s >= limit) return null;
  const gt = xml.indexOf('>', s);
  if (gt < 0) return null;
  if (xml[gt - 1] === '/') return { start: s, end: gt + 1, openEnd: gt + 1, inner: '' };
  const close = `</${tag}>`;
  const e = xml.indexOf(close, gt);
  if (e < 0 || e > limit) return null;
  return { start: s, end: e + close.length, openEnd: gt + 1, inner: xml.slice(gt + 1, e) };
}

function setAttr(tag, name, value) {
  const re = new RegExp(`\\s${name}="[^"]*"`);
  if (re.test(tag)) return tag.replace(re, ` ${name}="${value}"`);
  return tag.replace(/^<([\w:]+)/, `<$1 ${name}="${value}"`);
}

const fmtNum = (n) => String(Math.round(n * 10000) / 10000);

// ── Grafik ───────────────────────────────────────────────────────────────────

function solidFill(color) {
  return `<a:solidFill><a:srgbClr val="${color}"/></a:solidFill>`;
}

function boxedSpPr(seriesColor) {
  return `<c:spPr>${solidFill('FFFFFF')}<a:ln w="28575">${solidFill(seriesColor)}</a:ln></c:spPr>`;
}

function txPr(size, bold, color) {
  return `<c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr b="${bold ? 1 : 0}" i="0" strike="noStrike" sz="${Math.round(size * 100)}" u="none">${solidFill(color)}<a:latin typeface="Calibri"/></a:defRPr></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr>`;
}

const SHOW_FLAGS = '<c:showLegendKey val="0"/><c:showVal val="1"/><c:showCatName val="0"/><c:showSerName val="0"/><c:showPercent val="0"/><c:showBubbleSize val="0"/>';

/** <c:dLbl> satu titik (urutan CT_DLbl: idx, layout?, numFmt, spPr?, txPr, dLblPos, show*). */
function pointLabel({ idx, pos, size, bold, color, numFmt, spPr = '', dy = 0 }) {
  const layout = dy ? `<c:layout><c:manualLayout><c:x val="0"/><c:y val="${fmtNum(dy)}"/></c:manualLayout></c:layout>` : '';
  return `<c:dLbl><c:idx val="${idx}"/>${layout}<c:numFmt formatCode="${numFmt}" sourceLinked="0"/>${spPr}${txPr(size, bold, color)}<c:dLblPos val="${pos}"/>${SHOW_FLAGS}</c:dLbl>`;
}

function deletedLabel(idx) {
  return `<c:dLbl><c:idx val="${idx}"/><c:delete val="1"/></c:dLbl>`;
}

/** Nilai cache <c:val>: [{idx, v (number|null)}]. */
function seriesValues(ser) {
  const val = findElement(ser, 'c:val');
  if (!val) return [];
  const out = [];
  const re = /<c:pt idx="(\d+)"><c:v>([^<]*)<\/c:v><\/c:pt>/g;
  let m;
  while ((m = re.exec(val.inner)) !== null) out.push({ idx: Number(m[1]), v: m[2] === '' ? null : Number(m[2]) });
  return out;
}

function pointCount(ser) {
  const val = findElement(ser, 'c:val');
  if (!val) return 0;
  const m = /<c:ptCount val="(\d+)"\/>/.exec(val.inner);
  return m ? Number(m[1]) : 0;
}

/** Warna seri = srgbClr pertama di <c:spPr> milik seri (sebelum <c:dLbls>). */
function seriesColor(ser) {
  const d = ser.indexOf('<c:dLbls>');
  const sp = findElement(ser, 'c:spPr', 0, d >= 0 ? d : ser.length);
  const m = sp ? /<a:srgbClr val="([0-9A-Fa-f]{6})"/.exec(sp.inner) : null;
  return m ? m[1].toUpperCase() : FALLBACK_COLOR;
}

/** (f) Buang <c:pt> kosong di cache nilai (ptCount tetap). */
function dropEmptyPoints(ser) {
  const val = findElement(ser, 'c:val');
  if (!val) return ser;
  const inner = val.inner.replace(/<c:pt idx="\d+"><c:v><\/c:v><\/c:pt>/g, '');
  return ser.slice(0, val.openEnd) + inner + ser.slice(val.end - '</c:val>'.length);
}

/** Tambal satu <c:ser>…</c:ser> (k = urutan seri). */
function patchSeries(ser, k, patch) {
  let out = ser;
  const color = seriesColor(out);
  const sp = (patch.series && patch.series[k]) || null;
  const d = findElement(out, 'c:dLbls');
  if (d) {
    let inner = d.inner;
    // (a) gaya label per seri: defRPr pertama + solidFill-nya
    if (sp) {
      const r = findElement(inner, 'a:defRPr');
      if (r) {
        const selfClosing = inner.slice(r.start, r.openEnd).endsWith('/>');
        let tag = inner.slice(r.start, r.openEnd).replace(/\s*\/>$/, '>');
        tag = setAttr(tag, 'b', sp.bold ? '1' : '0');
        tag = setAttr(tag, 'sz', String(Math.round(sp.size * 100)));
        let body = selfClosing ? '' : r.inner;
        const f = findElement(body, 'a:solidFill');
        body = f ? body.slice(0, f.start) + solidFill(sp.color) + body.slice(f.end) : solidFill(sp.color) + body;
        inner = `${inner.slice(0, r.start)}${tag}${body}</a:defRPr>${inner.slice(r.end)}`;
      }
    }
    // (b) label garis berkotak putih + tepi warna seri
    if (patch.boxed) {
      const s = findElement(inner, 'c:spPr');
      const txAt = inner.indexOf('<c:txPr');
      if (s && (txAt < 0 || s.start < txAt)) inner = inner.slice(0, s.start) + boxedSpPr(color) + inner.slice(s.end);
      else if (txAt >= 0) inner = inner.slice(0, txAt) + boxedSpPr(color) + inner.slice(txAt);
    }
    // (c, d, e) dLbl per titik — disisipkan PERTAMA, urut idx naik
    const labels = new Map();
    const numFmt = patch.numFmt || '0.0';
    const size = sp ? sp.size : 9;
    const bold = sp ? sp.bold : false;
    const lblColor = sp ? sp.color : FALLBACK_COLOR;
    const spPr = patch.boxed ? boxedSpPr(color) : '';
    const n = pointCount(out);
    const values = seriesValues(out);
    const present = new Set(values.filter((x) => x.v !== null).map((x) => x.idx));
    if (Array.isArray(patch.pointPositions) && Array.isArray(patch.pointPositions[k])) {
      patch.pointPositions[k].forEach((pos, p) => {
        if (pos && pos !== 't' && p < n && present.has(p)) labels.set(p, pointLabel({ idx: p, pos, size, bold, color: lblColor, numFmt, spPr }));
      });
    }
    if (patch.lastPoint && n > 0 && present.has(n - 1)) {
      const lp = patch.lastPoint;
      const dy = Array.isArray(lp.dy) ? Number(lp.dy[k]) || 0 : 0;
      labels.set(n - 1, pointLabel({ idx: n - 1, pos: lp.position || 'r', size: lp.size || 11, bold: lp.bold !== false, color: lblColor, numFmt, spPr, dy }));
    }
    if (Number.isFinite(patch.hideBelow)) {
      for (const { idx, v } of values) if (v !== null && v < patch.hideBelow) labels.set(idx, deletedLabel(idx));
    }
    if (labels.size) {
      const sorted = [...labels.keys()].sort((a, b) => a - b).map((i) => labels.get(i)).join('');
      // buang dLbl lama (bila tambalan dijalankan ulang) agar idempoten
      inner = sorted + inner.replace(/<c:dLbl>[\s\S]*?<\/c:dLbl>/g, '');
    }
    out = out.slice(0, d.openEnd) + inner + out.slice(d.end - '</c:dLbls>'.length);
  }
  return dropEmptyPoints(out);
}

/**
 * Tambal XML satu bagian grafik (theme §11.2). Seri ke-k ↔ patch.series[k].
 * @returns {string}
 */
function patchChartXml(xml, patch) {
  if (!patch) return xml;
  const parts = [];
  let pos = 0;
  let k = 0;
  for (;;) {
    const s = xml.indexOf('<c:ser>', pos);
    if (s < 0) break;
    const e = xml.indexOf('</c:ser>', s);
    if (e < 0) throw new Error('unterminated <c:ser>');
    parts.push(xml.slice(pos, s));
    parts.push(patchSeries(xml.slice(s, e + '</c:ser>'.length), k, patch));
    pos = e + '</c:ser>'.length;
    k += 1;
  }
  parts.push(xml.slice(pos));
  let out = parts.join('');
  if (patch.blanks === 'gap') out = out.replace(/<c:dispBlanksAs val="span"\/>/, '<c:dispBlanksAs val="gap"/>');
  return out;
}

// ── Slide ────────────────────────────────────────────────────────────────────

const emu = (inches) => Math.round(inches * EMU_PER_IN);

/**
 * Pindah kotak placeholder per idx: cari <p:sp> yang memuat <p:ph … idx="N">,
 * ganti <a:off/><a:ext/> pertamanya.
 * @returns {{xml: string, missed: number[]}}
 */
function patchSlideXml(xml, overrides) {
  const missed = [];
  let out = xml;
  for (const o of overrides || []) {
    const re = new RegExp(`<p:ph\\s[^>]*\\bidx="${Number(o.idx)}"`);
    let pos = 0;
    let done = false;
    for (;;) {
      const sp = findElement(out, 'p:sp', pos);
      if (!sp) break;
      const chunk = out.slice(sp.start, sp.end);
      if (re.test(chunk)) {
        const xfrm = /<a:off x="-?\d+" y="-?\d+"\/>\s*<a:ext cx="\d+" cy="\d+"\/>/.exec(chunk);
        if (xfrm) {
          const b = o.box;
          const repl = `<a:off x="${emu(b.x)}" y="${emu(b.y)}"/><a:ext cx="${emu(b.w)}" cy="${emu(b.h)}"/>`;
          const next = chunk.slice(0, xfrm.index) + repl + chunk.slice(xfrm.index + xfrm[0].length);
          out = out.slice(0, sp.start) + next + out.slice(sp.end);
          done = true;
        }
        break;
      }
      pos = sp.end;
    }
    if (!done) missed.push(Number(o.idx));
  }
  return { xml: out, missed };
}

const PPR_RE = /<a:pPr\b[^>]*?(?:\/>|>[\s\S]*?<\/a:pPr>)/g;

/**
 * Satu <a:pPr> per <a:p>: pptxgenjs menulis pPr sebelum SETIAP run sehingga
 * paragraf multi-run tidak sah skema. pPr pertama (di awal paragraf)
 * dipertahankan, sisanya dibuang. Idempoten.
 */
function normalizeParagraphs(xml) {
  let out = '';
  let pos = 0;
  for (;;) {
    const s = xml.indexOf('<a:p>', pos);
    if (s < 0) break;
    const e = xml.indexOf('</a:p>', s);
    if (e < 0) break;
    const inner = xml.slice(s + 5, e);
    let kept = false;
    const fixed = inner.replace(PPR_RE, (m, offset) => {
      if (!kept && offset === 0) { kept = true; return m; }
      kept = true;
      return '';
    });
    out += xml.slice(pos, s) + '<a:p>' + fixed + '</a:p>';
    pos = e + 6;
  }
  return out + xml.slice(pos);
}

/** Jumlah paragraf yang punya > 1 pPr (untuk validator). */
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

// ── Media ────────────────────────────────────────────────────────────────────

/** [{name, sha1}] → {remap: {duplikat: simpan}} (yang pertama per hash disimpan). */
function planMediaDedupe(entries) {
  const keep = new Map();
  const remap = {};
  for (const { name, sha1 } of entries || []) {
    if (keep.has(sha1)) remap[name] = keep.get(sha1);
    else keep.set(sha1, name);
  }
  return { remap };
}

/** Tulis ulang Target="…/media/<dup>" → keep di satu berkas .rels. */
function applyRelsRemap(relsXml, remap) {
  let out = relsXml;
  for (const [from, to] of Object.entries(remap || {})) {
    out = out.split(`/media/${from}"`).join(`/media/${to}"`);
  }
  return out;
}

// ── Driver ───────────────────────────────────────────────────────────────────

/** Versi pptxgenjs terpasang (package.json tidak diekspor, jadi dibaca dari disk). */
function pptxgenjsVersion() {
  try {
    const main = require.resolve('pptxgenjs');
    const pkg = JSON.parse(fs.readFileSync(path.join(path.dirname(main), '..', 'package.json'), 'utf8'));
    return String(pkg.version || '');
  } catch {
    return '';
  }
}

/** Peta nama graphicFrame pc-chart → bagian chart di satu slide. */
function chartPartsForSlide(slideXml, relsXml) {
  const out = {};
  const re = /name="(pc-chart:[^"]+)"[\s\S]*?<c:chart\b[^>]*\br:id="(rId\d+)"/g;
  let m;
  while ((m = re.exec(slideXml)) !== null) {
    const rel = new RegExp(`<Relationship\\b[^>]*\\bId="${m[2]}"[^>]*>`).exec(relsXml || '');
    const target = rel ? (/\bTarget="([^"]+)"/.exec(rel[0]) || [])[1] : null;
    if (!target) continue;
    const part = target.startsWith('/') ? target.slice(1) : path.posix.normalize(path.posix.join('ppt/slides', target));
    out[m[1]] = part;
  }
  return out;
}

function slideParts(zip) {
  return Object.keys(zip.files)
    .filter((f) => /^ppt\/slides\/slide\d+\.xml$/.test(f))
    .sort((a, b) => Number(/(\d+)\.xml$/.exec(a)[1]) - Number(/(\d+)\.xml$/.exec(b)[1]));
}

/**
 * Jalankan rencana pada buffer PPTX mentah pptxgenjs.
 * @param {Buffer} buffer
 * @param {object} plan dari buildPatchPlan
 * @param {{version?: string, issue?: (code, params) => object}} [opts]
 * @returns {Promise<{buffer: Buffer, warnings: object[], stats: object}>}
 */
async function postProcessPptx(buffer, plan, opts = {}) {
  const JSZip = require('jszip');
  const mkIssue = opts.issue || ((code, params) => ({ code, level: 'warning', message: code, context: params }));
  const warnings = [];
  const stats = { slidesPatched: 0, chartsPatched: 0, overridesApplied: 0, paragraphsFixed: 0, mediaRemoved: 0, skipped: false };
  const version = opts.version !== undefined ? opts.version : pptxgenjsVersion();
  const doPatches = !plan.expectPptxgenjs || version.startsWith(plan.expectPptxgenjs);
  if (!doPatches) {
    stats.skipped = true;
    warnings.push(mkIssue('PATCH_SKIPPED_VERSION', { version, expected: plan.expectPptxgenjs }));
  }
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
    const slides = slideParts(zip);
    const chartMap = {};
    for (let i = 0; i < slides.length; i++) {
      const f = slides[i];
      const no = Number(/slide(\d+)\.xml$/.exec(f)[1]);
      let xml = await zip.file(f).async('string');
      const before = xml;
      if (doPatches) {
        const relsFile = zip.file(`ppt/slides/_rels/slide${no}.xml.rels`);
        const rels = relsFile ? await relsFile.async('string') : '';
        Object.assign(chartMap, chartPartsForSlide(xml, rels));
        const entry = (plan.slides || []).find((s) => s.slideNo === no);
        if (entry) {
          try {
            const res = patchSlideXml(xml, entry.phOverrides);
            xml = res.xml;
            stats.overridesApplied += entry.phOverrides.length - res.missed.length;
            if (res.missed.length) warnings.push(mkIssue('PATCH_FAILED', { part: f, missed: res.missed }));
          } catch {
            warnings.push(mkIssue('PATCH_FAILED', { part: f }));
          }
        }
      }
      try {
        const dup = countDuplicatePPr(xml);
        if (dup) { xml = normalizeParagraphs(xml); stats.paragraphsFixed += dup; }
      } catch {
        warnings.push(mkIssue('PATCH_FAILED', { part: f }));
      }
      if (xml !== before) { zip.file(f, xml); stats.slidesPatched += 1; }
    }
    if (doPatches) {
      for (const [name, patch] of Object.entries(plan.charts || {})) {
        const part = chartMap[name];
        const file = part && zip.file(part);
        if (!file) { warnings.push(mkIssue('PATCH_FAILED', { chart: name })); continue; }
        const xml = await file.async('string');
        try {
          zip.file(part, patchChartXml(xml, patch));
          stats.chartsPatched += 1;
        } catch {
          warnings.push(mkIssue('PATCH_FAILED', { chart: name }));
        }
      }
    }
    if (plan.dedupeMedia !== false) {
      const media = Object.keys(zip.files).filter((f) => f.startsWith('ppt/media/') && !zip.files[f].dir);
      const entries = [];
      for (const f of media) {
        const data = await zip.file(f).async('nodebuffer');
        entries.push({ name: f.slice('ppt/media/'.length), sha1: crypto.createHash('sha1').update(data).digest('hex') });
      }
      const { remap } = planMediaDedupe(entries);
      if (Object.keys(remap).length) {
        for (const f of Object.keys(zip.files).filter((x) => x.endsWith('.rels'))) {
          const x = await zip.file(f).async('string');
          const y = applyRelsRemap(x, remap);
          if (y !== x) zip.file(f, y);
        }
        for (const dup of Object.keys(remap)) zip.remove(`ppt/media/${dup}`);
        stats.mediaRemoved = Object.keys(remap).length;
      }
    }
    const out = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
    return { buffer: out, warnings, stats };
  } catch {
    warnings.push(mkIssue('PATCH_FAILED', { part: 'package' }));
    // Cadangan: kemas ulang buffer mentah dengan kompresi (isi tetap benar).
    try {
      const z = await JSZip.loadAsync(buffer);
      const out = await z.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE', compressionOptions: { level: 6 } });
      return { buffer: out, warnings, stats };
    } catch {
      return { buffer, warnings, stats };
    }
  }
}

module.exports = {
  postProcessPptx,
  patchChartXml,
  patchSeries,
  patchSlideXml,
  normalizeParagraphs,
  countDuplicatePPr,
  dropEmptyPoints,
  planMediaDedupe,
  applyRelsRemap,
  chartPartsForSlide,
  seriesColor,
  seriesValues,
  findElement,
  pptxgenjsVersion,
  EMU_PER_IN,
};
