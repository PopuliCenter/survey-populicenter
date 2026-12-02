/**
 * Fungsi murni pratinjau: satuan, warna, huruf, sumbu, kelompok slide, aset.
 */
import { describe, test, expect, vi, beforeEach } from 'vitest';
import {
  axisRange, boxStyle, bulletMarker, inToPx, labelText, niceAxisMax, normColor,
  opacityFromTransparency, plotRect, slideSize, overflowMessage,
} from '../units';
import { fontStack, fontWeight, wrapText, fontFamilyName } from '../fonts';
import { groupSlides, warningsBySlide } from '../DeckPreview';
import { slideText } from '../SlideViewer';
import { chromeElements } from '../SlideCanvas';
import { textOverflows } from '../elements/TextEl';
import { getAssetUrl, getUploadUrl, resetAssetCache } from '../assets';
import { getReportAssetBlob } from '../../api';
import deckRes from '../../__fixtures__/deck.json';

vi.mock('../../api', async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    getReportAssetBlob: vi.fn(() => Promise.resolve(new Blob(['x']))),
    getCoverImageBlob: vi.fn(() => Promise.resolve(new Blob(['y']))),
  };
});

describe('units', () => {
  test('72 px per inci; slide 10,833 × 7,5 in → 780 × 540', () => {
    expect(inToPx(1)).toBe(72);
    expect(slideSize(deckRes.deck.theme)).toMatchObject({ W: 780, H: 540 });
    expect(slideSize(undefined)).toMatchObject({ W: 780, H: 540 });
    expect(boxStyle({ x: 1, y: 0.5, w: 2, h: 0.25 })).toEqual({ position: 'absolute', left: 72, top: 36, width: 144, height: 18 });
  });

  test('normColor', () => {
    expect(normColor('c00000')).toBe('#C00000');
    expect(normColor('#ff9300')).toBe('#FF9300');
    expect(normColor(null)).toBeUndefined();
    expect(normColor('merah')).toBeUndefined();
  });

  test('penanda butir dan transparansi', () => {
    expect(bulletMarker('number', 3)).toBe('3.');
    expect(bulletMarker('dot', 1)).toBe('•');
    expect(bulletMarker('arrow', 1)).toBe('➢');
    expect(bulletMarker(null, 1)).toBe('');
    expect(opacityFromTransparency(65)).toBeCloseTo(0.35, 5);
    expect(opacityFromTransparency(undefined)).toBe(1);
  });

  test('sumbu & label grafik', () => {
    expect(niceAxisMax(41.4)).toBe(45);
    expect(niceAxisMax(3)).toBe(10);
    expect(axisRange({ min: 0, max: 45 }, [])).toEqual({ min: 0, max: 45 });
    expect(axisRange({ min: 0, max: null }, [{ values: [40, null] }])).toEqual({ min: 0, max: 45 });
    expect(plotRect({ x: 0.5, y: 0, w: 0.5, h: 1 }, 200, 100)).toEqual({ x: 100, y: 0, w: 100, h: 100 });
    expect(labelText({ values: [38.25], displayValues: ['38,3'] }, 0)).toBe('38,3');
    expect(labelText({ values: [38.25] }, 0)).toBe('38,3');
    expect(labelText({ values: [null] }, 0)).toBe('');
  });

  test('pesan luapan memakai label peran Indonesia', () => {
    expect(overflowMessage('narrative')).toBe("Teks 'narasi' melebihi kotak di slide.");
    expect(overflowMessage('Catatan Desain')).toBe("Teks 'Catatan Desain' melebihi kotak di slide.");
  });

  test('luapan teks toleran seperti PowerPoint: inset boleh terpakai, luapan nyata dilaporkan', () => {
    // periode sampul: 2 baris 12 pt (28,8 px) di kotak 0,443 in (31,9 px) → bukan luapan
    expect(textOverflows(28.8, 0.443 * 72)).toBe(false);
    expect(textOverflows(33, 31.9)).toBe(false); // ≤ 2 px melewati tepi
    expect(textOverflows(60, 31.9)).toBe(true);
    expect(textOverflows(140, 0.909 * 72)).toBe(true); // narasi 6 baris di kotak 3 baris
    expect(textOverflows(10, 0)).toBe(false); // belum ditata
  });
});

describe('fonts', () => {
  test('kunci huruf → tumpukan; judul memakai Libre Franklin sebagai pengganti', () => {
    expect(fontFamilyName('title')).toBe('Franklin Gothic Medium');
    expect(fontStack('title')).toContain('Libre Franklin');
    expect(fontStack('body')).toMatch(/^Calibri,Carlito/);
    expect(fontStack('Georgia')).toBe('"Georgia",Arial,sans-serif');
    expect(fontWeight('title', true)).toBe(600);
    expect(fontWeight('body', true)).toBe(700);
    expect(fontWeight('body', false)).toBe(400);
  });

  test('wrapText membungkus kata dan memotong baris berlebih', () => {
    expect(wrapText('Sangat puas', 1000, 10)).toEqual(['Sangat puas']);
    const lines = wrapText('Sangat tidak puas sekali dengan layanan yang diberikan', 40, 10, { maxLines: 2 });
    expect(lines).toHaveLength(2);
    expect(lines[1].endsWith('…')).toBe(true);
  });
});

describe('dek', () => {
  test('groupSlides: Pembuka, judul bagian, Tabel silang, Penutup', () => {
    const groups = groupSlides(deckRes.deck.slides).map((g) => [g.label, g.slides.length]);
    expect(groups).toEqual([
      ['Pembuka', 3],
      ['KINERJA LAYANAN', 5],
      ['Tabel silang', 2],
      ['Penutup', 1],
    ]);
  });

  test('warningsBySlide memisahkan peringatan umum', () => {
    const map = warningsBySlide([{ code: 'A', slideKey: 'q:x' }, { code: 'B' }]);
    expect(map.get('q:x')).toHaveLength(1);
    expect(map.get('')).toHaveLength(1);
  });

  test('slideText menggabungkan teks placeholder dan sel tabel', () => {
    const xt = deckRes.deck.slides.find((s) => s.key === 'xt:q-puas:bd_gender');
    const t = slideText(xt);
    expect(t).toContain('KATEGORI JENIS KELAMIN: INDIKATIF');
    expect(t).toContain('BASELINE | 5,8% | 38,3%');
  });

  test('chromeElements: urutan watermark → CONFIDENTIAL → footer → nomor', () => {
    const { theme, chrome } = deckRes.deck;
    const slide = deckRes.deck.slides[4];
    const names = chromeElements({ master: theme.masters.PC_CONTENT, theme, chrome, slide }).map((e) => e.name);
    expect(names).toEqual(['Watermark', 'Confidential', 'Footer', 'Nomor Slide']);
    const noFooter = chromeElements({ master: theme.masters.PC_CONTENT, theme, chrome: { ...chrome, footerText: null }, slide });
    expect(noFooter.map((e) => e.name)).not.toContain('Footer');
  });
});

describe('assets', () => {
  beforeEach(() => {
    resetAssetCache();
    vi.clearAllMocks();
    let i = 0;
    globalThis.URL.createObjectURL = vi.fn(() => `blob:aset-${++i}`);
    globalThis.URL.revokeObjectURL = vi.fn();
  });

  test('aset dimemo per sesi: satu unduhan untuk banyak pemanggil', async () => {
    const [a, b] = await Promise.all([getAssetUrl('watermark'), getAssetUrl('watermark')]);
    expect(a).toBe('blob:aset-1');
    expect(b).toBe(a);
    expect(getReportAssetBlob).toHaveBeenCalledTimes(1);
  });

  test('nama aset tak dikenal → null tanpa permintaan; unggahan butuh survei & kunci', async () => {
    expect(await getAssetUrl('cover')).toBeNull();
    expect(getReportAssetBlob).not.toHaveBeenCalled();
    expect(await getUploadUrl('', 'k')).toBeNull();
    expect(await getUploadUrl('sv', 'k')).toMatch(/^blob:/);
  });

  test('kegagalan tidak dimemo (coba lagi saat dibuka berikutnya)', async () => {
    getReportAssetBlob.mockImplementationOnce(() => Promise.reject(new Error('x')));
    expect(await getAssetUrl('logo')).toBeNull();
    expect(await getAssetUrl('logo')).toMatch(/^blob:/);
    expect(getReportAssetBlob).toHaveBeenCalledTimes(2);
  });
});
