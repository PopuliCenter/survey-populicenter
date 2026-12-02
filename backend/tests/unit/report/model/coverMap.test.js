/**
 * Peta sampul (PLAN §3.10): resolveCoverMap untuk setiap mode, nama tak dikenal,
 * tipe survei nasional, kegagalan reportGeo → MAP_FAILED, pratinjau SVG,
 * bentuk respons #10/#11, dan rencana kredit peta.
 */
'use strict';

const reportGeo = require('../../../../src/utils/reportGeo');
const {
  resolveCoverMap, coverMapPreview, coverMapPayload, coverMapOptions, mapCreditPlan, toCoverMapModel, PREVIEW_SIZE,
} = require('../../../../src/utils/report/model');
const { MAP_CREDIT } = require('../../../../src/utils/report/contracts');
const { SURVEY_ID } = require('./helpers');

const survey = (over = {}) => ({ id: SURVEY_ID, type: 'daerah', region_targets: [], ...over });
const IMG_KEY = `uploads/report-covers/${SURVEY_ID}/0b6f3c3e-4a7d-4a52-9d0e-2b8f6a1c9e01.png`;

afterEach(() => jest.restoreAllMocks());

describe('resolveCoverMap', () => {
  test('auto: provinsi dari region_targets survei daerah', () => {
    const r = resolveCoverMap({ map: { mode: 'auto' }, survey: survey({ region_targets: [{ province: 'JAWA BARAT', target: 500 }] }) });
    expect(r).toEqual({
      kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat', unknown: [], warnings: [],
    });
  });

  test('auto: konfigurasi absen = auto; tanpa target → nasional', () => {
    expect(resolveCoverMap({ survey: survey() })).toEqual(expect.objectContaining({ kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia' }));
    expect(resolveCoverMap({ map: { mode: 'tidak-dikenal' }, survey: survey() }).level).toBe('nasional');
  });

  test('auto: survei nasional selalu peta nasional walau ada target provinsi', () => {
    const r = resolveCoverMap({ map: { mode: 'auto' }, survey: survey({ type: 'nasional', region_targets: [{ province: 'JAWA BARAT' }] }) });
    expect(r).toEqual(expect.objectContaining({ kind: 'geo', level: 'nasional', label: 'Indonesia', warnings: [] }));
  });

  test('auto: kab/kota TIDAK diturunkan otomatis (hanya provinsi)', () => {
    const r = resolveCoverMap({ map: { mode: 'auto' }, survey: survey({ region_targets: [{ province: 'JAWA BARAT' }, { province: 'BANTEN' }] }) });
    expect(r.level).toBe('provinsi');
    expect(r.codes).toEqual(['32', '36']);
  });

  test('auto: nama tak dikenal → MAP_SCOPE_UNKNOWN', () => {
    const r = resolveCoverMap({ map: { mode: 'auto' }, survey: survey({ region_targets: [{ province: 'JAWA BARAT' }, { province: 'Luar Negeri' }] }) });
    expect(r.codes).toEqual(['32']);
    expect(r.unknown).toEqual(['Luar Negeri']);
    expect(r.warnings).toEqual([{
      code: 'MAP_SCOPE_UNKNOWN',
      level: 'warning',
      message: 'Wilayah Luar Negeri tidak dikenali untuk peta sampul; dipakai peta Jawa Barat.',
      path: 'cover.map',
      slideKey: 'cover',
      context: { names: ['Luar Negeri'], label: 'Jawa Barat' },
    }]);
  });

  test('nasional (override)', () => {
    const r = resolveCoverMap({ map: { mode: 'nasional', codes: ['32'] }, survey: survey({ region_targets: [{ province: 'BANTEN' }] }) });
    expect(r).toEqual(expect.objectContaining({ kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia' }));
  });

  test('provinsi: kode dan nama', () => {
    expect(resolveCoverMap({ map: { mode: 'provinsi', codes: ['32', '33'] }, survey: survey() }))
      .toEqual(expect.objectContaining({ level: 'provinsi', codes: ['32', '33'], label: 'Jawa Barat, Jawa Tengah', warnings: [] }));
    expect(resolveCoverMap({ map: { mode: 'provinsi', codes: ['Jawa Barat'] }, survey: survey() }).codes).toEqual(['32']);
  });

  test('provinsi: sebagian tak dikenal → yang dikenal dipakai + peringatan', () => {
    const r = resolveCoverMap({ map: { mode: 'provinsi', codes: ['99', '32'] }, survey: survey() });
    expect(r.codes).toEqual(['32']);
    expect(r.unknown).toEqual(['99']);
    expect(r.warnings.map((w) => w.message)).toEqual(['Wilayah 99 tidak dikenali untuk peta sampul; dipakai peta Jawa Barat.']);
  });

  test('provinsi: semua tak dikenal → jatuh ke cakupan otomatis', () => {
    const r = resolveCoverMap({
      map: { mode: 'provinsi', codes: ['Atlantis'] },
      survey: survey({ region_targets: [{ province: 'BANTEN' }, { province: 'Luar Negeri' }] }),
    });
    expect(r.level).toBe('provinsi');
    expect(r.codes).toEqual(['36']);
    expect(r.unknown).toEqual(['Atlantis', 'Luar Negeri']);
    expect(r.warnings[0].message).toBe('Wilayah Atlantis dan Luar Negeri tidak dikenali untuk peta sampul; dipakai peta Banten.');
  });

  test('kabkota', () => {
    expect(resolveCoverMap({ map: { mode: 'kabkota', codes: ['3201', '3271'] }, survey: survey() }))
      .toEqual(expect.objectContaining({ kind: 'geo', level: 'kabkota', codes: ['3201', '3271'], label: 'Kab. Bogor, Kota Bogor' }));
  });

  test('maksimal 10 kode dipakai', () => {
    const codes = ['11', '12', '13', '14', '15', '16', '17', '18', '19', '21', '31'];
    expect(resolveCoverMap({ map: { mode: 'provinsi', codes }, survey: survey() }).codes).toHaveLength(10);
  });

  test('none', () => {
    expect(resolveCoverMap({ map: { mode: 'none' }, survey: survey() })).toEqual({ kind: 'none', warnings: [] });
  });

  test('custom: gambar sah', () => {
    const r = resolveCoverMap({ map: { mode: 'custom', image: { key: IMG_KEY, mime: 'image/png', w: 800, h: 400, bytes: 1000 } }, survey: survey() });
    expect(r).toEqual({
      kind: 'image', key: IMG_KEY, w: 800, h: 400, warnings: [],
    });
  });

  test('custom: tanpa gambar, kunci survei lain, atau ukuran rusak → none + COVER_IMAGE_MISSING', () => {
    const other = IMG_KEY.replace(SURVEY_ID, 'f1c2a3b4-0000-4000-8000-000000000999');
    for (const image of [null, { key: other, w: 10, h: 10 }, { key: IMG_KEY, w: 0, h: 10 }]) {
      const r = resolveCoverMap({ map: { mode: 'custom', image }, survey: survey() });
      expect(r.kind).toBe('none');
      expect(r.warnings).toEqual([expect.objectContaining({
        code: 'COVER_IMAGE_MISSING', level: 'warning', message: 'Gambar peta sampul tidak ditemukan; sampul dibuat tanpa peta.',
      })]);
    }
  });

  test('reportGeo melempar → none + MAP_FAILED (bukan peta salah)', () => {
    jest.spyOn(reportGeo, 'scopeRings').mockImplementation(() => { throw new Error('data rusak'); });
    const r = resolveCoverMap({ map: { mode: 'provinsi', codes: ['32'] }, survey: survey() });
    expect(r).toEqual({
      kind: 'none',
      warnings: [expect.objectContaining({ code: 'MAP_FAILED', message: 'Peta sampul gagal dibuat; sampul dibuat tanpa peta.', slideKey: 'cover' })],
    });
  });

  test('cakupan tanpa cincin → MAP_FAILED', () => {
    jest.spyOn(reportGeo, 'scopeRings').mockReturnValue([]);
    expect(resolveCoverMap({ map: { mode: 'nasional' }, survey: survey() }).warnings[0].code).toBe('MAP_FAILED');
  });

  test('masukan kosong tidak melempar', () => {
    expect(resolveCoverMap().kind).toBe('geo');
    expect(resolveCoverMap({ map: null, survey: null }).level).toBe('nasional');
  });
});

describe('coverMapPreview & coverMapPayload', () => {
  const prov = resolveCoverMap({ map: { mode: 'provinsi', codes: ['32'] }, survey: survey() });

  test('SVG 630 × 255,6 = kotak sampul × 72, sama dengan reportGeo.svgPath', () => {
    expect(PREVIEW_SIZE).toEqual({ w: 630, h: 255.6 });
    const p = coverMapPreview(prov);
    expect(p.viewBox).toBe('0 0 630 255.6');
    expect(p.path).toBe(reportGeo.svgPath(reportGeo.scopeRings({ level: 'provinsi', codes: ['32'] }), { w: 630, h: 255.6 }));
    expect(p.path).toMatch(/^M[\d.]+ [\d.]+L/);
    expect(coverMapPreview(prov, { w: 100, h: 50 }).viewBox).toBe('0 0 100 50');
  });

  test('image / none → null', () => {
    expect(coverMapPreview({ kind: 'none' })).toBeNull();
    expect(coverMapPreview({ kind: 'image', key: IMG_KEY, w: 1, h: 1 })).toBeNull();
    expect(coverMapPreview(null)).toBeNull();
  });

  test('payload #10 per jenis (tanpa warnings)', () => {
    expect(coverMapPayload(prov)).toEqual({
      kind: 'geo', level: 'provinsi', label: 'Jawa Barat', codes: ['32'], unknown: [], viewBox: '0 0 630 255.6', path: expect.stringMatching(/^M/),
    });
    expect(coverMapPayload({ kind: 'image', key: IMG_KEY, w: 8, h: 4, warnings: [] })).toEqual({ kind: 'image', key: IMG_KEY, w: 8, h: 4 });
    expect(coverMapPayload({ kind: 'none', warnings: [] })).toEqual({ kind: 'none' });
    expect(coverMapPayload(undefined)).toEqual({ kind: 'none' });
  });

  test('CoverMapModel (§3.6)', () => {
    expect(toCoverMapModel(prov)).toEqual({ kind: 'geo', level: 'provinsi', codes: ['32'], label: 'Jawa Barat' });
    expect(toCoverMapModel({ kind: 'image', key: IMG_KEY, w: 8, h: 4 })).toEqual({ kind: 'image', uploadKey: IMG_KEY, w: 8, h: 4 });
    expect(toCoverMapModel({ kind: 'none' })).toBeNull();
  });
});

describe('coverMapOptions (#11)', () => {
  test('provinsi & kab/kota dari indonesia-geo.json, urut kode, dicache', () => {
    const o = coverMapOptions();
    const g = reportGeo.loadGeo();
    expect(o.provinces).toHaveLength(Object.keys(g.provinces).length);
    expect(o.regencies).toHaveLength(Object.keys(g.regencies).length);
    expect(o.provinces.find((p) => p.code === '32')).toEqual({ code: '32', name: 'Jawa Barat' });
    expect(o.regencies.find((r) => r.code === '3201')).toEqual({ code: '3201', name: 'Kab. Bogor', province_code: '32' });
    const codes = o.provinces.map((p) => p.code);
    expect(codes).toEqual([...codes].sort());
    expect(coverMapOptions()).toBe(o);
  });
});

describe('mapCreditPlan', () => {
  const geo = { kind: 'geo', level: 'nasional', codes: [], label: 'Indonesia' };
  const notes = [MAP_CREDIT, ...reportGeo.attribution()].join('\n');

  test.each([
    [geo, true, true, { geo: true, coverCredit: false, methodologyFootnote: true, coverNotes: notes }],
    [geo, true, false, { geo: true, coverCredit: true, methodologyFootnote: false, coverNotes: notes }],
    [geo, false, true, { geo: false, coverCredit: false, methodologyFootnote: false, coverNotes: null }],
    [{ kind: 'image', key: IMG_KEY }, true, true, { geo: false, coverCredit: false, methodologyFootnote: false, coverNotes: null }],
    [{ kind: 'none' }, true, false, { geo: false, coverCredit: false, methodologyFootnote: false, coverNotes: null }],
    [null, true, false, { geo: false, coverCredit: false, methodologyFootnote: false, coverNotes: null }],
  ])('%#', (coverMap, coverInDeck, methodologyInDeck, want) => {
    expect(mapCreditPlan({ coverMap, coverInDeck, methodologyInDeck })).toEqual(want);
  });

  test('teks kredit persis', () => {
    expect(MAP_CREDIT).toBe('Peta: geoBoundaries — © kontributor OpenStreetMap (ODbL); BPS/OCHA (CC BY 3.0 IGO)');
  });
});
