/**
 * Tata letak slide metodologi 4 kolom (theme §12.10 + PLAN §3.5). Data sintetis.
 */
const online = require('../../../fixtures/report/model-online.json');
const tatapmuka = require('../../../fixtures/report/model-tatapmuka.json');
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const { planBlock, stackColumn, scaleWidths, COLUMNS } = require('../../../../src/utils/report/layout/methodology');
const { MAP_CREDIT } = require('../../../../src/utils/report/contracts');
const {
  lay, slideText, byType, ph, named, codes,
} = require('./_helpers');

const clone = (x) => JSON.parse(JSON.stringify(x));
const methodologyOf = (model) => clone(model.slides.find((s) => s.kind === 'methodology'));
const WEIGHTING_RE = /IPW|raking|DEFF|design effect|effective n/i;

function methodSlide(columns, over = {}) {
  return {
    key: 'methodology',
    kind: 'methodology',
    source: { kind: 'fixed', block: 'methodology' },
    notes: null,
    title: 'METODE SURVEI',
    columns,
    footnotes: [],
    ...over,
  };
}

const para = (text, priority = 2, heading = 'CATATAN') => ({ id: `p_${heading}`, type: 'paragraph', priority, heading, text, size: 7.5 });

describe('kerangka slide', () => {
  const { slides, deck } = lay(methodologyOf(online));
  const s = slides[0];

  test('PC_TITLE_ONLY, lolos validasi, judul dipindah ke (0,389; 0,36) ukuran 26', () => {
    expect(s.master).toBe('PC_TITLE_ONLY');
    expect(validateDeckSpec(deck)).toEqual([]);
    const t = ph(s, 'title');
    expect(t.box).toEqual({ x: 0.389, y: 0.36, w: 9.54, h: 0.64 });
    expect(t.paras[0].runs[0]).toMatchObject({ text: 'METODE SURVEI', size: 26 });
  });

  test('tiga garis kolom F79646 2 pt (x 2,56 / 5,16 / 7,40, y 1,0, tinggi 5,85)', () => {
    const rules = byType(s, 'shape').filter((e) => e.shape === 'line');
    expect(rules.map((r) => r.box.x)).toEqual([2.56, 5.16, 7.4]);
    rules.forEach((r) => {
      expect(r.box).toMatchObject({ y: 1, w: 0, h: 5.85 });
      expect(r.line).toEqual({ color: 'F79646', width: 2 });
      expect(r.shadow).toBe('soft');
    });
  });

  test('semua elemen kolom berada di grid (y 1,0 … 6,85) dan di kolomnya', () => {
    const els = s.elements.filter((e) => e.type === 'text' || e.type === 'table').filter((e) => e.name !== 'Catatan Kaki');
    for (const e of els) {
      expect(e.box.y).toBeGreaterThanOrEqual(1 - 1e-9);
      expect(e.box.y + e.box.h).toBeLessThanOrEqual(6.85 + 0.02);
      const col = COLUMNS.find((c) => e.box.x >= c.x - 1e-6 && e.box.x < c.x + c.w);
      expect(col).toBeDefined();
      expect(e.box.x + e.box.w).toBeLessThanOrEqual(col.x + col.w + 0.005);
    }
  });

  test('fakta: Calibri 10 tebal, warna per baris, spasi 6 pt', () => {
    const f = named(s, 'Fakta Kunci');
    expect(f.paras.map((p) => p.runs[0].text)).toEqual(['Data masuk 1.230 responden', 'Periode Pengambilan Data', '16-19 November 2026']);
    expect(f.paras.map((p) => p.runs[0].color)).toEqual(['0070C0', '0070C0', '000000']);
    f.paras.forEach((p) => expect(p).toMatchObject({ spaceAfter: 6 }));
    expect(f.paras[0].runs[0]).toMatchObject({ bold: true, size: 10 });
  });

  test('markup **tebal** / *miring* jadi run terpisah; daftar bernomor & panah', () => {
    const numbered = named(s, 'Daftar Bernomor');
    expect(numbered.paras.every((p) => p.bullet === 'number')).toBe(true);
    const runs = numbered.paras.flatMap((p) => p.runs);
    expect(runs.find((r) => r.text === 'non-probability sampling')).toMatchObject({ bold: true });
    expect(runs.find((r) => r.text === 'online survey')).toMatchObject({ italic: true });
    expect(slideText(s)).not.toMatch(/\*\*/);
    const bullets = named(s, 'Data Dan Sampel');
    expect(bullets.paras[0].runs[0]).toMatchObject({ text: 'DATA DAN SAMPEL', bold: true });
    expect(bullets.paras.slice(1).every((p) => p.bullet === 'arrow')).toBe(true);
  });

  test('catatan kaki kredit peta: (0,25; 6,86; 4,2 × 0,17), 6 pt A6A6A6', () => {
    const fn = named(s, 'Catatan Kaki');
    expect(fn.box).toEqual({ x: 0.25, y: 6.86, w: 4.2, h: 0.17 });
    expect(fn.paras[0].runs[0]).toMatchObject({ text: MAP_CREDIT, size: 6, color: 'A6A6A6' });
  });
});

describe('tabel metodologi', () => {
  const s = lay(methodologyOf(online)).slides[0];
  const tables = byType(s, 'table');

  test('gaya "method": kepala hitam, teks pertama putih, lainnya kuning; pita FFFFFF/F2F2F2', () => {
    const t = tables.find((e) => e.table.rows[0][0].text === 'Jenis Kelamin');
    const [head, r1, r2] = t.table.rows;
    expect(head.map((c) => c.fill)).toEqual(['000000', '000000', '000000']);
    expect(head.map((c) => c.color)).toEqual(['FFFFFF', 'FFFF00', 'FFFF00']);
    expect(r1.map((c) => c.fill)).toEqual(['FFFFFF', 'FFFFFF', 'FFFFFF']);
    expect(r2.map((c) => c.fill)).toEqual(['F2F2F2', 'F2F2F2', 'F2F2F2']);
    expect(r1[0].align).toBe('left');
    expect(r1[1].align).toBe('center');
  });

  test('gaya "grey" (riwayat gelombang): kepala BFBFBF, isi F2F2F2, garis putih 0,75', () => {
    const t = tables.find((e) => e.table.rows[0][0].text === 'Survei');
    expect(t.table.rows[0].every((c) => c.fill === 'BFBFBF')).toBe(true);
    expect(t.table.rows[1].every((c) => c.fill === 'F2F2F2')).toBe(true);
    expect(t.table.border).toEqual({ color: 'FFFFFF', width: 0.75 });
  });

  test('provinsi ≥ 20 baris → dua tabel berdampingan, urutan alfabet terbagi dua', () => {
    const prov = tables.filter((e) => e.table.rows[0][0].text === 'Provinsi');
    expect(prov).toHaveLength(2);
    expect(prov[1].box.x).toBeGreaterThan(prov[0].box.x + prov[0].box.w - 1e-6);
    expect(prov[0].box.y).toBe(prov[1].box.y);
    const n = prov[0].table.rows.length - 1 + prov[1].table.rows.length - 1;
    expect(n).toBe(37);
  });

  test('provinsi ≤ 19 baris → satu tabel selebar kolom', () => {
    const tm = lay(methodologyOf(tatapmuka)).slides[0];
    const prov = byType(tm, 'table').filter((e) => e.table.rows[0][0].text === 'Provinsi');
    expect(prov).toHaveLength(1);
    expect(prov[0].box.w).toBeCloseTo(COLUMNS[3].w, 2);
  });

  test('jumlah colW = lebar kotak; isi terpanjang tidak dipersempit di bawah kebutuhannya', () => {
    for (const t of tables) expect(t.table.colW.reduce((a, b) => a + b, 0)).toBeCloseTo(t.box.w, 2);
    const w = scaleWidths([{ w: 1 }, { w: 1 }], 2.0, true, { header: ['A', 'B'], rows: [['Kalimantan Selatan', '1']], size: 7 });
    expect(w[0]).toBeGreaterThan(w[1]);
    expect(w[0] + w[1]).toBeCloseTo(2.0, 3);
  });
});

describe('tanpa pembobotan statistik', () => {
  test('daring tanpa catatan pembobotan → tidak ada "PEMBOBOTAN" di teks slide', () => {
    const m = methodologyOf(online);
    m.columns = m.columns.map((col) => col.filter((b) => !/PEMBOBOTAN/.test(b.heading || '')));
    const s = lay(m).slides[0];
    expect(slideText(s)).not.toMatch(/PEMBOBOTAN/);
    expect(slideText(s)).not.toMatch(WEIGHTING_RE);
  });

  test('dengan catatan → blok "CATATAN PEMBOBOTAN" tampil', () => {
    const s = lay(methodologyOf(online)).slides[0];
    expect(slideText(s)).toMatch(/CATATAN PEMBOBOTAN/);
    expect(slideText(s)).not.toMatch(WEIGHTING_RE);
  });

  test('tatap muka memuat "Margin of error ±2,8%" (PLAN C9) dan tingkat kepercayaan 95%', () => {
    const s = lay(methodologyOf(tatapmuka)).slides[0];
    const text = slideText(s);
    expect(text).toContain('Margin of error ±2,8%');
    expect(text).toContain('95%');
    expect(text).not.toContain('±2,83%');
    const items = named(s, 'Daftar Bernomor').paras.map((p) => p.runs);
    expect(items[0][0]).toMatchObject({ text: 'Populasi: ', bold: true });
    expect(items[0][1].bold).toBeUndefined();
  });
});

describe('luapan kolom', () => {
  const longText = 'Kalimat contoh yang cukup panjang untuk mengisi kolom metodologi sampai penuh. '.repeat(6);

  test('sedikit penuh → teks dikecilkan, semua blok tetap ada, tanpa peringatan', () => {
    const blocks = [para(longText, 1, 'SATU'), para(longText, 2, 'DUA'), para(longText, 3, 'TIGA')];
    const res = stackColumn(blocks, COLUMNS[1], 'methodology');
    expect(res.dropped).toEqual([]);
    const { warnings } = lay(methodSlide([[], blocks, [], []]));
    expect(codes(warnings)).not.toContain('METHOD_OVERFLOW');
  });

  test('terlalu penuh → prioritas 3 dibuang lebih dulu, lalu 2; METHOD_OVERFLOW menyebut bagiannya', () => {
    const blocks = [
      para(longText.repeat(2), 1, 'UTAMA'),
      para(longText.repeat(2), 2, 'PENTING'),
      para(longText.repeat(2), 3, 'TAMBAHAN'),
      para(longText.repeat(2), 2, 'KEDUA'),
    ];
    const res = stackColumn(blocks, COLUMNS[1], 'methodology');
    expect(res.dropped[0]).toBe('TAMBAHAN');
    expect(res.kept.map((b) => b.heading)).toContain('UTAMA');
    expect(res.delta).toBeGreaterThan(0);
    const { slides, warnings } = lay(methodSlide([[], blocks, [], []]));
    const w = warnings.find((x) => x.code === 'METHOD_OVERFLOW');
    expect(w.message).toContain('TAMBAHAN');
    expect(w.slideKey).toBe('methodology');
    expect(slideText(slides[0])).not.toContain('TAMBAHAN');
    expect(slideText(slides[0])).toContain('UTAMA');
  });

  test('ukuran huruf tidak pernah di bawah 6 pt', () => {
    const blocks = [para(longText.repeat(6), 1, 'UTAMA')];
    const s = lay(methodSlide([blocks, [], [], []])).slides[0];
    const sizes = s.elements.filter((e) => e.type === 'text').flatMap((e) => e.paras.flatMap((p) => p.runs.map((r) => r.size)));
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(6);
  });

  test('blok kosong / tak dikenal tidak menghasilkan elemen', () => {
    expect(planBlock({ type: 'bullets', items: [' '], priority: 1 }, COLUMNS[0], { delta: 0, rowHCap: null }, 'methodology').empty).toBe(true);
    expect(planBlock({ type: 'chart', priority: 1 }, COLUMNS[0], { delta: 0, rowHCap: null }, 'methodology').empty).toBe(true);
    const s = lay(methodSlide([[{ type: 'spacer', h: 0.2, priority: 1 }], [], [], []])).slides[0];
    expect(byType(s, 'text')).toHaveLength(0);
  });

  test('judul kosong → "METODE SURVEI"; catatan kaki digabung " · "', () => {
    const s = lay(methodSlide([[], [], [], []], { title: '', footnotes: ['Catatan A', 'Catatan B'] })).slides[0];
    expect(ph(s, 'title').paras[0].runs[0].text).toBe('METODE SURVEI');
    expect(named(s, 'Catatan Kaki').paras[0].runs[0].text).toBe('Catatan A · Catatan B');
  });
});
