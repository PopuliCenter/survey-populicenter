/**
 * Tata letak matriks, profil, pembatas bagian, dan penutup (theme §12.2,
 * §12.8, §12.9, §12.12). Data sintetis.
 */
const { validateDeckSpec } = require('../../../../src/utils/report/layout');
const { matrixColors, textOn } = require('../../../../src/utils/report/theme/palette');
const {
  lay, cat, narrative, byType, ph, named, codes,
} = require('./_helpers');

function matrixSlide(rows = 5, over = {}) {
  const items = Array.from({ length: rows }, (_, i) => cat(`Aspek contoh ${i + 1}`));
  const cols = [['Sangat baik', 'substantive'], ['Baik', 'substantive'], ['Buruk', 'substantive'], ['Sangat buruk', 'substantive'], ['Tidak tahu', 'nonSubstantive']];
  const base = [10.9, 51.1, 25.1, 7.2, 5.7];
  return {
    key: 'q:q-m',
    kind: 'matrix',
    source: { kind: 'question', question_id: 'q-m' },
    notes: null,
    narrative: narrative('q-m'),
    title: 'PENILAIAN FASILITAS',
    question: 'Bagaimana penilaian Anda terhadap fasilitas berikut?',
    chart: {
      type: 'matrix',
      categories: items,
      series: cols.map(([name, role], j) => ({ name, role, values: items.map((_, i) => (j === 4 && i === 0 ? 1 : base[j])) })),
      axisMax: null,
    },
    ...over,
  };
}

function profileSlide(panels) {
  return { key: 'profile:1', kind: 'profile', source: { kind: 'fixed', block: 'profile' }, notes: null, title: 'PROFIL RESPONDEN', panels };
}

const panel = (question, labels, values) => ({
  question,
  chart: { type: 'bar', categories: labels.map((l) => cat(l)), series: [{ name: 'Nov 26', role: 'current', values }], axisMax: null },
});

describe('matriks (100 % bertumpuk)', () => {
  const { slides, deck, warnings } = lay(matrixSlide());
  const s = slides[0];
  const chart = byType(s, 'chart')[0];

  test('PC_CONTENT; percentBar; sumbu tanpa maks; lolos validasi', () => {
    expect(s.master).toBe('PC_CONTENT');
    expect(chart.chart.kind).toBe('percentBar');
    expect(chart.chart.valueAxis).toEqual({ min: 0, max: null });
    expect(chart.chart.gapWidth).toBe(60);
    expect(validateDeckSpec(deck)).toEqual([]);
    expect(warnings).toEqual([]);
  });

  test('label < 3,0 disembunyikan (post-process), posisi tengah, legenda bawah', () => {
    expect(chart.chart.dataLabels).toMatchObject({ position: 'ctr', hideBelow: 3, boxed: false });
    expect(chart.chart.legend).toEqual({ show: true, pos: 'b', fontSize: 9 });
  });

  test('warna seri = matrixColors (non-substantif A6A6A6); warna label = textOn(isian)', () => {
    const series = chart.chart.series;
    const want = matrixColors(series.map((x, i) => ({ name: x.name, role: i === 4 ? 'nonSubstantive' : 'substantive' })));
    expect(series.map((x) => x.color)).toEqual(want);
    expect(series[4].color).toBe('A6A6A6');
    series.forEach((x) => expect(x.labels.color).toBe(textOn(x.color)));
  });

  test('baris matriks dalam urutan tampilan (tidak dibalik)', () => {
    expect(chart.chart.categories).toEqual(['Aspek contoh 1', 'Aspek contoh 2', 'Aspek contoh 3', 'Aspek contoh 4', 'Aspek contoh 5']);
    expect(chart.chart.series[4].displayValues[0]).toBe('1,0');
  });

  test('> 10 baris → dipecah q:<id>:p2 "(LANJUTAN)" + CATEGORIES_SPLIT', () => {
    const res = lay(matrixSlide(12));
    expect(res.slides.map((x) => x.key)).toEqual(['q:q-m', 'q:q-m:p2']);
    expect(res.slides[1].title).toBe('PENILAIAN FASILITAS (LANJUTAN)');
    expect(byType(res.slides[0], 'chart')[0].chart.categories).toHaveLength(6);
    expect(ph(res.slides[1], 'narrative')).toBeUndefined();
    expect(codes(res.warnings)).toEqual(['CATEGORIES_SPLIT']);
    expect(validateDeckSpec(res.deck)).toEqual([]);
  });

  test('tanpa data → "(belum ada data)" + NO_DATA', () => {
    const m = matrixSlide(2);
    m.chart.series.forEach((x) => { x.values = x.values.map(() => null); });
    const res = lay(m);
    expect(byType(res.slides[0], 'chart')).toEqual([]);
    expect(named(res.slides[0], 'Belum Ada Data')).toBeDefined();
    expect(codes(res.warnings)).toEqual(['NO_DATA']);
  });
});

describe('profil responden', () => {
  const panels = [
    panel('Jenis kelamin responden', ['Laki-laki', 'Perempuan'], [50.2, 49.8]),
    panel('Kelompok usia responden', ['17-25 tahun', '26-35 tahun', '36-45 tahun', '46 tahun ke atas'], [20, 30, 25, 25]),
    panel('Pendidikan terakhir responden', ['SD ke bawah', 'SMP', 'SMA', 'Diploma/PT'], [10, 20, 45, 25]),
    panel('Status pekerjaan responden', ['Bekerja', 'Tidak bekerja'], [60, 40]),
  ];
  const { slides, deck } = lay(profileSlide(panels));
  const s = slides[0];

  test('PC_TITLE_ONLY dengan 4 panel 2 × 2; judul panel 11 pt tebal', () => {
    expect(s.master).toBe('PC_TITLE_ONLY');
    expect(validateDeckSpec(deck)).toEqual([]);
    const caps = [1, 2, 3, 4].map((i) => named(s, `Pertanyaan Profil ${i}`));
    expect(caps.map((c) => [c.box.x, c.box.y])).toEqual([[0.5, 1.35], [5.5, 1.35], [0.5, 4.15], [5.5, 4.15]]);
    expect(caps[0].paras[0].runs[0]).toMatchObject({ text: 'Jenis kelamin responden', size: 11, bold: true });
  });

  test('tiap panel: satu seri FF9300, label 9 reguler, tanpa legenda, tanpa kurung', () => {
    const charts = byType(s, 'chart');
    expect(charts.map((c) => c.name)).toEqual([0, 1, 2, 3].map((i) => `pc-chart:profile:1:${i}`));
    for (const c of charts) {
      expect(c.chart.series).toHaveLength(1);
      expect(c.chart.series[0]).toMatchObject({ color: 'FF9300', labels: { size: 9, bold: false, color: '000000' } });
      expect(c.chart.legend.show).toBe(false);
    }
    expect(byType(s, 'shape')).toEqual([]);
  });

  test('bingkai grafik di dalam kotak panelnya (4,85 × 2,65)', () => {
    const charts = byType(s, 'chart');
    const boxes = [[0.5, 1.35], [5.5, 1.35], [0.5, 4.15], [5.5, 4.15]];
    charts.forEach((c, i) => {
      const [x, y] = boxes[i];
      expect(c.box.x).toBeGreaterThanOrEqual(x - 1e-6);
      expect(c.box.x + c.box.w).toBeLessThanOrEqual(x + 4.85 + 1e-3);
      expect(c.box.y).toBeGreaterThanOrEqual(y);
      expect(c.box.y + c.box.h).toBeLessThanOrEqual(y + 2.65 + 1e-3);
    });
  });

  test('panel tanpa data → "(belum ada data)" + NO_DATA; panel lain tetap', () => {
    const res = lay(profileSlide([panels[0], panel('Kosong', ['A'], [null])]));
    expect(byType(res.slides[0], 'chart')).toHaveLength(1);
    expect(named(res.slides[0], 'Belum Ada Data')).toBeDefined();
    expect(codes(res.warnings)).toEqual(['NO_DATA']);
  });
});

describe('pembatas bagian', () => {
  const section = (over = {}) => ({
    key: 'section:g_1', kind: 'section', source: { kind: 'section', group_id: 'g_1' }, notes: null, title: 'Kinerja Layanan', subtitle: null, size: 36, ...over,
  });

  test('PC_SECTION; judul kapital pada ukuran master (36); kotak master', () => {
    const s = lay(section()).slides[0];
    expect(s.master).toBe('PC_SECTION');
    expect(s.title).toBe('KINERJA LAYANAN');
    const t = ph(s, 'title');
    expect(t.box).toBeNull();
    expect(t.paras).toHaveLength(1);
    expect(t.paras[0].runs[0]).toMatchObject({ text: 'KINERJA LAYANAN', size: 36 });
  });

  test('pembatas tabel silang 32 pt + subjudul tebal', () => {
    const s = lay(section({ key: 'xt-divider:q-1', source: { kind: 'crosstab', question_id: 'q-1' }, size: 32, subtitle: 'Tabulasi silang (indikatif)' })).slides[0];
    const t = ph(s, 'title');
    expect(t.paras[0].runs[0].size).toBe(32);
    expect(t.paras[1].runs[0]).toMatchObject({ text: 'TABULASI SILANG (INDIKATIF)', bold: true });
  });

  test('judul panjang mengecil dan kotak membesar di sekitar pusat; sangat panjang → TEXT_OVERFLOW', () => {
    const s = lay(section({ title: 'Bagian contoh dengan judul yang cukup panjang untuk dua baris' })).slides[0];
    const t = ph(s, 'title');
    expect(t.paras[0].runs[0].size).toBeLessThan(36);
    if (t.box) expect(t.box.y + t.box.h / 2).toBeCloseTo(3.208 + 1.083 / 2, 2);
    const huge = lay(section({ title: 'Judul bagian contoh '.repeat(12) }));
    expect(codes(huge.warnings)).toContain('TEXT_OVERFLOW');
    expect(validateDeckSpec(huge.deck)).toEqual([]);
  });

  test('subjudul tetap lebih kecil dari judul yang mengecil', () => {
    const base = ph(lay(section({ subtitle: 'Subjudul' })).slides[0], 'title').paras;
    expect([base[0].runs[0].size, base[1].runs[0].size]).toEqual([36, 28]);
    const long = ph(lay(section({ title: 'Bagian contoh dengan judul yang sangat panjang sehingga perlu dua baris di slide pembatas', subtitle: 'Subjudul' })).slides[0], 'title').paras;
    expect(long[1].runs[0].size).toBeLessThanOrEqual(long[0].runs[0].size - 4);
  });
});

describe('penutup', () => {
  test('TERIMA KASIH + kontak: web bertautan biru bergaris bawah, surel, alamat', () => {
    const s = lay({ key: 'closing', kind: 'closing', source: { kind: 'fixed', block: 'closing' }, notes: null }).slides[0];
    expect(s.master).toBe('PC_CLOSING');
    expect(ph(s, 'title').paras[0].runs[0].text).toBe('TERIMA KASIH');
    const c = ph(s, 'contacts').paras.map((p) => p.runs[0]);
    expect(c).toHaveLength(6);
    expect(c[0]).toMatchObject({ text: 'www.populicenter.org', link: 'https://www.populicenter.org', color: '0000FF', underline: true });
    expect(c[1].text).toBe('info@populicenter.org');
    expect([c[2].text, c[3].text]).toEqual(['', '']);
    expect(c[4].text).toMatch(/^Jl\. Mampang Prapatan/);
    expect(c[5].text).toBe('Jakarta Selatan');
  });
});
