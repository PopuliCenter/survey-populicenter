/**
 * Tab "Isi Laporan": blok slide, profil, bagian, pertanyaan (pindah, sembunyikan,
 * pengaturan grafik), narasi (terisi otomatis, manual, basi), pencarian.
 */
import React from 'react';
import { describe, test, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import ContentTab, { narrativeInfo } from '../tabs/ContentTab';
import { EditorHarness, makeBundle } from './editorHarness';
import { buildPatch } from '../state/configPatch';

function setup(mutate, { canEdit = true, focusQuestion = null, autoTexts } = {}) {
  const bundle = makeBundle(mutate);
  const probe = { current: null };
  const utils = render(
    <EditorHarness
      bundle={bundle}
      probe={probe}
      render={({ state, actions }) => (
        <ContentTab
          surveyId={bundle.survey.id}
          canEdit={canEdit}
          bundle={bundle}
          draft={state.draft}
          resolved={bundle.resolved}
          autoTexts={autoTexts || state.autoTexts}
          errors={{}}
          focusQuestion={focusQuestion}
          actions={actions}
        />
      )}
    />,
  );
  return { ...utils, bundle, probe, patch: () => buildPatch(probe.current.saved, probe.current.draft) };
}

const twoSections = (b) => {
  b.config.section_groups = [
    { id: 'g_layanan', title: 'Kinerja Layanan', question_ids: ['q-prov', 'q-puas', 'q-arah'] },
    { id: 'g_lain', title: 'Lain', question_ids: ['q-rating', 'q-matrix'] },
  ];
};
const row = (qid) => document.getElementById(`q-row-${qid}`);
const openSettings = (qid, no) => fireEvent.click(within(row(qid)).getByRole('button', { name: new RegExp(`Atur ${no}$`) }));
const sectionIds = () => [...document.querySelectorAll('[data-section-id]')].map((s) => ({
  id: s.getAttribute('data-section-id'),
  qs: [...s.querySelectorAll('[data-qid]')].map((r) => r.getAttribute('data-qid')),
}));

describe('ContentTab — blok slide', () => {
  test('urutan blok, tri-state, geser blok tengah, perkiraan jumlah slide', () => {
    const { patch } = setup();
    expect(screen.getByText('Perkiraan jumlah slide: 11')).toBeInTheDocument();
    const groups = screen.getAllByRole('radiogroup');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual([
      'Tampilkan blok Sampul', 'Tampilkan blok Metodologi', 'Tampilkan blok Profil responden',
      'Tampilkan blok Hasil survei', 'Tampilkan blok Tabel silang', 'Tampilkan blok Penutup',
    ]);
    const profile = screen.getByRole('radiogroup', { name: 'Tampilkan blok Profil responden' });
    expect(within(profile).getByRole('radio', { name: 'Otomatis' })).toBeChecked();
    fireEvent.click(within(profile).getByRole('radio', { name: 'Sembunyikan' }));
    expect(patch()).toEqual({ slides: { enabled: { profile: false } } });
    fireEvent.click(within(profile).getByRole('radio', { name: 'Otomatis' }));
    expect(patch()).toEqual({});
    fireEvent.click(screen.getByRole('button', { name: 'Pindahkan blok Tabel silang ke atas' }));
    expect(patch()).toEqual({ slides: { order: ['methodology', 'profile', 'crosstabs', 'results'] } });
    expect(screen.getByRole('button', { name: 'Pindahkan blok Metodologi ke atas' })).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Pindahkan blok Sampul/ })).toBeNull();
  });

  test('profil dipaksa tampil tanpa demografi → peringatan', () => {
    setup((b) => {
      b.config.demographics = [];
      b.config.slides = { enabled: { profile: true } };
    });
    expect(screen.getByText('Slide Profil Responden aktif tetapi belum ada pertanyaan demografi.')).toBeInTheDocument();
  });
});

describe('ContentTab — susunan pertanyaan', () => {
  test('profil, bagian, dan chip status sesuai draft', () => {
    setup();
    const profile = screen.getByRole('heading', { name: 'Profil Responden (demografi)' }).closest('section');
    expect([...profile.querySelectorAll('[data-qid]')].map((r) => r.getAttribute('data-qid'))).toEqual(['q-gender', 'q-age']);
    expect(sectionIds()).toEqual([{ id: 'g_layanan', qs: ['q-prov', 'q-puas', 'q-arah', 'q-rating', 'q-matrix'] }]);
    expect(within(row('q-prov')).getByText('Disembunyikan')).toBeInTheDocument();
    expect(within(row('q-rating')).getByText('Data berubah')).toBeInTheDocument();
    expect(within(row('q-arah')).getByText('Garis tren')).toBeInTheDocument();
    expect(within(row('q-puas')).getByText('Dipakai di tabel silang')).toBeInTheDocument();
    expect(screen.getByText('7 pertanyaan · 1 disembunyikan')).toBeInTheDocument();
  });

  test('turun dari posisi terakhir pindah ke awal bagian berikutnya; fokus tetap; diumumkan', () => {
    const { patch } = setup(twoSections);
    const down = within(row('q-arah')).getByRole('button', { name: /Pindahkan P5 .* ke bawah/ });
    down.focus();
    fireEvent.click(down);
    expect(sectionIds()).toEqual([
      { id: 'g_layanan', qs: ['q-prov', 'q-puas'] },
      { id: 'g_lain', qs: ['q-arah', 'q-rating', 'q-matrix'] },
    ]);
    expect(patch().section_groups.map((g) => g.question_ids)).toEqual([['q-prov', 'q-puas'], ['q-arah', 'q-rating', 'q-matrix']]);
    expect(screen.getByText("'P5' dipindah ke posisi 1 dari 3 di bagian 'Lain'.")).toBeInTheDocument();
    expect(document.activeElement).toBe(within(row('q-arah')).getByRole('button', { name: /Pindahkan P5 .* ke bawah/ }));
    fireEvent.click(within(row('q-arah')).getByRole('button', { name: /Pindahkan P5 .* ke atas/ }));
    expect(sectionIds()[0].qs).toEqual(['q-prov', 'q-puas', 'q-arah']);
  });

  test('ujung profil & ujung bagian terakhir tidak bisa digeser', () => {
    setup();
    expect(within(row('q-gender')).getByRole('button', { name: /ke atas/ })).toBeDisabled();
    expect(within(row('q-age')).getByRole('button', { name: /ke bawah/ })).toBeDisabled();
    expect(within(row('q-matrix')).getByRole('button', { name: /ke bawah/ })).toBeDisabled();
  });

  test('sembunyikan/tampilkan: tri-state, kembali ke otomatis bila sama dengan bawaan', () => {
    const { patch } = setup();
    fireEvent.click(within(row('q-puas')).getByRole('button', { name: 'Sembunyikan dari laporan: P4' }));
    expect(patch()).toEqual({ questions: { 'q-puas': { hidden: true } } });
    expect(within(row('q-puas')).getByText('Disembunyikan')).toBeInTheDocument();
    fireEvent.click(within(row('q-puas')).getByRole('button', { name: 'Tampilkan di laporan: P4' }));
    expect(patch()).toEqual({});
    fireEvent.click(within(row('q-prov')).getByRole('button', { name: 'Tampilkan di laporan: P3' }));
    expect(patch()).toEqual({ questions: { 'q-prov': null } });
  });

  test('pertanyaan yang otomatis disembunyikan bisa dipaksa tampil (hidden:false)', () => {
    const { patch } = setup((b) => { b.questions.find((q) => q.id === 'q-matrix').auto.hidden = true; });
    expect(within(row('q-matrix')).getByText('Otomatis disembunyikan')).toBeInTheDocument();
    fireEvent.click(within(row('q-matrix')).getByRole('button', { name: 'Tampilkan di laporan: P7' }));
    expect(patch()).toEqual({ questions: { 'q-matrix': { hidden: false } } });
  });

  test('"Pindah ke" profil; hapus bagian memindahkan pertanyaannya ke "Belum masuk bagian"', () => {
    const { patch } = setup();
    fireEvent.change(within(row('q-puas')).getByRole('combobox', { name: 'Pindah ke bagian: P4' }), { target: { value: 'profile' } });
    expect(patch()).toEqual({ demographics: ['q-gender', 'q-age', 'q-puas'], section_groups: [
      { id: 'g_layanan', title: 'Kinerja Layanan', subtitle: 'Penilaian warga', question_ids: ['q-prov', 'q-arah', 'q-rating', 'q-matrix'] },
    ] });
    fireEvent.click(screen.getByRole('button', { name: "Hapus bagian 'Kinerja Layanan'" }));
    const dialog = screen.getByRole('dialog', { name: "Hapus bagian 'Kinerja Layanan'?" });
    expect(dialog).toHaveTextContent("4 pertanyaan dipindah ke 'Belum masuk bagian'.");
    fireEvent.click(within(dialog).getByRole('button', { name: 'Hapus bagian' }));
    expect(patch().section_groups).toBeNull();
    const rest = screen.getByRole('heading', { name: 'Belum masuk bagian (4)' }).closest('section');
    expect(rest).toHaveTextContent("Tanpa bagian, semua pertanyaan tampil di bawah satu pembatas 'HASIL SURVEI'.");
  });

  test('tanpa bagian: saran demografi & "Buat satu bagian berisi semua pertanyaan"', () => {
    const { patch } = setup((b) => { delete b.config.section_groups; });
    expect(within(row('q-prov')).getByText('Saran: demografi')).toBeInTheDocument();
    fireEvent.click(within(row('q-prov')).getByRole('button', { name: 'Jadikan demografi' }));
    expect(patch().demographics).toEqual(['q-gender', 'q-age', 'q-prov']);
    fireEvent.click(screen.getByRole('button', { name: 'Buat satu bagian berisi semua pertanyaan' }));
    const groups = patch().section_groups;
    expect(groups).toHaveLength(1);
    expect(groups[0]).toMatchObject({ title: 'Hasil Survei', question_ids: ['q-puas', 'q-arah', 'q-rating', 'q-matrix'] });
    expect(groups[0].id).toMatch(/^g_[a-z0-9]{8}$/);
  });

  test('tambah bagian: judul "Bagian baru" langsung difokus; ubah nama, subjudul, pembatas', () => {
    const { patch } = setup();
    fireEvent.click(screen.getByRole('button', { name: '+ Tambah bagian' }));
    const inputs = screen.getAllByRole('textbox', { name: 'Nama bagian' });
    expect(inputs).toHaveLength(2);
    expect(document.activeElement).toBe(inputs[1]);
    expect(inputs[1]).toHaveValue('Bagian baru');
    fireEvent.change(inputs[0], { target: { value: 'Layanan Publik' } });
    const card = inputs[0].closest('section');
    fireEvent.change(within(card).getByLabelText('Subjudul (opsional)'), { target: { value: '' } });
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Tampilkan slide pembatas' }));
    fireEvent.click(within(card).getByRole('checkbox', { name: 'Sembunyikan seluruh bagian' }));
    expect(patch().section_groups[0]).toEqual({
      id: 'g_layanan', title: 'Layanan Publik', show_divider: false, hidden: true,
      question_ids: ['q-prov', 'q-puas', 'q-arah', 'q-rating', 'q-matrix'],
    });
    expect(patch().section_groups[1]).toMatchObject({ title: 'Bagian baru', question_ids: [] });
  });

  test('pencarian menyaring baris dan menonaktifkan tombol urutan', () => {
    setup();
    fireEvent.change(screen.getByRole('searchbox', { name: 'Cari pertanyaan…' }), { target: { value: 'ekonomi' } });
    expect([...document.querySelectorAll('[data-qid]')].map((r) => r.getAttribute('data-qid'))).toEqual(['q-arah']);
    const btns = within(row('q-arah')).getAllByRole('button', { name: 'Kosongkan pencarian untuk mengubah urutan' });
    expect(btns).toHaveLength(2);
    btns.forEach((b) => expect(b).toBeDisabled());
    fireEvent.change(screen.getByRole('searchbox', { name: 'Cari pertanyaan…' }), { target: { value: 'tidak ada' } });
    expect(screen.getByText('Tidak ada pertanyaan yang cocok.')).toBeInTheDocument();
  });
});

describe('ContentTab — pengaturan pertanyaan', () => {
  test('tautan dalam ?q= membuka pengaturan pertanyaan itu', () => {
    setup(undefined, { focusQuestion: 'q-arah' });
    expect(within(row('q-arah')).getByRole('button', { name: /Atur P5/ })).toHaveAttribute('aria-expanded', 'true');
    expect(within(row('q-arah')).getByLabelText('Judul slide')).toHaveValue('KINERJA LAYANAN');
  });

  test('judul otomatis mengikuti nama bagian; jenis grafik, urutan, tren, kurung jumlah', () => {
    const { patch } = setup();
    openSettings('q-puas', 'P4');
    const r = row('q-puas');
    expect(within(r).getByText('Sumber: Dari nama bagian')).toBeInTheDocument();
    fireEvent.change(within(r).getByLabelText('Jenis grafik'), { target: { value: 'line' } });
    fireEvent.change(within(r).getByLabelText('Urutan kategori'), { target: { value: 'value' } });
    fireEvent.click(within(r).getByRole('checkbox', { name: 'Tampilkan tren gelombang yang cocok (2)' }));
    fireEvent.click(within(r).getByRole('checkbox', { name: 'Sembunyikan kurung jumlah' }));
    fireEvent.change(within(r).getByLabelText('Judul slide'), { target: { value: 'KEPUASAN LAYANAN' } });
    expect(patch()).toEqual({ questions: { 'q-puas': { chart: 'line', sort: 'value', trend: false, brackets: 'hide', title: 'KEPUASAN LAYANAN' } } });
    fireEvent.change(within(r).getByLabelText('Jenis grafik'), { target: { value: 'auto' } });
    expect(patch().questions['q-puas'].chart).toBeUndefined();
    expect(within(r).getByText('n = 1.230 menjawab')).toBeInTheDocument();
    expect(within(r).getByText('Sangat puas')).toBeInTheDocument();
  });

  test('garis tren nonaktif tanpa padanan gelombang sebelumnya', () => {
    setup((b) => { b.questions.find((q) => q.id === 'q-puas').matched_waves = 0; });
    openSettings('q-puas', 'P4');
    const opt = within(row('q-puas')).getByRole('option', { name: 'Garis tren (butuh padanan gelombang sebelumnya)' });
    expect(opt).toBeDisabled();
    expect(within(row('q-puas')).getByRole('checkbox', { name: 'Tampilkan tren gelombang yang cocok (0)' })).toBeDisabled();
  });

  test('narasi terisi otomatis; mengedit → "Narasi manual" + basis_hash; kembali ke otomatis', () => {
    const { patch, bundle } = setup();
    const auto = bundle.questions.find((q) => q.id === 'q-puas').auto;
    openSettings('q-puas', 'P4');
    const box = within(row('q-puas')).getByLabelText('Narasi');
    expect(box).toHaveValue(auto.narrative);
    fireEvent.change(box, { target: { value: 'Narasi saya.' } });
    expect(within(row('q-puas')).getByText('Narasi manual')).toBeInTheDocument();
    const p = patch();
    expect(p.narratives).toEqual({ 'q-puas': 'Narasi saya.' });
    expect(p.narrative_meta['q-puas'].basis_hash).toBe(auto.narrative_hash);
    // Mengedit lagi tidak mengganti basis_hash.
    fireEvent.change(box, { target: { value: 'Narasi saya lagi.' } });
    expect(patch().narrative_meta['q-puas'].basis_hash).toBe(auto.narrative_hash);
    fireEvent.click(within(row('q-puas')).getByRole('button', { name: 'Kembali ke narasi otomatis' }));
    expect(patch()).toEqual({});
  });

  test('narasi basi: kotak kuning; "Tetap pakai narasi saya" memperbarui basis_hash; "Pakai narasi otomatis" menghapus', () => {
    const { patch, bundle } = setup();
    const auto = bundle.questions.find((q) => q.id === 'q-rating').auto;
    openSettings('q-rating', 'P6');
    const r = row('q-rating');
    expect(within(r).getByText('Data berubah sejak narasi ini ditulis. Narasi otomatis terbaru:')).toBeInTheDocument();
    fireEvent.click(within(r).getByRole('button', { name: 'Tetap pakai narasi saya' }));
    expect(patch().narrative_meta['q-rating'].basis_hash).toBe(auto.narrative_hash);
    expect(within(r).queryByText('Data berubah sejak narasi ini ditulis. Narasi otomatis terbaru:')).toBeNull();
    fireEvent.click(within(r).getByRole('button', { name: 'Kembali ke narasi otomatis' }));
    expect(patch()).toEqual({ narratives: { 'q-rating': null }, narrative_meta: { 'q-rating': null } });
  });

  test('teks otomatis baru dari pratinjau menandai narasi manual sebagai basi', () => {
    setup((b) => {
      b.config.narrative_meta['q-rating'].basis_hash = b.questions.find((q) => q.id === 'q-rating').auto.narrative_hash;
    }, { autoTexts: { 'q-rating': { text: 'Narasi otomatis baru.', hash: 'aaaaaaaaaaaa' } } });
    expect(within(row('q-rating')).getByText('Data berubah')).toBeInTheDocument();
  });

  test('lihat saja: tanpa tombol ubah urutan/sembunyikan/tambah bagian; pengaturan bisa dibuka, narasi berupa teks', () => {
    setup(undefined, { canEdit: false });
    expect(screen.queryByRole('button', { name: /Pindahkan P/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Sembunyikan dari laporan/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Tambah bagian/ })).toBeNull();
    fireEvent.click(within(row('q-puas')).getByRole('button', { name: /Lihat pengaturan P4/ }));
    expect(within(row('q-puas')).getByLabelText('Jenis grafik')).toBeDisabled();
    expect(within(row('q-puas')).queryByRole('textbox', { name: 'Narasi' })).toBeNull();
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
  });

  test('tanpa pertanyaan yang bisa dibuat grafik → keadaan kosong dengan tautan Pembuat Survei', () => {
    setup((b) => { b.questions = []; });
    expect(screen.getByText(/belum punya pertanyaan yang bisa dibuat grafik/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Buka Pembuat Survei' })).toHaveAttribute('href', expect.stringMatching(/\/surveys\/.+\/builder$/));
  });
});

describe('narrativeInfo', () => {
  const bAuto = { narrative: 'Teks A', narrative_hash: '111111111111' };
  test('otomatis dari bundel; teks pratinjau sama → hash bundel; berbeda tanpa hash → hash tak diketahui', () => {
    expect(narrativeInfo('q', {}, {}, bAuto)).toMatchObject({ autoText: 'Teks A', autoHash: '111111111111', isCustom: false, stale: false });
    expect(narrativeInfo('q', {}, { q: { text: ' Teks  A ' } }, bAuto).autoHash).toBe('111111111111');
    expect(narrativeInfo('q', {}, { q: { text: 'Teks B' } }, bAuto).autoHash).toBeNull();
  });
  test('manual: basi bila basis_hash ≠ hash otomatis; lama bila tanpa metadata', () => {
    const draft = { narratives: { q: 'Saya' }, narrative_meta: { q: { basis_hash: '222222222222' } } };
    expect(narrativeInfo('q', draft, {}, bAuto)).toMatchObject({ isCustom: true, stale: true, legacy: false, basisHash: '222222222222' });
    expect(narrativeInfo('q', { narratives: { q: 'Saya' } }, {}, bAuto)).toMatchObject({ stale: false, legacy: true });
  });
});
