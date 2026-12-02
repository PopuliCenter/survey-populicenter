/**
 * CoverMapPicker — Otomatis / Nasional / Provinsi / Kab-Kota / Tanpa peta /
 * Gambar sendiri, pratinjau SVG oranye sampul, unggah gambar.
 */
import React, { useState } from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import CoverMapPicker, { normalizeCoverMap } from '../cover/CoverMapPicker';
import { isAcceptableCoverImage } from '../cover/CoverImageUpload';
import coverMap from '../__fixtures__/coverMap.json';
import options from '../__fixtures__/coverMapOptions.json';
import { getCoverMap, getCoverMapOptions, uploadCoverImage } from '../api';
import { MAP_CREDIT } from '../contracts';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal()),
  getCoverMap: vi.fn(),
  getCoverMapOptions: vi.fn(),
  uploadCoverImage: vi.fn(),
  getCoverImageBlob: vi.fn(() => new Promise(() => {})),
}));

const SV = 'f1c2a3b4-0000-4000-8000-000000000001';
const SAVED = { mode: 'provinsi', codes: ['31'], image: null };

function Harness({ initial = SAVED, saved = SAVED, preview = coverMap, onSpy = () => {}, readOnly = false }) {
  const [value, setValue] = useState(initial);
  return (
    <CoverMapPicker
      surveyId={SV}
      value={value}
      savedValue={saved}
      initialPreview={preview}
      readOnly={readOnly}
      onChange={(m) => {
        onSpy(m);
        setValue(m);
      }}
    />
  );
}

const modeSelect = () => screen.getByLabelText('Peta di sampul');

beforeEach(() => {
  vi.clearAllMocks();
  getCoverMapOptions.mockResolvedValue(options);
  getCoverMap.mockImplementation((id, { mode, codes }) => Promise.resolve({
    kind: 'geo',
    level: mode === 'auto' ? 'nasional' : mode,
    label: mode === 'provinsi' && codes[0] === '32' ? 'Jawa Barat' : 'Indonesia',
    codes,
    unknown: [],
    viewBox: '0 0 630 255.6',
    path: `M1 1L${codes.length + 2} 2Z`,
  }));
});

describe('CoverMapPicker', () => {
  test('pilihan tersimpan memakai pratinjau bundel (tanpa permintaan), path oranye + kredit peta', () => {
    render(<Harness />);
    expect(modeSelect()).toHaveValue('provinsi');
    const svg = screen.getByRole('img', { name: 'Pratinjau peta sampul: DKI Jakarta' });
    expect(svg.getAttribute('viewBox')).toBe('0 0 630 255.6');
    expect(svg.querySelector('path').getAttribute('fill')).toBe('#F16022');
    expect(svg.querySelector('path').getAttribute('d')).toBe(coverMap.path);
    expect(screen.getByText(`Peta otomatis mencantumkan sumber: ${MAP_CREDIT}`)).toBeInTheDocument();
    expect(getCoverMap).not.toHaveBeenCalled();
    expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual([
      'Otomatis (ikuti cakupan survei)', 'Nasional (Indonesia)', 'Provinsi…', 'Kab/Kota…', 'Tanpa peta', 'Gambar sendiri…',
    ]);
  });

  test('Provinsi: memuat daftar, memilih wilayah → GET /cover-map dengan kode, path dirender', async () => {
    const onSpy = vi.fn();
    render(<Harness initial={null} saved={null} preview={null} onSpy={onSpy} />);
    fireEvent.change(modeSelect(), { target: { value: 'provinsi' } });
    expect(onSpy).toHaveBeenLastCalledWith({ mode: 'provinsi', codes: [], image: null });
    expect(screen.getByText('Pilih minimal satu wilayah (maks. 10).')).toBeInTheDocument();
    const list = await screen.findByRole('group', { name: 'Daftar wilayah' });
    fireEvent.change(screen.getByPlaceholderText('Cari provinsi…'), { target: { value: 'jawa b' } });
    fireEvent.click(within(list).getByRole('checkbox', { name: /Jawa Barat/ }));
    expect(onSpy).toHaveBeenLastCalledWith({ mode: 'provinsi', codes: ['32'], image: null });
    const svg = await screen.findByRole('img', { name: 'Pratinjau peta sampul: Jawa Barat' });
    expect(getCoverMap).toHaveBeenLastCalledWith(SV, { mode: 'provinsi', codes: ['32'] }, expect.anything());
    expect(svg.querySelector('path').getAttribute('d')).toBe('M1 1L3 2Z');
    expect(within(screen.getByRole('list', { name: 'Wilayah terpilih' })).getByText('Jawa Barat')).toBeInTheDocument();
  });

  test('Otomatis: petunjuk "Otomatis: {label}"; nama tak dikenal ditampilkan', async () => {
    getCoverMap.mockResolvedValueOnce({ kind: 'geo', level: 'nasional', label: 'Indonesia', codes: [], unknown: ['Luar Negeri'], viewBox: '0 0 630 255.6', path: 'M0 0Z' });
    render(<Harness initial={{ mode: 'nasional', codes: [], image: null }} />);
    fireEvent.change(modeSelect(), { target: { value: 'auto' } });
    expect(await screen.findByText('Otomatis: Indonesia')).toBeInTheDocument();
    expect(screen.getByText('Wilayah tidak dikenali: Luar Negeri. Pilih manual.')).toBeInTheDocument();
    expect(getCoverMap).toHaveBeenCalledWith(SV, { mode: 'auto', codes: [] }, expect.anything());
  });

  test('Kab/Kota: maks. 10 wilayah — sisa pilihan nonaktif', async () => {
    const ten = ['3171', '3172', '3201', '3204', '3273', '3374', '3471', '3578', '3671', '3101'];
    render(<Harness initial={{ mode: 'kabkota', codes: ten, image: null }} />);
    expect(await screen.findByText('Maksimal 10 wilayah.')).toBeInTheDocument();
    const list = screen.getByRole('group', { name: 'Daftar wilayah' });
    expect(within(list).getByRole('checkbox', { name: /Kota Bandung/ })).toBeChecked();
    expect(within(list).getByText('Kota Bandung').nextSibling).toHaveTextContent('Jawa Barat');
  });

  test('Tanpa peta → tidak ada pratinjau', () => {
    render(<Harness />);
    fireEvent.change(modeSelect(), { target: { value: 'none' } });
    expect(screen.getByText('Sampul dibuat tanpa peta.')).toBeInTheDocument();
    expect(screen.queryByRole('img')).toBeNull();
  });

  test('Gambar sendiri: berkas bukan PNG/JPG ditolak tanpa unggah; PNG diunggah → cover.map.image', async () => {
    const onSpy = vi.fn();
    const image = { key: `uploads/report-covers/${SV}/aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee.png`, mime: 'image/png', w: 1200, h: 480, bytes: 51200 };
    uploadCoverImage.mockResolvedValue({ image });
    render(<Harness onSpy={onSpy} />);
    fireEvent.change(modeSelect(), { target: { value: 'custom' } });
    expect(onSpy).toHaveBeenLastCalledWith({ mode: 'custom', codes: [], image: null });
    const input = screen.getByLabelText('Pilih berkas gambar peta');
    fireEvent.change(input, { target: { files: [new File(['GIF89a'], 'peta.gif', { type: 'image/gif' })] } });
    expect(screen.getByRole('alert')).toHaveTextContent('Berkas harus PNG atau JPG, maks. 5 MB.');
    expect(uploadCoverImage).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Unggah gambar (PNG/JPG, maks. 5 MB)' }));
    const png = new File([new Uint8Array([137, 80, 78, 71])], 'peta.png', { type: 'image/png' });
    fireEvent.change(input, { target: { files: [png] } });
    await waitFor(() => expect(onSpy).toHaveBeenLastCalledWith({ mode: 'custom', codes: [], image }));
    expect(uploadCoverImage).toHaveBeenCalledWith(SV, png);
    expect(await screen.findByRole('button', { name: 'Ganti gambar' })).toBeInTheDocument();
    expect(screen.getByText('1.200 × 480 px · 50 KB')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Hapus gambar' }));
    expect(onSpy).toHaveBeenLastCalledWith({ mode: 'custom', codes: [], image: null });
  });

  test('galat unggah dari server ditampilkan', async () => {
    uploadCoverImage.mockRejectedValue({ response: { status: 422, data: { code: 'COVER_IMAGE_INVALID', error: 'Berkas harus PNG atau JPG, maks. 5 MB.' } } });
    render(<Harness initial={{ mode: 'custom', codes: [], image: null }} />);
    fireEvent.change(screen.getByLabelText('Pilih berkas gambar peta'), {
      target: { files: [new File(['x'], 'peta.jpg', { type: 'image/jpeg' })] },
    });
    expect(await screen.findByRole('alert')).toHaveTextContent('Berkas harus PNG atau JPG, maks. 5 MB.');
  });

  test('lihat saja: pilihan nonaktif, tanpa tombol unggah', () => {
    render(<Harness readOnly initial={{ mode: 'custom', codes: [], image: null }} saved={{ mode: 'custom', codes: [], image: null }} />);
    expect(modeSelect()).toBeDisabled();
    expect(screen.queryByRole('button', { name: /Unggah gambar/ })).toBeNull();
  });

  test('normalizeCoverMap & isAcceptableCoverImage', () => {
    expect(normalizeCoverMap(undefined)).toEqual({ mode: 'auto', codes: [], image: null });
    expect(normalizeCoverMap({ mode: 'provinsi', codes: [32] })).toEqual({ mode: 'provinsi', codes: ['32'], image: null });
    expect(isAcceptableCoverImage({ type: 'image/png', size: 10 })).toBe(true);
    expect(isAcceptableCoverImage({ type: 'image/jpeg', size: 5 * 1024 * 1024 + 1 })).toBe(false);
    expect(isAcceptableCoverImage({ type: 'image/webp', size: 10 })).toBe(false);
    expect(isAcceptableCoverImage({ type: '', name: 'peta.JPG', size: 10 })).toBe(true);
  });
});
