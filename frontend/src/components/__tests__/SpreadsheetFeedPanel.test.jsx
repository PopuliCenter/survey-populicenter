/**
 * SpreadsheetFeedPanel — tautan data mentah lama (PII tanpa login) sudah diganti
 * sinkron Google Sheets: hanya bisa dimatikan, tak bisa dinyalakan lagi.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

vi.mock('../../services/api', () => ({
  default: { get: vi.fn(), put: vi.fn(), post: vi.fn() },
}));
import api from '../../services/api';
import SpreadsheetFeedPanel from '../SpreadsheetFeedPanel';

const status = (includeRaw) => ({
  enabled: true,
  include_raw: includeRaw,
  token: 't',
  paths: { rekap: '/public/feed/t/rekap.csv', monitoring: '/public/feed/t/monitoring.csv', mentah: '/public/feed/t/mentah.csv' },
});

beforeEach(() => vi.clearAllMocks());

describe('SpreadsheetFeedPanel — tautan data mentah lama', () => {
  test('tidak aktif → tak ada jalan menyalakannya; rekap & monitoring tetap ada', async () => {
    api.get.mockResolvedValue({ data: status(false) });
    render(<SpreadsheetFeedPanel surveyId="s1" />);
    expect(await screen.findByText('Rekap jawaban (agregat)')).toBeInTheDocument();
    expect(screen.getByText('Progres / capaian (monitoring)')).toBeInTheDocument();
    expect(screen.queryByRole('checkbox')).not.toBeInTheDocument();
    expect(screen.queryByText(/data mentah/i)).not.toBeInTheDocument();
  });

  test('masih aktif → diperingatkan; Batal tidak mengirim, setuju mematikan', async () => {
    api.get.mockResolvedValue({ data: status(true) });
    api.put.mockResolvedValue({ data: status(false) });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
    render(<SpreadsheetFeedPanel surveyId="s1" />);
    const off = await screen.findByRole('button', { name: 'Matikan' });
    fireEvent.click(off);
    expect(api.put).not.toHaveBeenCalled();
    fireEvent.click(off);
    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/reports/surveys/s1/feed', { include_raw: false }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Matikan' })).not.toBeInTheDocument());
    confirm.mockRestore();
  });
});
