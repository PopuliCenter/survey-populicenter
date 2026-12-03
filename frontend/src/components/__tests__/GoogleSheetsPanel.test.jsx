/**
 * GoogleSheetsPanel — sinkron data mentah ke Google Sheets.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), put: vi.fn(), post: vi.fn(), delete: vi.fn() },
}));
import api from '../../services/api';
import GoogleSheetsPanel from '../GoogleSheetsPanel';

const robot = { state: 'ok', email: 'robot@contoh.iam.gserviceaccount.com' };
const sync = (over = {}) => ({
  url: 'https://docs.google.com/spreadsheets/d/X/edit#gid=7', sheet_title: 'Survei Jabar', auto: true,
  status: 'ok', last_error: null, row_count: 1500, updated_at: '2026-12-01T03:00:00Z', last_synced_at: '2026-12-01T03:00:00Z',
  ...over,
});
const BASE = '/reports/surveys/s1/sheet-sync';

beforeEach(() => vi.resetAllMocks());
afterEach(() => vi.useRealTimers());

describe('GoogleSheetsPanel', () => {
  test('kunci belum dipasang: admin melihat langkah, supervisor diminta menghubungi admin', async () => {
    api.get.mockResolvedValue({ data: { robot: { state: 'missing', email: null }, sync: null } });
    const { unmount } = render(<GoogleSheetsPanel surveyId="s1" canManage />);
    expect(await screen.findByText(/secrets\/google-sheets\.json/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sambungkan' })).not.toBeInTheDocument();
    unmount();
    render(<GoogleSheetsPanel surveyId="s1" />);
    expect(await screen.findByText(/minta admin memasang kunci/i)).toBeInTheDocument();
  });

  test('admin menyambungkan: tautan & otomatis terkirim, lalu status tampil', async () => {
    api.get.mockResolvedValue({ data: { robot, sync: null } });
    api.put.mockResolvedValue({ data: { robot, sync: sync() } });
    render(<GoogleSheetsPanel surveyId="s1" canManage />);
    const submit = await screen.findByRole('button', { name: 'Sambungkan' });
    expect(submit).toBeDisabled();
    expect(screen.getByText(robot.email)).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/tempel alamat spreadsheet/i), { target: { value: ' https://docs.google.com/x ' } });
    fireEvent.click(submit);
    expect(await screen.findByText('Tersinkron')).toBeInTheDocument();
    expect(api.put).toHaveBeenCalledWith(BASE, { spreadsheet: 'https://docs.google.com/x', auto: true });
    expect(screen.getByRole('link', { name: /buka tab/i })).toHaveAttribute('href', sync().url);
    expect(screen.getByText(/1\.500 responden/)).toBeInTheDocument();
  });

  test('gagal menyambungkan: alasan server tampil, isian tidak hilang', async () => {
    api.get.mockResolvedValue({ data: { robot, sync: null } });
    api.put.mockRejectedValue({ response: { data: { error: 'Email robot belum jadi Editor.' } } });
    render(<GoogleSheetsPanel surveyId="s1" canManage />);
    const input = await screen.findByLabelText(/tempel alamat spreadsheet/i);
    fireEvent.change(input, { target: { value: 'tautan' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sambungkan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email robot belum jadi Editor.');
    expect(input).toHaveValue('tautan');
  });

  test('supervisor: hanya Sinkronkan; tanpa ganti/putuskan/otomatis', async () => {
    api.get.mockResolvedValue({ data: { robot, sync: sync() } });
    render(<GoogleSheetsPanel surveyId="s1" />);
    expect(await screen.findByRole('button', { name: 'Sinkronkan sekarang' })).toBeEnabled();
    expect(screen.queryByRole('button', { name: 'Putuskan' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Ganti spreadsheet' })).not.toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
  });

  // Sinkron terakhir berhari-hari lalu: status baru tetap harus dipantau.
  test('sinkron berjalan → dipantau sampai selesai, lalu berhenti memantau', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const now = new Date().toISOString();
    api.get.mockResolvedValueOnce({ data: { robot, sync: sync() } });
    api.post.mockResolvedValue({ data: { robot, sync: sync({ status: 'queued', updated_at: now }) } });
    render(<GoogleSheetsPanel surveyId="s1" />);
    fireEvent.click(await screen.findByRole('button', { name: 'Sinkronkan sekarang' }));
    expect(await screen.findByText('Menunggu giliran')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sinkronkan sekarang' })).toBeDisabled();
    api.get.mockRejectedValueOnce(new Error('jaringan')); // sesaat → diabaikan
    api.get.mockResolvedValue({ data: { robot, sync: sync({ row_count: 1501 }) } });
    await act(async () => { await vi.advanceTimersByTimeAsync(6500); });
    expect(await screen.findByText(/1\.501 responden/)).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    const calls = api.get.mock.calls.length;
    await act(async () => { await vi.advanceTimersByTimeAsync(10000); });
    expect(api.get.mock.calls.length).toBe(calls);
  });

  test('antrean macet > 15 menit → tombol dibuka lagi', async () => {
    api.get.mockResolvedValue({ data: { robot, sync: sync({ status: 'running', updated_at: new Date(Date.now() - 16 * 60000).toISOString() }) } });
    render(<GoogleSheetsPanel surveyId="s1" />);
    expect(await screen.findByRole('button', { name: 'Sinkronkan sekarang' })).toBeEnabled();
  });

  test('galat sinkron menampilkan penyebabnya', async () => {
    api.get.mockResolvedValue({ data: { robot, sync: sync({ status: 'error', last_error: 'Spreadsheet tidak ditemukan.' }) } });
    render(<GoogleSheetsPanel surveyId="s1" canManage />);
    expect(await screen.findByText('Spreadsheet tidak ditemukan.')).toBeInTheDocument();
  });

  test('Putuskan: batal tidak mengirim; setuju memutus', async () => {
    api.get.mockResolvedValue({ data: { robot, sync: sync() } });
    api.delete.mockResolvedValue({ data: { robot, sync: null } });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<GoogleSheetsPanel surveyId="s1" canManage />);
    const button = await screen.findByRole('button', { name: 'Putuskan' });
    fireEvent.click(button);
    expect(api.delete).not.toHaveBeenCalled();
    fireEvent.click(button);
    await waitFor(() => expect(api.delete).toHaveBeenCalledWith(BASE));
    expect(await screen.findByRole('button', { name: 'Sambungkan' })).toBeInTheDocument();
    confirm.mockRestore();
  });
});
