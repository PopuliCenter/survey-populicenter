/**
 * NarrativeEditor — props beku WP0: terisi otomatis, manual, kembali otomatis,
 * "data berubah", mode lihat saja.
 */
import React from 'react';
import { describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import NarrativeEditor from '../components/NarrativeEditor';

const AUTO = 'Sebanyak 44,1 persen responden memilih "Sangat puas" atau "Puas".';

function setup(props = {}) {
  const handlers = { onChange: vi.fn(), onUseAuto: vi.fn(), onKeepMine: vi.fn() };
  const utils = render(<NarrativeEditor id="narasi-q" autoText={AUTO} value={null} {...handlers} {...props} />);
  return { ...utils, ...handlers };
}

describe('NarrativeEditor', () => {
  test('nilai null → textarea terisi teks otomatis, lencana "Otomatis", penghitung karakter', () => {
    setup();
    expect(screen.getByLabelText('Narasi')).toHaveValue(AUTO);
    expect(screen.getByText('Otomatis')).toBeInTheDocument();
    expect(screen.getByText(`${AUTO.length} / ±480 karakter`)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Kembali ke narasi otomatis' })).toBeNull();
  });

  test('mengetik teks lain → onChange(teks); teks sama setelah normalisasi spasi → onChange(null)', () => {
    const { onChange } = setup();
    const box = screen.getByLabelText('Narasi');
    fireEvent.change(box, { target: { value: 'Narasi saya.' } });
    expect(onChange).toHaveBeenLastCalledWith('Narasi saya.');
    fireEvent.change(box, { target: { value: `\n${AUTO.replace(/ /g, '   ')}  ` } });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  test('manual: lencana "Diubah manual" dan tombol kembali ke otomatis', () => {
    const { onUseAuto } = setup({ value: 'Narasi saya.' });
    expect(screen.getByLabelText('Narasi')).toHaveValue('Narasi saya.');
    expect(screen.getByText('Diubah manual')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke narasi otomatis' }));
    expect(onUseAuto).toHaveBeenCalled();
  });

  test('basi: kotak kuning dengan narasi otomatis terbaru, "Pakai narasi otomatis" / "Tetap pakai narasi saya"', () => {
    const { onUseAuto, onKeepMine } = setup({ value: 'Narasi lama.', stale: true });
    expect(screen.getByText('Data berubah sejak narasi ini ditulis. Narasi otomatis terbaru:')).toBeInTheDocument();
    expect(screen.getByText(AUTO)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Tetap pakai narasi saya' }));
    expect(onKeepMine).toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Pakai narasi otomatis' }));
    expect(onUseAuto).toHaveBeenCalled();
  });

  test('narasi lama tanpa basis_hash → catatan netral', () => {
    setup({ value: 'Narasi lama.', legacy: true });
    expect(screen.getByText('Narasi ditulis manual (pengaturan lama).')).toBeInTheDocument();
  });

  test('melewati batas lunak → penghitung berwarna kuning', () => {
    setup({ value: 'x'.repeat(500) });
    expect(screen.getByText('500 / ±480 karakter').className).toMatch(/amber/);
  });

  test('lihat saja → teks biasa, bukan textarea', () => {
    setup({ readOnly: true, value: 'Narasi saya.' });
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.getByText('Narasi saya.').tagName).toBe('P');
  });

  test('galat ditampilkan dan textarea ditandai', () => {
    setup({ value: '  ', error: 'Narasi kosong. Tulis narasi atau kembali ke narasi otomatis.' });
    expect(screen.getByLabelText('Narasi')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Narasi kosong. Tulis narasi atau kembali ke narasi otomatis.')).toBeInTheDocument();
  });
});
