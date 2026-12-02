/**
 * Sampul (PLAN §3.10): peta custGeom dari reportGeo, gambar unggahan "contain",
 * tanpa peta, kegagalan → tanpa peta + MAP_FAILED, kredit peta, judul.
 */
const reportGeo = require('../../../../src/utils/reportGeo');
const { MAP_CREDIT, COVER_ORANGE } = require('../../../../src/utils/report/contracts');
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const { containBox, MAP_BOX } = require('../../../../src/utils/report/layout/cover');
const {
  lay, ph, named, byType, codes, SURVEY_ID,
} = require('./_helpers');

function cover(over = {}) {
  return {
    key: 'cover',
    kind: 'cover',
    source: { kind: 'fixed', block: 'cover' },
    notes: null,
    modeLabel: 'SURVEI ONLINE',
    titleLines: ['CONTOH KEPUASAN', 'LAYANAN PUBLIK'],
    client: null,
    periodHeading: 'PERIODE SURVEI',
    periodText: '16 - 19 NOVEMBER 2026',
    map: { kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia' },
    mapCredit: false,
    ...over,
  };
}

const one = (over) => {
  const r = lay(cover(over));
  return { slide: r.slides[0], warnings: r.warnings, deck: r.deck };
};

describe('peta geo', () => {
  test('elemen map: kotak, isian F16022, bayangan map, svg = reportGeo.svgPath', () => {
    const { slide, deck } = one({ map: { kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat' } });
    const m = byType(slide, 'map')[0];
    expect(m).toMatchObject({ name: 'Peta Sampul', box: { x: 1, y: 1.3, w: 8.75, h: 3.55 }, scope: { level: 'provinsi', codes: ['32'] }, fill: COVER_ORANGE, shadow: 'map' });
    expect(m.svg.viewBox).toBe('0 0 630 255.6');
    const expected = reportGeo.svgPath(reportGeo.scopeRings({ level: 'provinsi', codes: ['32'] }), { w: 8.75 * 72, h: 3.55 * 72 });
    expect(m.svg.path).toBe(expected);
    expect(slide.elements[0]).toBe(m); // peta di belakang teks
    expect(validateDeckSpec(deck)).toEqual([]);
  });

  test('nasional: codes kosong; kab/kota 3201', () => {
    expect(byType(one().slide, 'map')[0].scope).toEqual({ level: 'nasional', codes: [] });
    const k = byType(one({ map: { kind: 'geo', level: 'kabkota', codes: ['3201'], label: 'Kab. Bogor' } }).slide, 'map')[0];
    expect(k.scope).toEqual({ level: 'kabkota', codes: ['3201'] });
    expect(k.svg.path.length).toBeGreaterThan(100);
  });

  test('kode tak dikenal → tanpa peta + MAP_FAILED (bukan peta yang salah)', () => {
    const { slide, warnings } = one({ map: { kind: 'geo', level: 'provinsi', codes: ['99'], label: '?' } });
    expect(byType(slide, 'map')).toEqual([]);
    expect(codes(warnings)).toEqual(['MAP_FAILED']);
    expect(warnings[0].message).toBe('Peta sampul gagal dibuat; sampul dibuat tanpa peta.');
  });

  test('reportGeo melempar → MAP_FAILED', () => {
    const spy = jest.spyOn(reportGeo, 'scopeRings').mockImplementation(() => { throw new Error('rusak'); });
    try {
      const { slide, warnings } = one();
      expect(byType(slide, 'map')).toEqual([]);
      expect(codes(warnings)).toEqual(['MAP_FAILED']);
    } finally {
      spy.mockRestore();
    }
  });

  test('map null → tanpa elemen peta, tanpa peringatan', () => {
    const { slide, warnings } = one({ map: null });
    expect(byType(slide, 'map')).toEqual([]);
    expect(byType(slide, 'image')).toEqual([]);
    expect(warnings).toEqual([]);
  });
});

describe('gambar unggahan', () => {
  const key = `uploads/report-covers/${SURVEY_ID}/0b1c2d3e-0000-4000-8000-000000000001.png`;

  test('image asset upload dengan kotak "contain" di kotak peta', () => {
    const { slide, deck } = one({ map: { kind: 'image', uploadKey: key, w: 1600, h: 900 } });
    const img = byType(slide, 'image')[0];
    expect(img).toMatchObject({ name: 'Peta Sampul', asset: 'upload', uploadKey: key, sizing: 'contain', transparency: 0 });
    expect(img.box.w / img.box.h).toBeCloseTo(1600 / 900, 2);
    expect(img.box.y).toBeCloseTo(MAP_BOX.y + (MAP_BOX.h - img.box.h) / 2, 2);
    expect(img.box.h).toBeLessThanOrEqual(MAP_BOX.h + 1e-9);
    expect(validateDeckSpec(deck)).toEqual([]);
  });

  test('containBox: gambar tinggi dipusatkan horizontal', () => {
    const b = containBox(2, 4);
    expect(b.h).toBeCloseTo(3.55, 3);
    expect(b.w).toBeCloseTo(1.775, 3);
    expect(b.x + b.w / 2).toBeCloseTo(MAP_BOX.x + MAP_BOX.w / 2, 2);
  });

  test('ukuran tidak sah → COVER_IMAGE_MISSING', () => {
    const { slide, warnings } = one({ map: { kind: 'image', uploadKey: key, w: 0, h: 0 } });
    expect(byType(slide, 'image')).toEqual([]);
    expect(codes(warnings)).toEqual(['COVER_IMAGE_MISSING']);
  });
});

describe('kredit peta', () => {
  test('mapCredit → teks kredit persis di (5,6; 6,70; 5,13 × 0,18), Calibri 6 A6A6A6 rata kanan', () => {
    const el = named(one({ mapCredit: true }).slide, 'Kredit Peta');
    expect(el.box).toEqual({ x: 5.6, y: 6.7, w: 5.13, h: 0.18 });
    expect(el.paras[0].runs[0]).toEqual({ text: MAP_CREDIT, size: 6, color: 'A6A6A6' });
    expect(el.paras[0].align).toBe('right');
    expect(el.style).toMatchObject({ font: 'body', size: 6, color: 'A6A6A6', align: 'right' });
  });

  test('tanpa mapCredit → tidak ada', () => {
    expect(named(one().slide, 'Kredit Peta')).toBeUndefined();
  });
});

describe('teks sampul', () => {
  test('periode: judul 12 tebal hitam + periode 14 tebal C00000 (Helvetica)', () => {
    const p = ph(one().slide, 'coverPeriod');
    expect(p.box).toBeNull();
    expect(p.paras.map((x) => x.runs[0])).toEqual([
      { text: 'PERIODE SURVEI', font: 'cover', size: 12, bold: true, color: '000000' },
      { text: '16 - 19 NOVEMBER 2026', font: 'cover', size: 14, bold: true, color: 'C00000' },
    ]);
  });

  test('periode null → tanpa placeholder periode', () => {
    expect(ph(one({ periodText: null }).slide, 'coverPeriod')).toBeUndefined();
  });

  test.each([['SURVEI ONLINE'], ['SURVEI TATAP MUKA'], ['SURVEI NASIONAL']])('label mode %s (20 tebal) + judul 28 tebal', (label) => {
    const t = ph(one({ modeLabel: label }).slide, 'coverTitle');
    expect(t.paras[0].runs[0]).toEqual({ text: label, font: 'cover', size: 20, bold: true });
    expect(t.paras.slice(1).map((p) => p.runs[0])).toEqual([
      { text: 'CONTOH KEPUASAN', font: 'cover', size: 28, bold: true },
      { text: 'LAYANAN PUBLIK', font: 'cover', size: 28, bold: true },
    ]);
    expect(t.box).toBeNull();
  });

  test('label mode kosong dilewati; klien 14 reguler; kotak judul tumbuh ke atas', () => {
    const { slide } = one({ modeLabel: '', client: 'Dinas Contoh' });
    const t = ph(slide, 'coverTitle');
    expect(t.paras).toHaveLength(3);
    expect(t.paras[2].runs[0]).toEqual({ text: 'Dinas Contoh', font: 'cover', size: 14, bold: false });
    const withMode = ph(one({ client: 'Dinas Contoh' }).slide, 'coverTitle');
    expect(withMode.box.y + withMode.box.h).toBeCloseTo(5.167 + 1.371, 3);
    expect(withMode.box.y).toBeLessThan(5.167);
    expect(withMode.box.y).toBeGreaterThanOrEqual(MAP_BOX.y + MAP_BOX.h);
  });

  test('judul panjang mengecil 28 → 24 → 20; lebih dari 3 baris → TEXT_OVERFLOW', () => {
    const mid = ph(one({ titleLines: ['KEPUASAN LAYANAN PUBLIK CONTOH'] }).slide, 'coverTitle');
    expect([24, 20]).toContain(mid.paras[1].runs[0].size);
    const { warnings } = one({ titleLines: ['SANGAT '.repeat(10).trim(), 'PANJANG '.repeat(10).trim()] });
    expect(codes(warnings)).toContain('TEXT_OVERFLOW');
  });

  test('judul slide deck = baris judul digabung; teks dibersihkan', () => {
    const { slide } = one({ titleLines: ['JUDUL\u000b SATU', 'DUA'] });
    expect(slide.title).toBe('JUDUL SATU DUA');
    expect(slide.master).toBe('PC_COVER');
  });
});
