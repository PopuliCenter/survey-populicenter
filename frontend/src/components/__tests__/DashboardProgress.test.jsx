/**
 * Tabel progres TPD, kartu "Perlu perhatian", dan modal ekspor kuesioner.
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

vi.mock('../../services/api', () => ({ default: { get: vi.fn() } }));

import api from '../../services/api';
import SurveyorProgressTable from '../SurveyorProgressTable';
import DashboardAttention from '../DashboardAttention';
import ExportQuestionnaireModal from '../ExportQuestionnaireModal';

beforeEach(() => vi.clearAllMocks());

const tpd = (n, over = {}) => ({
  surveyorId: `s${n}`, surveyorName: `TPD ${n}`, quota: 10, collected: 5, percentage: 50, remaining: 5, today: 2, lastResponseAt: new Date().toISOString(), excluded: 0, ...over,
});
const names = () => screen.getAllByRole('row').slice(1).map((r) => within(r).getAllByRole('cell')[1].textContent);

describe('SurveyorProgressTable', () => {
  const list = [
    tpd(1, { collected: 10, percentage: 100, remaining: 0, excluded: 2 }),
    tpd(2),
    tpd(3, { lastResponseAt: new Date(Date.now() - 3 * 86400000).toISOString() }),
    tpd(4, { collected: 0, percentage: 0, remaining: 10, today: 0, lastResponseAt: null }),
  ];

  test('saringan keadaan menampilkan TPD yang tepat beserta jumlahnya', () => {
    render(<SurveyorProgressTable surveyors={list} />);
    expect(names()).toEqual(['TPD 1', 'TPD 2', 'TPD 3', 'TPD 4']);
    expect(screen.getByText('2 dikecualikan')).toBeInTheDocument();
    for (const [label, expected] of [['Belum mulai (1)', 'TPD 4'], ['Tidak aktif 2 hari (1)', 'TPD 3'], ['Berjalan (1)', 'TPD 2'], ['Selesai (1)', 'TPD 1']]) {
      fireEvent.click(screen.getByRole('button', { name: label }));
      expect(names()).toEqual([expected]);
    }
  });

  test('ratusan TPD diringkas dulu; data server lama tanpa kolom baru tetap tampil', () => {
    const many = Array.from({ length: 60 }, (_, i) => tpd(i + 1, { today: undefined, lastResponseAt: undefined, excluded: undefined }));
    render(<SurveyorProgressTable surveyors={many} />);
    expect(names()).toHaveLength(25);
    fireEvent.click(screen.getByRole('button', { name: 'Tampilkan semua (60)' }));
    expect(names()).toHaveLength(60);
  });
});

describe('DashboardAttention', () => {
  test('judul survei sekali per kelompok dan bisa dipilih', () => {
    const onPick = vi.fn();
    const item = (surveyId, text) => ({ surveyId, title: `Survei ${surveyId}`, urgent: false, text });
    const { rerender } = render(<DashboardAttention items={[item('A', 'x'), item('A', 'y'), item('B', 'z')]} showSurvey onPick={onPick} />);
    expect(screen.getAllByRole('button').map((b) => b.textContent)).toEqual(['Survei A', 'Survei B']);
    fireEvent.click(screen.getByRole('button', { name: 'Survei B' }));
    expect(onPick).toHaveBeenCalledWith('B');
    rerender(<DashboardAttention items={[]} showSurvey onPick={onPick} />);
    expect(screen.getByText(/Tidak ada\./)).toBeInTheDocument();
  });
});

describe('ExportQuestionnaireModal', () => {
  const question = (options) => ({ text: 'Q', type: 'single_choice', is_required: true, options, skip_logic: null });
  const files = [];
  beforeEach(() => {
    files.length = 0;
    URL.createObjectURL = vi.fn((blob) => { files.push(blob); return 'blob:uji'; });
    URL.revokeObjectURL = vi.fn();
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });
  const open = (questions) => {
    api.get.mockResolvedValue({ data: { questions } });
    const onClose = vi.fn();
    render(<ExportQuestionnaireModal survey={{ id: 's1', title: 'Uji' }} onClose={onClose} />);
    fireEvent.click(screen.getByRole('button', { name: /^CSV/ }));
    return onClose;
  };

  test('CSV memakai kolom template lengkap lalu modal menutup', async () => {
    const onClose = open([question([{ value: '1', label: 'Ya' }, { value: '2', label: 'Tidak' }])]);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(files).toHaveLength(1);
    const csv = await new Promise((resolve) => { const r = new FileReader(); r.onload = () => resolve(r.result); r.readAsText(files[0]); });
    expect(csv.replace(/^\uFEFF/, '').split('\r\n')).toEqual([
      'no;teks;tipe;wajib;opsi;baris;lainnya;min;maks;acak_opsi;acak_urutan;lompat;isi_otomatis',
      'P1;Q;Pilihan Tunggal;ya;1=Ya|2=Tidak;;;;;;;;',
    ]);
  });

  test('isian yang tak bisa ditulis persis diberitahukan, modal tetap terbuka', async () => {
    const onClose = open([question([{ value: 'a b', label: 'Ya' }, { value: 'c', label: 'Tidak' }])]);
    expect(await screen.findByRole('status')).toHaveTextContent(/1 pertanyaan tidak bisa ditulis persis.*P1/);
    expect(onClose).not.toHaveBeenCalled();
  });
});
