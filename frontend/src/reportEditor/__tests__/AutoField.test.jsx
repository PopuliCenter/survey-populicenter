/**
 * AutoField — pola Otomatis ↔ Diubah manual untuk isian sampul & metodologi.
 */
import React, { useState } from 'react';
import { describe, test, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import AutoField from '../components/AutoField';
import bundle from '../__fixtures__/bundle.json';

const spec = (group, key) => bundle.field_specs.find((s) => s.group === group && s.key === key);
const field = (group, key) => (group === 'cover' ? bundle.resolved.cover.fields : bundle.resolved.methodology.fields)[key];

/** Pembungkus berstatus: menyimpan entri seperti reducer, dan merekam onChange. */
function Harness({ s, f, initial, mode = 'tatap_muka', onSpy = () => {}, ...rest }) {
  const [entry, setEntry] = useState(initial);
  return (
    <AutoField
      spec={s}
      mode={mode}
      field={f}
      entry={entry}
      onChange={(e) => {
        onSpy(e);
        setEntry(e);
      }}
      {...rest}
    />
  );
}

describe('AutoField', () => {
  test('otomatis: lencana "Otomatis" + sumber; mengetik → "Diubah manual" + "Kembali ke otomatis (…)"', () => {
    const onSpy = vi.fn();
    render(<Harness s={spec('methodology', 'sample_size')} f={field('methodology', 'sample_size')} onSpy={onSpy} />);
    const input = screen.getByLabelText('Jumlah sampel (responden)');
    expect(input).toHaveValue('1.230');
    expect(screen.getByText('Otomatis')).toBeInTheDocument();
    expect(screen.getByText('Sumber: 1.230 respons valid (tidak termasuk 12 yang dikecualikan)')).toBeInTheDocument();
    expect(screen.getByText('Capaian 1.230 dari target 1.200 (102,5%).')).toBeInTheDocument();
    fireEvent.focus(input);
    fireEvent.change(input, { target: { value: '1.250' } });
    fireEvent.blur(input);
    expect(onSpy).toHaveBeenLastCalledWith({ value: 1250 });
    expect(screen.getByText('Diubah manual')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke otomatis (1.230)' }));
    expect(onSpy).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByLabelText('Jumlah sampel (responden)')).toHaveValue('1.230');
  });

  test('mengetik nilai yang sama dengan otomatis lalu keluar → kembali otomatis', () => {
    const onSpy = vi.fn();
    render(<Harness s={spec('methodology', 'sample_size')} f={field('methodology', 'sample_size')} onSpy={onSpy} />);
    const input = screen.getByLabelText('Jumlah sampel (responden)');
    fireEvent.change(input, { target: { value: '1230' } });
    fireEvent.blur(input);
    expect(onSpy).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByText('Otomatis')).toBeInTheDocument();
  });

  test('persen: "2,8" disimpan sebagai 2.8; tampil "±" dan "%"', () => {
    const onSpy = vi.fn();
    const f = { ...field('methodology', 'moe'), applicable: true };
    render(<Harness s={spec('methodology', 'moe')} f={f} onSpy={onSpy} />);
    const input = screen.getByLabelText('Margin of error');
    expect(input).toHaveValue('2,8');
    fireEvent.change(input, { target: { value: '±2,83%' } });
    expect(onSpy).toHaveBeenLastCalledWith({ value: 2.83 });
    fireEvent.change(input, { target: { value: '2,8' } });
    expect(onSpy).toHaveBeenLastCalledWith({ value: 2.8 });
    expect(screen.getByText('±')).toBeInTheDocument();
  });

  test('teks baku: lencana "Teks baku" dan tombol "Kembali ke teks baku"', () => {
    const onSpy = vi.fn();
    render(<Harness s={spec('methodology', 'title')} f={{ auto_value: 'METODE SURVEI', auto_display: 'METODE SURVEI', source: 'Teks baku' }} onSpy={onSpy} />);
    expect(screen.getByText('Teks baku')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Judul slide metodologi'), { target: { value: 'METODOLOGI' } });
    fireEvent.click(screen.getByRole('button', { name: 'Kembali ke teks baku' }));
    expect(onSpy).toHaveBeenLastCalledWith(undefined);
  });

  test('saklar "Tampil di slide" hanya untuk isian yang bisa disembunyikan', () => {
    const onSpy = vi.fn();
    const { unmount } = render(<Harness s={spec('methodology', 'province_count')} f={field('methodology', 'province_count')} onSpy={onSpy} />);
    const sw = screen.getByRole('checkbox', { name: 'Jumlah provinsi: Tampil di slide' });
    expect(sw).toBeChecked();
    fireEvent.click(sw);
    expect(onSpy).toHaveBeenLastCalledWith({ hidden: true });
    unmount();
    render(<Harness s={spec('methodology', 'sample_size')} f={field('methodology', 'sample_size')} />);
    expect(screen.queryByRole('checkbox', { name: /Tampil di slide/ })).toBeNull();
  });

  test('isian tanpa otomatis (catatan pembobotan): kosong secara bawaan, tanpa lencana, mengosongkan = hapus', () => {
    const onSpy = vi.fn();
    render(<Harness s={spec('methodology', 'weighting_note')} f={field('methodology', 'weighting_note')} onSpy={onSpy} help="Persentase di laporan ini **tidak dibobot**." />);
    const box = screen.getByLabelText('Catatan pembobotan');
    expect(box).toHaveValue('');
    expect(screen.queryByText('Otomatis')).toBeNull();
    expect(screen.getByText('tidak dibobot').tagName).toBe('STRONG');
    fireEvent.change(box, { target: { value: 'Catatan' } });
    expect(onSpy).toHaveBeenLastCalledWith({ value: 'Catatan' });
    fireEvent.change(box, { target: { value: '' } });
    expect(onSpy).toHaveBeenLastCalledWith(undefined);
  });

  test('daftar: poin pertama diubah menyalin daftar otomatis menjadi manual; tambah poin', () => {
    const onSpy = vi.fn();
    render(<Harness s={spec('methodology', 'design_notes')} f={field('methodology', 'design_notes')} mode="online" onSpy={onSpy} />);
    const first = screen.getByLabelText('Catatan desain survei — poin 1');
    fireEvent.change(first, { target: { value: 'Poin baru' } });
    const last = onSpy.mock.calls.at(-1)[0];
    expect(last.value).toHaveLength(4);
    expect(last.value[0]).toBe('Poin baru');
    fireEvent.click(screen.getByRole('button', { name: '+ Tambah poin' }));
    expect(onSpy.mock.calls.at(-1)[0].value).toHaveLength(5);
  });

  test('judul sampul dua baris dengan penghitung karakter', () => {
    const onSpy = vi.fn();
    render(<Harness s={spec('cover', 'title_lines')} f={field('cover', 'title_lines')} onSpy={onSpy} />);
    expect(screen.getByText('15/28')).toBeInTheDocument();
    fireEvent.change(screen.getAllByRole('textbox')[1], { target: { value: '' } });
    expect(onSpy).toHaveBeenLastCalledWith({ value: ['CONTOH KEPUASAN'] });
  });

  test('mengosongkan isian berotomatis → petunjuk "Kosong = memakai teks otomatis" (bukan galat); label mode boleh kosong', () => {
    const onSpy = vi.fn();
    const { unmount } = render(<Harness s={spec('cover', 'period_text')} f={field('cover', 'period_text')} onSpy={onSpy} />);
    const input = screen.getByLabelText('Teks periode di sampul');
    fireEvent.change(input, { target: { value: '' } });
    expect(onSpy).toHaveBeenLastCalledWith({ value: '' });
    expect(screen.getByText('Kosong = memakai teks otomatis.')).toBeInTheDocument();
    expect(input).not.toHaveAttribute('aria-invalid');
    unmount();
    render(<Harness s={spec('cover', 'mode_label')} f={field('cover', 'mode_label')} />);
    fireEvent.change(screen.getByLabelText('Label jenis survei'), { target: { value: '' } });
    expect(screen.queryByText('Kosong = memakai teks otomatis.')).toBeNull();
  });

  test('galat: aria-invalid + pesan; readOnly menonaktifkan isian dan menyembunyikan reset', () => {
    render(
      <AutoField
        spec={spec('methodology', 'sample_size')}
        mode="tatap_muka"
        field={field('methodology', 'sample_size')}
        entry={{ value: 0 }}
        onChange={() => {}}
        error="Jumlah sampel (responden) harus antara 1 dan 1.000.000."
        readOnly
      />,
    );
    const input = screen.getByLabelText('Jumlah sampel (responden)');
    expect(input).toBeDisabled();
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Jumlah sampel (responden) harus antara 1 dan 1.000.000.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Kembali ke otomatis/ })).toBeNull();
  });
});
