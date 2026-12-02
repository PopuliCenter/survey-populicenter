/**
 * validateDeckSpec — satu kasus gagal per invarian (theme §7 + PLAN §3.7).
 */
const deckFixture = require('../../../fixtures/report/deck.min.json');
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const { slideHash, gridErrors } = require('../../../../src/utils/report/layout/validate');

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Salin deck, ubah lewat fn, lalu hitung ulang hash (kecuali rehash:false). */
function mutate(fn, { rehash = true } = {}) {
  const d = clone(deckFixture);
  fn(d);
  if (rehash) d.slides.forEach((s) => { s.hash = slideHash(s); });
  return validateDeckSpec(d);
}

const slideOf = (d, key) => d.slides.find((s) => s.key === key);
const elOf = (d, key, type) => slideOf(d, key).elements.find((e) => e.type === type);

describe('validateDeckSpec', () => {
  test('fixture WP0 lolos', () => {
    expect(validateDeckSpec(deckFixture)).toEqual([]);
  });

  test('bukan objek / tanpa slides', () => {
    expect(validateDeckSpec(null)).toEqual(['deck must be an object']);
    expect(validateDeckSpec({ version: 2, theme: { masters: {} }, chrome: {}, warnings: [] })).toContain('deck.slides must be an array');
  });

  test('versi, masters, chrome, warnings wajib', () => {
    const errs = mutate((d) => { d.version = 1; delete d.theme.masters; delete d.chrome; d.warnings = null; });
    expect(errs).toEqual(expect.arrayContaining(['deck.version must be 2', 'deck.theme.masters required', 'deck.chrome required', 'deck.warnings must be an array']));
  });

  test('kunci slide unik dan sah', () => {
    expect(mutate((d) => { d.slides[2].key = d.slides[1].key; }).join()).toMatch(/duplicated/);
    expect(mutate((d) => { d.slides[0].key = 'sampul'; }).join()).toMatch(/key "sampul" invalid/);
  });

  test('master harus salah satu dari 7', () => {
    expect(mutate((d) => { d.slides[3].master = 'PC_CONTENT_2'; }).join()).toMatch(/master "PC_CONTENT_2" unknown/);
  });

  test('nomor berurutan 1-based', () => {
    expect(mutate((d) => { d.slides[1].number = 5; }).join()).toMatch(/number must be 2/);
  });

  test('hash = sha1(slide tanpa hash) 12 heks', () => {
    expect(mutate((d) => { d.slides[0].title = 'DIUBAH'; }, { rehash: false }).join()).toMatch(/hash does not match/);
    expect(mutate((d) => { d.slides[0].hash = 'XYZ'; }, { rehash: false }).join()).toMatch(/hash must be 12 hex/);
  });

  test('slide tersembunyi tidak didukung (ditunda)', () => {
    expect(mutate((d) => { d.slides[4].hidden = true; }).join()).toMatch(/hidden is not supported/);
  });

  test('kotak harus hingga dan di dalam [−0,2; 10,85] × [−0,2; 7,7]', () => {
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').box.x = 10.5; }).join()).toMatch(/outside slide bounds/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').box.w = NaN; }).join()).toMatch(/finite/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').box.h = -1; }).join()).toMatch(/w\/h must be >= 0/);
  });

  test('panjang nilai seri = jumlah kategori (juga displayValues)', () => {
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').chart.series[0].values.pop(); }).join()).toMatch(/values length must equal categories/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').chart.series[0].displayValues.pop(); }).join()).toMatch(/displayValues length/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').chart.series[0].values[0] = 'x'; }).join()).toMatch(/numbers or null/);
  });

  test('warna seri 6-heks; jenis grafik dikenal; nama pc-chart:', () => {
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').chart.series[0].color = '#FF9300'; }).join()).toMatch(/color must be 6-hex/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').chart.kind = 'pie'; }).join()).toMatch(/chart.kind "pie" invalid/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').name = 'grafik'; }).join()).toMatch(/pc-chart:/);
  });

  test('plotLayout pecahan [0,1] dan di dalam bingkai', () => {
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'chart').chart.plotLayout.w = 1.5; }).join()).toMatch(/plotLayout/);
    expect(mutate((d) => { const p = elOf(d, 'q:q-puas', 'chart').chart.plotLayout; p.x = 0.6; p.w = 0.6; }).join()).toMatch(/exceeds the frame/);
  });

  test('pointPositions = [seri][kategori] dan lastPoint.dy per seri', () => {
    expect(mutate((d) => { elOf(d, 'q:q-arah', 'chart').chart.dataLabels.pointPositions[0].pop(); }).join()).toMatch(/pointPositions/);
    expect(mutate((d) => { elOf(d, 'q:q-arah', 'chart').chart.dataLabels.pointPositions[0][0] = 'atas'; }).join()).toMatch(/pointPositions/);
    expect(mutate((d) => { elOf(d, 'q:q-arah', 'chart').chart.dataLabels.lastPoint.dy.pop(); }).join()).toMatch(/lastPoint.dy/);
  });

  test('tabel: jumlah colW = box.w, jumlah rowH = box.h, rowH per baris', () => {
    expect(mutate((d) => { elOf(d, 'xt:q-puas:bd_gender', 'table').table.colW[0] += 0.2; }).join()).toMatch(/sum\(colW\)/);
    expect(mutate((d) => { elOf(d, 'xt:q-puas:bd_gender', 'table').table.rowH[0] += 0.2; }).join()).toMatch(/sum\(rowH\)/);
    expect(mutate((d) => { const t = elOf(d, 'xt:q-puas:bd_gender', 'table'); t.table.rowH.pop(); }).join()).toMatch(/rowH length/);
  });

  test('tabel: lebar grid & span (null hanya untuk sel tertutup)', () => {
    expect(mutate((d) => { elOf(d, 'xt:q-puas:bd_gender', 'table').table.rows[1].pop(); }).join()).toMatch(/expected \d+/);
    expect(mutate((d) => { elOf(d, 'xt:q-puas:bd_gender', 'table').table.rows[2][3] = null; }).join()).toMatch(/null but not covered/);
    expect(mutate((d) => {
      const t = elOf(d, 'q:q-rating', 'table');
      const r = t.table.rows.findIndex((row) => row.includes(null));
      const k = t.table.rows[r].indexOf(null);
      t.table.rows[r][k] = { text: 'x', paras: null, fill: 'F2F2F2' };
    }).join()).toMatch(/covered by a span but not null/);
    expect(gridErrors([[{ text: 'a', colspan: 3 }, null]], 2, 't').join()).toMatch(/colspan exceeds/);
    expect(gridErrors([[{ text: 'a', rowspan: 2 }]], 1, 't').join()).toMatch(/rowspan exceeds/);
    expect(gridErrors([[{ paras: null }]], 1, 't').join()).toMatch(/needs text or paras/);
  });

  test('placeholder harus ada di master slide', () => {
    expect(mutate((d) => { slideOf(d, 'section:g_layanan').elements[0].ph = 'narrative'; }).join()).toMatch(/placeholder "narrative" not in master/);
  });

  test('elemen peta: level sah, path SVG tidak kosong, viewBox, isian 6-heks', () => {
    expect(mutate((d) => { elOf(d, 'cover', 'map').scope.level = 'kecamatan'; }).join()).toMatch(/map.scope.level invalid/);
    expect(mutate((d) => { elOf(d, 'cover', 'map').svg.path = ''; }).join()).toMatch(/svg.path must be a non-empty string/);
    expect(mutate((d) => { elOf(d, 'cover', 'map').svg.viewBox = 'auto'; }).join()).toMatch(/viewBox invalid/);
    expect(mutate((d) => { elOf(d, 'cover', 'map').fill = 'oranye'; }).join()).toMatch(/fill must be 6-hex/);
  });

  test('gambar: aset dikenal; upload wajib uploadKey', () => {
    const img = (over) => ({ type: 'image', name: 'Peta Sampul', asset: 'upload', box: { x: 1, y: 1.3, w: 3.55, h: 3.55 }, transparency: 0, sizing: 'contain', ...over });
    expect(mutate((d) => { slideOf(d, 'cover').elements.push(img({})); }).join()).toMatch(/upload image needs uploadKey/);
    expect(mutate((d) => { slideOf(d, 'cover').elements.push(img({ asset: 'coverArt' })); }).join()).toMatch(/asset "coverArt" unknown/);
    expect(mutate((d) => { slideOf(d, 'cover').elements.push(img({ uploadKey: 'uploads/report-covers/x/y.png' })); })).toEqual([]);
  });

  test('jenis elemen, bentuk, dan bayangan harus dikenal; paras berupa runs', () => {
    expect(mutate((d) => { slideOf(d, 'closing').elements.push({ type: 'video', box: { x: 0, y: 0, w: 1, h: 1 } }); }).join()).toMatch(/element type "video" unknown/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'shape').shape = 'star'; }).join()).toMatch(/shape "star" unknown/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'shape').shadow = 'glow'; }).join()).toMatch(/shadow "glow" unknown/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'text').paras[0].runs[0].text = 5; }).join()).toMatch(/text must be a string/);
    expect(mutate((d) => { elOf(d, 'q:q-puas', 'text').style = null; }).join()).toMatch(/text style required/);
  });
});
