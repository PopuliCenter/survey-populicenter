/**
 * Tab Tabel Silang (PLAN §5 WP6; data §9.13 + editor §11.3, disesuaikan ke
 * bentuk data §1 / C21): status blok, jumlah slide, chip kategori per target,
 * n kecil, saran otomatis, skema wilayah, pengelompokan, pratinjau tabel &
 * narasi pasangan (kunci xt:). Fixture WP0 (sintetis).
 */
import { useState } from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import bundleFx from '../__fixtures__/bundle.json';
import previewFx from '../__fixtures__/crosstabPreview.json';
import sourcesFx from '../__fixtures__/crosstabSources.json';
import CrosstabTab from '../tabs/CrosstabTab';
import { getCrosstabSources, previewCrosstabs } from '../api';

vi.mock('../api', async (importOriginal) => {
  const mod = await importOriginal();
  return { ...mod, getCrosstabSources: vi.fn(), previewCrosstabs: vi.fn() };
});

const SV = bundleFx.survey.id;
const clone = (x) => JSON.parse(JSON.stringify(x));
const WAIT = { timeout: 3000 };
const XT = 'xt:q-puas:bd_gender';

function Harness({ initial, canEdit = true, onSetKey, onSetNarrative, onNavigate, errors }) {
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
  const setNarrative = (key, text, hash) => {
    onSetNarrative(key, text, hash);
    setDraft((d) => {
      const narratives = { ...(d.narratives || {}) };
      const meta = { ...(d.narrative_meta || {}) };
      if (text === null) {
        delete narratives[key];
        delete meta[key];
      } else {
        narratives[key] = text;
        if (hash) meta[key] = { basis_hash: hash };
      }
      return { ...d, narratives, narrative_meta: meta };
    });
  };
  return (
    <CrosstabTab
      surveyId={SV}
      canEdit={canEdit}
      bundle={bundleFx}
      draft={draft}
      setKey={setKey}
      setNarrative={setNarrative}
      onNavigate={onNavigate}
      errors={errors}
    />
  );
}

function setup({ draft = clone(bundleFx.config), canEdit = true, errors } = {}) {
  const onSetKey = vi.fn();
  const onSetNarrative = vi.fn();
  const onNavigate = vi.fn();
  const utils = render(
    <Harness initial={draft} canEdit={canEdit} onSetKey={onSetKey} onSetNarrative={onSetNarrative} onNavigate={onNavigate} errors={errors} />,
  );
  return { ...utils, onSetKey, onSetNarrative, onNavigate };
}

const lastCt = (fn) => {
  const calls = fn.mock.calls.filter((c) => c[0] === 'crosstabs');
  return calls.length ? calls[calls.length - 1][1] : undefined;
};

function draftWith(crosstabs, extra = {}) {
  return { ...clone(bundleFx.config), crosstabs, ...extra };
}

beforeEach(() => {
  getCrosstabSources.mockResolvedValue(clone(sourcesFx));
  previewCrosstabs.mockResolvedValue(clone(previewFx));
  window.history.replaceState(null, '', '/');
});

afterEach(() => {
  vi.clearAllMocks();
});

describe('status & jumlah slide', () => {
  test('status blok dari Isi Laporan + tautan; jumlah pasangan & pembatas', async () => {
    const { onNavigate } = setup();
    expect(screen.getByText('Slide tabulasi silang: Aktif')).toBeInTheDocument();
    expect(screen.getByText('Akan dibuat 1 slide tabel silang + 1 slide pembatas.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'atur di Isi Laporan' }));
    expect(onNavigate).toHaveBeenCalledWith({ tab: 'isi' });
    await screen.findByText('KATEGORI JENIS KELAMIN: INDIKATIF', {}, WAIT);
  });

  test('blok dimatikan di Isi Laporan → Nonaktif', () => {
    setup({ draft: draftWith(clone(bundleFx.config.crosstabs), { slides: { enabled: { crosstabs: false } } }) });
    expect(screen.getByText('Slide tabulasi silang: Nonaktif')).toBeInTheDocument();
  });

  test('chip kategori per target: menyalakan semua → breakdown_ids null; jumlah ikut berubah', () => {
    const { onSetKey } = setup();
    const group = screen.getByRole('group', { name: /^Kategori pembanding untuk P4\. Seberapa puas/ });
    const age = within(group).getByRole('button', { name: 'Kelompok Usia' });
    expect(age).toHaveAttribute('aria-pressed', 'false');
    fireEvent.click(age);
    expect(lastCt(onSetKey).targets[0].breakdown_ids).toBeNull();
    expect(screen.getByText('Akan dibuat 2 slide tabel silang + 1 slide pembatas.')).toBeInTheDocument();
    fireEvent.click(within(group).getByRole('button', { name: 'Jenis Kelamin' }));
    expect(lastCt(onSetKey).targets[0].breakdown_ids).toEqual(['bd_age']);
  });

  test('pembatas dimatikan: show_dividers false disimpan; dinyalakan lagi → kunci dihapus', () => {
    const { onSetKey } = setup();
    const box = screen.getByLabelText('Slide pembatas per pertanyaan yang dirinci');
    fireEvent.click(box);
    expect(lastCt(onSetKey).show_dividers).toBe(false);
    expect(screen.getByText('Akan dibuat 1 slide tabel silang.')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Slide pembatas per pertanyaan yang dirinci'));
    expect(lastCt(onSetKey)).toBe(bundleFx.config.crosstabs);
  });

  test('ambang n kecil dijepit 0..1000', () => {
    const { onSetKey } = setup();
    const input = screen.getByLabelText('Batas n kecil');
    fireEvent.change(input, { target: { value: '5000' } });
    fireEvent.blur(input);
    expect(lastCt(onSetKey).low_n_threshold).toBe(1000);
  });
});

describe('pertanyaan yang dirinci', () => {
  test('target & kategori tidak boleh pertanyaan yang sama', async () => {
    const { onSetKey } = setup();
    await waitFor(() => expect(getCrosstabSources).toHaveBeenCalled());
    fireEvent.click(await screen.findByLabelText(/^P1\. Jenis kelamin responden/));
    const added = lastCt(onSetKey).targets[1];
    expect(added).toEqual({ question_id: 'q-gender', matrix_row: null, breakdown_ids: null, column_groups: null, title: null });
    const group = screen.getByRole('group', { name: /^Kategori pembanding untuk P1\. Jenis kelamin/ });
    const same = within(group).getByRole('button', { name: /Jenis Kelamin/ });
    expect(same).toBeDisabled();
    expect(same).toHaveAttribute('aria-pressed', 'false');
    expect(same).toHaveTextContent('sama dengan pertanyaan ini');
    expect(screen.getByText('Akan dibuat 2 slide tabel silang + 2 slide pembatas.')).toBeInTheDocument();
    // pertanyaan yang sedang dirinci tidak ditawarkan sebagai kategori baru
    const add = screen.getByLabelText('+ Kategori pembanding');
    const opts = within(add).getAllByRole('option').map((o) => o.textContent);
    expect(opts).not.toContain('Seberapa puas Anda terhadap layanan publik di daerah Anda?');
    expect(opts).toContain('Provinsi tempat tinggal responden');
  });

  test('matriks: satu baris per pertanyaan (server menolak target ganda)', async () => {
    const { onSetKey } = setup();
    fireEvent.click(await screen.findByLabelText(/^P7\. Bagaimana penilaian Anda terhadap fasilitas/));
    expect(lastCt(onSetKey).targets[1]).toMatchObject({ question_id: 'q-matrix', matrix_row: 'Kebersihan' });
    fireEvent.change(screen.getByLabelText('Baris matriks'), { target: { value: 'Keamanan' } });
    expect(lastCt(onSetKey).targets.map((t) => t.matrix_row)).toEqual([null, 'Keamanan']);
    expect(screen.queryByRole('button', { name: /Baris matriks lain/ })).toBeNull();
    // pertanyaan yang sudah dirinci tidak ditawarkan lagi
    expect(screen.queryByLabelText(/^P7\. Bagaimana penilaian Anda terhadap fasilitas/, { selector: '#ct-cand-q-matrix' })).toBeNull();
  });

  test('pilihan ganda diberi catatan total > 100%', async () => {
    const qs = clone(sourcesFx);
    qs.targets.push({ question_id: 'q-multi', text: 'Sumber informasi layanan', type: 'multiple_choice', matrix_rows: null });
    getCrosstabSources.mockResolvedValue(qs);
    setup();
    fireEvent.click(await screen.findByLabelText(/Sumber informasi layanan/));
    expect(screen.getByText('Total per baris bisa lebih dari 100%.')).toBeInTheDocument();
  });
});

describe('kategori pembanding', () => {
  test('n per kategori dari pratinjau; "n kecil" di bawah ambang; responden tak terklasifikasi', async () => {
    const pv = clone(previewFx);
    pv.breakdowns[1].categories[4].n = 18;
    pv.breakdowns[1].unclassified = 4;
    previewCrosstabs.mockResolvedValue(pv);
    const { container } = setup();
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalledTimes(1), WAIT);
    const card = container.querySelector('[data-breakdown="bd_age"]');
    await within(card).findByText('n = 18', {}, WAIT);
    const lowRow = within(card).getByText('56 tahun ke atas').closest('li');
    expect(within(lowRow).getByText('n kecil')).toBeInTheDocument();
    const okRow = within(card).getByText('17-25 tahun').closest('li');
    expect(within(okRow).queryByText('n kecil')).toBeNull();
    expect(within(card).getByText(/^4 responden tidak masuk kategori mana pun/)).toBeInTheDocument();
    const gender = container.querySelector('[data-breakdown="bd_gender"]');
    expect(within(gender).getByText('n = 612')).toBeInTheDocument();
  });

  test('"Sarankan otomatis" menambah saran tanpa menimpa kategori yang ada', async () => {
    const { onSetKey } = setup();
    const btn = await screen.findByRole('button', { name: 'Sarankan otomatis' });
    await waitFor(() => expect(btn).toBeEnabled());
    fireEvent.click(btn);
    const ct = lastCt(onSetKey);
    expect(ct.breakdowns.map((b) => b.id)).toEqual(['bd_gender', 'bd_age', 'bd_region']);
    expect(ct.breakdowns.slice(0, 2)).toEqual(bundleFx.config.crosstabs.breakdowns);
    expect(screen.getByText('1 kategori pembanding ditambahkan.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sarankan otomatis' }));
    expect(screen.getByText('Tidak ada saran baru.')).toBeInTheDocument();
  });

  test('tambah kategori dari sumber wilayah → skema 4 wilayah', async () => {
    const { onSetKey } = setup();
    const add = await screen.findByLabelText('+ Kategori pembanding');
    await waitFor(() => expect(getCrosstabSources).toHaveBeenCalled());
    fireEvent.change(add, { target: { value: 'q-prov' } });
    const bd = lastCt(onSetKey).breakdowns[2];
    expect(bd).toEqual({ id: 'bd_region', label: 'Wilayah', source: { kind: 'province_region', question_id: 'q-prov', scheme: 'populi4', groups: null } });
  });

  test('beralih dari skema prasetel ke Kustom menyalin kelompoknya', async () => {
    const ct = clone(bundleFx.config.crosstabs);
    ct.breakdowns.push({ id: 'bd_region', label: 'Wilayah', source: { kind: 'province_region', question_id: 'q-prov', scheme: 'populi4', groups: null } });
    const { onSetKey, container } = setup({ draft: draftWith(ct) });
    const card = container.querySelector('[data-breakdown="bd_region"]');
    await within(card).findByText('Jawa bagian barat', {}, WAIT);
    fireEvent.change(within(card).getByLabelText('Skema wilayah'), { target: { value: 'custom' } });
    const src = lastCt(onSetKey).breakdowns[2].source;
    expect(src.scheme).toBe('custom');
    expect(src.groups.map((g) => g.label)).toEqual(['Sumatera', 'Jawa bagian barat', 'Jawa bagian tengah/timur', 'Indonesia Timur']);
    expect(src.groups[1].provinces).toEqual(['JAKARTA', 'BANTEN', 'JAWA BARAT']);
    expect(within(card).getByText(/^Salinan dari 4 wilayah — Sumatera/)).toBeInTheDocument();
    expect(within(card).getByLabelText('Keterangan (baris ke-2)', { selector: `#bd-bd_region-r1-note` })).toHaveValue('DKI Jakarta, Banten, Jawa Barat');
  });

  test('wilayah kustom: provinsi yang belum masuk wilayah mana pun ditampilkan', async () => {
    const ct = clone(bundleFx.config.crosstabs);
    ct.breakdowns.push({
      id: 'bd_region', label: 'Wilayah',
      source: { kind: 'province_region', question_id: 'q-prov', scheme: 'custom', groups: [{ label: 'Jawa', note: null, provinces: ['JAKARTA', 'JAWA BARAT', 'JAWA TENGAH', 'YOGYAKARTA', 'JAWA TIMUR', 'BANTEN'] }] },
    });
    const { container } = setup({ draft: draftWith(ct) });
    const card = container.querySelector('[data-breakdown="bd_region"]');
    expect(await within(card).findByText(/^Provinsi belum masuk wilayah mana pun: Aceh, Bali, Bengkulu, Gorontalo/, {}, WAIT)).toBeInTheDocument();
  });

  test('pengelompokan opsi: opsi di dua kelompok → galat; centang memindahkan', async () => {
    const ct = clone(bundleFx.config.crosstabs);
    ct.breakdowns[0].source.groups = [{ label: 'Kelompok A', values: ['1', '2'] }, { label: 'Kelompok B', values: ['1'] }];
    const { onSetKey, container } = setup({ draft: draftWith(ct) });
    const card = container.querySelector('[data-breakdown="bd_gender"]');
    expect(await within(card).findByText("Opsi 'Laki-laki' ada di dua kelompok", {}, WAIT)).toBeInTheDocument();
    // memindahkan Perempuan dari A ke B
    const boxB = within(card).getByRole('group', { name: 'Kelompok 2' });
    fireEvent.click(within(boxB).getByLabelText(/^Perempuan/));
    const groups = lastCt(onSetKey).breakdowns[0].source.groups;
    expect(groups).toEqual([{ label: 'Kelompok A', values: ['1'] }, { label: 'Kelompok B', values: ['1', '2'] }]);
  });

  test('kelompok usia: rentang tumpang tindih ditandai', async () => {
    const ct = clone(bundleFx.config.crosstabs);
    ct.breakdowns[1].source = { kind: 'age_bands', question_id: 'q-umur', bands: [{ label: '17-30 tahun', min: 17, max: 30 }, { label: '25-40 tahun', min: 25, max: 40 }] };
    const src = clone(sourcesFx);
    src.sources.push({ question_id: 'q-umur', text: 'Berapa usia Anda?', type: 'numeric_scale', kinds: ['age_bands'], suggestion: null });
    getCrosstabSources.mockResolvedValue(src);
    const { container } = setup({ draft: draftWith(ct) });
    const card = container.querySelector('[data-breakdown="bd_age"]');
    expect(await within(card).findByText('Rentang usia tumpang tindih: 17-30 tahun dan 25-40 tahun', {}, WAIT)).toBeInTheDocument();
    expect(within(card).getByLabelText('Usia sampai, 17-30 tahun')).toHaveValue('30');
  });

  test('menghapus kategori melepasnya dari target', () => {
    const ct = clone(bundleFx.config.crosstabs);
    ct.targets[0].breakdown_ids = ['bd_gender', 'bd_age'];
    const { onSetKey } = setup({ draft: draftWith(ct) });
    fireEvent.click(screen.getByRole('button', { name: 'Hapus kategori Kelompok Usia' }));
    const next = lastCt(onSetKey);
    expect(next.breakdowns.map((b) => b.id)).toEqual(['bd_gender']);
    expect(next.targets[0].breakdown_ids).toEqual(['bd_gender']);
  });
});

describe('pratinjau tabel & narasi', () => {
  test('editor mengirim {crosstabs} draf setelah jeda; tabel BASELINE oranye & kolom n', async () => {
    const { container } = setup();
    expect(previewCrosstabs).not.toHaveBeenCalled();
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalledTimes(1), WAIT);
    const [id, body, opts] = previewCrosstabs.mock.calls[0];
    expect(id).toBe(SV);
    expect(body).toEqual({ crosstabs: bundleFx.config.crosstabs });
    expect(opts.signal).toBeDefined();

    const table = await waitFor(() => {
      const t = container.querySelector('table[data-crosstab-preview]');
      expect(t).not.toBeNull();
      return t;
    }, WAIT);
    expect(container.closest('body').querySelector('figure.bg-paper')).not.toBeNull();
    expect(within(table).getByRole('columnheader', { name: 'n (tidak tampil di slide)' })).toBeInTheDocument();
    expect(within(table).getByRole('columnheader', { name: 'SANGAT PUAS' })).toBeInTheDocument();
    const baseline = within(table).getByRole('rowheader', { name: 'BASELINE' });
    expect(baseline.style.backgroundColor).toBe('rgb(255, 153, 0)');
    const cells = within(table).getAllByRole('cell').map((c) => c.textContent);
    expect(cells).toContain('38,3%');
    expect(cells).toContain('100,0%');
    expect(cells).toContain('1.230');
    expect(within(table).getByRole('rowheader', { name: 'LAKI-LAKI' }).style.backgroundColor).toBe('rgb(191, 191, 191)');
  });

  test('perubahan draf memicu pratinjau ulang (yang lama dibatalkan)', async () => {
    setup();
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalledTimes(1), WAIT);
    const input = screen.getByLabelText('Kosongkan sel bila n kurang dari');
    fireEvent.change(input, { target: { value: '10' } });
    fireEvent.blur(input);
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalledTimes(2), WAIT);
    expect(previewCrosstabs.mock.calls[1][1].crosstabs.min_n_display).toBe(10);
  });

  test('narasi pasangan menulis kunci xt: dengan basis hash pratinjau', async () => {
    const { onSetNarrative } = setup();
    const box = await screen.findByLabelText('Narasi tabel silang', {}, WAIT);
    expect(box.value).toMatch(/^Persentase "Sangat puas \+ Puas" tertinggi/);
    fireEvent.change(box, { target: { value: 'Narasi tabel silang buatan saya.' } });
    expect(onSetNarrative).toHaveBeenLastCalledWith(XT, 'Narasi tabel silang buatan saya.', '4578514d0464');
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke narasi otomatis' }));
    expect(onSetNarrative).toHaveBeenLastCalledWith(XT, null, null);
  });

  test('narasi manual basi → "Tetap pakai narasi saya" memperbarui basis hash', async () => {
    const draft = draftWith(clone(bundleFx.config.crosstabs), {
      narratives: { ...bundleFx.config.narratives, [XT]: 'Narasi lama.' },
      narrative_meta: { ...bundleFx.config.narrative_meta, [XT]: { basis_hash: 'aaaaaaaaaaaa' } },
    });
    const { onSetNarrative } = setup({ draft });
    await screen.findByText(/Data berubah sejak narasi ini ditulis/, {}, WAIT);
    fireEvent.click(screen.getByRole('button', { name: 'Tetap pakai narasi saya' }));
    expect(onSetNarrative).toHaveBeenLastCalledWith(XT, 'Narasi lama.', '4578514d0464');
  });

  test('tautan dalam ?ct= memilih pasangan', async () => {
    const pv = clone(previewFx);
    const second = clone(pv.tables[0]);
    second.id = 'q-puas:bd_age';
    second.breakdown = { id: 'bd_age', label: 'Kelompok Usia' };
    second.title = 'KATEGORI KELOMPOK USIA: INDIKATIF';
    second.narrative_key = 'xt:q-puas:bd_age';
    pv.tables.push(second);
    previewCrosstabs.mockResolvedValue(pv);
    window.history.replaceState(null, '', '/reports/x/editor?tab=silang&ct=q-puas%7Cbd_age');
    setup();
    expect(await screen.findByText('KATEGORI KELOMPOK USIA: INDIKATIF', {}, WAIT)).toBeInTheDocument();
    expect(screen.getByLabelText('Kategori')).toHaveValue('bd_age');
    fireEvent.change(screen.getByLabelText('Kategori'), { target: { value: 'bd_gender' } });
    expect(screen.getByText('KATEGORI JENIS KELAMIN: INDIKATIF')).toBeInTheDocument();
  });

  test('galat pratinjau → banner dengan "Coba lagi"', async () => {
    previewCrosstabs.mockRejectedValueOnce({ response: { status: 500, data: { error: 'Gagal' } } });
    setup();
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Pratinjau tabel gagal: Gagal.');
    fireEvent.click(within(alert).getByRole('button', { name: 'Coba lagi' }));
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalledTimes(2), WAIT);
  });

  test('422 (draf belum valid) → pesan rinci server, bukan pesan umum', async () => {
    previewCrosstabs.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          error: 'Konfigurasi laporan tidak valid. Periksa isian yang ditandai.',
          code: 'REPORT_CONFIG_INVALID',
          details: [{ path: 'crosstabs.breakdowns[1].source.bands[1]', code: 'AGE_BANDS_OVERLAP', message: 'Rentang usia tumpang tindih: 17-25 tahun dan 20-30 tahun' }],
        },
      },
    });
    setup();
    const alert = await screen.findByRole('alert', {}, WAIT);
    expect(alert).toHaveTextContent('Pratinjau tabel gagal: Rentang usia tumpang tindih: 17-25 tahun dan 20-30 tahun.');
  });
});

describe('galat editor di tab ini (props errors)', () => {
  const EMPTY = 'Narasi kosong. Tulis narasi atau kembali ke narasi otomatis.';

  function twoPairs() {
    const pv = clone(previewFx);
    const second = clone(pv.tables[0]);
    second.id = 'q-puas:bd_age';
    second.breakdown = { id: 'bd_age', label: 'Kelompok Usia' };
    second.title = 'KATEGORI KELOMPOK USIA: INDIKATIF';
    second.narrative_key = 'xt:q-puas:bd_age';
    pv.tables.push(second);
    return pv;
  }

  test('narasi pasangan terpilih kosong → ditandai di kotaknya dan didaftar di atas tab', async () => {
    const draft = draftWith(clone(bundleFx.config.crosstabs), { narratives: { ...bundleFx.config.narratives, [XT]: '' } });
    const { onSetNarrative } = setup({ draft, errors: { [`narratives.${XT}`]: EMPTY, 'cover.client': 'bukan milik tab ini' } });
    const box = await screen.findByLabelText('Narasi tabel silang', {}, WAIT);
    expect(box).toHaveAttribute('aria-invalid', 'true');
    expect(box).toHaveAccessibleDescription(expect.stringContaining(EMPTY));
    const banner = screen.getAllByRole('alert').find((el) => el.textContent.includes('Perbaiki 1 isian di tab ini'));
    expect(banner).toHaveTextContent(`Narasi Seberapa puas Anda terhadap layanan publik di daerah Anda? × Jenis Kelamin: ${EMPTY}`);
    expect(banner).not.toHaveTextContent('bukan milik tab ini');
    expect(within(banner).queryByRole('button', { name: 'Tampilkan' })).toBeNull(); // sudah terpilih
    fireEvent.click(within(banner).getByRole('button', { name: 'Kembali ke narasi otomatis' }));
    expect(onSetNarrative).toHaveBeenLastCalledWith(XT, null, null);
  });

  test('narasi pasangan lain bergalat → "Tampilkan" memilih pasangan itu', async () => {
    previewCrosstabs.mockResolvedValue(twoPairs());
    setup({ errors: { 'narratives.xt:q-puas:bd_age': EMPTY } });
    expect(await screen.findByText('KATEGORI JENIS KELAMIN: INDIKATIF', {}, WAIT)).toBeInTheDocument();
    expect(screen.getByLabelText('Narasi tabel silang')).not.toHaveAttribute('aria-invalid');
    const banner = screen.getAllByRole('alert').find((el) => el.textContent.includes('Perbaiki 1 isian di tab ini'));
    expect(banner).toHaveTextContent('× Kelompok Usia');
    fireEvent.click(within(banner).getByRole('button', { name: 'Tampilkan' }));
    expect(screen.getByText('KATEGORI KELOMPOK USIA: INDIKATIF')).toBeInTheDocument();
    expect(screen.getByLabelText('Kategori')).toHaveValue('bd_age');
    expect(screen.getByLabelText('Narasi tabel silang')).toHaveAttribute('aria-invalid', 'true');
  });

  test('galat crosstabs.* (mis. 422) ditampilkan; peran baca tidak melihat daftar galat', async () => {
    const errors = { 'crosstabs.targets': "Pertanyaan 'Seberapa puas…' dipilih dua kali" };
    const first = setup({ errors });
    expect(screen.getByText("Pertanyaan 'Seberapa puas…' dipilih dua kali")).toBeInTheDocument();
    first.unmount();
    setup({ errors, canEdit: false });
    expect(screen.queryByText("Pertanyaan 'Seberapa puas…' dipilih dua kali")).toBeNull();
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalled(), WAIT);
  });
});

describe('kosong & peran baca', () => {
  test('tanpa kategori & target → ajakan; pratinjau tidak dipanggil', async () => {
    setup({ draft: draftWith(undefined) });
    expect(screen.getByText(/^Belum ada tabel silang\. Pilih pertanyaan yang ingin dibedah/)).toBeInTheDocument();
    expect(screen.getByText('Slide tabulasi silang: Nonaktif')).toBeInTheDocument();
    expect(screen.getByText('Belum ada pasangan tabel silang.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 1000));
    expect(previewCrosstabs).not.toHaveBeenCalled();
  });

  test('peran baca: tanpa tombol ubah, badan pratinjau kosong, narasi berupa teks', async () => {
    const { container } = setup({ canEdit: false });
    await waitFor(() => expect(previewCrosstabs).toHaveBeenCalledTimes(1), WAIT);
    expect(previewCrosstabs.mock.calls[0][1]).toEqual({});
    expect(screen.queryByRole('button', { name: 'Sarankan otomatis' })).toBeNull();
    expect(screen.queryByLabelText('+ Kategori pembanding')).toBeNull();
    expect(screen.queryByRole('button', { name: /^Hapus kategori/ })).toBeNull();
    expect(screen.getByLabelText('Batas n kecil')).toBeDisabled();
    expect(screen.getByLabelText('Nama kategori', { selector: '#bd-bd_gender-label' })).toBeDisabled();
    await screen.findByText('KATEGORI JENIS KELAMIN: INDIKATIF', {}, WAIT);
    expect(container.querySelector('textarea')).toBeNull();
    expect(screen.getByText(/^Persentase "Sangat puas \+ Puas" tertinggi/)).toBeInTheDocument();
  });
});
