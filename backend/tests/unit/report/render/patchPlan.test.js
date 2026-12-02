/**
 * Rencana post-process dari DeckSpec (theme §11.1). Murni.
 */
const online = require('../../../fixtures/report/model-online.json');
const { layoutDeck } = require('../../../../src/utils/report/layout');
const { buildPatchPlan, chartPatch, EXPECT_PPTXGENJS } = require('../../../../src/utils/report/render/patchPlan');
const { placeholderIndex, normChrome } = require('../../../../src/utils/report/theme/masters');
const { THEME } = require('../../../../src/utils/report/theme/theme');

const { deck } = layoutDeck(online);
const idx = placeholderIndex(THEME, normChrome(deck.chrome));
const plan = buildPatchPlan(deck, idx);

describe('buildPatchPlan', () => {
  test('kerangka: dedupe media, versi pptxgenjs 4.0.x', () => {
    expect(plan.dedupeMedia).toBe(true);
    expect(plan.expectPptxgenjs).toBe(EXPECT_PPTXGENJS);
    expect(EXPECT_PPTXGENJS).toBe('4.0.');
  });

  test('override placeholder = setiap ph dengan box (idx dari masterDefs), slideNo 1-based', () => {
    const want = [];
    deck.slides.forEach((s, i) => s.elements.forEach((e) => {
      if (e.type === 'ph' && e.box) want.push({ slideNo: i + 1, idx: idx[s.master][e.ph], box: e.box });
    }));
    const got = plan.slides.flatMap((s) => s.phOverrides.map((o) => ({ slideNo: s.slideNo, idx: o.idx, box: o.box })));
    expect(got).toEqual(want);
    expect(got.length).toBeGreaterThan(0);
    const meth = deck.slides.findIndex((s) => s.key === 'methodology') + 1;
    const entry = plan.slides.find((s) => s.slideNo === meth);
    expect(entry.phOverrides).toEqual([{ idx: idx.PC_TITLE_ONLY.title, box: { x: 0.389, y: 0.36, w: 9.54, h: 0.64 } }]);
  });

  test('slide tanpa override tidak masuk rencana; ph tanpa idx diabaikan', () => {
    const p = buildPatchPlan({ slides: [{ master: 'PC_SECTION', elements: [{ type: 'ph', ph: 'title', box: null, paras: [] }] }] }, idx);
    expect(p.slides).toEqual([]);
    const q = buildPatchPlan({ slides: [{ master: 'PC_SECTION', elements: [{ type: 'ph', ph: 'title', box: { x: 1, y: 1, w: 1, h: 1 }, paras: [] }] }] }, {});
    expect(q.slides).toEqual([]);
  });

  test('satu entri chart per elemen pc-chart', () => {
    const names = deck.slides.flatMap((s) => s.elements.filter((e) => e.type === 'chart').map((e) => e.name));
    expect(Object.keys(plan.charts)).toEqual(names);
  });

  test('batang: gaya label per seri (lama 6–7 reguler, ini 9 tebal), tanpa kotak, kosong = gap', () => {
    const p = plan.charts['pc-chart:q:q-ekon:0'];
    expect(p.kind).toBe('bar');
    expect(p.series.slice(0, -1).every((s) => s.size === 6 && !s.bold)).toBe(true);
    expect(p.series[p.series.length - 1]).toEqual({ size: 9, bold: true, color: '000000' });
    expect(p).toMatchObject({ boxed: false, pointPositions: null, lastPoint: null, hideBelow: null, blanks: 'gap', numFmt: '0.0' });
  });

  test('garis: label berkotak, posisi per titik, titik terakhir 11 tebal kanan + dy per seri', () => {
    const p = plan.charts['pc-chart:q:q-puas:0'];
    expect(p.kind).toBe('line');
    expect(p.boxed).toBe(true);
    expect(p.pointPositions).toHaveLength(p.series.length);
    expect(p.lastPoint).toMatchObject({ size: 11, bold: true, position: 'r' });
    expect(p.lastPoint.dy).toHaveLength(p.series.length);
  });

  test('matriks: hideBelow 3, warna label per seri dari spesifikasi', () => {
    const el = deck.slides.find((s) => s.kind === 'matrix').elements.find((e) => e.type === 'chart');
    const p = plan.charts[el.name];
    expect(p.kind).toBe('percentBar');
    expect(p.hideBelow).toBe(3);
    expect(p.series.map((s) => s.color)).toEqual(el.chart.series.map((s) => s.labels.color));
  });

  test('chartPatch menyalin larik (tidak berbagi referensi dengan spesifikasi)', () => {
    const spec = { kind: 'line', series: [{ labels: { size: 9 } }], dataLabels: { pointPositions: [['t']], lastPoint: { size: 11, bold: true, dy: [0.1] } }, blanks: 'span' };
    const p = chartPatch(spec);
    p.pointPositions[0][0] = 'b';
    p.lastPoint.dy[0] = 9;
    expect(spec.dataLabels.pointPositions[0][0]).toBe('t');
    expect(spec.dataLabels.lastPoint.dy[0]).toBe(0.1);
    expect(p.blanks).toBeNull();
    expect(p.series[0]).toEqual({ size: 9, bold: false, color: '000000' });
  });
});
