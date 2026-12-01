import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }));
vi.mock('../QuotaProgress', () => ({ default: () => <div data-testid="quota-progress" /> }));

import api from '../../services/api';
import { QuotaPanel } from '../SurveyorBadges';

const quotas = [
  { survey_id: 's1', survey_title: 'Survei Aktif', survey_status: 'active', quota: 10, filled: 2, assigned_numbers: null, submitted_numbers: [] },
  { survey_id: 's2', survey_title: 'Survei Draf', survey_status: 'draft', quota: 5, filled: 0, assigned_numbers: null, submitted_numbers: [] },
];

beforeEach(() => {
  vi.clearAllMocks();
  api.get.mockResolvedValue({ data: quotas });
});

describe('QuotaPanel', () => {
  test('semua survei + badge status (Draf tidak lagi tampak kosong)', async () => {
    render(<QuotaPanel surveyorId="t1" />);
    expect(await screen.findByText('Survei Draf')).toBeInTheDocument();
    expect(screen.getByText('Survei Aktif')).toBeInTheDocument();
    // Label status seragam "Draf" (sama dengan banner & dropdown), bukan "Draft".
    expect(screen.getByText('Draf')).toBeInTheDocument();
    expect(screen.queryByText('Draft')).not.toBeInTheDocument();
    expect(screen.getByText('Aktif')).toBeInTheDocument();
  });

  test('di dalam survei → hanya kuota survei itu', async () => {
    render(<QuotaPanel surveyorId="t1" surveyId="s2" />);
    expect(await screen.findByText('Survei Draf')).toBeInTheDocument();
    expect(screen.queryByText('Survei Aktif')).not.toBeInTheDocument();
    expect(screen.getByText('Kuota di survei ini')).toBeInTheDocument();
  });

  test('di dalam survei tanpa kuota → pesan khusus survei', async () => {
    render(<QuotaPanel surveyorId="t1" surveyId="s9" />);
    expect(await screen.findByText('TPD ini belum punya kuota di survei ini.')).toBeInTheDocument();
  });
});
