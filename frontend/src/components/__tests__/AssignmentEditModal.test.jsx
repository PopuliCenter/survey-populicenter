/**
 * AssignmentEditModal ("Ubah penugasan"):
 * - fokus tidak melompat saat induk render ulang (onClose fungsi baru) dan
 *   kembali ke pemicu saat ditutup,
 * - bentrok dibanding sebagai angka ("1-30" bentrok dengan 001–030),
 * - nomor angka baru diberi nol sesuai lebar survei, tampil di pratinjau,
 * - nomor tersimpan dibaca apa adanya (tak dipecah sebagai rentang),
 * - "Sudah terisi" memakai `filled` (hitungan gerbang kuota).
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

import api from '../../services/api';
import AssignmentEditModal from '../AssignmentEditModal';

const survey = { id: 'srv-1', title: 'Survei Uji' };
const range = (a, b, w = 3) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(w, '0'));

function tpdWith(entry) {
  return { id: 'tB', name: 'Budi', email: 'budi@test.com', quotas: [{ survey_id: 'srv-1', quota: 30, ...entry }] };
}

function mockAssignments(assignments) {
  api.get.mockResolvedValue({ data: { assignments } });
}

function renderModal(props) {
  const onClose = vi.fn();
  const onSaved = vi.fn();
  const utils = render(<AssignmentEditModal survey={survey} onClose={onClose} onSaved={onSaved} {...props} />);
  const dialog = screen.getByRole('dialog', { name: /Penugasan Budi — Survei Uji/ });
  return { ...utils, dialog, onClose, onSaved };
}

beforeEach(() => {
  vi.clearAllMocks();
  api.post.mockResolvedValue({ data: {} });
});

describe('AssignmentEditModal — fokus', () => {
  test('render ulang induk (onClose baru) tidak memindahkan fokus; tutup → fokus kembali ke pemicu', async () => {
    mockAssignments([]);
    const Host = ({ tick }) => (
      <div>
        <button type="button">Pemicu</button>
        {tick >= 0 && (
          <AssignmentEditModal
            tpd={tpdWith({ assigned_numbers: [] })}
            survey={survey}
            onClose={() => {}}
            onSaved={() => {}}
          />
        )}
      </div>
    );
    // Pemicu difokus sebelum modal dibuka (seperti klik tombol "Ubah penugasan").
    const { rerender } = render(<Host tick={-1} />);
    const trigger = screen.getByRole('button', { name: 'Pemicu' });
    trigger.focus();
    rerender(<Host tick={0} />);
    const dialog = screen.getByRole('dialog');
    const numbers = within(dialog).getByLabelText(/nomor kuesioner/i);
    await waitFor(() => expect(within(dialog).getByLabelText('Kuota')).toHaveFocus());
    numbers.focus();

    // Induk render ulang dengan fungsi onClose baru (mis. daftar dimuat ulang).
    rerender(<Host tick={1} />);
    rerender(<Host tick={2} />);
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(numbers).toHaveFocus();

    // Tutup → fokus kembali ke pemicu, bukan <body>.
    rerender(<Host tick={-1} />);
    expect(trigger).toHaveFocus();
  });
});

describe('AssignmentEditModal — nomor kuesioner', () => {
  test('"1-30" bentrok dengan 001–030 milik TPD lain (dibanding sebagai angka)', async () => {
    mockAssignments([{ surveyor_id: 'tA', name: 'Ani', assigned_numbers: range(1, 30) }]);
    const { dialog } = renderModal({ tpd: tpdWith({ assigned_numbers: [] }) });
    await waitFor(() => expect(api.get).toHaveBeenCalled());

    fireEvent.change(within(dialog).getByLabelText(/nomor kuesioner/i), { target: { value: '1-30' } });
    expect(await within(dialog).findByText(/30 nomor sudah dipakai TPD lain/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Simpan' })).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));
    expect(api.post).not.toHaveBeenCalled();
  });

  test('angka tanpa nol diberi nol mengikuti lebar survei; pratinjau menampilkannya; terkirim ber-nol', async () => {
    mockAssignments([{ surveyor_id: 'tA', name: 'Ani', assigned_numbers: range(1, 30) }]);
    const { dialog, onSaved } = renderModal({ tpd: tpdWith({ assigned_numbers: [] }) });
    await waitFor(() => expect(api.get).toHaveBeenCalled());

    fireEvent.change(within(dialog).getByLabelText(/nomor kuesioner/i), { target: { value: '31-35' } });
    const preview = await within(dialog).findByTestId('assignment-numbers-preview');
    await waitFor(() => expect(preview).toHaveTextContent('5 nomor: 031–035'));
    expect(preview).toHaveTextContent(/ditulis 3 digit/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/tB/quota', {
      survey_id: 'srv-1', quota: 30, assigned_numbers: ['031', '032', '033', '034', '035'],
    }));
    expect(onSaved).toHaveBeenCalled();
  });

  test('nomor tersimpan "RT 01 - 05" tetap satu nomor saat daftar disunting (tidak dipecah jadi rentang)', async () => {
    mockAssignments([]);
    const { dialog } = renderModal({ tpd: tpdWith({ assigned_numbers: ['RT 01 - 05'] }) });
    const box = within(dialog).getByLabelText(/nomor kuesioner/i);
    expect(box).toHaveValue('RT 01 - 05');

    fireEvent.change(box, { target: { value: 'RT 01 - 05, RT 02' } });
    expect(within(dialog).getByTestId('assignment-numbers-preview')).toHaveTextContent('2 nomor');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/tB/quota', {
      survey_id: 'srv-1', quota: 30, assigned_numbers: ['RT 01 - 05', 'RT 02'],
    }));
  });

  test('"Sudah terisi" memakai filled (respons dikecualikan tidak dihitung), bukan response_count', () => {
    mockAssignments([]);
    const { dialog } = renderModal({ tpd: tpdWith({ assigned_numbers: [], response_count: 30, filled: 27 }) });
    expect(within(dialog).getByText(/Sudah terisi 27\. Jika kuota di bawah 27/)).toBeInTheDocument();
  });

  test('server lama tanpa filled → response_count', () => {
    mockAssignments([]);
    const { dialog } = renderModal({ tpd: tpdWith({ assigned_numbers: [], response_count: 4 }) });
    expect(within(dialog).getByText(/Sudah terisi 4\./)).toBeInTheDocument();
  });
});
