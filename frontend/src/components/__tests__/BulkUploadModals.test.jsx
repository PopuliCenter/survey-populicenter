/**
 * Modal upload akun TPD & upload penugasan:
 * - galat judul kolom/file tampil sebagai SATU pesan (tanpa "Baris 0"),
 * - galat per baris tampil dengan nomor baris Excel,
 * - .xls lama ditolak sebelum mengunggah,
 * - file > 5 MB ditolak sebelum mengunggah; 413/504 dari gateway → pesan Indonesia,
 * - batas waktu 115 dtk (< 120 dtk nginx), ringkasan sukses memakai created/updated.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), post: vi.fn() },
}));

import api from '../../services/api';
import BulkUploadModal from '../BulkUploadModal';
import BulkAssignModal, { describeAssignResult } from '../BulkAssignModal';

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const xlsx = () => new File(['x'], 'tpd.xlsx', { type: XLSX_TYPE });
// File > 5 MB tanpa benar-benar mengalokasikan 5 MB: ukuran dibaca dari .size.
const bigXlsx = () => {
  const f = new File(['x'], 'besar.xlsx', { type: XLSX_TYPE });
  Object.defineProperty(f, 'size', { value: 5 * 1024 * 1024 + 1 });
  return f;
};

function pickFile(dialog, label, file) {
  fireEvent.change(within(dialog).getByLabelText(label), { target: { files: [file] } });
}

beforeEach(() => vi.clearAllMocks());

describe('BulkUploadModal (akun TPD)', () => {
  function open(props = {}) {
    render(<BulkUploadModal open onClose={vi.fn()} onSuccess={vi.fn()} {...props} />);
    return screen.getByRole('dialog', { name: 'Upload akun TPD' });
  }

  test('galat judul kolom → satu pesan, tanpa "Baris 0"', async () => {
    api.post.mockRejectedValue({ response: { status: 422, data: { error: 'Baris judul harus berisi: nama, email, password.', errors: [] } } });
    const dialog = open();
    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload akun' }));

    expect(await within(dialog).findByText('Baris judul harus berisi: nama, email, password.')).toBeInTheDocument();
    expect(within(dialog).queryByText(/Baris 0/)).not.toBeInTheDocument();
  });

  test('galat per baris → daftar "Baris N" + tidak ada yang disimpan', async () => {
    api.post.mockRejectedValue({
      response: { status: 422, data: { error: 'Ditemukan 2 masalah.', errors: [{ row: 3, message: 'Email tidak valid' }, { row: 5, message: 'Hapus baris contoh dari template sebelum mengunggah.' }] } },
    });
    const dialog = open();
    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload akun' }));

    expect(await within(dialog).findByText('Ditemukan 2 masalah.')).toBeInTheDocument();
    expect(within(dialog).getByText('Baris 3:')).toBeInTheDocument();
    expect(within(dialog).getByText(/Hapus baris contoh dari template/)).toBeInTheDocument();
    expect(within(dialog).getByText(/Tidak ada akun yang dibuat/)).toBeInTheDocument();
  });

  test('sukses: timeout 115 dtk + jumlah akun dibuat', async () => {
    const onSuccess = vi.fn();
    api.post.mockResolvedValue({ data: { created_count: 12 } });
    const dialog = open({ onSuccess });
    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload akun' }));

    expect(await within(dialog).findByText(/12 akun TPD dibuat/)).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/surveyors/bulk-upload', expect.any(FormData), expect.objectContaining({ timeout: 115000 }));
    expect(onSuccess).toHaveBeenCalledWith({ created_count: 12 });
  });

  test('.xls lama ditolak tanpa mengunggah', () => {
    const dialog = open();
    pickFile(dialog, 'Pilih file', new File(['x'], 'lama.xls', { type: 'application/vnd.ms-excel' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Format .xls lama tidak didukung — simpan sebagai .xlsx atau CSV.');
    expect(within(dialog).getByRole('button', { name: 'Upload akun' })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('file > 5 MB ditolak tanpa mengunggah', () => {
    const dialog = open();
    pickFile(dialog, 'Pilih file', bigXlsx());
    expect(within(dialog).getByRole('alert')).toHaveTextContent('File terlalu besar — maksimal 5 MB.');
    expect(within(dialog).getByRole('button', { name: 'Upload akun' })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('504 dari gateway → pesan Indonesia (data mungkin tersimpan), bukan teks axios', async () => {
    api.post.mockRejectedValue({ message: 'Request failed with status code 504', response: { status: 504, data: '<html>504 Gateway Time-out</html>' } });
    const dialog = open();
    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload akun' }));

    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent(/Data mungkin tetap tersimpan/));
    expect(within(dialog).getByRole('alert')).not.toHaveTextContent(/Request failed|Gateway Time-out/);
  });

  test('kotak modal bisa digulir di layar pendek', () => {
    const dialog = open();
    expect(dialog.firstChild.className).toMatch(/max-h-\[90vh\]/);
    expect(dialog.firstChild.className).toMatch(/overflow-y-auto/);
  });
});

describe('BulkAssignModal (penugasan)', () => {
  const surveys = [
    { id: 's1', title: 'Survei A', status: 'active' },
    { id: 's2', title: 'Survei B', status: 'draft' },
  ];

  test('survei dari tampilan per survei terkunci; upload ke survei itu dengan timeout 115 dtk', async () => {
    api.post.mockResolvedValue({ data: { assigned_count: 15, created: 12, updated: 3 } });
    render(<BulkAssignModal open surveyId="s1" surveyTitle="Survei A" surveys={surveys} onClose={vi.fn()} onSuccess={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Upload penugasan TPD' });
    expect(within(dialog).queryByLabelText(/pilih survei/i)).not.toBeInTheDocument();
    expect(within(dialog).getByText('Survei A')).toBeInTheDocument();

    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload penugasan' }));

    expect(await within(dialog).findByText('12 TPD baru ditugaskan, 3 kuota diperbarui.')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/surveyors/bulk-assign/s1', expect.any(FormData), expect.objectContaining({ timeout: 115000 }));
  });

  test('tanpa survei terkunci → dropdown dengan label status', () => {
    render(<BulkAssignModal open surveys={surveys} onClose={vi.fn()} onSuccess={vi.fn()} />);
    const select = screen.getByLabelText(/pilih survei/i);
    expect(within(select).getByRole('option', { name: 'Survei B (Draf)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload penugasan' })).toBeDisabled();
  });

  test('galat judul kolom (server lama, baris 0) → satu pesan umum', async () => {
    api.post.mockRejectedValue({ response: { status: 422, data: { errors: [{ row: 0, message: 'Header file tidak sesuai.' }] } } });
    render(<BulkAssignModal open surveyId="s1" surveyTitle="Survei A" onClose={vi.fn()} onSuccess={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Upload penugasan TPD' });
    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload penugasan' }));

    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('Header file tidak sesuai.'));
    expect(within(dialog).queryByText(/Baris 0/)).not.toBeInTheDocument();
  });

  test('file > 5 MB ditolak tanpa mengunggah', () => {
    render(<BulkAssignModal open surveyId="s1" surveyTitle="Survei A" onClose={vi.fn()} onSuccess={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Upload penugasan TPD' });
    pickFile(dialog, 'Pilih file', bigXlsx());
    expect(within(dialog).getByRole('alert')).toHaveTextContent('File terlalu besar — maksimal 5 MB.');
    expect(within(dialog).getByRole('button', { name: 'Upload penugasan' })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('413 dari nginx → "File terlalu besar — maksimal 5 MB."', async () => {
    api.post.mockRejectedValue({ message: 'Request failed with status code 413', response: { status: 413, data: '<html>413</html>' } });
    render(<BulkAssignModal open surveyId="s1" surveyTitle="Survei A" onClose={vi.fn()} onSuccess={vi.fn()} />);
    const dialog = screen.getByRole('dialog', { name: 'Upload penugasan TPD' });
    pickFile(dialog, 'Pilih file', xlsx());
    fireEvent.click(within(dialog).getByRole('button', { name: 'Upload penugasan' }));

    await waitFor(() => expect(within(dialog).getByRole('alert')).toHaveTextContent('File terlalu besar — maksimal 5 MB.'));
  });

  test('describeAssignResult', () => {
    expect(describeAssignResult({ created: 12, updated: 3 })).toBe('12 TPD baru ditugaskan, 3 kuota diperbarui.');
    expect(describeAssignResult({ created: 0, updated: 4 })).toBe('4 kuota diperbarui.');
    expect(describeAssignResult({ created: 0, updated: 0 })).toBe('Tidak ada perubahan.');
    // Upload ulang file "Unduh penugasan" tanpa diedit.
    expect(describeAssignResult({ created: 0, updated: 0, unchanged: 15 })).toBe('Tidak ada perubahan — 15 baris sama dengan data saat ini.');
    expect(describeAssignResult({ created: 2, updated: 1, unchanged: 5 })).toBe('2 TPD baru ditugaskan, 1 kuota diperbarui, 5 tidak berubah.');
    expect(describeAssignResult({ assigned_count: 7 })).toBe('7 TPD ditugaskan.');
  });
});
