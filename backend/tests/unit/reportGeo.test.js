/**
 * Unit Tests — peta siluet sampul laporan (utils/reportGeo).
 *
 *   - data geo mencakup SEMUA kab/kota di data wilayah aplikasi
 *   - pemilihan cakupan: override editor → kab/kota → provinsi → nasional
 *   - pencarian kode dari nama (berbagai ejaan)
 *   - bentuk custGeom pptxgenjs: titik di dalam kotak, moveTo/close per cincin
 *   - lubang tetap lubang (orientasi cincin berlawanan dengan cincin luar)
 */

const fs = require('fs');
const path = require('path');
const geo = require('../../src/utils/reportGeo');

const signedArea = (ring) => {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  }
  return a / 2;
};

describe('data geo', () => {
  const wilayahPath = path.join(__dirname, '..', '..', '..', 'frontend', 'public', 'wilayahIndonesia.json');

  (fs.existsSync(wilayahPath) ? test : test.skip)('setiap kab/kota di data wilayah aplikasi punya peta', () => {
    const wilayah = JSON.parse(fs.readFileSync(wilayahPath, 'utf8'));
    const data = geo.loadGeo();
    const missing = [];
    for (const list of Object.values(wilayah.regenciesByProvince)) {
      for (const r of list) if (!data.regencies[r.id]) missing.push(`${r.id} ${r.name}`);
    }
    expect(missing).toEqual([]);
    for (const p of wilayah.provinces) expect(data.provinces[p.id]).toBe(p.name);
  });

  test('mencantumkan atribusi sumber & lisensi', () => {
    const text = geo.attribution().join(' ');
    expect(text).toMatch(/geoBoundaries/);
    expect(text).toMatch(/ODbL/);
    expect(text).toMatch(/CC BY 3\.0 IGO/);
  });

  test('cincin nasional berada di sekitar Indonesia', () => {
    const [minX, minY, maxX, maxY] = geo.ringsBbox(geo.nationalRings());
    expect(minX).toBeGreaterThan(94);
    expect(maxX).toBeLessThan(142);
    expect(minY).toBeGreaterThan(-12);
    expect(maxY).toBeLessThan(7);
  });
});

describe('findProvinceCode / findRegencyCode', () => {
  test.each([
    ['32', '32'],
    ['JAWA BARAT', '32'],
    ['Jawa Barat', '32'],
    ['Provinsi Jawa Barat', '32'],
    ['DI Yogyakarta', '34'],
    ['DKI JAKARTA', '31'],
    ['Papua Tengah', '94'],
    ['ATLANTIS', null],
    ['', null],
  ])('provinsi %p → %p', (input, expected) => {
    expect(geo.findProvinceCode(input)).toBe(expected);
  });

  test.each([
    ['3201', undefined, '3201'],
    ['KAB. BOGOR', undefined, '3201'],
    ['Kabupaten Bogor', undefined, '3201'],
    ['KOTA BOGOR', undefined, '3271'],
    ['Kota Mojokerto', undefined, '3576'],
    // Tanpa "Kab."/"Kota": ambigu di seluruh Indonesia (Kab. & Kota Bogor) → null.
    ['Bogor', undefined, null],
    ['Garut', undefined, '3205'],
    ['KOTA ADM. JAKARTA SELATAN', undefined, '3174'],
    ['TIDAK ADA', undefined, null],
  ])('kab/kota %p (provinsi %p) → %p', (input, prov, expected) => {
    expect(geo.findRegencyCode(input, prov)).toBe(expected);
  });
});

describe('resolveMapScope', () => {
  test('survei nasional → peta nasional walau ada target provinsi', () => {
    const scope = geo.resolveMapScope({ surveyType: 'nasional', provinces: ['JAWA BARAT'] });
    expect(scope).toMatchObject({ level: 'nasional', codes: [], label: 'Indonesia' });
  });

  test('tanpa info apa pun → nasional', () => {
    expect(geo.resolveMapScope().level).toBe('nasional');
  });

  test('survei daerah satu provinsi → peta provinsi', () => {
    const scope = geo.resolveMapScope({ surveyType: 'daerah', provinces: ['JAWA BARAT'] });
    expect(scope).toMatchObject({ level: 'provinsi', codes: ['32'], label: 'Jawa Barat' });
  });

  test('beberapa provinsi digabung, duplikat dibuang', () => {
    const scope = geo.resolveMapScope({ surveyType: 'daerah', provinces: ['BALI', '51', 'Nusa Tenggara Barat'] });
    expect(scope.level).toBe('provinsi');
    expect(scope.codes).toEqual(['51', '52']);
  });

  test('kab/kota menang atas provinsi; nama tak dikenal dilaporkan', () => {
    const scope = geo.resolveMapScope({
      surveyType: 'daerah', provinces: ['JAWA BARAT', 'NEGERI ANTAH'], regencies: ['KAB. BOGOR'],
    });
    expect(scope).toMatchObject({ level: 'kabkota', codes: ['3201'], label: 'Kab. Bogor' });
    expect(scope.unknown).toEqual(['NEGERI ANTAH']);
  });

  test('nama kab/kota tanpa jenis dicari di dalam satu-satunya provinsi target', () => {
    const scope = geo.resolveMapScope({ surveyType: 'daerah', provinces: ['JAWA TIMUR'], regencies: ['Mojokerto'] });
    // Di Jawa Timur ada Kab. & Kota Mojokerto → ambigu → turun ke peta provinsi.
    expect(scope.level).toBe('provinsi');
    expect(scope.unknown).toEqual(['Mojokerto']);
  });

  test('override editor menang atas data survei', () => {
    const scope = geo.resolveMapScope({
      surveyType: 'daerah', provinces: ['JAWA BARAT'], override: { level: 'nasional' },
    });
    expect(scope.level).toBe('nasional');
    const reg = geo.resolveMapScope({
      surveyType: 'nasional', override: { level: 'kabkota', codes: ['KOTA BOGOR'] },
    });
    expect(reg).toMatchObject({ level: 'kabkota', codes: ['3271'] });
  });

  test('override dengan kode tak dikenal diabaikan (jatuh ke aturan biasa)', () => {
    const scope = geo.resolveMapScope({
      surveyType: 'daerah', provinces: ['BALI'], override: { level: 'provinsi', codes: ['XX'] },
    });
    expect(scope).toMatchObject({ level: 'provinsi', codes: ['51'] });
  });
});

describe('geometri', () => {
  test('siluet DKI tanpa Kepulauan Seribu (daratan tak mengecil)', () => {
    const dki = geo.scopeRings({ level: 'provinsi', codes: ['31'] });
    const [, minY, , maxY] = geo.ringsBbox(dki);
    // Daratan Jakarta ±-6.37..-6.08; Kepulauan Seribu sampai ±-5.2.
    expect(maxY).toBeLessThan(-5.9);
    expect(minY).toBeGreaterThan(-6.5);
    const seribu = geo.scopeRings({ level: 'kabkota', codes: ['3101'] });
    expect(seribu.length).toBeGreaterThan(0);
  });

  test('Kab. Bogor berlubang (Kota Bogor) dengan orientasi berlawanan', () => {
    const rings = geo.regencyRings('3201');
    const areas = rings.map(signedArea);
    expect(areas.some((a) => a > 0)).toBe(true); // cincin luar (CCW)
    expect(areas.some((a) => a < 0)).toBe(true); // lubang (CW)
  });

  test('provinsi = gabungan kab/kota-nya', () => {
    const jabar = geo.provinceRings('32');
    const bogor = geo.regencyRings('3201');
    expect(jabar.length).toBeGreaterThan(bogor.length);
    const [a0, a1, a2, a3] = geo.ringsBbox(jabar);
    const [b0, b1, b2, b3] = geo.ringsBbox(bogor);
    expect(b0).toBeGreaterThanOrEqual(a0);
    expect(b1).toBeGreaterThanOrEqual(a1);
    expect(b2).toBeLessThanOrEqual(a2);
    expect(b3).toBeLessThanOrEqual(a3);
  });

  test('pptxShape: pas di kotak, rasio terjaga, moveTo/close per cincin', () => {
    const box = { x: 1, y: 1.3, w: 8.75, h: 3.55 };
    const rings = geo.scopeRings({ level: 'nasional' });
    const shape = geo.pptxShape(rings, box);
    expect(shape.x).toBeGreaterThanOrEqual(box.x - 1e-6);
    expect(shape.y).toBeGreaterThanOrEqual(box.y - 1e-6);
    expect(shape.x + shape.w).toBeLessThanOrEqual(box.x + box.w + 1e-3);
    expect(shape.y + shape.h).toBeLessThanOrEqual(box.y + box.h + 1e-3);
    // Salah satu sisi pas dengan kotak (skala maksimal).
    expect(Math.abs(shape.w - box.w) < 1e-3 || Math.abs(shape.h - box.h) < 1e-3).toBe(true);

    const moves = shape.points.filter((p) => p.moveTo).length;
    const closes = shape.points.filter((p) => p.close).length;
    expect(moves).toBe(closes);
    expect(moves).toBeGreaterThan(10);
    expect(shape.points[0].moveTo).toBe(true);
    const pts = shape.points.filter((p) => !p.close);
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    expect(Math.min(...xs)).toBeGreaterThanOrEqual(-1e-3);
    expect(Math.min(...ys)).toBeGreaterThanOrEqual(-1e-3);
    expect(Math.max(...xs)).toBeLessThanOrEqual(shape.w + 1e-3);
    expect(Math.max(...ys)).toBeLessThanOrEqual(shape.h + 1e-3);
  });

  test('pptxShape dengan bbox bersama: lapisan sorotan sejajar dengan konteks', () => {
    const box = { x: 0, y: 0, w: 4, h: 4 };
    const context = geo.provinceRings('32');
    const bbox = geo.ringsBbox(context);
    const ctx = geo.pptxShape(context, box, bbox);
    const hi = geo.pptxShape(geo.regencyRings('3201'), box, bbox);
    // Dengan bbox yang sama, posisi titik sorotan memakai skala & asal yang sama.
    const pr = geo.project(geo.regencyRings('3201'), box, bbox);
    expect(hi.x).toBeCloseTo(ctx.x, 6);
    expect(pr.scale).toBeCloseTo(geo.project(context, box, bbox).scale, 6);
  });

  test('svgPath menghasilkan path tertutup', () => {
    const d = geo.svgPath(geo.regencyRings('3576'), { w: 400, h: 300 });
    expect(d.startsWith('M')).toBe(true);
    expect(d.endsWith('Z')).toBe(true);
    expect(d).not.toMatch(/NaN|Infinity/);
  });
});
