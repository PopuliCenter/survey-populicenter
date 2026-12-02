/**
 * Halaman Laporan & Ekspor — titik masuk Editor Laporan (menggantikan modal
 * "Konfigurasi laporan"), label per peran, praseleksi ?survey=, unduhan PPTX cepat.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import Reports from '../Reports.jsx';
import { ToastProvider } from '../../components/Toast';
import api from '../../services/api';
import { saveBlobResponse } from '../../utils/download';
import { localStore } from '../../utils/safeStorage';

vi.mock('../../services/api', () => ({ default: { get: vi.fn(), post: vi.fn() } }));
vi.mock('../../components/Layout', () => ({ default: ({ children }) => <div>{children}</div> }));
vi.mock('../../components/PublicationPanel', () => ({ default: () => null }));
vi.mock('../../components/MonitoringPanel', () => ({ default: () => null }));
vi.mock('../../components/SpreadsheetFeedPanel', () => ({ default: () => null }));
vi.mock('../../utils/download', async (importOriginal) => ({
  ...(await importOriginal()),
  saveBlobResponse: vi.fn(() => 'laporan.pptx'),
}));

const SURVEYS = [
  { id: 'sv1', title: 'Survei Contoh Satu', status: 'active', created_at: '2026-11-01T00:00:00.000Z' },
  { id: 'sv2', title: 'Survei Contoh Dua', status: 'inactive', created_at: '2026-10-01T00:00:00.000Z' },
];

function renderAs(role, search = '') {
  localStore.setItem('user', JSON.stringify({ id: 'u1', role, name: 'Pengguna Contoh' }));
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[`/reports${search}`]}>
        <Reports />
      </MemoryRouter>
    </ToastProvider>,
  );
}

async function pickSurvey(id) {
  const select = await screen.findByDisplayValue('— Pilih Survei —');
  await waitFor(() => expect(screen.getAllByRole('option', { name: 'Survei Contoh Satu' }).length).toBeGreaterThan(0));
  fireEvent.change(select, { target: { value: id } });
}

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockImplementation((url) => Promise.resolve({ data: url === '/surveys' ? SURVEYS : [] }));
  api.post.mockResolvedValue({ data: new Blob(['pptx']), headers: { 'content-type': 'application/vnd.openxmlformats-officedocument.presentationml.presentation' } });
});

afterEach(() => {
  localStore.removeItem('user');
});

describe('Reports — titik masuk Editor Laporan', () => {
  test('tombol "Konfigurasi laporan" sudah tidak ada', async () => {
    renderAs('admin');
    await pickSurvey('sv1');
    expect(screen.queryByRole('button', { name: /Konfigurasi laporan/ })).toBeNull();
    expect(screen.queryByText('Konfigurasi laporan')).toBeNull();
  });

  test('admin: tautan "Editor laporan" ke /reports/sv1/editor', async () => {
    renderAs('admin');
    await pickSurvey('sv1');
    expect(screen.getByRole('link', { name: 'Editor laporan' })).toHaveAttribute('href', '/reports/sv1/editor');
  });

  test('asisten supervisor juga mendapat "Editor laporan"', async () => {
    renderAs('asisten_supervisor');
    await pickSurvey('sv2');
    expect(screen.getByRole('link', { name: 'Editor laporan' })).toHaveAttribute('href', '/reports/sv2/editor');
  });

  test.each(['viewer', 'partner_lokal'])('%s: label "Pratinjau laporan"', async (role) => {
    renderAs(role);
    await pickSurvey('sv1');
    expect(screen.queryByRole('link', { name: 'Editor laporan' })).toBeNull();
    expect(screen.getByRole('link', { name: 'Pratinjau laporan' })).toHaveAttribute('href', '/reports/sv1/editor');
  });

  test('?survey=sv1 memilih survei sejak awal', async () => {
    renderAs('supervisor', '?survey=sv1');
    expect(screen.getByRole('link', { name: 'Editor laporan' })).toHaveAttribute('href', '/reports/sv1/editor');
    await waitFor(() => expect(screen.getAllByRole('combobox')[0]).toHaveValue('sv1'));
  });

  test('tanpa survei terpilih, tombol editor meminta memilih survei dulu', async () => {
    renderAs('admin');
    await screen.findByDisplayValue('— Pilih Survei —');
    fireEvent.click(screen.getByRole('button', { name: 'Editor laporan' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Pilih survei terlebih dahulu.');
  });
});

describe('Reports — unduh PPTX cepat (versi tersimpan)', () => {
  test('mengunduh lewat utils/download', async () => {
    renderAs('admin');
    await pickSurvey('sv1');
    fireEvent.click(screen.getByRole('button', { name: 'Buat laporan presentasi PPTX' }));
    await waitFor(() => expect(saveBlobResponse).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/reports/surveys/sv1/export/pptx', {}, { responseType: 'blob' });
    expect(saveBlobResponse.mock.calls[0][1]).toBe('export_sv1.pptx');
  });

  test('galat dibaca dari badan blob', async () => {
    api.post.mockRejectedValueOnce({ response: { status: 500, data: new Blob([JSON.stringify({ error: 'Gagal menyusun laporan' })]) } });
    renderAs('admin');
    await pickSurvey('sv1');
    fireEvent.click(screen.getByRole('button', { name: 'Buat laporan presentasi PPTX' }));
    await waitFor(() => expect(screen.getAllByRole('alert').some((a) => a.textContent.includes('Gagal menyusun laporan'))).toBe(true));
  });
});
