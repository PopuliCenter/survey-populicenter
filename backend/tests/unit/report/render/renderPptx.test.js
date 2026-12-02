/**
 * Adaptor DeckSpec → pptxgenjs (theme §10). pptxgenjs.write() tidak bisa jalan
 * di VM Jest, jadi modulnya dipalsukan: tes ini memeriksa PEMETAAN (urutan
 * kategori dibalik untuk batang, satuan margin, sel null dibuang, master &
 * indeks placeholder, peta custGeom, gambar unggahan). Render sungguhan
 * diuji lewat proses anak di renderSmoke.test.js.
 */
const calls = { masters: [], slides: [], props: {} };

jest.mock('pptxgenjs', () => {
  class FakeSlide {
    constructor(opts) { this.opts = opts; this.items = []; this.notes = null; }

    addText(text, options) { this.items.push({ kind: 'text', text, options }); }

    addShape(type, options) { this.items.push({ kind: 'shape', type, options }); }

    addImage(options) { this.items.push({ kind: 'image', options }); }

    addTable(rows, options) { this.items.push({ kind: 'table', rows, options }); }

    addChart(type, data, options) { this.items.push({ kind: 'chart', type, data, options }); }

    addNotes(n) { this.notes = n; }
  }
  return class FakePptx {
    constructor() {
      this.ShapeType = { custGeom: 'custGeom', rect: 'rect', ellipse: 'ellipse', rightBracket: 'rightBracket', line: 'line' };
      this.ChartType = { bar: 'bar', line: 'line' };
    }

    defineLayout(l) { calls.props.layout = l; }

    defineSlideMaster(m) { calls.masters.push(JSON.parse(JSON.stringify(m))); }

    addSlide(o) { const s = new FakeSlide(o); calls.slides.push(s); return s; }

    async write() { return Buffer.from('PK-palsu'); }
  };
});

const online = require('../../../fixtures/report/model-online.json');
const edge = require('../../../fixtures/report/model-edge.json');
const { layoutDeck } = require('../../../../src/utils/report/layout');
const {
  renderDeck, toRuns, pushDownBold, textMargin, cellMargin, chartOptions, sniffMime, shadowOpt,
} = require('../../../../src/utils/report/render/renderPptx');
const { renderReport } = require('../../../../src/utils/report/render');
const { placeholderIndex, normChrome } = require('../../../../src/utils/report/theme/masters');
const { THEME } = require('../../../../src/utils/report/theme/theme');
const { MASTER_NAMES } = require('../../../../src/utils/report/contracts');

const reset = () => { calls.masters = []; calls.slides = []; calls.props = {}; };

describe('pembantu murni', () => {
  test('textMargin: [L, R, B, T] dalam poin; cellMargin: [T, R, B, L] dalam inci < 1', () => {
    expect(textMargin({ l: 0.1, r: 0.2, t: 0.05, b: 0 })).toEqual([7.2, 14.4, 0, 3.6]);
    expect(textMargin()).toEqual([7.2, 7.2, 3.6, 3.6]);
    expect(cellMargin({ l: 0.04, r: 0.03, t: 0.01, b: 0.02 })).toEqual([0.01, 0.03, 0.02, 0.04]);
    expect(cellMargin({ l: 5, r: -1, t: 0, b: 0 })).toEqual([0, 0, 0, 0.99]);
  });

  test('toRuns: opsi paragraf di tiap run, breakLine antar paragraf, bullet & lang id-ID', () => {
    const runs = toRuns([
      { runs: [{ text: 'A', bold: true, font: 'title', size: 28 }, { text: 'B', italic: true }], align: 'center' },
      { runs: [{ text: 'C', link: 'https://www.populicenter.org', underline: true, color: '0000FF' }], bullet: 'arrow', spaceAfter: 6 },
      { runs: [{ text: 'D' }], bullet: 'number' },
    ], THEME);
    expect(runs.map((r) => r.text)).toEqual(['A', 'B', 'C', 'D']);
    expect(runs[0].options).toMatchObject({ align: 'center', bold: true, fontFace: 'Franklin Gothic Medium', fontSize: 28, lang: 'id-ID' });
    expect(runs[0].options.breakLine).toBeUndefined();
    expect(runs[1].options).toMatchObject({ italic: true, breakLine: true });
    expect(runs[2].options).toMatchObject({ bullet: { characterCode: '27A2', indent: 22 }, paraSpaceAfter: 6, hyperlink: { url: 'https://www.populicenter.org' }, underline: { style: 'sng' }, color: '0000FF', breakLine: true });
    expect(runs[3].options.bullet).toEqual({ type: 'number', indent: 27 });
    expect(toRuns([], THEME)).toEqual([{ text: '', options: { align: 'left', lang: 'id-ID' } }]);
  });

  test('pushDownBold: wadah tebal + run eksplisit tidak tebal → tebal pindah ke run', () => {
    const paras = [{ runs: [{ text: 'judul' }, { text: 'biasa', bold: false }] }];
    expect(pushDownBold(true, paras)).toEqual({ bold: false, paras: [{ runs: [{ text: 'judul', bold: true }, { text: 'biasa', bold: false }] }] });
    expect(pushDownBold(true, [{ runs: [{ text: 'x' }] }]).bold).toBe(true);
    expect(pushDownBold(false, paras)).toEqual({ bold: false, paras });
  });

  test('sniffMime: PNG/JPEG dari byte awal, selain itu null', () => {
    expect(sniffMime(Buffer.from('89504e470d0a1a0a', 'hex'))).toBe('image/png');
    expect(sniffMime(Buffer.from('ffd8ffe0', 'hex'))).toBe('image/jpeg');
    expect(sniffMime(Buffer.from('GIF89a'))).toBeNull();
    expect(sniffMime(null)).toBeNull();
  });

  test('shadowOpt: salinan preset (pptxgenjs memutasi), null untuk tak dikenal', () => {
    const a = shadowOpt('map');
    a.blur = 99;
    expect(shadowOpt('map')).toEqual({ type: 'outer', color: '808080', opacity: 0.45, blur: 10, offset: 4, angle: 135 });
    expect(shadowOpt('glow')).toBeUndefined();
  });

  test('chartOptions batang vs garis', () => {
    const { deck } = layoutDeck(online);
    const bar = deck.slides.find((s) => s.key === 'q:q-ekon').elements.find((e) => e.type === 'chart');
    const o = chartOptions(bar, bar.chart, THEME);
    expect(o).toMatchObject({
      barDir: 'bar', barGrouping: 'clustered', barGapWidthPct: 182, dataLabelFormatCode: '0.0', dataLabelPosition: 'outEnd',
      valAxisHidden: true, valAxisMinVal: 0, valAxisMaxVal: bar.chart.valueAxis.max, catAxisLineColor: 'D9D9D9', objectName: bar.name, showLegend: true, legendPos: 'b',
    });
    expect(o.chartColors).toHaveLength(bar.chart.series.length);
    expect(o.dataLabelFontSize).toBe(6);
    const line = deck.slides.find((s) => s.key === 'q:q-puas').elements.find((e) => e.type === 'chart');
    const l = chartOptions(line, line.chart, THEME);
    expect(l).toMatchObject({ lineSize: 2.25, lineDataSymbol: 'circle', dataLabelPosition: 't', dataLabelBkgrdColors: true, valGridLine: { color: 'D9D9D9', size: 0.75 } });
    expect(l.barDir).toBeUndefined();
    const mtx = deck.slides.find((s) => s.kind === 'matrix').elements.find((e) => e.type === 'chart');
    const m = chartOptions(mtx, mtx.chart, THEME);
    expect(m).toMatchObject({ barGrouping: 'percentStacked', barGapWidthPct: 60, dataLabelPosition: 'ctr' });
    expect(m.valAxisMaxVal).toBeUndefined();
  });
});

describe('renderDeck (pptxgenjs palsu)', () => {
  test('7 master: latar titik, nomor slide kecuali sampul, indeks placeholder = masterDefs', async () => {
    reset();
    const { deck } = layoutDeck(online);
    const { buffer, masterIndex, warnings } = await renderDeck(deck);
    expect(buffer.toString()).toBe('PK-palsu');
    expect(warnings).toEqual([]);
    expect(calls.props.layout).toEqual({ name: 'POPULI_A4', width: 9906000 / 914400, height: 6858000 / 914400 });
    expect(calls.masters.map((m) => m.title)).toEqual(MASTER_NAMES);
    const cover = calls.masters[0];
    expect(cover.background).toEqual({ color: 'FFFFFF' });
    expect(cover.slideNumber).toBeUndefined();
    const content = calls.masters.find((m) => m.title === 'PC_CONTENT');
    expect(content.background.path).toMatch(/bg-dots\.png$/);
    expect(content.slideNumber).toMatchObject({ fontFace: 'Franklin Gothic Medium', fontSize: 12, color: 'FFC000', align: 'right' });
    expect(content.objects[0].image).toMatchObject({ transparency: 65 });
    expect(masterIndex).toEqual(placeholderIndex(THEME, normChrome(deck.chrome)));
    const ph = content.objects.filter((o) => o.placeholder).map((o) => o.placeholder.options.name);
    expect(ph).toEqual(['title', 'question', 'narrative']);
  });

  test('batang: kategori & nilai dibalik (urutan tampilan → data PPTX); garis tidak', async () => {
    reset();
    const { deck } = layoutDeck(online);
    await renderDeck(deck);
    const i = deck.slides.findIndex((s) => s.key === 'q:q-ekon');
    const spec = deck.slides[i].elements.find((e) => e.type === 'chart').chart;
    const chart = calls.slides[i].items.find((x) => x.kind === 'chart');
    expect(chart.type).toBe('bar');
    expect(chart.data[0].labels).toEqual(spec.categories.slice().reverse());
    expect(chart.data[0].values).toEqual(spec.series[0].values.slice().reverse());
    expect(chart.data.map((d) => d.name)).toEqual(spec.series.map((s) => s.name));
    const j = deck.slides.findIndex((s) => s.key === 'q:q-puas');
    const line = calls.slides[j].items.find((x) => x.kind === 'chart');
    expect(line.data[0].labels).toEqual(deck.slides[j].elements.find((e) => e.type === 'chart').chart.categories);
  });

  test('placeholder diisi lewat run (gaya di run), sel null dibuang, catatan pembicara', async () => {
    reset();
    const { deck } = layoutDeck(online);
    await renderDeck(deck);
    const k = deck.slides.findIndex((s) => s.key === 'q:q-nilai');
    const items = calls.slides[k].items;
    const title = items.find((x) => x.kind === 'text' && x.options.placeholder === 'title');
    expect(title.options).toEqual({ placeholder: 'title' });
    expect(title.text[0].options.lang).toBe('id-ID');
    const spec = deck.slides[k].elements.find((e) => e.type === 'table').table;
    const table = items.find((x) => x.kind === 'table');
    expect(table.rows.map((r) => r.length)).toEqual(spec.rows.map((r) => r.filter((c) => c !== null).length));
    expect(table.rows[0][0].options).toMatchObject({ rowspan: 2, fill: { color: 'BFBFBF' } });
    expect(table.options.colW).toEqual(spec.colW);
    table.rows.flat().forEach((c) => c.options.margin.forEach((m) => expect(m).toBeLessThan(1)));
    const withNotes = deck.slides.findIndex((s) => typeof s.notes === 'string' && s.notes.trim());
    if (withNotes >= 0) expect(calls.slides[withNotes].notes).toBe(deck.slides[withNotes].notes);
  });

  test('peta sampul → custGeom dari reportGeo.pptxShape, isian F16022, bayangan map', async () => {
    reset();
    const { deck } = layoutDeck(online);
    await renderDeck(deck);
    const shape = calls.slides[0].items.find((x) => x.kind === 'shape' && x.type === 'custGeom');
    expect(shape.options.fill).toEqual({ color: 'F16022' });
    expect(shape.options.shadow).toEqual({ type: 'outer', color: '808080', opacity: 0.45, blur: 10, offset: 4, angle: 135 });
    expect(shape.options.points.length).toBeGreaterThan(100);
    expect(shape.options.points[0]).toHaveProperty('moveTo', true);
    const box = deck.slides[0].elements.find((e) => e.type === 'map').box;
    expect(shape.options.x).toBeGreaterThanOrEqual(box.x - 1e-6);
    expect(shape.options.x + shape.options.w).toBeLessThanOrEqual(box.x + box.w + 1e-3);
  });

  test('peta dengan cakupan kosong → dilewati + MAP_FAILED', async () => {
    reset();
    const { deck } = layoutDeck(online);
    deck.slides[0].elements.find((e) => e.type === 'map').scope = { level: 'provinsi', codes: ['99'] };
    const { warnings } = await renderDeck(deck);
    expect(warnings.map((w) => w.code)).toEqual(['MAP_FAILED']);
    expect(warnings[0].slideKey).toBe('cover');
    expect(calls.slides[0].items.some((x) => x.type === 'custGeom')).toBe(false);
  });

  test('gambar unggahan: data URI base64 dari loadUpload; gagal/bukan gambar → COVER_IMAGE_MISSING', async () => {
    const variant = edge.variants.find((v) => v.name === 'gambar-kustom');
    const { deck } = layoutDeck({ ...edge, slides: variant.slides });
    const key = deck.slides[0].elements.find((e) => e.type === 'image').uploadKey;
    const png = Buffer.from(edge.uploads[key], 'base64');

    reset();
    const ok = await renderDeck(deck, { loadUpload: async (k) => (k === key ? png : null) });
    expect(ok.warnings).toEqual([]);
    const img = calls.slides[0].items.find((x) => x.kind === 'image');
    expect(img.options.data).toBe(`image/png;base64,${png.toString('base64')}`);

    reset();
    const bad = await renderDeck(deck, { loadUpload: async () => Buffer.from('GIF89a') });
    expect(bad.warnings.map((w) => w.code)).toEqual(['COVER_IMAGE_MISSING']);
    reset();
    const thrown = await renderDeck(deck, { loadUpload: async () => { throw new Error('hilang'); } });
    expect(thrown.warnings.map((w) => w.code)).toEqual(['COVER_IMAGE_MISSING']);
    reset();
    const none = await renderDeck(deck);
    expect(none.warnings.map((w) => w.code)).toEqual(['COVER_IMAGE_MISSING']);
    expect(calls.slides[0].items.some((x) => x.kind === 'image')).toBe(false);
  });

  test('folder aset tanpa berkas → ASSET_MISSING, latar putih, indeks placeholder disesuaikan', async () => {
    reset();
    const { deck } = layoutDeck(online);
    const res = await renderDeck(deck, { assetsDir: __dirname });
    const codes = [...new Set(res.warnings.map((w) => w.code))];
    expect(codes).toEqual(['ASSET_MISSING']);
    const content = calls.masters.find((m) => m.title === 'PC_CONTENT');
    expect(content.background).toEqual({ color: 'FFFFFF' });
    expect(res.masterIndex.PC_CONTENT.title).toBe(100 + content.objects.findIndex((o) => o.placeholder && o.placeholder.options.name === 'title'));
  });
});

describe('renderReport', () => {
  test('DeckSpec tidak valid → Error DECK_INVALID (rute membalas 500)', async () => {
    const { deck } = layoutDeck(online);
    deck.slides[0].master = 'PC_LAIN';
    await expect(renderReport(deck)).rejects.toMatchObject({ code: 'DECK_INVALID' });
  });
});
