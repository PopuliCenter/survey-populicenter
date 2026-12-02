/**
 * Tab "Sampul & Umum": jenis survei, isian sampul, label rahasia, kode gelombang,
 * peta sampul.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import CoverTab from '../tabs/CoverTab';
import { EditorHarness, makeBundle } from './editorHarness';
import { buildPatch } from '../state/configPatch';
import { getCoverMap, getCoverMapOptions } from '../api';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal()),
  getCoverMap: vi.fn(() => new Promise(() => {})),
  getCoverMapOptions: vi.fn(() => new Promise(() => {})),
  getCoverImageBlob: vi.fn(() => new Promise(() => {})),
}));

function setup(mutate, { canEdit = true } = {}) {
  const bundle = makeBundle(mutate);
  const probe = { current: null };
  render(
    <EditorHarness
      bundle={bundle}
      probe={probe}
      render={({ state, actions }) => (
        <CoverTab
          surveyId={bundle.survey.id}
          canEdit={canEdit}
          bundle={bundle}
          draft={state.draft}
          saved={state.saved}
          resolved={bundle.resolved}
          errors={{}}
          actions={actions}
        />
      )}
    />,
  );
  const patch = () => buildPatch(probe.current.saved, probe.current.draft);
  return { probe, patch };
}

beforeEach(() => vi.clearAllMocks());

describe('CoverTab', () => {
  test('jenis survei: pilih tatap muka, lalu kembali ke otomatis', () => {
    const { patch } = setup();
    expect(screen.getByRole('radio', { name: /Survei online/ })).toBeChecked();
    fireEvent.click(screen.getByRole('radio', { name: /Survei tatap muka/ }));
    expect(patch()).toEqual({ mode: 'tatap_muka' });
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke otomatis' }));
    expect(patch()).toEqual({ mode: null });
    expect(screen.getByText('Mode belum dipilih — sementara memakai Survei tatap muka.')).toBeInTheDocument();
  });

  test('isian sampul: nilai otomatis + sumber; mengubah label membuat entri manual', () => {
    const { patch } = setup();
    const label = screen.getByLabelText('Label jenis survei');
    expect(label).toHaveValue('SURVEI ONLINE');
    expect(screen.getByText('Sumber: Dari mode survei')).toBeInTheDocument();
    fireEvent.change(label, { target: { value: '' } });
    expect(patch()).toEqual({ cover: { mode_label: { value: '' } } });
    expect(screen.getByLabelText('Klien')).toHaveValue('Dinas Contoh');
  });

  test('pratinjau teks sampul dan footer dari hasil resolve', () => {
    setup();
    expect(screen.getByText('Sampul: PERIODE SURVEI · 16 - 19 NOVEMBER 2026')).toBeInTheDocument();
    expect(screen.getByText('Footer tiap slide: PERIODE SURVEI: 16 – 19 NOVEMBER 2026')).toBeInTheDocument();
  });

  test('label rahasia: mematikan disimpan sebagai {enabled:false}; teks bawaan tidak disimpan', () => {
    const { patch } = setup();
    const toggle = screen.getByRole('checkbox', { name: 'Tandai CONFIDENTIAL di setiap slide' });
    expect(toggle).toBeChecked();
    fireEvent.click(toggle);
    expect(patch()).toEqual({ confidential: { enabled: false } });
    fireEvent.click(toggle);
    expect(patch()).toEqual({});
    const text = screen.getByLabelText('Teks label');
    fireEvent.change(text, { target: { value: 'RAHASIA' } });
    expect(patch()).toEqual({ confidential: { text: 'RAHASIA' } });
    fireEvent.change(text, { target: { value: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' } });
    expect(patch()).toEqual({});
  });

  test('kode gelombang hanya-baca dengan tautan ke tab Gelombang', () => {
    setup();
    expect(screen.getByText('Nov II 26')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Atur di tab Gelombang' }));
    expect(screen.getByTestId('loc').textContent).toBe('?tab=gelombang');
  });

  test('peta sampul: memakai pratinjau tersimpan; mengganti ke Nasional menulis cover.map', () => {
    const { patch } = setup();
    expect(screen.getByRole('img', { name: 'Pratinjau peta sampul: DKI Jakarta' })).toBeInTheDocument();
    expect(getCoverMap).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText('Peta di sampul'), { target: { value: 'nasional' } });
    expect(patch()).toEqual({ cover: { map: { mode: 'nasional', codes: [], image: null } } });
    fireEvent.change(screen.getByLabelText('Peta di sampul'), { target: { value: 'auto' } });
    expect(patch()).toEqual({ cover: { map: null } });
    // Mode provinsi tersimpan → daftar wilayah dimuat untuk menampilkan nama terpilih.
    expect(getCoverMapOptions).toHaveBeenCalledTimes(1);
  });

  test('lihat saja: isian dinonaktifkan', () => {
    setup(undefined, { canEdit: false });
    expect(screen.getByLabelText('Label jenis survei')).toBeDisabled();
    expect(screen.getByLabelText('Peta di sampul')).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Kembali ke otomatis' })).toBeNull();
  });
});
