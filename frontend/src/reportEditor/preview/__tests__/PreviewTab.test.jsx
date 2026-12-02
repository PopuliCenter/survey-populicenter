/**
 * Tab Pratinjau + useDeckPreview dengan fixture dek WP0 (sintetis).
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import deckRes from '../../__fixtures__/deck.json';
import PreviewTab from '../../tabs/PreviewTab';
import { getDeckSpec } from '../../api';
import { resetAssetCache } from '../assets';
import {
  autoTextsFromDeck, draftFingerprint, fingerprint, narrativeHashClient, previewRelevant, resetDeckPreviewCache,
  stableStringify,
} from '../../hooks/useDeckPreview';

vi.mock('../../api', async (importOriginal) => {
  const mod = await importOriginal();
  return {
    ...mod,
    getDeckSpec: vi.fn(),
    getReportAssetBlob: vi.fn(() => new Promise(() => {})),
    getCoverImageBlob: vi.fn(() => new Promise(() => {})),
  };
});

const SV = 'f1c2a3b4-0000-4000-8000-000000000001';
const N = deckRes.deck.slides.length;

function setup(props = {}) {
  const onNavigate = vi.fn();
  const onAutoTexts = vi.fn();
  const all = { surveyId: SV, canEdit: true, draft: { version: 2, rev: 4 }, dirty: false, onNavigate, onAutoTexts, ...props };
  const utils = render(<PreviewTab {...all} />);
  return { ...utils, onNavigate, onAutoTexts, props: all };
}

const thumbs = () => screen.getAllByRole('button', { name: /^Slide \d+: / });

// Dek fixture (layoutDeck asli) tanpa peringatan tata letak; tes penyaring memakai satu
// peringatan sintetis pada slide garis tren.
const CROWDED = {
  code: 'LABELS_CROWDED',
  level: 'warning',
  message: 'Label grafik tren slide 6 padat; sebagian label mungkin bertumpuk.',
  slideKey: 'q:q-arah',
  context: { no: 6 },
};
const withWarning = { ...deckRes, warnings: [CROWDED], deck: { ...deckRes.deck, warnings: [CROWDED] } };

beforeEach(() => {
  resetAssetCache();
  resetDeckPreviewCache();
  getDeckSpec.mockResolvedValue(deckRes);
});

afterEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe('PreviewTab', () => {
  test('memuat dek draf dan menampilkan satu gambar kecil per slide', async () => {
    const { props } = setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    expect(getDeckSpec).toHaveBeenCalledTimes(1);
    const [id, body, opts] = getDeckSpec.mock.calls[0];
    expect(id).toBe(SV);
    expect(body).toEqual({ config: props.draft });
    expect(opts.signal).toBeDefined();
    expect(screen.getByRole('button', { name: `Slide 1: ${deckRes.deck.slides[0].title}` })).toHaveAttribute('aria-current', 'true');
    expect(screen.getByText(`${N} slide · ${deckRes.warnings.length} peringatan`)).toBeInTheDocument();
    expect(screen.getByText(/Pemisah desimal di grafik PowerPoint mengikuti bahasa Office \(Indonesia: 38,3\)/)).toBeInTheDocument();
  });

  test('peran baca tidak mengirim draf dan tidak pernah basi', async () => {
    const { rerender, props } = setup({ canEdit: false });
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    expect(getDeckSpec.mock.calls[0][1]).toEqual({ config: undefined });
    rerender(<PreviewTab {...props} draft={{ version: 2, rev: 5 }} />);
    expect(screen.queryByText('Ada perubahan sejak pratinjau dibuat.')).toBeNull();
  });

  test('narasi otomatis dari dek diteruskan lewat onAutoTexts', async () => {
    const { onAutoTexts } = setup();
    await waitFor(() => expect(onAutoTexts).toHaveBeenCalledTimes(1));
    const map = onAutoTexts.mock.calls[0][0];
    expect(Object.keys(map).sort()).toEqual(['q-arah', 'q-matrix', 'q-puas', 'q-rating', 'xt:q-puas:bd_gender']);
    expect(map['q-rating'].text).toMatch(/^Sebanyak 72,8 persen/);
    // hash = narrativeHash server (sha1 teks dinormalisasi, 12 hex) — sama dengan bundel
    expect(map['q-puas'].hash).toBe('e207ca115848');
    expect(map['xt:q-puas:bd_gender'].hash).toBe('4578514d0464');
  });

  test('memilih slide → penampil "Slide 2 dari N" dan ?slide= lewat onNavigate', async () => {
    const { onNavigate } = setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    fireEvent.click(screen.getByRole('button', { name: 'Slide 2: METODE SURVEI' }));
    expect(screen.getByText(`Slide 2 dari ${N}`)).toBeInTheDocument();
    expect(onNavigate).toHaveBeenCalledWith({ tab: 'pratinjau', slide: 'methodology' });
    fireEvent.click(screen.getByRole('button', { name: 'Berikutnya ›' }));
    expect(screen.getByText(`Slide 3 dari ${N}`)).toBeInTheDocument();
  });

  test('"Ubah di editor" membuka tab yang tepat', async () => {
    const { onNavigate } = setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    fireEvent.click(screen.getByRole('button', { name: /^Slide 2: / }));
    fireEvent.click(screen.getByRole('button', { name: 'Ubah di editor' }));
    expect(onNavigate).toHaveBeenLastCalledWith({ tab: 'metodologi' });

    fireEvent.click(screen.getByRole('button', { name: /^Slide 5: / }));
    fireEvent.click(screen.getByRole('button', { name: 'Ubah di editor' }));
    expect(onNavigate).toHaveBeenLastCalledWith({ tab: 'isi', q: 'q-puas' });

    fireEvent.click(screen.getByRole('button', { name: /^Slide 10: / }));
    fireEvent.click(screen.getByRole('button', { name: 'Ubah di editor' }));
    expect(onNavigate).toHaveBeenLastCalledWith({ tab: 'silang', ct: 'q-puas|bd_gender' });
  });

  test('"Lihat data grafik" memakai koma desimal', async () => {
    setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    fireEvent.click(screen.getByRole('button', { name: /^Slide 5: / }));
    const details = screen.getByText('Lihat data grafik').closest('details');
    const table = within(details).getByRole('table');
    expect(within(table).getByRole('columnheader', { name: 'Nov II 26' })).toBeInTheDocument();
    expect(within(table).getAllByRole('cell').map((c) => c.textContent)).toContain('38,3');
    expect(within(table).getAllByRole('cell').map((c) => c.textContent)).toContain('15,0');
  });

  test('narasi manual basi diberi tanda di penampil', async () => {
    setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    fireEvent.click(screen.getByRole('button', { name: /^Slide 7: / }));
    expect(screen.getByText(/Narasi diubah manual dan datanya sudah berubah/)).toBeInTheDocument();
  });

  test('draf berubah → banner basi; "Perbarui pratinjau" mengirim draf terbaru', async () => {
    const { rerender, props } = setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    expect(screen.queryByText('Ada perubahan sejak pratinjau dibuat.')).toBeNull();
    const next = { version: 2, rev: 4, mode: 'online' };
    rerender(<PreviewTab {...props} draft={next} dirty />);
    expect(screen.getByText('Ada perubahan sejak pratinjau dibuat.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Perbarui pratinjau' }));
    await waitFor(() => expect(getDeckSpec).toHaveBeenCalledTimes(2));
    expect(getDeckSpec.mock.calls[1][1]).toEqual({ config: next });
    await waitFor(() => expect(screen.queryByText('Ada perubahan sejak pratinjau dibuat.')).toBeNull());
  });

  test('draf sama dengan urutan kunci berbeda tidak dianggap basi', async () => {
    const draft = { a: 1, b: { c: 2, d: 3 } };
    const { rerender, props } = setup({ draft });
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    rerender(<PreviewTab {...props} draft={{ b: { d: 3, c: 2 }, a: 1 }} />);
    expect(screen.queryByText('Ada perubahan sejak pratinjau dibuat.')).toBeNull();
  });

  test('Simpan hanya menulis ulang kunci milik server → pratinjau tidak dianggap basi', async () => {
    const draft = {
      version: 2, rev: 4, updated_at: '2026-11-30T03:00:00.000Z', updated_by: { id: 'u1', email: 'a@example.org' },
      mode: 'online',
      narratives: { 'q-puas': 'Narasi saya.' },
      narrative_meta: { 'q-puas': { basis_hash: 'e207ca115848', edited_at: '2026-11-30T02:59:00.000Z' } },
    };
    const { rerender, props } = setup({ draft });
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    // respons PUT: rev, updated_at, updated_by, edited_at berubah; isi dek sama
    const afterSave = {
      ...draft, rev: 5, updated_at: '2026-11-30T03:05:00.000Z', updated_by: { id: 'u2', email: 'b@example.org' },
      narrative_meta: { 'q-puas': { basis_hash: 'e207ca115848', edited_at: '2026-11-30T03:05:00.000Z' } },
    };
    rerender(<PreviewTab {...props} draft={afterSave} />);
    expect(screen.queryByText('Ada perubahan sejak pratinjau dibuat.')).toBeNull();
    // basis_hash memang memengaruhi dek (status narasi basi) → tetap terdeteksi
    rerender(<PreviewTab {...props} draft={{ ...afterSave, narrative_meta: { 'q-puas': { basis_hash: '000000000000' } } }} />);
    expect(screen.getByText('Ada perubahan sejak pratinjau dibuat.')).toBeInTheDocument();
  });

  test('galat → banner dengan "Coba lagi"; dek lama tetap tampil', async () => {
    getDeckSpec.mockRejectedValueOnce({ response: { status: 500, data: { error: 'Gagal menyusun laporan' } } });
    setup();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Pratinjau gagal dibuat: Gagal menyusun laporan. Anda tetap bisa mengunduh PPTX.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }));
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    expect(screen.queryByRole('alert')).toBeNull();
  });

  test('memuat lama → "Menyusun pratinjau… N detik" setelah 3 detik', async () => {
    vi.useFakeTimers();
    getDeckSpec.mockImplementation(() => new Promise(() => {}));
    setup();
    expect(screen.getByRole('status')).toHaveTextContent('Menyusun pratinjau…');
    await act(async () => { vi.advanceTimersByTime(4000); });
    expect(screen.getByRole('status')).toHaveTextContent('Menyusun pratinjau… 4 detik');
  });

  test('dek kosong → ajakan memeriksa Isi Laporan', async () => {
    getDeckSpec.mockResolvedValueOnce({ deck: { ...deckRes.deck, slides: [] }, warnings: [] });
    const { onNavigate } = setup();
    expect(await screen.findByText('Tidak ada slide yang ditampilkan. Periksa pengaturan di tab Isi Laporan.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Buka Isi Laporan' }));
    expect(onNavigate).toHaveBeenCalledWith({ tab: 'isi' });
  });

  test('"Hanya yang ada peringatan" menyaring gambar kecil', async () => {
    getDeckSpec.mockResolvedValue(withWarning);
    setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    expect(screen.getByText(`${N} slide · 1 peringatan`)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hanya yang ada peringatan' }));
    expect(thumbs()).toHaveLength(1);
    expect(thumbs()[0]).toHaveAccessibleName(/^Slide 6: /);
  });

  test('membuka tab lagi tanpa perubahan draf memakai dek terakhir (tanpa menyusun ulang)', async () => {
    const first = setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    expect(getDeckSpec).toHaveBeenCalledTimes(1);
    first.unmount();

    // tab dibuka lagi, draf sama → dek langsung tampil, tidak ada permintaan baru
    const again = setup({ draft: { rev: 4, version: 2 } });
    expect(thumbs()).toHaveLength(N);
    expect(getDeckSpec).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Ada perubahan sejak pratinjau dibuat.')).toBeNull();
    again.unmount();

    // draf berubah → disusun ulang; dek lama tetap tampil selama memuat
    getDeckSpec.mockImplementationOnce(() => new Promise(() => {}));
    setup({ draft: { version: 2, rev: 4, mode: 'online' } });
    expect(getDeckSpec).toHaveBeenCalledTimes(2);
    expect(thumbs()).toHaveLength(N);
    expect(screen.getByRole('status')).toHaveTextContent('Menyusun pratinjau…');
  });

  test('luapan teks terdeteksi dilaporkan untuk slide yang sedang dibuka (juga setelah berpindah)', async () => {
    const sh = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'scrollHeight');
    const ch = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'clientHeight');
    Object.defineProperty(HTMLElement.prototype, 'scrollHeight', { configurable: true, get() { return 400; } });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', { configurable: true, get() { return 20; } });
    try {
      setup();
      await waitFor(() => expect(thumbs()).toHaveLength(N));
      const list = () => screen.queryByRole('list', { name: 'Peringatan slide ini' });
      await waitFor(() => expect(list()).toHaveTextContent("Teks 'judul sampul' melebihi kotak di slide."));
      fireEvent.click(screen.getByRole('button', { name: /^Slide 5: / }));
      await waitFor(() => expect(list()).toHaveTextContent("Teks 'narasi' melebihi kotak di slide."));
      expect(list()).not.toHaveTextContent('judul sampul');
    } finally {
      if (sh) Object.defineProperty(HTMLElement.prototype, 'scrollHeight', sh);
      else delete HTMLElement.prototype.scrollHeight;
      if (ch) Object.defineProperty(HTMLElement.prototype, 'clientHeight', ch);
      else delete HTMLElement.prototype.clientHeight;
    }
  });

  test('tombol panah kanan/kiri di penampil berganti slide', async () => {
    setup();
    await waitFor(() => expect(thumbs()).toHaveLength(N));
    const viewer = screen.getByRole('region', { name: /^Penampil slide 1:/ });
    fireEvent.keyDown(viewer, { key: 'ArrowRight' });
    expect(screen.getByText(`Slide 2 dari ${N}`)).toBeInTheDocument();
    fireEvent.keyDown(screen.getByRole('region', { name: /^Penampil slide 2:/ }), { key: 'ArrowLeft' });
    expect(screen.getByText(`Slide 1 dari ${N}`)).toBeInTheDocument();
  });
});

describe('useDeckPreview — fungsi murni', () => {
  test('stableStringify tidak bergantung urutan kunci', () => {
    expect(stableStringify({ b: 1, a: [1, { d: 2, c: 3 }] })).toBe(stableStringify({ a: [1, { c: 3, d: 2 }], b: 1 }));
    expect(fingerprint({ a: 1 })).not.toBe(fingerprint({ a: 2 }));
  });

  test('draftFingerprint mengabaikan pembukuan server, tidak mengubah masukan', () => {
    const d = { version: 2, rev: 1, updated_at: 'x', updated_by: { id: 'u' }, _meta: {}, mode: 'online',
      narrative_meta: { a: { basis_hash: 'h1', edited_at: 't1' } } };
    const copy = JSON.parse(JSON.stringify(d));
    expect(previewRelevant(d)).toEqual({ mode: 'online', narrative_meta: { a: { basis_hash: 'h1' } } });
    expect(d).toEqual(copy);
    expect(draftFingerprint(d)).toBe(draftFingerprint({ mode: 'online', rev: 9, narrative_meta: { a: { basis_hash: 'h1', edited_at: 't2' } } }));
    expect(draftFingerprint(d)).not.toBe(draftFingerprint({ ...d, mode: 'tatap_muka' }));
    expect(draftFingerprint(null)).toBe(fingerprint(null));
  });

  test('narrativeHashClient = sha1 teks dinormalisasi spasi, 12 hex', async () => {
    expect(await narrativeHashClient('  a \n b ')).toBe(await narrativeHashClient('a b'));
    expect(await narrativeHashClient('a b')).toMatch(/^[0-9a-f]{12}$/);
  });

  test('autoTextsFromDeck hanya mengambil slide bernarasi', () => {
    const map = autoTextsFromDeck(deckRes.deck);
    expect(map['xt:q-puas:bd_gender'].text).toMatch(/^Persentase "Sangat puas \+ Puas"/);
    expect(map.cover).toBeUndefined();
    expect(autoTextsFromDeck(null)).toEqual({});
  });
});
