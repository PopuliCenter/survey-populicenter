/**
 * Tab "Metodologi": isian per mode, catatan pembobotan (tanpa istilah teknik
 * pembobotan), isian mode lain, jadwal survei.
 */
import React from 'react';
import { describe, test, expect } from 'vitest';
import { render, screen, fireEvent, within } from '@testing-library/react';
import MethodologyTab from '../tabs/MethodologyTab';
import { EditorHarness, makeBundle } from './editorHarness';
import { buildPatch } from '../state/configPatch';

const FORBIDDEN = /IPW|raking|DEFF|design effect|effective n|n efektif/i;

function setup(mutate, { canEdit = true } = {}) {
  const bundle = makeBundle(mutate);
  const probe = { current: null };
  const utils = render(
    <EditorHarness
      bundle={bundle}
      probe={probe}
      render={({ state, actions }) => (
        <MethodologyTab
          canEdit={canEdit}
          bundle={bundle}
          draft={state.draft}
          resolved={bundle.resolved}
          meta={state.meta}
          errors={{}}
          actions={actions}
        />
      )}
    />,
  );
  return { ...utils, patch: () => buildPatch(probe.current.saved, probe.current.draft) };
}

const tatap = (b) => {
  b.config.mode = 'tatap_muka';
  b.resolved.methodology.fields.moe.applicable = true;
};

describe('MethodologyTab', () => {
  test('online: isian online tampil, isian tatap muka tidak', () => {
    setup();
    expect(screen.getByRole('heading', { name: 'Desain & catatan survei' })).toBeInTheDocument();
    expect(screen.getByLabelText('Data masuk (responden)')).toHaveValue('1.230');
    expect(screen.getByLabelText('Ringkasan data dan sampel')).toBeInTheDocument();
    expect(screen.queryByLabelText('Margin of error')).toBeNull();
    expect(screen.queryByLabelText('Tingkat kepercayaan')).toBeNull();
  });

  test('tatap muka: MoE (±, %), tingkat kepercayaan, info review kualitas', () => {
    setup(tatap);
    expect(screen.getByLabelText('Margin of error')).toHaveValue('2,8');
    expect(screen.getByLabelText('Tingkat kepercayaan')).toBeInTheDocument();
    expect(screen.getByLabelText('Jumlah sampel (responden)')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Desain & catatan survei' })).toBeNull();
    expect(screen.getByText('400 dari 1.230 respons (32,5%) sudah direview di dasbor.')).toBeInTheDocument();
  });

  test('catatan pembobotan: kosong bawaan, bantuan "tidak dibobot"; tak ada istilah teknik pembobotan', () => {
    const { container, unmount } = setup((b) => { delete b.config.methodology_fields.weighting_note; });
    const note = screen.getByLabelText('Catatan pembobotan');
    expect(note).toHaveValue('');
    const help = screen.getByText('tidak dibobot');
    expect(help.tagName).toBe('STRONG');
    expect(help.parentElement.textContent).toBe('Persentase di laporan ini tidak dibobot. Isi hanya untuk penjelasan; kosongkan agar tidak tampil.');
    expect(container.textContent).not.toMatch(FORBIDDEN);
    unmount();
    const t = setup(tatap);
    expect(t.container.textContent).not.toMatch(FORBIDDEN);
  });

  test('isian mode lain disimpan, didaftar, dan bisa dihapus', () => {
    const { patch } = setup((b) => { b.config.methodology_fields.moe = { value: 3.1 }; });
    const details = screen.getByText('Isian mode lain (disimpan, tidak dipakai) (1)').closest('details');
    expect(within(details).getByText(/Margin of error/)).toBeInTheDocument();
    fireEvent.click(within(details).getByRole('button', { name: 'Hapus isian' }));
    expect(patch()).toEqual({ methodology_fields: { moe: null } });
  });

  test('"Pakai jadwal survei" muncul bila jadwal berbeda dari periode, lalu mengisi periode', () => {
    const { patch } = setup((b) => { b.stats.schedule = { start: '2026-11-15', end: '2026-11-20' }; });
    expect(screen.getByText('Tampil: 16-19 November 2026 · sampul: 16 - 19 NOVEMBER 2026')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pakai jadwal survei (15-20 November 2026)' }));
    expect(patch()).toEqual({ methodology_fields: { fieldwork_period: { value: { start: '2026-11-15', end: '2026-11-20' } } } });
    expect(screen.queryByRole('button', { name: /Pakai jadwal survei/ })).toBeNull();
  });

  test('periode manual: dua tanggal; tabel riwayat gelombang bisa disembunyikan', () => {
    const { patch } = setup((b) => { b.resolved.methodology.fields.wave_history.auto_value = true; });
    fireEvent.change(screen.getByLabelText('Selesai'), { target: { value: '2026-11-20' } });
    expect(patch()).toEqual({ methodology_fields: { fieldwork_period: { value: { start: '2026-11-16', end: '2026-11-20' } } } });
    const wave = screen.getByRole('heading', { name: 'Tabel di slide metodologi' }).closest('section');
    fireEvent.click(within(wave).getAllByRole('checkbox', { name: 'Tampil di slide' })[0]);
    expect(patch().methodology_fields.wave_history).toEqual({ hidden: true });
  });

  test('riwayat gelombang tanpa data: tautan ke tab Gelombang', () => {
    setup((b) => { b.resolved.methodology.fields.wave_history.auto_value = false; });
    fireEvent.click(screen.getByRole('link', { name: 'Hubungkan gelombang di tab Gelombang' }));
    expect(screen.getByTestId('loc').textContent).toBe('?tab=gelombang');
  });

  test('lihat saja: semua isian nonaktif', () => {
    setup(undefined, { canEdit: false });
    screen.getAllByRole('textbox').forEach((b) => expect(b).toBeDisabled());
    expect(screen.queryByRole('button', { name: '+ Tambah poin' })).toBeNull();
  });
});
