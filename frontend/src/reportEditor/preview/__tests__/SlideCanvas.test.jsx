/**
 * SlideCanvas — penggambar DeckSpec (PLAN §5 WP7, editor §11.3).
 * Memakai fixture dek WP0 (sintetis).
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, waitFor } from '@testing-library/react';
import deckRes from '../../__fixtures__/deck.json';
import SlideCanvas from '../SlideCanvas';
import { resetAssetCache } from '../assets';
import { getCoverImageBlob, getReportAssetBlob } from '../../api';

vi.mock('../../api', async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    getReportAssetBlob: vi.fn(() => Promise.resolve(new Blob(['png'], { type: 'image/png' }))),
    getCoverImageBlob: vi.fn(() => Promise.resolve(new Blob(['png'], { type: 'image/png' }))),
  };
});

const deck = deckRes.deck;
const slideBy = (key) => deck.slides.find((s) => s.key === key);

function draw(slide, props = {}) {
  return render(
    <SlideCanvas slide={slide} theme={deck.theme} chrome={deck.chrome} width={390} surveyId="sv-1" {...props} />,
  );
}

const px = (v) => `${v}px`;

let urlSeq = 0;
beforeEach(() => {
  resetAssetCache();
  urlSeq = 0;
  globalThis.URL.createObjectURL = vi.fn(() => `blob:pratinjau-${++urlSeq}`);
  globalThis.URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('posisi & skala', () => {
  test('kanvas asli 780×540 diskalakan ke lebar yang diminta', () => {
    const { container } = draw(slideBy('q:q-puas'));
    const outer = container.firstChild;
    expect(outer).toHaveClass('bg-paper');
    expect(outer.style.width).toBe('390px');
    expect(outer.style.height).toBe('270px');
    const native = container.querySelector('[data-canvas="native"]');
    expect(native.style.width).toBe('780px');
    expect(native.style.height).toBe('540px');
    expect(native.style.transform).toBe('scale(0.5)');
  });

  test('elemen teks diletakkan di left = x·72 px', () => {
    const slide = slideBy('q:q-puas');
    const { box } = slide.elements.find((e) => e.name === 'Bracket Sum 1');
    expect(box.x).toBeGreaterThan(7);
    const { container } = draw(slide);
    const sum = container.querySelector('[data-name="Bracket Sum 1"]');
    expect(sum.style.left).toBe(px(box.x * 72));
    expect(sum.style.top).toBe(px(box.y * 72));
    expect(sum.textContent).toBe('44,1');
  });

  test('placeholder tanpa box memakai geometri master', () => {
    const { container } = draw(slideBy('q:q-puas'));
    const title = container.querySelector('[data-role="title"]');
    const def = deck.theme.masters.PC_CONTENT.placeholders.title.box;
    expect(title.style.left).toBe(px(def.x * 72));
    expect(title.style.width).toBe(px(def.w * 72));
    expect(title.textContent).toBe('KINERJA LAYANAN');
  });

  test('placeholder dengan box memakai box itu (penimpaan pasca-proses)', () => {
    const { container } = draw(slideBy('methodology'));
    const title = container.querySelector('[data-role="title"]');
    expect(title.style.left).toBe(px(0.389 * 72));
  });
});

describe('chrome master', () => {
  test('slide isi: CONFIDENTIAL, footer, dan nomor halaman', () => {
    const slide = slideBy('q:q-puas');
    const { container } = draw(slide);
    expect(container.querySelector('[data-name="Confidential"]').textContent).toBe('CONFIDENTIAL - TIDAK UNTUK PUBLIKASI');
    expect(container.querySelector('[data-name="Footer"]').textContent).toBe('PERIODE SURVEI: 16 – 19 NOVEMBER 2026');
    expect(container.querySelector('[data-name="Nomor Slide"]').textContent).toBe(String(slide.number));
  });

  test('sampul: tanpa footer & nomor; objek master (pita, kontak) digambar', () => {
    const { container } = draw(slideBy('cover'));
    expect(container.querySelector('[data-name="Footer"]')).toBeNull();
    expect(container.querySelector('[data-name="Nomor Slide"]')).toBeNull();
    expect(container.querySelector('[data-name="Pita Alamat"]')).not.toBeNull();
    expect(container.textContent).toContain('www.populicenter.org');
    expect(container.querySelector('[data-name="Confidential"]').style.left).toBe(px(7.054 * 72));
  });

  test('CONFIDENTIAL disembunyikan bila chrome.confidential = false', () => {
    const { container } = render(
      <SlideCanvas slide={slideBy('q:q-puas')} theme={deck.theme} chrome={{ ...deck.chrome, confidential: false }} width={390} />,
    );
    expect(container.querySelector('[data-name="Confidential"]')).toBeNull();
  });

  test('watermark diambil lewat api sebagai blob, opasitas 35 %', async () => {
    const { container } = draw(slideBy('q:q-puas'));
    await waitFor(() => expect(container.querySelector('img[data-asset="watermark"]')).not.toBeNull());
    expect(getReportAssetBlob).toHaveBeenCalledWith('watermark');
    const img = container.querySelector('img[data-asset="watermark"]');
    expect(img.getAttribute('src')).toMatch(/^blob:/);
    expect(Number(img.style.opacity)).toBeCloseTo(0.35, 5);
  });
});

describe('teks & butir', () => {
  test('butir bernomor dan panah', () => {
    const { container } = draw(slideBy('methodology'));
    const numbered = [...container.querySelectorAll('p[data-bullet="number"]')];
    expect(numbered.length).toBeGreaterThan(1);
    expect(numbered[0].textContent.startsWith('1.')).toBe(true);
    expect(numbered[1].textContent.startsWith('2.')).toBe(true);
    const arrows = [...container.querySelectorAll('p[data-bullet="arrow"]')];
    expect(arrows.length).toBeGreaterThan(0);
    expect(arrows[0].textContent.startsWith('➢')).toBe(true);
  });

  test('run tebal, miring, dan warna dari spec', () => {
    const { container } = draw(slideBy('methodology'));
    const spans = [...container.querySelectorAll('span')];
    const bold = spans.find((s) => s.textContent === 'non-probability sampling');
    expect(Number(bold.style.fontWeight)).toBe(700);
    const italic = spans.find((s) => s.textContent === 'online survey');
    expect(italic.style.fontStyle).toBe('italic');
    const blue = spans.find((s) => s.textContent === 'Data masuk 1.230 responden');
    expect(blue.style.color).toBe('rgb(0, 112, 192)');
  });
});

describe('tabel', () => {
  test('rowspan/colspan dan isian sel', () => {
    const { container } = draw(slideBy('q:q-rating'));
    const table = container.querySelector('table[data-el="table"]');
    const head = [...table.querySelectorAll('td')].find((td) => td.textContent === 'SKALA PENILAIAN');
    expect(head.getAttribute('colspan')).toBe('12');
    expect(head.style.backgroundColor).toBe('rgb(166, 166, 166)');
    const period = [...table.querySelectorAll('td')].find((td) => td.textContent === 'PERIODE SURVEI');
    expect(period.getAttribute('rowspan')).toBe('2');
    // sel yang tertutup span tidak digambar: baris kedua punya 12 sel, bukan 13
    expect(table.querySelectorAll('tr')[1].querySelectorAll('td')).toHaveLength(12);
    expect(table.querySelectorAll('col')).toHaveLength(13);
  });

  test('tabel silang: baris BASELINE berwarna #FF9900', () => {
    const { container } = draw(slideBy('xt:q-puas:bd_gender'));
    const base = [...container.querySelectorAll('td')].find((td) => td.textContent === 'BASELINE');
    expect(base.style.backgroundColor).toBe('rgb(255, 153, 0)');
    expect(container.textContent).toContain('38,3%');
  });
});

describe('grafik batang', () => {
  test('urutan tampilan: kategori pertama di atas, gelombang terbaru batang teratas', () => {
    const { container } = draw(slideBy('q:q-puas'));
    const y = (c, s) => Number(container.querySelector(`[data-bar="${c}:${s}"] rect`).getAttribute('y'));
    expect(y(0, 2)).toBeLessThan(y(1, 2)); // "Sangat puas" di atas "Puas"
    expect(y(1, 2)).toBeLessThan(y(4, 2));
    expect(y(0, 2)).toBeLessThan(y(0, 1)); // seri terakhir (Nov II 26) paling atas dalam pita
    expect(y(0, 1)).toBeLessThan(y(0, 0));
    const cats = [...container.querySelectorAll('[data-chart="bar"] [data-category]')].map((t) => t.getAttribute('data-category'));
    expect(cats).toEqual(['Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas', 'Tidak tahu']);
  });

  test('tebal batang seperti PowerPoint: pita = (nSeri + gapWidth/100) × batang', () => {
    const slide = slideBy('q:q-puas');
    const el = slide.elements.find((e) => e.type === 'chart');
    const { container } = draw(slide);
    const h = (c, s) => Number(container.querySelector(`[data-bar="${c}:${s}"] rect`).getAttribute('height'));
    const band = el.chart.plotLayout.h * el.box.h * 72 / el.chart.categories.length;
    const expected = band / (el.chart.series.length + el.chart.gapWidth / 100);
    expect(h(0, 0)).toBeCloseTo(expected, 6);
    // tiga seri bersisian tanpa celah di dalam pita
    const y = (c, s) => Number(container.querySelector(`[data-bar="${c}:${s}"] rect`).getAttribute('y'));
    expect(y(0, 1) - y(0, 2)).toBeCloseTo(expected, 6);
    expect(y(0, 0) - y(0, 1)).toBeCloseTo(expected, 6);
  });

  test('label memakai koma desimal (displayValues)', () => {
    const { container } = draw(slideBy('q:q-puas'));
    const labels = [...container.querySelectorAll('[data-chart="bar"] text')].map((t) => t.textContent);
    expect(labels).toContain('38,3');
    expect(labels).toContain('15,0');
    expect(labels.some((t) => /\d\.\d/.test(t))).toBe(false);
  });

  test('legenda mendaftar gelombang terbaru lebih dulu', () => {
    const { container } = draw(slideBy('q:q-puas'));
    const items = [...container.querySelectorAll('[data-legend-item]')].map((g) => g.getAttribute('data-legend-item'));
    expect(items).toEqual(['Nov II 26', 'Nov I 26', 'Okt 26']);
  });

  test('warna batang dari spec (terbaru #FF9300)', () => {
    const { container } = draw(slideBy('q:q-puas'));
    expect(container.querySelector('[data-bar="0:2"] rect').getAttribute('fill')).toBe('#FF9300');
  });

  test('nilai null tidak menggambar batang maupun label', () => {
    const base = slideBy('q:q-puas');
    const slide = JSON.parse(JSON.stringify(base));
    const chart = slide.elements.find((e) => e.type === 'chart').chart;
    chart.series[0].values[1] = null;
    chart.series[0].displayValues[1] = '';
    const { container } = draw(slide);
    expect(container.querySelector('[data-bar="1:0"]')).toBeNull();
    expect(container.querySelector('[data-bar="1:1"]')).not.toBeNull();
  });
});

describe('grafik bertumpuk & garis', () => {
  test('matriks: label < 3,0 disembunyikan', () => {
    const { container } = draw(slideBy('q:q-matrix'));
    const labels = [...container.querySelectorAll('[data-chart="percentBar"] [data-segment] text')].map((t) => t.textContent);
    expect(labels).toContain('42,3');
    expect(labels).not.toContain('2,4');
    expect(labels).toContain('3,3');
  });

  test('garis: posisi label dari pointPositions, titik terakhir di kanan, berkotak', () => {
    const slide = slideBy('q:q-arah');
    const pp = slide.elements.find((e) => e.type === 'chart').chart.dataLabels.pointPositions;
    const below = pp.findIndex((row) => row[0] === 'b');
    expect(below).toBeGreaterThan(0);
    const { container } = draw(slide);
    pp.forEach((row, si) => row.forEach((pos, ci) => {
      expect(container.querySelector(`[data-point="${si}:${ci}"]`).getAttribute('data-pos')).toBe(pos);
    }));
    expect(container.querySelector(`[data-point="${below}:0"]`).getAttribute('data-pos')).toBe('b');
    expect(container.querySelector('[data-point="0:0"]').getAttribute('data-pos')).toBe('t');
    expect(container.querySelector('[data-point="0:2"]').getAttribute('data-pos')).toBe('r');
    expect(container.querySelector('[data-point="0:2"] rect')).not.toBeNull();
    expect(container.querySelector('[data-point="0:2"] text').textContent).toBe('8,2');
    expect(container.querySelectorAll('[data-chart="line"] polyline')).toHaveLength(6);
  });
});

describe('peta & gambar', () => {
  test('MapEl menggambar path dengan isian oranye sampul', () => {
    const { container } = draw(slideBy('cover'));
    const svg = container.querySelector('svg[data-el="map"]');
    expect(svg.getAttribute('viewBox')).toBe('0 0 630 255.6');
    const path = svg.querySelector('path');
    expect(path.getAttribute('fill')).toBe('#F16022');
    expect(path.getAttribute('d').startsWith('M284.6 107.4')).toBe(true);
    expect(svg.style.filter).toContain('drop-shadow');
  });

  test('gambar unggahan diambil lewat GET cover-image sebagai blob', async () => {
    const key = 'uploads/report-covers/sv-1/0f0e0d0c-0000-4000-8000-000000000001.png';
    const slide = {
      ...slideBy('cover'),
      hash: 'uji-unggah',
      elements: [{ type: 'image', name: 'Peta Sampul', asset: 'upload', uploadKey: key, box: { x: 1, y: 1.3, w: 4, h: 3 }, sizing: 'contain' }],
    };
    const { container } = draw(slide);
    await waitFor(() => expect(container.querySelector('img[data-asset="upload"]')).not.toBeNull());
    expect(getCoverImageBlob).toHaveBeenCalledWith('sv-1', key);
    expect(container.querySelector('img[data-asset="upload"]').style.objectFit).toBe('contain');
  });

  test('aset gagal dimuat → kotak abu, tidak melempar', async () => {
    getReportAssetBlob.mockImplementation(() => Promise.reject(new Error('404')));
    const { container } = draw(slideBy('q:q-puas'));
    await waitFor(() => expect(container.querySelector('[data-asset="watermark"][data-state="missing"]')).not.toBeNull());
  });
});

describe('elemen tak dikenal & luapan', () => {
  test('jenis elemen tak dikenal → kotak keterangan', () => {
    const slide = { ...slideBy('q:q-puas'), hash: 'uji-video', elements: [{ type: 'video', box: { x: 1, y: 1, w: 3, h: 2 } }] };
    const { container } = draw(slide);
    expect(container.textContent).toContain('Elemen "video" tidak dapat dipratinjau');
  });

  test('measureOverflow: teks yang melebihi kotak dilaporkan & diberi garis', () => {
    const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return 400; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 20; } });
    try {
      const onIssues = vi.fn();
      const { container } = draw(slideBy('q:q-puas'), { measureOverflow: true, onIssues });
      expect(onIssues).toHaveBeenCalled();
      const issues = onIssues.mock.calls.at(-1)[0];
      expect(issues.length).toBeGreaterThan(0);
      expect(issues[0].code).toBe('text_overflow');
      expect(issues.map((i) => i.message)).toContain("Teks 'narasi' melebihi kotak di slide.");
      const narr = container.querySelector('[data-role="narrative"]');
      expect(narr.getAttribute('data-overflow')).toBe('true');
      expect(narr.style.outline).toContain('dashed');
      // chrome master tidak diukur
      expect(container.querySelector('[data-name="Footer"]').getAttribute('data-overflow')).toBeNull();
    } finally {
      if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh);
      else delete HTMLElement.prototype.scrollHeight;
      if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch);
      else delete HTMLElement.prototype.clientHeight;
    }
  });

  test('tanpa measureOverflow tidak ada laporan', () => {
    const onIssues = vi.fn();
    draw(slideBy('q:q-puas'), { onIssues });
    expect(onIssues).not.toHaveBeenCalled();
  });
});
