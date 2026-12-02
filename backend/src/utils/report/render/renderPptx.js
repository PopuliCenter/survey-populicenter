/**
 * report/render/renderPptx.js — adaptor tipis DeckSpec → pptxgenjs 4.0.1
 * (theme §10, PLAN §3.7). Satu-satunya bagian laporan yang memanggil
 * pptxgenjs; tidak bisa jalan di VM Jest (write() melakukan dynamic import
 * node:fs) sehingga diuji lewat proses anak (scripts/report/smoke-render.cjs).
 *
 *   renderDeck(deck, { assetsDir?, loadUpload? }) → Promise<{ buffer, masterIndex, warnings }>
 *
 * - 7 master per deck (chrome per deck: CONFIDENTIAL, footer periode).
 *   masterIndex[master][ph] = idx placeholder pptxgenjs (100 + posisi objek),
 *   dihitung dari daftar objek yang BENAR-BENAR dikirim (bila aset hilang).
 * - Gaya placeholder hanya lewat opsi run (pitfall #1); posisi kotak
 *   placeholder dipindah oleh post-processor (patchPlan).
 * - Batang & matriks: kategori dibalik di sini (urutan tampilan atas → bawah;
 *   PLAN C7). Garis tidak dibalik.
 * - `buffer` belum dikompres; postProcessPptx yang mengompres ulang.
 */
'use strict';

const fs = require('fs');
const reportGeo = require('../../reportGeo');
const { MASTER_NAMES, SHADOW_PRESETS } = require('../contracts');
const { THEME, ASSETS_DIR, assetPath, fontFace } = require('../theme/theme');
const { masterLayers, normChrome } = require('../theme/masters');
const { layoutIssue } = require('../layout');

const PT_PER_IN = 72;
const EMU_PER_IN = 914400;
const BULLET_INDENT_PT = Object.freeze({ number: 27, arrow: 22, dot: 22 });
const BULLET_CHAR = Object.freeze({ arrow: '27A2', dot: '2022' });
const LANG = 'id-ID';

function loadPptxGen() {
  return require('pptxgenjs');
}

/** Salinan preset bayangan (pptxgenjs memutasi objek shadow di tempat). */
function shadowOpt(name) {
  const p = name && SHADOW_PRESETS[name];
  return p ? { ...p } : undefined;
}

function pt(inches) {
  return Math.round(inches * PT_PER_IN * 100) / 100;
}

/** Margin kotak teks pptxgenjs: [L, R, B, T] dalam POIN (pitfall #4). */
function textMargin(inset) {
  const i = inset || { l: 0.1, r: 0.1, t: 0.05, b: 0.05 };
  return [pt(i.l || 0), pt(i.r || 0), pt(i.b || 0), pt(i.t || 0)];
}

/** Margin sel tabel pptxgenjs: [T, R, B, L] dalam INCI, semua < 1 (pitfall #3). */
function cellMargin(inset) {
  const i = inset || { l: 0.014, r: 0.014, t: 0.01, b: 0.01 };
  const c = (v) => Math.min(0.99, Math.max(0, Number(v) || 0));
  return [c(i.t), c(i.r), c(i.b), c(i.l)];
}

/**
 * Para[] DeckSpec → run pptxgenjs. Opsi paragraf (align, bullet, spasi) ditulis
 * di SETIAP run paragraf (pptxgenjs memulai paragraf baru bila align berubah),
 * breakLine di run terakhir tiap paragraf kecuali yang terakhir.
 *   defaults: { align, fontKey } — align & font bawaan wadah.
 */
function toRuns(paras, theme, defaults = {}) {
  const list = Array.isArray(paras) && paras.length ? paras : [{ runs: [{ text: '' }] }];
  const out = [];
  list.forEach((p, pi) => {
    const runs = Array.isArray(p.runs) && p.runs.length ? p.runs : [{ text: '' }];
    const paraOpts = { align: p.align || defaults.align || 'left' };
    if (p.bullet) {
      const indent = BULLET_INDENT_PT[p.bullet] || 22;
      paraOpts.bullet = p.bullet === 'number' ? { type: 'number', indent } : { characterCode: BULLET_CHAR[p.bullet] || BULLET_CHAR.dot, indent };
    } else if (Number(p.indent) > 0) {
      paraOpts.indentLevel = Number(p.indent);
    }
    if (Number(p.spaceAfter) > 0) paraOpts.paraSpaceAfter = Number(p.spaceAfter);
    if (Number(p.spaceBefore) > 0) paraOpts.paraSpaceBefore = Number(p.spaceBefore);
    if (Number(p.lineSpacing) > 0) paraOpts.lineSpacingMultiple = Number(p.lineSpacing);
    runs.forEach((r, ri) => {
      const o = { ...paraOpts, lang: LANG };
      if (r.font) o.fontFace = fontFace(r.font, theme);
      if (Number(r.size) > 0) o.fontSize = Number(r.size);
      if (r.bold === true) o.bold = true;
      if (r.italic === true) o.italic = true;
      if (r.underline === true) o.underline = { style: 'sng' };
      if (r.color) o.color = r.color;
      if (r.link) o.hyperlink = { url: r.link };
      if (ri === runs.length - 1 && pi < list.length - 1) o.breakLine = true;
      out.push({ text: typeof r.text === 'string' ? r.text : '', options: o });
    });
  });
  return out;
}

/**
 * Tebal di wadah (gaya teks / sel) diturunkan ke run bila ada run yang secara
 * eksplisit TIDAK tebal: pptxgenjs hanya menulis b="1" dan run mewarisi opsi
 * wadah yang bernilai falsy, jadi bold:false tidak bisa menimpa wadah tebal.
 */
function pushDownBold(containerBold, paras) {
  if (!containerBold) return { bold: false, paras };
  const hasPlain = (paras || []).some((p) => (p.runs || []).some((r) => r && r.bold === false));
  if (!hasPlain) return { bold: true, paras };
  return {
    bold: false,
    paras: paras.map((p) => ({ ...p, runs: (p.runs || []).map((r) => (r.bold === false ? r : { ...r, bold: true })) })),
  };
}

function boxOpts(b) {
  return { x: b.x, y: b.y, w: b.w, h: b.h };
}

// ── Master ───────────────────────────────────────────────────────────────────

/** Elemen master (text/shape rect/image) → objek defineSlideMaster. null = lewati. */
function masterObject(el, theme, assetsDir, warn) {
  if (el.type === 'image') {
    const file = theme.assets[el.asset];
    const p = file ? assetPath(file, assetsDir) : null;
    if (!p || !fs.existsSync(p)) { warn('ASSET_MISSING', { name: file || el.asset }); return null; }
    return { image: { ...boxOpts(el.box), path: p, transparency: el.transparency || 0, objectName: el.name } };
  }
  if (el.type === 'shape' && el.shape === 'rect') {
    return { rect: { ...boxOpts(el.box), fill: el.fill ? { color: el.fill } : undefined, line: { type: 'none' }, objectName: el.name } };
  }
  if (el.type === 'text') {
    const st = el.style || {};
    const p0 = (el.paras && el.paras[0]) || { runs: [] };
    const r0 = (p0.runs && p0.runs[0]) || {};
    const text = (el.paras || []).map((p) => (p.runs || []).map((r) => r.text || '').join('')).join('\n');
    return {
      text: {
        text,
        options: {
          ...boxOpts(el.box),
          fontFace: fontFace(r0.font || st.font || 'body', theme),
          fontSize: Number(r0.size) || st.size || 12,
          bold: r0.bold === true || (r0.bold !== false && st.bold === true),
          color: r0.color || st.color || '000000',
          align: p0.align || st.align || 'left',
          valign: st.valign || 'top',
          margin: textMargin(st.inset),
          lang: LANG,
          objectName: el.name,
        },
      },
    };
  }
  return null;
}

function placeholderObject(name, spec, theme) {
  return {
    placeholder: {
      options: {
        name,
        type: spec.type,
        ...boxOpts(spec.box),
        fontFace: fontFace(spec.font, theme),
        fontSize: spec.size,
        bold: !!spec.bold,
        color: '000000',
        align: spec.align,
        valign: spec.valign,
        margin: textMargin({ l: 0.1, r: 0.1, t: 0.05, b: 0.05 }),
        lang: LANG,
      },
      text: spec.prompt || '',
    },
  };
}

/** Definisikan 7 master; kembalikan indeks placeholder per master. */
function defineMasters(pptx, theme, chrome, assetsDir, warn) {
  const layersBy = masterLayers(theme, chrome);
  const masterIndex = {};
  const dots = assetPath(theme.assets.dots, assetsDir);
  const hasDots = fs.existsSync(dots);
  if (!hasDots) warn('ASSET_MISSING', { name: theme.assets.dots });
  for (const name of MASTER_NAMES) {
    const def = layersBy[name];
    const objects = [];
    masterIndex[name] = {};
    for (const layer of def.layers) {
      if (layer.kind === 'placeholder') {
        masterIndex[name][layer.name] = 100 + objects.length;
        objects.push(placeholderObject(layer.name, layer.spec, theme));
      } else {
        const obj = masterObject(layer.el, theme, assetsDir, warn);
        if (obj) objects.push(obj);
      }
    }
    const background = def.background.image === 'dots' && hasDots ? { path: dots } : { color: def.background.color || 'FFFFFF' };
    const props = { title: name, background, objects };
    if (def.slideNumber) {
      const sn = def.slideNumber;
      props.slideNumber = {
        x: sn.x, y: sn.y, w: sn.w, h: sn.h, fontFace: fontFace(sn.font, theme), fontSize: sn.size, color: sn.color, align: sn.align, margin: 0,
      };
    }
    pptx.defineSlideMaster(props);
  }
  return masterIndex;
}

// ── Elemen slide ─────────────────────────────────────────────────────────────

function addPh(slide, el, theme, ctx) {
  const spec = ctx.placeholders[el.ph] || {};
  slide.addText(toRuns(el.paras, theme, { align: spec.align }), { placeholder: el.ph });
}

function addTextEl(slide, el, theme) {
  const st = el.style || {};
  const { bold, paras } = pushDownBold(st.bold === true, el.paras);
  const opts = {
    ...boxOpts(el.box),
    fontFace: fontFace(st.font || 'body', theme),
    fontSize: st.size || 12,
    color: st.color || '000000',
    bold,
    valign: st.valign || 'top',
    margin: textMargin(st.inset),
    objectName: el.name,
    lang: LANG,
  };
  if (st.fill) opts.fill = { color: st.fill };
  slide.addText(toRuns(paras, theme, { align: st.align }), opts);
}

function addShapeEl(slide, el, theme, pptx) {
  const type = pptx.ShapeType[el.shape] || el.shape;
  const opts = { ...boxOpts(el.box), objectName: el.name };
  if (el.fill) opts.fill = { color: el.fill };
  opts.line = el.line ? { color: el.line.color, width: el.line.width } : { type: 'none' };
  const sh = shadowOpt(el.shadow);
  if (sh) opts.shadow = sh;
  if (Array.isArray(el.paras) && el.paras.length) {
    const st = el.style || {};
    const { bold, paras } = pushDownBold(st.bold === true, el.paras);
    Object.assign(opts, {
      shape: type,
      fontFace: fontFace(st.font || 'body', theme),
      fontSize: st.size || 12,
      color: st.color || '000000',
      bold,
      valign: st.valign || 'middle',
      margin: textMargin(st.inset),
      lang: LANG,
    });
    slide.addText(toRuns(paras, theme, { align: st.align || 'center' }), opts);
  } else {
    slide.addShape(type, opts);
  }
}

function addMapEl(slide, el, pptx, warn) {
  let shp;
  try {
    const rings = reportGeo.scopeRings(el.scope);
    if (!rings || !rings.length) throw new Error('cakupan peta kosong');
    shp = reportGeo.pptxShape(rings, el.box);
    if (!shp.points.length || ![shp.x, shp.y, shp.w, shp.h].every(Number.isFinite)) throw new Error('bentuk peta tidak valid');
  } catch {
    warn('MAP_FAILED', {});
    return;
  }
  slide.addShape(pptx.ShapeType.custGeom, {
    x: shp.x, y: shp.y, w: shp.w, h: shp.h, points: shp.points,
    fill: { color: el.fill }, line: { type: 'none' }, shadow: shadowOpt(el.shadow), objectName: el.name,
  });
}

/** Tebak MIME dari byte awal: PNG 89504E47, JPEG FFD8FF; selain itu null. */
function sniffMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  return null;
}

async function addImageEl(slide, el, theme, ctx) {
  const base = { ...boxOpts(el.box), objectName: el.name, transparency: el.transparency || 0 };
  if (el.asset === 'upload') {
    let buf = null;
    try {
      buf = typeof ctx.loadUpload === 'function' ? await ctx.loadUpload(el.uploadKey) : null;
    } catch {
      buf = null;
    }
    const mime = sniffMime(buf);
    if (!mime) { ctx.warn('COVER_IMAGE_MISSING', {}); return; }
    slide.addImage({ ...base, data: `${mime};base64,${buf.toString('base64')}` });
    return;
  }
  const file = theme.assets[el.asset];
  const p = file ? assetPath(file, ctx.assetsDir) : null;
  if (!p || !fs.existsSync(p)) { ctx.warn('ASSET_MISSING', { name: file || el.asset }); return; }
  slide.addImage({ ...base, path: p });
}

function addTableEl(slide, el, theme) {
  const t = el.table;
  const border = { type: 'solid', pt: (t.border && t.border.width) || 1, color: (t.border && t.border.color) || 'FFFFFF' };
  const rows = t.rows.map((row) => row.filter((c) => c !== null).map((c) => {
    const { bold, paras } = pushDownBold(c.bold === true, c.paras);
    const opts = {
      fill: c.fill ? { color: c.fill } : undefined,
      color: c.color || '000000',
      bold,
      fontSize: c.size || 10,
      fontFace: fontFace(t.font || 'body', theme),
      align: c.align || 'center',
      valign: c.valign || 'middle',
      border: [border, border, border, border],
      margin: cellMargin(c.inset || t.inset),
      lang: LANG,
    };
    if (c.rowspan > 1) opts.rowspan = c.rowspan;
    if (c.colspan > 1) opts.colspan = c.colspan;
    const text = Array.isArray(paras) && paras.length ? toRuns(paras, theme, { align: opts.align }) : String(c.text == null ? '' : c.text);
    return { text, options: opts };
  }));
  slide.addTable(rows, { ...boxOpts(el.box), colW: t.colW, rowH: t.rowH, objectName: el.name });
}

/** Opsi chart pptxgenjs per jenis (theme §8.2–§8.5). */
function chartOptions(el, spec, theme) {
  const font = fontFace('body', theme);
  const colors = spec.series.map((s) => s.color);
  const minLabel = spec.series.reduce((m, s) => Math.min(m, (s.labels && s.labels.size) || 9), 99);
  const common = {
    ...boxOpts(el.box),
    objectName: el.name,
    chartColors: colors,
    showValue: true,
    dataLabelFormatCode: (spec.dataLabels && spec.dataLabels.numFmt) || '0.0',
    dataLabelFontFace: font,
    dataLabelFontSize: minLabel,
    dataLabelColor: '000000',
    catAxisLabelFontFace: font,
    catAxisLabelFontSize: spec.catAxis.fontSize,
    catAxisLabelColor: spec.catAxis.color || '000000',
    catAxisLineShow: true,
    catAxisLineColor: spec.catAxis.lineColor || 'D9D9D9',
    catAxisLineSize: spec.catAxis.lineWidth || 0.75,
    catAxisMajorTickMark: 'none',
    valAxisHidden: true,
    valAxisMinVal: spec.valueAxis.min || 0,
    catGridLine: { style: 'none' },
    showLegend: !!spec.legend.show,
    legendPos: spec.legend.pos || 'b',
    legendFontFace: font,
    legendFontSize: spec.legend.fontSize,
    layout: { ...spec.plotLayout },
  };
  if (Number.isFinite(spec.valueAxis.max)) common.valAxisMaxVal = spec.valueAxis.max;
  if (spec.kind === 'line') {
    const ln = spec.line || { width: 2.25, marker: 'circle', markerSize: 5 };
    const grid = spec.gridlines && spec.gridlines.value;
    return {
      ...common,
      lineSize: ln.width,
      lineDataSymbol: ln.marker || 'circle',
      lineDataSymbolSize: ln.markerSize || 5,
      lineDataSymbolLineSize: 0.75,
      dataLabelPosition: spec.dataLabels.position || 't',
      dataLabelBkgrdColors: !!spec.dataLabels.boxed,
      valGridLine: grid ? { color: grid.color, size: grid.width } : { style: 'none' },
    };
  }
  return {
    ...common,
    barDir: 'bar',
    barGrouping: spec.kind === 'percentBar' ? 'percentStacked' : 'clustered',
    barGapWidthPct: spec.gapWidth || (spec.kind === 'percentBar' ? 60 : 182),
    dataLabelPosition: spec.dataLabels.position || (spec.kind === 'percentBar' ? 'ctr' : 'outEnd'),
    valGridLine: { style: 'none' },
  };
}

function addChartEl(slide, el, theme, pptx) {
  const spec = el.chart;
  const reverse = spec.kind !== 'line'; // batang: baris data pertama di bawah (orientation minMax)
  const labels = reverse ? spec.categories.slice().reverse() : spec.categories.slice();
  const data = spec.series.map((s) => ({
    name: s.name,
    labels,
    values: (reverse ? s.values.slice().reverse() : s.values.slice()).map((v) => (Number.isFinite(v) ? v : null)),
  }));
  const type = spec.kind === 'line' ? pptx.ChartType.line : pptx.ChartType.bar;
  slide.addChart(type, data, chartOptions(el, spec, theme));
}

/**
 * Render DeckSpec menjadi PPTX mentah (tanpa kompresi, belum di-post-process).
 * @param {object} deck DeckSpec (sudah lolos validateDeckSpec)
 * @param {{assetsDir?: string, loadUpload?: (key: string) => Promise<Buffer>}} [opts]
 * @returns {Promise<{buffer: Buffer, masterIndex: object, warnings: object[]}>}
 */
async function renderDeck(deck, { assetsDir = ASSETS_DIR, loadUpload = null } = {}) {
  const PptxGenJS = loadPptxGen();
  const theme = THEME;
  const warnings = [];
  const warnFor = (slideKey) => (code, params = {}) => warnings.push(layoutIssue(code, params, slideKey));
  const chrome = normChrome(deck.chrome);

  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: theme.slide.layoutName, width: theme.slide.emu.w / EMU_PER_IN, height: theme.slide.emu.h / EMU_PER_IN });
  pptx.layout = theme.slide.layoutName;
  pptx.theme = { headFontFace: theme.fonts.title, bodyFontFace: theme.fonts.body };
  const meta = deck.meta || {};
  pptx.author = meta.author || 'Populi Center';
  pptx.company = meta.company || 'Populi Center';
  pptx.title = meta.title || 'Laporan Survei';
  pptx.subject = meta.subject || 'Laporan Survei';

  const masterIndex = defineMasters(pptx, theme, chrome, assetsDir, warnFor(undefined));
  const masterDefsByName = (deck.theme && deck.theme.masters) || {};

  for (const s of deck.slides) {
    const slide = pptx.addSlide({ masterName: s.master });
    if (typeof s.notes === 'string' && s.notes.trim()) slide.addNotes(s.notes);
    const ctx = {
      warn: warnFor(s.key),
      assetsDir,
      loadUpload,
      placeholders: (masterDefsByName[s.master] && masterDefsByName[s.master].placeholders) || {},
    };
    for (const el of s.elements) {
      switch (el.type) {
        case 'ph': addPh(slide, el, theme, ctx); break;
        case 'text': addTextEl(slide, el, theme); break;
        case 'shape': addShapeEl(slide, el, theme, pptx); break;
        case 'map': addMapEl(slide, el, pptx, ctx.warn); break;
        case 'image': await addImageEl(slide, el, theme, ctx); break;
        case 'table': addTableEl(slide, el, theme); break;
        case 'chart': addChartEl(slide, el, theme, pptx); break;
        default: break;
      }
    }
  }

  const raw = await pptx.write({ outputType: 'nodebuffer' });
  return { buffer: Buffer.from(raw), masterIndex, warnings };
}

module.exports = {
  renderDeck,
  toRuns,
  pushDownBold,
  textMargin,
  cellMargin,
  chartOptions,
  sniffMime,
  shadowOpt,
};
