/**
 * Tab Gelombang (PLAN §5 WP6; data §9.13 + editor §11.3, disesuaikan ke bentuk
 * data §1): kode otomatis, tabel gelombang, dialog tautan, tabel & laci
 * pencocokan, kode ganda, peran baca. Fixture WP0 (sintetis).
 */
import { useState } from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import bundleFx from '../__fixtures__/bundle.json';
import matchFx from '../__fixtures__/matchReport.json';
import candidatesFx from '../__fixtures__/waveCandidates.json';
import WavesTab from '../tabs/WavesTab';
import { getWaveCandidates, matchWaves } from '../api';

vi.mock('../api', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, matchWaves: vi.fn(), getWaveCandidates: vi.fn() };
});

const SV = bundleFx.survey.id;
const OKT = 'f1c2a3b4-0000-4000-8000-000000000003';
const NOV1 = 'f1c2a3b4-0000-4000-8000-000000000002';
const SEP = 'f1c2a3b4-0000-4000-8000-000000000005';
const clone = (x) => JSON.parse(JSON.stringify(x));
const WAIT = { timeout: 3000 };

function Harness({ initial, canEdit = true, bundle = bundleFx, onSetKey, onNavigate, errors }) {
  const [draft, setDraft] = useState(initial);
  const setKey = (key, value) => {
    onSetKey(key, value);
    setDraft((d) => {
      const next = { ...d };
      if (value === null || value === undefined) delete next[key];
      else next[key] = value;
      return next;
    });
  };
  return <WavesTab surveyId={SV} canEdit={canEdit} bundle={bundle} draft={draft} setKey={setKey} onNavigate={onNavigate} errors={errors} />;
}

function setup({ draft = clone(bundleFx.config), canEdit = true, bundle = bundleFx, errors } = {}) {
  const onSetKey = vi.fn();
  const onNavigate = vi.fn();
  const utils = render(
    <Harness initial={draft} canEdit={canEdit} bundle={bundle} onSetKey={onSetKey} onNavigate={onNavigate} errors={errors} />,
  );
  return { ...utils, onSetKey, onNavigate };
}

const lastValue = (fn, key) => {
  const calls = fn.mock.calls.filter((c) => c[0] === key);
  return calls.length ? calls[calls.length - 1][1] : undefined;
};

/** MatchReport fixture + satu sel "review" (Perlu dicek). */
function reportWithReview() {
  const r = clone(matchFx);
  const q = r.questions.find((x) => x.question_id === 'q-rating');
  q.cells[OKT] = {
    status: 'review', applied: false, question_id: null, score: 0.72, text_score: 0.7, option_score: 0.8,
    candidates: [{ question_id: 'p2-puas', text: 'Seberapa puas Anda dengan layanan publik di daerah Anda?', score: 0.72 }],
    options: null,
  };
  return r;
}

beforeEach(() => {
  matchWaves.mockResolvedValue(clone(matchFx));
  getWaveCandidates.mockResolvedValue(clone(candidatesFx));
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('gelombang survei ini', () => {
  test('kode otomatis dari periode lapangan; ketik → manual; kembali ke otomatis', () => {
    const { onSetKey } = setup();
    const input = screen.getByLabelText('Kode gelombang survei ini');
    expect(input).toHaveAttribute('placeholder', 'Nov II 26');
    expect(screen.getByText('Otomatis: Nov II 26 (dari bulan periode lapangan)')).toBeInTheDocument();
    fireEvent.change(input, { target: { value: 'Nov B 26' } });
    expect(lastValue(onSetKey, 'waves').current_code).toBe('Nov B 26');
    expect(screen.getByText('Diubah manual')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke otomatis (Nov II 26)' }));
    // kembali sama dengan tersimpan → objek tersimpan apa adanya (tanpa perubahan semu)
    expect(lastValue(onSetKey, 'waves')).toBe(bundleFx.config.waves);
  });

  test('mengetik kode yang sama dengan otomatis lalu keluar → tetap otomatis', () => {
    const { onSetKey } = setup();
    const input = screen.getByLabelText('Kode gelombang survei ini');
    fireEvent.change(input, { target: { value: 'nov ii 26 ' } });
    fireEvent.blur(input, { target: { value: 'nov ii 26 ' } });
    expect(lastValue(onSetKey, 'waves').current_code ?? null).toBeNull();
  });

  test('mode survei & tautan ke tab Sampul', () => {
    const { onNavigate } = setup();
    expect(screen.getByText('Mode: Survei online')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '(atur di tab Sampul & Umum)' }));
    expect(onNavigate).toHaveBeenCalledWith({ tab: 'sampul' });
  });
});

describe('galat editor di tab ini (props errors)', () => {
  test('galat waves.* / question_map.* didaftar di atas tab; galat tab lain dan peran baca tidak', async () => {
    const errors = {
      'waves.items': 'Survei draf tidak bisa ditautkan',
      'question_map.q-puas': 'Pertanyaan rujukan tidak ditemukan',
      'cover.client': 'bukan milik tab ini',
    };
    const first = setup({ errors });
    const banner = screen.getAllByRole('alert').find((el) => el.textContent.includes('Perbaiki 2 isian di tab ini sebelum menyimpan:'));
    expect(within(banner).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Pertanyaan rujukan tidak ditemukan', 'Survei draf tidak bisa ditautkan',
    ]);
    expect(banner).not.toHaveTextContent('bukan milik tab ini');
    first.unmount();
    setup({ errors, canEdit: false });
    expect(screen.queryByText('Survei draf tidak bisa ditautkan')).toBeNull();
    await waitFor(() => expect(matchWaves).toHaveBeenCalled(), WAIT);
  });
});

describe('gelombang sebelumnya', () => {
  test('kosong → ajakan menautkan; tidak memanggil pencocokan', async () => {
    setup({ draft: { ...clone(bundleFx.config), waves: undefined, question_map: undefined } });
    expect(screen.getByText(/Belum ada gelombang sebelumnya\. Tautkan survei gelombang lalu/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '+ Tautkan survei sebelumnya' })).toBeEnabled();
    expect(screen.getByText('Tautkan survei sebelumnya untuk melihat pencocokan pertanyaan.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 700));
    expect(matchWaves).not.toHaveBeenCalled();
  });

  test('baris terbaru di atas; kode otomatis sebagai placeholder; baris manual', () => {
    const { container } = setup();
    const rows = [...container.querySelectorAll('[data-wave-row]')].map((r) => r.getAttribute('data-wave-row'));
    expect(rows).toEqual(['w_novi26', 'w_okt26', 'w_ags25']);
    expect(screen.getByLabelText('Kode gelombang Survei Contoh Kepuasan Layanan Publik [Nov I 26]')).toHaveAttribute('placeholder', 'Nov I 26');
    expect(screen.getByLabelText('Kode gelombang Survei Contoh Kepuasan Layanan Publik [Okt 26]')).toHaveAttribute('placeholder', 'Okt 26');
    expect(screen.getByLabelText('Kode gelombang (baris manual)')).toHaveValue('Ags 25');
    expect(screen.getByLabelText('Periode Ags 25')).toHaveValue('4-8 Agustus 2025');
    expect(screen.getByText('2-5 November 2026')).toBeInTheDocument();
    expect(screen.getByText('1.195')).toBeInTheDocument();
  });

  test('↑ menjadikan baris lebih baru (order ditulis ulang)', () => {
    const { onSetKey } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Pindahkan gelombang Okt 26 ke atas' }));
    const w = lastValue(onSetKey, 'waves');
    const ids = w.items.slice().sort((a, b) => a.order - b.order).map((it) => it.id);
    expect(ids).toEqual(['w_ags25', 'w_novi26', 'w_okt26']);
  });

  test('dialog tautan: kandidat, draf nonaktif, sudah terhubung; konfirmasi → baris baru lalu pencocokan ulang', async () => {
    const cands = clone(candidatesFx);
    cands.candidates.push({
      survey_id: SEP, title: 'Survei Contoh Kepuasan Layanan Publik [Sep 26]', status: 'inactive', type: 'daerah', mode: 'online',
      response_count: 1188, fieldwork: { start_date: '2026-09-14', end_date: '2026-09-17' }, suggested_code: 'Sep 26',
      linked: false, linkable: true, reason: null,
    });
    getWaveCandidates.mockResolvedValue(cands);
    const { onSetKey } = setup();
    await waitFor(() => expect(matchWaves).toHaveBeenCalledTimes(1), WAIT);

    fireEvent.click(screen.getByRole('button', { name: '+ Tautkan survei sebelumnya' }));
    const dialog = await screen.findByRole('dialog', { name: 'Tautkan survei sebelumnya' });
    await within(dialog).findByText('Survei Contoh Kepuasan Layanan Publik [Sep 26]');
    expect(getWaveCandidates).toHaveBeenCalledWith(SV, { q: undefined, limit: 100 }, expect.objectContaining({ signal: expect.anything() }));
    const draftBox = within(dialog).getByLabelText(/Survei Contoh Persiapan Gelombang Desember/);
    expect(draftBox).toBeDisabled();
    expect(within(dialog).getByText('Survei draf tidak bisa ditautkan')).toBeInTheDocument();
    expect(within(dialog).getAllByText('Sudah terhubung')).toHaveLength(2);
    expect(within(dialog).getByLabelText(/\[Okt 26\]/)).toBeChecked();
    expect(within(dialog).getByText('Kode usulan: Sep 26')).toBeInTheDocument();

    const confirm = within(dialog).getByRole('button', { name: 'Tautkan (0)' });
    expect(confirm).toBeDisabled();
    fireEvent.click(within(dialog).getByLabelText(/\[Sep 26\]/));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tautkan (1)' }));

    const w = lastValue(onSetKey, 'waves');
    expect(w.items).toHaveLength(4);
    const added = w.items.find((it) => it.survey_id === SEP);
    expect(added).toMatchObject({ code: null, order: 3, in_charts: true, in_history: true });
    expect(added.id).toMatch(/^w_/);
    expect(screen.queryByRole('dialog')).toBeNull();
    // baris baru langsung tampil dengan konteks kandidat (judul, kode otomatis)
    expect(screen.getByLabelText('Kode gelombang Survei Contoh Kepuasan Layanan Publik [Sep 26]')).toHaveAttribute('placeholder', 'Sep 26');
    await waitFor(() => expect(matchWaves).toHaveBeenCalledTimes(2), WAIT);
    const [id, body, opts] = matchWaves.mock.calls[1];
    expect(id).toBe(SV);
    expect(body.waves.items.map((it) => it.survey_id)).toContain(SEP);
    expect(body.question_map).toEqual(bundleFx.config.question_map);
    expect(opts.signal).toBeDefined();
  });

  test('dialog tautan membatasi 24 gelombang', async () => {
    const draft = clone(bundleFx.config);
    draft.waves.items = Array.from({ length: 23 }, (_, i) => ({ id: `w_m${i}`, survey_id: null, code: `G${i}`, order: i, in_charts: false, in_history: true }));
    const cands = { current: candidatesFx.current, candidates: [
      { survey_id: 'a1', title: 'Survei A', status: 'inactive', linkable: true, fieldwork: {} },
      { survey_id: 'a2', title: 'Survei B', status: 'inactive', linkable: true, fieldwork: {} },
    ] };
    getWaveCandidates.mockResolvedValue(cands);
    setup({ draft });
    fireEvent.click(screen.getByRole('button', { name: '+ Tautkan survei sebelumnya' }));
    const dialog = await screen.findByRole('dialog');
    await within(dialog).findByText('Survei A');
    fireEvent.click(within(dialog).getByLabelText(/Survei A/));
    expect(within(dialog).getByLabelText(/Survei B/)).toBeDisabled();
    expect(within(dialog).getByText('Maksimal 24 gelombang.')).toBeInTheDocument();
  });

  test('lepas gelombang yang punya padanan manual → konfirmasi, lalu peta dipangkas', () => {
    const { onSetKey } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Lepas gelombang Okt 26' }));
    const dlg = screen.getByRole('dialog', { name: "Lepas gelombang 'Okt 26'?" });
    expect(dlg).toHaveTextContent('1 padanan yang Anda pilih manual akan hilang.');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Lepas gelombang' }));
    expect(lastValue(onSetKey, 'waves').items.map((it) => it.id)).toEqual(['w_ags25', 'w_novi26']);
    expect(lastValue(onSetKey, 'question_map')).toEqual({});
  });

  test('lepas gelombang tanpa padanan manual → langsung', () => {
    const { onSetKey } = setup();
    fireEvent.click(screen.getByRole('button', { name: 'Lepas gelombang Nov I 26' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(lastValue(onSetKey, 'waves').items.map((it) => it.id)).toEqual(['w_ags25', 'w_okt26']);
    expect(onSetKey.mock.calls.some((c) => c[0] === 'question_map')).toBe(false);
  });

  test('baris manual: tambah → wajib berkode', () => {
    const { onSetKey } = setup();
    fireEvent.click(screen.getByRole('button', { name: '+ Tambah baris riwayat manual' }));
    const w = lastValue(onSetKey, 'waves');
    expect(w.items).toHaveLength(4);
    expect(w.items.find((it) => it.order === 0)).toMatchObject({ survey_id: null, code: null, in_charts: false });
    expect(screen.getByText('Kode gelombang wajib diisi untuk baris manual')).toBeInTheDocument();
  });

  test('survei tertaut yang sudah dihapus: hanya aksi Lepas', () => {
    const bundle = clone(bundleFx);
    bundle.waves_context = bundle.waves_context.map((c) => (c.survey_id === NOV1
      ? { survey_id: NOV1, exists: false, title: null, status: null, start_date: null, end_date: null, n: null, mode: null, suggested_code: null }
      : c));
    const { container } = setup({ bundle });
    const row = container.querySelector('[data-wave-row="w_novi26"]');
    expect(within(row).getByText('Survei sudah dihapus')).toBeInTheDocument();
    expect(within(row).queryByRole('textbox')).toBeNull();
    expect(within(row).queryByRole('combobox')).toBeNull();
    expect(within(row).queryByRole('checkbox')).toBeNull();
    const buttons = within(row).getAllByRole('button');
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).toHaveAccessibleName(/^Lepas gelombang /);
  });

  test('kode ganda → galat + "Pakai kode otomatis"', () => {
    const draft = clone(bundleFx.config);
    draft.waves.current_code = 'Okt 26';
    draft.waves.items = draft.waves.items.map((it) => (it.id === 'w_okt26' ? { ...it, code: 'okt 26' } : it));
    const { onSetKey } = setup({ draft });
    expect(screen.getByText("Kode gelombang 'Okt 26' dipakai dua kali.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pakai kode otomatis' }));
    const w = lastValue(onSetKey, 'waves');
    expect(w.current_code).toBeNull();
    expect(w.items.find((it) => it.id === 'w_okt26').code).toBeNull();
    expect(screen.queryByText(/dipakai dua kali/)).toBeNull();
  });

  test('batas tampilan dijepit ke rentang', () => {
    const { onSetKey } = setup();
    const input = screen.getByLabelText('Maks. gelombang di grafik batang');
    fireEvent.change(input, { target: { value: '12' } });
    fireEvent.blur(input);
    expect(lastValue(onSetKey, 'waves').chart_max).toBe(8);
  });
});

describe('pencocokan pertanyaan', () => {
  test('memanggil waves/match dengan draf setelah jeda; chip per status', async () => {
    setup();
    expect(matchWaves).not.toHaveBeenCalled();
    await screen.findByText('Ringkasan: 8 cocok · 0 perlu dicek · 5 tidak ditemukan · 1 manual', {}, WAIT);
    const [, body] = matchWaves.mock.calls[0];
    // hanya baris tertaut (lama → baru); kode/periode/metode tidak dikirim
    expect(body).toEqual({
      waves: { items: [
        { survey_id: OKT, code: null, order: 0, in_charts: true },
        { survey_id: NOV1, code: null, order: 1, in_charts: true },
      ] },
      question_map: bundleFx.config.question_map,
    });
    expect(screen.getAllByRole('button', { name: /dengan gelombang Okt 26: Cocok 100%/ }).length).toBeGreaterThan(0);
    expect(screen.getByRole('button', { name: /^Pencocokan "Bagaimana kondisi ekonomi.*gelombang Okt 26: Dikonfirmasi$/ })).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /: Tidak ditemukan$/ }).length).toBe(5);
  });

  test('saringan "Perlu dicek" hanya menampilkan baris yang perlu dicek', async () => {
    matchWaves.mockResolvedValue(reportWithReview());
    const { container } = setup();
    await screen.findByText(/Ringkasan: 8 cocok · 1 perlu dicek · 4 tidak ditemukan/, {}, WAIT);
    expect(screen.getByRole('button', { name: /: Perlu dicek 72%$/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Perlu dicek (1)' }));
    expect(screen.getByRole('button', { name: 'Perlu dicek (1)' })).toHaveAttribute('aria-pressed', 'true');
    const rows = [...container.querySelectorAll('[data-match-row]')].map((r) => r.getAttribute('data-match-row'));
    expect(rows).toEqual(['q-rating']);
    fireEvent.click(screen.getByRole('button', { name: 'Semua (7)' }));
    expect(container.querySelectorAll('[data-match-row]')).toHaveLength(7);
  });

  test('laci: opsi tidak disentuh → string pendek', async () => {
    const { onSetKey } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /^Pencocokan "Seberapa puas.*gelombang Okt 26/ }, WAIT));
    const dlg = screen.getByRole('dialog', { name: 'Pencocokan dengan Okt 26' });
    expect(within(dlg).getByText('Seberapa puas Anda terhadap layanan publik di daerah Anda?')).toBeInTheDocument();
    const select = within(dlg).getByLabelText('Padanan di Okt 26');
    expect(select).toHaveValue('__auto__');
    expect(within(dlg).getByRole('option', { name: /^Otomatis — Seberapa puas.*\(95%\)$/ })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'p2-puas' } });
    expect(within(dlg).getByLabelText('Sangat puas')).toHaveValue('1');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Terapkan' }));
    expect(lastValue(onSetKey, 'question_map')).toEqual({ ...bundleFx.config.question_map, 'q-puas': { [OKT]: 'p2-puas' } });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  test('laci: opsi diubah → objek {question_id, options, rows}', async () => {
    const { onSetKey } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /^Pencocokan "Seberapa puas.*gelombang Nov I 26/ }, WAIT));
    const dlg = screen.getByRole('dialog', { name: 'Pencocokan dengan Nov I 26' });
    fireEvent.change(within(dlg).getByLabelText('Padanan di Nov I 26'), { target: { value: 'p1-puas' } });
    fireEvent.change(within(dlg).getByLabelText('Tidak tahu'), { target: { value: '' } });
    expect(within(dlg).getByText('Belum dipetakan:')).toBeInTheDocument();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Terapkan' }));
    expect(lastValue(onSetKey, 'question_map')['q-puas']).toEqual({
      [NOV1]: { question_id: 'p1-puas', options: { 1: ['1'], 2: ['2'], 3: ['3'], 4: ['4'], 8: [] }, rows: {} },
    });
  });

  test('laci: "Tidak ada padanan" → null', async () => {
    const { onSetKey } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /^Pencocokan "Seberapa puas.*gelombang Okt 26/ }, WAIT));
    const dlg = screen.getByRole('dialog');
    fireEvent.change(within(dlg).getByLabelText('Padanan di Okt 26'), { target: { value: '__none__' } });
    fireEvent.click(within(dlg).getByRole('button', { name: 'Terapkan' }));
    expect(lastValue(onSetKey, 'question_map')['q-puas']).toEqual({ [OKT]: null });
  });

  test('laci: "Kembalikan ke otomatis" menghapus kunci', async () => {
    const { onSetKey } = setup();
    fireEvent.click(await screen.findByRole('button', { name: /^Pencocokan "Bagaimana kondisi ekonomi.*gelombang Okt 26/ }, WAIT));
    const dlg = screen.getByRole('dialog', { name: 'Pencocokan dengan Okt 26' });
    expect(within(dlg).getByLabelText('Padanan di Okt 26')).toHaveValue('p2-arah');
    fireEvent.click(within(dlg).getByRole('button', { name: 'Kembalikan ke otomatis' }));
    expect(lastValue(onSetKey, 'question_map')).toEqual({});
  });

  test('baris manual tanpa kode & mengetik kode tidak mengganggu pencocokan', async () => {
    setup();
    await screen.findByText(/^Ringkasan: 8 cocok/, {}, WAIT);
    expect(matchWaves).toHaveBeenCalledTimes(1);
    // baris manual baru (kode kosong = 422 di server bila ikut dikirim)
    fireEvent.click(screen.getByRole('button', { name: '+ Tambah baris riwayat manual' }));
    fireEvent.change(screen.getByLabelText('Kode gelombang Survei Contoh Kepuasan Layanan Publik [Okt 26]'), { target: { value: 'Okt X 26' } });
    fireEvent.change(screen.getByLabelText('Kode gelombang survei ini'), { target: { value: 'Okt X 26' } });
    await new Promise((r) => setTimeout(r, 700));
    expect(matchWaves).toHaveBeenCalledTimes(1);
    // urutan baris tertaut berubah → pencocokan ulang, tetap tanpa baris manual
    fireEvent.click(screen.getByRole('button', { name: 'Pindahkan gelombang Okt X 26 ke atas' }));
    await waitFor(() => expect(matchWaves).toHaveBeenCalledTimes(2), WAIT);
    expect(matchWaves.mock.calls[1][1].waves.items.map((it) => it.survey_id)).toEqual([NOV1, OKT]);
    expect(matchWaves.mock.calls[1][1].waves.items.every((it) => it.code === null)).toBe(true);
  });

  test('tautan dalam ?q= memfokus baris sekali; pencocokan ulang tidak merebut fokus', async () => {
    window.history.replaceState(null, '', '/?tab=gelombang&q=q-puas');
    const { container } = setup();
    await screen.findByText(/^Ringkasan: 8 cocok/, {}, WAIT);
    const row = container.querySelector('[data-match-row="q-puas"]');
    await waitFor(() => expect(row.contains(document.activeElement)).toBe(true));
    const mover = screen.getByRole('button', { name: 'Pindahkan gelombang Okt 26 ke atas' });
    mover.focus();
    fireEvent.click(mover);
    await waitFor(() => expect(matchWaves).toHaveBeenCalledTimes(2), WAIT);
    await new Promise((r) => setTimeout(r, 50));
    expect(row.contains(document.activeElement)).toBe(false);
  });

  test('galat pencocokan → banner dengan "Coba lagi"', async () => {
    matchWaves.mockRejectedValueOnce({ response: { status: 500, data: { error: 'Server sibuk' } } });
    setup();
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Pencocokan otomatis gagal: Server sibuk.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }));
    await screen.findByText(/^Ringkasan: 8 cocok/, {}, WAIT);
  });
});

describe('peran baca', () => {
  test('tanpa tombol ubah; pencocokan memakai konfigurasi tersimpan (badan kosong)', async () => {
    const { container } = setup({ canEdit: false });
    expect(screen.queryByRole('button', { name: '+ Tautkan survei sebelumnya' })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tambah baris riwayat manual/ })).toBeNull();
    expect(screen.queryByLabelText('Kode gelombang survei ini')).toBeNull();
    expect(container.querySelectorAll('input[type="text"]')).toHaveLength(0);
    expect(screen.queryByRole('button', { name: /^Lepas gelombang/ })).toBeNull();
    expect(screen.getByText('Nov II 26')).toBeInTheDocument();
    await screen.findByText(/^Ringkasan: 8 cocok/, {}, WAIT);
    expect(matchWaves.mock.calls[0][1]).toEqual({});
    expect(screen.queryByRole('button', { name: /^Pencocokan "/ })).toBeNull();
    expect(screen.getAllByText('Dikonfirmasi').length).toBeGreaterThan(0);
  });
});
