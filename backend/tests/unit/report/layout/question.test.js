/**
 * Slide pertanyaan batang (theme §8.2–§8.3, §12.3): placeholder, warna & ukuran
 * label per seri, kurung + jumlah tampilan (C8), pemotongan seri, pemecahan
 * kategori, tanpa data, luapan narasi.
 */
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const { displaySum, fmtDec } = require('../../../../src/utils/report/format');
const {
  lay, questionSlide, ph, byType, named, codes, cat,
} = require('./_helpers');

describe('slide pertanyaan dasar', () => {
  const { slides, deck } = lay(questionSlide());
  const s = slides[0];
  const chart = byType(s, 'chart')[0];

  test('elemen: ph judul/pertanyaan/narasi + grafik + 2 kurung + 2 jumlah', () => {
    expect(s.master).toBe('PC_CONTENT');
    expect(s.elements.map((e) => (e.type === 'ph' ? `ph:${e.ph}` : e.type))).toEqual([
      'ph:title', 'ph:question', 'chart', 'shape', 'text', 'shape', 'text', 'ph:narrative',
    ]);
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(chart.name).toBe('pc-chart:q:q-1:0');
  });

  test('pertanyaan diberi " (%)" sekali saja', () => {
    expect(ph(s, 'question').paras[0].runs[0].text).toBe('Seberapa puas Anda terhadap layanan contoh? (%)');
    const again = lay(questionSlide({ question: 'Sudah ada satuan? (%)' })).slides[0];
    expect(ph(again, 'question').paras[0].runs[0].text).toBe('Sudah ada satuan? (%)');
  });

  test('warna gelombang & ukuran label (≤ 5 seri: lama 7 pt reguler, ini 9 pt tebal)', () => {
    expect(chart.chart.series.map((x) => x.color)).toEqual(['595959', '404040', 'FF9300']);
    expect(chart.chart.series.map((x) => x.labels)).toEqual([
      { size: 7, bold: false, color: '000000' }, { size: 7, bold: false, color: '000000' }, { size: 9, bold: true, color: '000000' },
    ]);
    expect(chart.chart.legend).toEqual({ show: true, pos: 'b', fontSize: 9 });
    expect(chart.chart.dataLabels).toMatchObject({ numFmt: '0.0', position: 'outEnd', hideBelow: null, boxed: false });
  });

  test('urutan tampilan (tidak dibalik) & nilai tampilan berkoma', () => {
    expect(chart.chart.categories).toEqual(['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Tidak tahu']);
    expect(chart.chart.series[2].displayValues).toEqual(['7,6', '30,7', '36,7', '13,4', '11,6']);
    expect(chart.chart.valueAxis).toEqual({ min: 0, max: 45 });
  });

  test('jumlah kurung = jumlah nilai tampilan gelombang ini (7,6 + 30,7 = 38,3)', () => {
    expect(named(s, 'Bracket Sum 1').paras[0].runs[0].text).toBe('38,3');
    expect(named(s, 'Bracket Sum 2').paras[0].runs[0].text).toBe(fmtDec(displaySum([36.7, 13.4])));
    const b1 = named(s, 'Bracket 1');
    expect(b1).toMatchObject({ shape: 'rightBracket', line: { color: '000000', width: 2 }, shadow: 'soft' });
    expect(b1.box.w).toBe(0.079);
    expect(named(s, 'Bracket 2').box.y).toBeGreaterThan(b1.box.y + b1.box.h);
  });

  test('kurung di kanan batang terpanjang (semua seri) pada grup itu', () => {
    const plotRight = chart.box.x + chart.chart.plotLayout.x * chart.box.w;
    const b2 = named(s, 'Bracket 2');
    const max = 40.7; // gelombang lama di grup 2
    expect(b2.box.x).toBeCloseTo(plotRight + chart.chart.plotLayout.w * chart.box.w * (max / 45) + 0.36, 1);
  });
});

describe('aturan kurung & seri', () => {
  test('> 7 kategori → tanpa kurung', () => {
    const cats = Array.from({ length: 8 }, (_, i) => cat(`Pilihan ${i}`));
    const s = lay(questionSlide({
      chart: { type: 'bar', categories: cats, series: [{ name: 'Nov 26', role: 'current', values: cats.map((_, i) => 10 + i) }], axisMax: null },
      brackets: [{ from: 0, to: 1 }],
    })).slides[0];
    expect(byType(s, 'shape')).toEqual([]);
  });

  test('kurung di luar rentang diabaikan', () => {
    const s = lay(questionSlide({ brackets: [{ from: 3, to: 9 }, { from: 0, to: 1 }] })).slides[0];
    expect(byType(s, 'shape')).toHaveLength(1);
  });

  test('satu seri: label 10 pt tebal, tanpa legenda', () => {
    const s = lay(questionSlide({ chart: { type: 'bar', categories: [cat('Ya'), cat('Tidak')], series: [{ name: 'Nov 26', role: 'current', values: [60, 40] }], axisMax: null }, brackets: [] })).slides[0];
    const c = byType(s, 'chart')[0].chart;
    expect(c.series[0]).toMatchObject({ color: 'FF9300', labels: { size: 10, bold: true, color: '000000' } });
    expect(c.legend.show).toBe(false);
  });

  test('≥ 6 seri: label lama 6 pt, legenda 8 pt', () => {
    const series = Array.from({ length: 7 }, (_, i) => ({ name: `G${i}`, role: i === 6 ? 'current' : 'previous', values: [10, 20, 30, 25, 15] }));
    const c = byType(lay(questionSlide({ chart: { ...questionSlide().chart, series } })).slides[0], 'chart')[0].chart;
    expect(c.series[0].labels.size).toBe(6);
    expect(c.legend.fontSize).toBe(8);
  });

  test('12 gelombang → 8 terbaru (SERIES_TRUNCATED)', () => {
    const series = Array.from({ length: 12 }, (_, i) => ({ name: `G${i}`, role: i === 11 ? 'current' : 'previous', values: [10, 20, 30, 25, 15] }));
    const { slides, warnings } = lay(questionSlide({ chart: { ...questionSlide().chart, series } }));
    const c = byType(slides[0], 'chart')[0].chart;
    expect(c.series.map((x) => x.name)).toEqual(['G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11']);
    expect(codes(warnings)).toContain('SERIES_TRUNCATED');
  });

  test('null → tanpa batang/label (displayValues kosong)', () => {
    const s = lay(questionSlide({ chart: { type: 'bar', categories: [cat('A'), cat('B')], series: [{ name: 'Okt 26', role: 'previous', values: [null, 20] }, { name: 'Nov 26', role: 'current', values: [10, 30] }], axisMax: null }, brackets: [] })).slides[0];
    const c = byType(s, 'chart')[0].chart;
    expect(c.series[0].values).toEqual([null, 20]);
    expect(c.series[0].displayValues).toEqual(['', '20,0']);
  });

  test('axisMax dari model dipakai', () => {
    const c = byType(lay(questionSlide({ chart: { ...questionSlide().chart, axisMax: 70 } })).slides[0], 'chart')[0].chart;
    expect(c.valueAxis.max).toBe(70);
  });
});

describe('pemecahan & kasus tepi', () => {
  test('30 kategori → slide lanjutan q:<id>:p2 dengan "(LANJUTAN)", narasi hanya di bagian 1', () => {
    const cats = Array.from({ length: 30 }, (_, i) => cat(`Pilihan contoh ${i + 1}`));
    const { slides, warnings, deck } = lay(questionSlide({
      chart: { type: 'bar', categories: cats, series: [{ name: 'Okt 26', role: 'previous', values: cats.map(() => 3) }, { name: 'Nov 26', role: 'current', values: cats.map(() => 3.3) }], axisMax: null },
      brackets: [],
    }));
    expect(slides.length).toBeGreaterThanOrEqual(2);
    expect(slides[1].key).toBe('q:q-1:p2');
    expect(slides[1].title).toBe('KINERJA LAYANAN (LANJUTAN)');
    expect(ph(slides[1], 'narrative')).toBeUndefined();
    expect(slides[1].narrative).toBeNull();
    expect(slides[0].narrative).not.toBeNull();
    const all = slides.flatMap((s) => byType(s, 'chart')[0].chart.categories);
    expect(all).toEqual(cats.map((c) => c.label));
    expect(codes(warnings)).toContain('CATEGORIES_SPLIT');
    expect(validateDeckSpec(deck)).toEqual([]);
  });

  test('tanpa data → teks "(belum ada data)" + NO_DATA', () => {
    const { slides, warnings } = lay(questionSlide({ chart: { type: 'bar', categories: [cat('A')], series: [{ name: 'Nov 26', role: 'current', values: [null] }], axisMax: null }, brackets: [] }));
    expect(byType(slides[0], 'chart')).toEqual([]);
    expect(named(slides[0], 'Belum Ada Data').paras[0].runs[0]).toMatchObject({ text: '(belum ada data)', italic: true, color: '595959' });
    expect(codes(warnings)).toEqual(['NO_DATA']);
  });

  test('judul 2 baris → kotak judul (0,692; 0,45; 9,54 × 1,0) dan konten turun 0,30', () => {
    const base = lay(questionSlide()).slides[0];
    const long = lay(questionSlide({ title: 'JUDUL SLIDE CONTOH YANG SANGAT PANJANG SEHINGGA HARUS DIBAGI MENJADI DUA BARIS' })).slides[0];
    expect(ph(long, 'title').box).toEqual({ x: 0.692, y: 0.45, w: 9.54, h: 1 });
    expect(ph(long, 'question').box.y).toBeCloseTo(1.882, 3);
    expect(byType(long, 'chart')[0].box.y).toBeGreaterThan(byType(base, 'chart')[0].box.y);
  });

  test('narasi panjang → kotak cadangan (1,249; 5,6; 8,426 × 1,3), lebih panjang lagi → TEXT_OVERFLOW', () => {
    const t = 'Narasi contoh yang panjang untuk menguji kotak cadangan. '.repeat(9);
    const s = lay(questionSlide({ narrative: { key: 'q-1', text: t, auto: t, is_custom: false, stale: false } })).slides[0];
    expect(ph(s, 'narrative').box).toEqual({ x: 1.249, y: 5.6, w: 8.426, h: 1.3 });
    const huge = 'kata '.repeat(400);
    const { warnings } = lay(questionSlide({ narrative: { key: 'q-1', text: huge, auto: huge, is_custom: false, stale: false } }));
    expect(warnings.find((w) => w.code === 'TEXT_OVERFLOW').context).toMatchObject({ field: 'narasi', size: 10 });
  });

  test('narasi kosong → tanpa placeholder narasi', () => {
    const s = lay(questionSlide({ narrative: null })).slides[0];
    expect(ph(s, 'narrative')).toBeUndefined();
  });

  test('karakter XML-ilegal & surrogate yatim dibuang di semua teks', () => {
    const s = lay(questionSlide({ title: 'JUDUL\u000b\u0001 \ud800CONTOH 🙂', chart: { type: 'bar', categories: [cat('Ya\u000b')], series: [{ name: 'Nov\u000c 26', role: 'current', values: [50] }], axisMax: null }, brackets: [] })).slides[0];
    const json = JSON.stringify(s);
    expect(json).not.toMatch(/\\u000b|\\u0001|\\u000c|\\ud800/i);
    expect(ph(s, 'title').paras[0].runs[0].text).toBe('JUDUL CONTOH 🙂');
    expect(byType(s, 'chart')[0].chart.categories).toEqual(['Ya']);
  });
});
