/**
 * Tabel silang (theme §12.7): lebar kolom, isian templat, tinggi baris,
 * pemecahan dengan kepala & BASELINE diulang, terlalu lebar.
 */
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const {
  packRows, rowHeights, columnWidths,
} = require('../../../../src/utils/report/layout/crosstab');
const {
  lay, ph, byType, narrative, codes,
} = require('./_helpers');

const COLS = ['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Tidak tahu', 'TOTAL'];

function xt(over = {}) {
  return {
    key: 'xt:q-1:bd_gender',
    kind: 'crosstab',
    source: { kind: 'crosstab', question_id: 'q-1', breakdown_id: 'bd_gender' },
    notes: null,
    narrative: narrative('xt:q-1:bd_gender'),
    title: 'KATEGORI JENIS KELAMIN: INDIKATIF',
    columns: COLS,
    baseline: { label: 'BASELINE', values: [5.8, 27.8, 46, 14.5, 5.9, 100] },
    rows: [
      { label: 'Laki-laki', sublabel: null, values: [5.8, 29.3, 43.4, 16.7, 4.8, 100], lowN: false },
      { label: 'Perempuan', sublabel: null, values: [5.7, 25.8, 49.8, 11.3, 7.4, 100], lowN: false },
    ],
    footnote: null,
    ...over,
  };
}

describe('tabel silang dasar', () => {
  const { slides, deck } = lay(xt());
  const s = slides[0];
  const t = byType(s, 'table')[0];

  test('PC_TABLE; lolos validasi; jumlah colW = lebar kotak', () => {
    expect(s.master).toBe('PC_TABLE');
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(t.table.colW.reduce((a, b) => a + b, 0)).toBeCloseTo(t.box.w, 2);
    expect(t.box.x).toBe(0.928);
    expect(t.box.y).toBe(1.55);
    expect(t.name).toBe('pc-table:xt:q-1:bd_gender:0');
  });

  test('isian: kepala BFBFBF (kapital), BASELINE FF9900, label BFBFBF, sel F2F2F2 010205', () => {
    const [head, base, row] = t.table.rows;
    expect(head[0]).toMatchObject({ text: '', fill: 'BFBFBF' });
    expect(head.slice(1).map((c) => c.text)).toEqual(['SANGAT PUAS', 'PUAS', 'TIDAK PUAS', 'SANGAT TIDAK PUAS', 'TIDAK TAHU', 'TOTAL']);
    expect(head[1]).toMatchObject({ fill: 'BFBFBF', bold: true, size: 10 });
    expect(base.map((c) => c.text)).toEqual(['BASELINE', '5,8%', '27,8%', '46,0%', '14,5%', '5,9%', '100,0%']);
    expect(base.every((c) => c.fill === 'FF9900' && c.bold)).toBe(true);
    expect(row[0]).toMatchObject({ text: 'LAKI-LAKI', fill: 'BFBFBF', bold: true });
    expect(row[2]).toMatchObject({ text: '29,3%', fill: 'F2F2F2', color: '010205', size: 9, bold: false });
    expect(t.table.border).toEqual({ color: 'FFFFFF', width: 1 });
    expect(t.table.rowH[1]).toBe(0.45);
  });

  test('narasi di bawah tabel, selebar tabel', () => {
    const n = ph(s, 'narrative');
    expect(n.box.x).toBe(0.928);
    expect(n.box.y).toBeCloseTo(t.box.y + t.box.h + 0.15, 3);
    expect(n.box.w).toBeCloseTo(t.box.w, 3);
  });

  test('null → "–"; sublabel jadi paragraf kedua 7 pt reguler', () => {
    const s2 = lay(xt({ rows: [{ label: 'Sumatera', sublabel: '(Aceh, Riau)', values: [null, 1, 2, 3, 4, 100], lowN: false }] })).slides[0];
    const row = byType(s2, 'table')[0].table.rows[2];
    expect(row[1].text).toBe('–');
    expect(row[0].text).toBeNull();
    expect(row[0].paras.map((p) => p.runs[0])).toEqual([{ text: 'SUMATERA', size: 10, bold: true }, { text: '(Aceh, Riau)', size: 7, bold: false }]);
  });

  test('catatan kaki di bawah tabel (bagian terakhir)', () => {
    const s3 = lay(xt({ footnote: '* n < 30.' })).slides[0];
    expect(s3.elements.find((e) => e.name === 'Catatan Tabel').paras[0].runs[0].text).toBe('* n < 30.');
  });
});

describe('tinggi baris & pemecahan', () => {
  test('4 wilayah dengan sublabel panjang muat satu slide (kolom label dilebarkan)', () => {
    const sub = '(Aceh, Sumatera Utara, Sumatera Barat, Riau, Jambi, Sumatera Selatan, Bengkulu, Lampung, Kepulauan Bangka Belitung, Kepulauan Riau)';
    const rows = ['Sumatera', 'Jawa', 'Bali dan Nusa Tenggara', 'Indonesia Timur'].map((label) => ({ label, sublabel: sub, values: [1, 2, 3, 4, 5, 100], lowN: false }));
    const { slides, warnings } = lay(xt({ rows }));
    expect(slides).toHaveLength(1);
    expect(codes(warnings)).not.toContain('CROSSTAB_SPLIT');
    const t = byType(slides[0], 'table')[0];
    expect(t.table.colW[0]).toBeGreaterThan(2.4);
    expect(t.box.w).toBeCloseTo(8.977, 2);
    expect(t.box.y + t.box.h).toBeLessThanOrEqual(5.45 + 0.01);
  });

  test('25 baris → beberapa slide xt:…:p2, kepala & BASELINE diulang, narasi hanya bagian 1', () => {
    const rows = Array.from({ length: 25 }, (_, i) => ({ label: `Kategori contoh ${i + 1}`, sublabel: null, values: [1, 2, 3, 4, 5, 100], lowN: false }));
    const { slides, warnings, deck } = lay(xt({ rows }));
    expect(slides.length).toBeGreaterThan(1);
    expect(slides[1].key).toBe('xt:q-1:bd_gender:p2');
    expect(slides[1].title).toBe('KATEGORI JENIS KELAMIN: INDIKATIF (LANJUTAN)');
    for (const s of slides) {
      const t = byType(s, 'table')[0];
      expect(t.table.rows[0][1].text).toBe('SANGAT PUAS');
      expect(t.table.rows[1][0].text).toBe('BASELINE');
      expect(t.box.y + t.box.h).toBeLessThanOrEqual(5.45 + 0.01);
    }
    expect(slides.reduce((n, s) => n + byType(s, 'table')[0].table.rows.length - 2, 0)).toBe(25);
    expect(ph(slides[1], 'narrative')).toBeUndefined();
    expect(warnings.find((w) => w.code === 'CROSSTAB_SPLIT').context.k).toBe(slides.length);
    expect(validateDeckSpec(deck)).toEqual([]);
  });

  test('> 13 kolom → CROSSTAB_TOO_WIDE, huruf 7, kolom nilai ≥ 0,5 in', () => {
    const cols = Array.from({ length: 14 }, (_, i) => `Jawaban ${i + 1}`);
    const vals = cols.map(() => 7.1);
    const { slides, warnings } = lay(xt({ columns: cols, baseline: { label: 'BASELINE', values: vals }, rows: [{ label: 'Kabupaten contoh dengan nama sangat panjang sekali', sublabel: null, values: vals, lowN: false }] }));
    expect(codes(warnings)).toContain('CROSSTAB_TOO_WIDE');
    const t = byType(slides[0], 'table')[0];
    expect(t.table.rows[0][1].size).toBe(7);
    expect(Math.min(...t.table.colW.slice(1))).toBeGreaterThanOrEqual(0.5 - 1e-9);
  });

  test('packRows seimbang; rowHeights seragam bila bisa', () => {
    expect(packRows([1, 2, 3], [0.5, 0.5, 0.5], 2)).toEqual([[0, 1, 2]]);
    const chunks = packRows(Array(7).fill(0), Array(7).fill(0.4), 1.3);
    expect(chunks.map((c) => c.length)).toEqual([2, 3, 2]);
    expect(chunks.flat()).toEqual([0, 1, 2, 3, 4, 5, 6]);
    for (const c of chunks) expect(c.length * 0.4).toBeLessThanOrEqual(1.3 + 1e-9);
    expect(packRows([], [], 1)).toEqual([[]]);
    expect(rowHeights([0.3, 0.3], 2)).toEqual([1, 1]);
    expect(rowHeights([0.3, 0.3], 4)).toEqual([1.11, 1.11]);
    const mixed = rowHeights([0.3, 0.9, 0.3], 1.8);
    expect(mixed[1]).toBeGreaterThan(mixed[0]);
    expect(mixed.reduce((a, b) => a + b, 0)).toBeLessThanOrEqual(1.8 + 1e-6);
  });

  test('columnWidths: label pendek → 1,5 dan total 8,82', () => {
    const w = columnWidths([{ label: 'L', sublabel: null }], 6);
    expect(w.firstW).toBe(1.5);
    expect(w.tableW).toBeCloseTo(8.82, 2);
  });
});
