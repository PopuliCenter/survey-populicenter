/**
 * Unit Tests for Surveyors page (Manajemen TPD)
 *
 * Tampilan per survei: tugaskan TPD (progres, alasan gagal, coba lagi, nomor
 * otomatis), ubah penugasan tanpa menghapus nomor, keadaan kosong, banner
 * status survei, satu tombol utama per layar.
 *
 * Delete surveyor functionality:
 *   - Tombol "Hapus TPD" muncul untuk setiap baris ketika currentUser.role === 'admin'
 *   - Tombol "Hapus" tidak muncul ketika currentUser.role === 'supervisor'
 *   - Klik "Hapus" menampilkan ConfirmDialog dengan nama TPD
 *   - Klik "Batal" menutup dialog tanpa memanggil api.delete
 *   - Klik "Ya, Hapus" memanggil api.delete('/surveyors/{id}')
 *   - Setelah sukses — toast sukses muncul, list di-refresh
 *
 * Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 7.2, 7.3, 7.5
 */

import React from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ToastProvider } from '../../components/Toast';
import Surveyors, { accountMenuPlacement } from '../Surveyors.jsx';

// ─── Mock api ─────────────────────────────────────────────────────────────────
vi.mock('../../services/api', () => ({
  default: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
  },
}));

// ─── Mock Layout ──────────────────────────────────────────────────────────────
vi.mock('../../components/Layout', () => ({
  default: ({ children }) => <div>{children}</div>,
}));

// ─── Mock QuotaProgress ───────────────────────────────────────────────────────
vi.mock('../../components/QuotaProgress', () => ({
  default: () => <div data-testid="quota-progress" />,
}));

// ─── saveBlob: jsdom tak punya URL.createObjectURL ───────────────────────────
vi.mock('../../utils/spreadsheet', async (importOriginal) => ({
  ...(await importOriginal()),
  saveBlob: vi.fn(),
}));

import api from '../../services/api';
import { saveBlob } from '../../utils/spreadsheet';

// ─── Mock data ────────────────────────────────────────────────────────────────
const mockSurveyors = [
  { id: '1', name: 'Surveyor One', email: 'surveyor1@test.com', is_active: true, response_count: 5, created_at: '2024-01-01T00:00:00Z' },
  { id: '2', name: 'Surveyor Two', email: 'surveyor2@test.com', is_active: false, response_count: 0, created_at: '2024-02-01T00:00:00Z' },
];

// ─── Helpers ──────────────────────────────────────────────────────────────────
function setUser(role, id = '1') {
  localStorage.setItem('user', JSON.stringify({ id, name: 'Test User', email: 'test@test.com', role }));
}

function renderPage() {
  const result = render(
    <MemoryRouter>
      <ToastProvider>
        <Surveyors />
      </ToastProvider>
    </MemoryRouter>
  );
  // Halaman default ke landing "per survei" (Opsi C). Untuk menguji baris TPD,
  // langsung beralih ke daftar datar semua TPD via tombol "Lihat semua TPD".
  const allBtn = screen.queryByRole('button', { name: /lihat semua tpd/i });
  if (allBtn) fireEvent.click(allBtn);
  return result;
}

// ─── Setup ────────────────────────────────────────────────────────────────────
beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  api.get.mockResolvedValue({ data: mockSurveyors });
});

afterEach(() => {
  localStorage.clear();
});

// ─── Tampilan per survei: tugaskan, ubah penugasan, keadaan kosong ──────────
const survei = { id: 'srv-1', title: 'Survei Uji 2026', status: 'active', type: 'nasional', created_at: '2026-01-01T00:00:00Z' };
const tpdDenganKuota = [
  // Sudah tertugas di srv-1 → TIDAK boleh muncul di daftar pilih.
  {
    id: 't1', name: 'Sudah Tertugas', email: 'sudah@test.com', is_active: true, response_count: 5, created_at: '2026-01-01T00:00:00Z',
    quotas: [{ survey_id: 'srv-1', quota: 20, response_count: 5, assigned_numbers: ['001', '002', '003'] }],
  },
  // Kandidat sah.
  { id: 't2', name: 'Budi Kandidat', email: 'budi@test.com', is_active: true, response_count: 0, created_at: '2026-01-01T00:00:00Z', quotas: [] },
  { id: 't3', name: 'Sari Kandidat', email: 'sari@test.com', is_active: true, response_count: 0, created_at: '2026-01-01T00:00:00Z', quotas: [] },
  // Nonaktif → tidak ditawarkan.
  { id: 't4', name: 'Nonaktif', email: 'off@test.com', is_active: false, response_count: 0, created_at: '2026-01-01T00:00:00Z', quotas: [] },
];

function mockSurveyApi({ surveys = [survei], tpds = tpdDenganKuota, assignments = [] } = {}) {
  api.get.mockImplementation((url) => {
    if (url === '/surveys') return Promise.resolve({ data: surveys });
    if (url.startsWith('/surveyors/assigned-numbers/')) return Promise.resolve({ data: { assignments } });
    return Promise.resolve({ data: tpds });
  });
}

async function bukaSurvei(opts) {
  setUser('admin');
  mockSurveyApi(opts);
  const utils = render(
    <MemoryRouter>
      <ToastProvider>
        <Surveyors />
      </ToastProvider>
    </MemoryRouter>
  );
  // Landing per-survei → klik kartu survei → masuk tampilan per-survei.
  fireEvent.click(await screen.findByRole('button', { name: /Survei Uji 2026/i }));
  await screen.findByRole('button', { name: 'Unduh penugasan' });
  return utils;
}

const tombolTugaskan = () => screen.getAllByRole('button', { name: /tugaskan tpd/i })[0];

describe('Tugaskan TPD ke survei (dari tampilan per survei)', () => {
  test('daftar pilih hanya berisi TPD aktif yang BELUM tertugas di survei ini', async () => {
    await bukaSurvei();
    fireEvent.click(tombolTugaskan());

    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    expect(within(dialog).getByText('Budi Kandidat')).toBeInTheDocument();
    expect(within(dialog).getByText('Sari Kandidat')).toBeInTheDocument();
    expect(within(dialog).queryByText('Sudah Tertugas')).not.toBeInTheDocument();
    expect(within(dialog).queryByText('Nonaktif')).not.toBeInTheDocument();
    // Survei terkunci (bukan dropdown) — menampilkan judulnya.
    expect(within(dialog).getByText('Survei Uji 2026')).toBeInTheDocument();
  });

  test('centang TPD + kuota → POST /surveyors/:id/quota dengan survey_id survei ini', async () => {
    await bukaSurvei();
    api.post.mockResolvedValue({ data: {} });
    fireEvent.click(tombolTugaskan());

    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    fireEvent.click(within(dialog).getByText('Budi Kandidat'));
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '25' } });
    expect(within(dialog).getByTestId('assign-total')).toHaveTextContent('1 TPD × 25 = 25 kuesioner');
    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i }));

    await waitFor(() => {
      expect(api.post).toHaveBeenCalledWith('/surveyors/t2/quota', { survey_id: 'srv-1', quota: 25 });
    });
    expect(api.post).toHaveBeenCalledTimes(1); // hanya yang dicentang
    // Semua berhasil → modal tertutup + toast menyebut survei.
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /tugaskan tpd ke survei/i })).not.toBeInTheDocument());
    expect(await screen.findByText('1 TPD ditugaskan ke “Survei Uji 2026”.')).toBeInTheDocument();
  });

  test('tanpa centang → tombol nonaktif dengan petunjuk, tanpa panggilan API', async () => {
    await bukaSurvei();
    fireEvent.click(tombolTugaskan());

    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '25' } });
    const submit = within(dialog).getByRole('button', { name: /^tugaskan 0 tpd$/i });
    expect(submit).toBeDisabled();
    fireEvent.click(submit);

    expect(within(dialog).getByText(/centang minimal satu tpd dan isi kuota/i)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('pencarian aktif → tombol pilih-semua menyebut "hasil pencarian"', async () => {
    await bukaSurvei();
    fireEvent.click(tombolTugaskan());
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });

    fireEvent.change(within(dialog).getByLabelText('Cari TPD'), { target: { value: 'sari' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Pilih semua hasil pencarian (1)' }));
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '10' } });
    expect(within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i })).toBeEnabled();
  });

  test('sebagian gagal → modal tetap terbuka, alasan per TPD, "Coba lagi yang gagal" mencentang ulang yang gagal', async () => {
    await bukaSurvei();
    api.post.mockImplementation((url) => (url === '/surveyors/t3/quota'
      ? Promise.reject({ response: { status: 409, data: { error: 'Nomor kuesioner sudah dipakai TPD lain di survei ini: 004' } } })
      : Promise.resolve({ data: {} })));
    fireEvent.click(tombolTugaskan());
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });

    fireEvent.click(within(dialog).getByText('Budi Kandidat'));
    fireEvent.click(within(dialog).getByText('Sari Kandidat'));
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 2 tpd$/i }));

    expect(await within(dialog).findByText('1 gagal:')).toBeInTheDocument();
    expect(within(dialog).getByText('1 TPD ditugaskan.')).toBeInTheDocument();
    expect(within(dialog).getByText('Sari Kandidat')).toBeInTheDocument();
    expect(within(dialog).getByText(/Nomor kuesioner sudah dipakai TPD lain di survei ini: 004/)).toBeInTheDocument();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Coba lagi yang gagal' }));
    // Kembali ke formulir: hanya yang gagal tercentang.
    const sari = within(dialog).getByRole('checkbox', { name: /sari kandidat/i });
    expect(sari).toBeChecked();
    expect(within(dialog).getByRole('checkbox', { name: /budi kandidat/i })).not.toBeChecked();
    expect(within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i })).toBeEnabled();
    // Coba lagi memuat ulang nomor terpakai (nomor awal dihitung ulang).
    await waitFor(() => {
      const numberFetches = api.get.mock.calls.filter(([u]) => u === '/surveyors/assigned-numbers/srv-1');
      expect(numberFetches.length).toBeGreaterThanOrEqual(2);
    });
    await act(async () => {});
  });

  test('nomor otomatis mulai dari nomor terakhir + 1 dengan lebar nol yang sama', async () => {
    const used = Array.from({ length: 450 }, (_, i) => String(i + 1).padStart(3, '0'));
    await bukaSurvei({ assignments: [{ surveyor_id: 't1', name: 'Sudah Tertugas', assigned_numbers: used }] });
    api.post.mockResolvedValue({ data: {} });
    fireEvent.click(tombolTugaskan());
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });

    fireEvent.click(within(dialog).getByText('Budi Kandidat'));
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '30' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /bagikan nomor kuesioner otomatis/i }));

    expect(await within(dialog).findByText('Nomor 001–450 sudah dipakai 1 TPD. Mulai dari 451.')).toBeInTheDocument();
    expect(within(dialog).getByLabelText('Nomor awal')).toHaveValue(451);

    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    const [, body] = api.post.mock.calls[0];
    expect(body.assigned_numbers[0]).toBe('451');
    expect(body.assigned_numbers[29]).toBe('480');
  });

  test('nomor awal yang bentrok ditolak sebelum dikirim', async () => {
    await bukaSurvei({ assignments: [{ surveyor_id: 't1', name: 'Sudah Tertugas', assigned_numbers: ['001', '002', '003'] }] });
    fireEvent.click(tombolTugaskan());
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });

    fireEvent.click(within(dialog).getByText('Budi Kandidat'));
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '5' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /bagikan nomor kuesioner otomatis/i }));
    // "Mulai dari" ikut lebar nomor survei (004, bukan 4).
    await within(dialog).findByText(/Mulai dari 004\./);
    fireEvent.change(within(dialog).getByLabelText('Nomor awal'), { target: { value: '1' } });

    expect(within(dialog).getByText(/3 nomor sudah dipakai TPD lain/)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Mulai dari 004' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i })).toBeDisabled();
    expect(api.post).not.toHaveBeenCalled();
  });

  test('Escape menutup modal dan membuka ulang dengan isian bersih', async () => {
    await bukaSurvei();
    fireEvent.click(tombolTugaskan());
    let dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '25' } });

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /tugaskan tpd ke survei/i })).not.toBeInTheDocument());

    fireEvent.click(tombolTugaskan());
    dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    expect(within(dialog).getByLabelText(/kuota per tpd/i)).toHaveValue(null);
  });
});

describe('Aksi massal penugasan', () => {
  test('per survei: bar massal "Ubah kuota" → hanya kuota yang dikirim (nomor tetap)', async () => {
    await bukaSurvei();
    api.post.mockResolvedValue({ data: {} });
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pilih Sudah Tertugas' }));
    const bar = screen.getByRole('region', { name: 'Aksi massal' });
    expect(within(bar).queryByRole('button', { name: 'Tugaskan ke Survei' })).not.toBeInTheDocument();
    fireEvent.click(within(bar).getByRole('button', { name: 'Ubah kuota' }));

    const dialog = await screen.findByRole('dialog', { name: 'Ubah kuota 1 TPD' });
    expect(within(dialog).getByText('Nomor kuesioner yang sudah ditugaskan tidak berubah.')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/kuota baru per tpd/i), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan kuota 1 TPD' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', { survey_id: 'srv-1', quota: 40 }));
    expect(await screen.findByText('Kuota 1 TPD diperbarui.')).toBeInTheDocument();
  });

  test('daftar semua TPD: "Tugaskan ke Survei" → pilih survei (label status) + kuota', async () => {
    setUser('admin');
    mockSurveyApi({ tpds: mockSurveyors, surveys: [survei, { ...survei, id: 'srv-2', title: 'Survei Lama', status: 'inactive' }] });
    api.post.mockResolvedValue({ data: {} });
    renderPage();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Pilih Surveyor One' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tugaskan ke Survei' }));

    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    const submit = within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i });
    expect(submit).toBeDisabled();
    const select = within(dialog).getByLabelText('Survei');
    expect(within(select).getByRole('option', { name: 'Survei Lama (Nonaktif)' })).toBeInTheDocument();
    fireEvent.change(select, { target: { value: 'srv-1' } });
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '12' } });
    fireEvent.click(submit);

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/1/quota', { survey_id: 'srv-1', quota: 12 }));
  });
});

describe('Ubah penugasan tanpa menghapus nomor kuesioner (H1)', () => {
  test('Edit akun di tampilan survei: kuota & nomor terisi; ubah kuota saja → assigned_numbers TIDAK dikirim', async () => {
    await bukaSurvei();
    api.put.mockResolvedValue({ data: {} });
    api.post.mockResolvedValue({ data: {} });

    fireEvent.click(screen.getByRole('button', { name: 'Edit akun Sudah Tertugas' }));
    const dialog = await screen.findByRole('dialog', { name: /edit akun tpd/i });
    expect(within(dialog).getByLabelText(/tugaskan ke survei/i)).toHaveValue('srv-1');
    const kuota = within(dialog).getByLabelText(/^kuota/i);
    expect(kuota).toHaveValue(20);
    expect(within(dialog).getByLabelText(/nomor kuesioner yang ditugaskan/i).value).toBe('001\n002\n003');

    fireEvent.change(kuota, { target: { value: '25' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan perubahan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', { survey_id: 'srv-1', quota: 25 });
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('assigned_numbers');
  });

  test('Edit akun tanpa mengubah penugasan → tidak memanggil /quota sama sekali', async () => {
    await bukaSurvei();
    api.put.mockResolvedValue({ data: {} });

    fireEvent.click(screen.getByRole('button', { name: 'Edit akun Sudah Tertugas' }));
    const dialog = await screen.findByRole('dialog', { name: /edit akun tpd/i });
    fireEvent.change(within(dialog).getByLabelText(/^nama/i), { target: { value: 'Nama Baru' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan perubahan' }));

    await waitFor(() => expect(api.put).toHaveBeenCalledWith('/surveyors/t1', { name: 'Nama Baru', email: 'sudah@test.com' }));
    expect(api.post).not.toHaveBeenCalled();
  });

  test('"Ubah penugasan": kuota & nomor terisi; ubah kuota → nomor tidak dikirim', async () => {
    await bukaSurvei();
    api.post.mockResolvedValue({ data: {} });

    fireEvent.click(screen.getByRole('button', { name: 'Ubah penugasan Sudah Tertugas' }));
    const dialog = await screen.findByRole('dialog', { name: 'Penugasan Sudah Tertugas — Survei Uji 2026' });
    expect(within(dialog).getByLabelText('Kuota')).toHaveValue(20);
    expect(within(dialog).getByLabelText(/nomor kuesioner/i)).toHaveValue('001–003');
    expect(within(dialog).getByText(/Sudah terisi 5\. Jika kuota di bawah 5/)).toBeInTheDocument();

    fireEvent.change(within(dialog).getByLabelText('Kuota'), { target: { value: '30' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', { survey_id: 'srv-1', quota: 30 }));
  });

  test('"Ubah penugasan": rentang nomor yang diubah dikirim lengkap', async () => {
    await bukaSurvei();
    api.post.mockResolvedValue({ data: {} });

    fireEvent.click(screen.getByRole('button', { name: 'Ubah penugasan Sudah Tertugas' }));
    const dialog = await screen.findByRole('dialog', { name: /penugasan sudah tertugas/i });
    fireEvent.change(within(dialog).getByLabelText(/nomor kuesioner/i), { target: { value: '001-005' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', {
      survey_id: 'srv-1', quota: 20, assigned_numbers: ['001', '002', '003', '004', '005'],
    }));
  });
});

describe('Tampilan per survei: kolom, keadaan kosong, status survei', () => {
  test('kolom Kuota, Terisi "5/20", dan Nomor kuesioner "001–003"', async () => {
    await bukaSurvei();
    const row = screen.getByRole('row', { name: /sudah tertugas/i });
    expect(within(row).getByText('5/20')).toBeInTheDocument();
    expect(within(row).getByText('001–003')).toBeInTheDocument();
    expect(screen.getByRole('columnheader', { name: 'Nomor kuesioner' })).toBeInTheDocument();
    expect(screen.queryByRole('columnheader', { name: /tanggal bergabung/i })).not.toBeInTheDocument();
    // Filter tahun/bulan bergabung disembunyikan di tampilan per survei.
    expect(screen.queryByLabelText(/filter tahun bergabung/i)).not.toBeInTheDocument();
    expect(screen.getByText(/1 TPD ditugaskan · total kuota 20 · terisi 5/)).toBeInTheDocument();
  });

  test('belum ada TPD tertugas → keadaan kosong yang jelas, tanpa "Reset Filter"', async () => {
    await bukaSurvei({ tpds: tpdDenganKuota.slice(1) });
    expect(screen.getByText('Belum ada TPD di survei ini')).toBeInTheDocument();
    expect(screen.getByText('Tugaskan TPD agar mereka bisa mulai mengisi kuesioner survei ini.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Upload penugasan (Excel/CSV)' })).toBeInTheDocument();
    expect(screen.queryByText(/tidak ada tpd yang sesuai filter/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /reset filter/i })).not.toBeInTheDocument();
    expect(screen.getByText(/^0 TPD ditugaskan$/)).toBeInTheDocument();
  });

  test('pencarian tanpa hasil → pesan menyebut kata kunci + "Hapus pencarian" (survei tetap terbuka)', async () => {
    await bukaSurvei();
    fireEvent.change(screen.getByLabelText('Cari nama atau email TPD'), { target: { value: 'zzz' } });
    expect(screen.getByText('Tidak ada TPD yang cocok dengan “zzz”.')).toBeInTheDocument();
    fireEvent.click(screen.getAllByRole('button', { name: 'Hapus pencarian' })[0]);
    expect(screen.getByRole('row', { name: /sudah tertugas/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Unduh penugasan' })).toBeInTheDocument();
  });

  test('survei Draf → banner info di halaman dan di modal tugaskan', async () => {
    await bukaSurvei({ surveys: [{ ...survei, status: 'draft' }] });
    expect(screen.getByRole('note')).toHaveTextContent(/survei masih draf/i);
    // Label status seragam "Draf" (badge = banner = dropdown).
    expect(screen.getAllByText('Draf').length).toBeGreaterThan(0);
    expect(screen.queryByText('Draft')).not.toBeInTheDocument();
    fireEvent.click(tombolTugaskan());
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    expect(within(dialog).getByRole('note')).toHaveTextContent(/baru bisa melihat dan mengisinya setelah survei diaktifkan/i);
  });

  test('survei Nonaktif → banner peringatan', async () => {
    await bukaSurvei({ surveys: [{ ...survei, status: 'inactive' }] });
    expect(screen.getByRole('note')).toHaveTextContent(/tpd tidak bisa mengisi sampai survei diaktifkan lagi/i);
  });

  test('"Unduh penugasan" meminta file xlsx penugasan survei ini', async () => {
    await bukaSurvei();
    api.get.mockClear();
    api.get.mockResolvedValueOnce({ data: new Blob(['x']), headers: { 'content-disposition': 'attachment; filename="penugasan-survei-uji-2026.xlsx"' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unduh penugasan' }));
    await waitFor(() => expect(api.get).toHaveBeenCalledWith(
      '/surveyors/bulk-assign/srv-1/export?format=xlsx',
      expect.objectContaining({ responseType: 'blob' })
    ));
    await waitFor(() => expect(saveBlob).toHaveBeenCalledWith(expect.any(Blob), 'penugasan-survei-uji-2026.xlsx'));
  });

  test('"Upload penugasan" di tampilan survei mengunci survei (tanpa dropdown)', async () => {
    await bukaSurvei();
    fireEvent.click(screen.getByRole('button', { name: 'Upload penugasan' }));
    const dialog = await screen.findByRole('dialog', { name: /upload penugasan tpd/i });
    expect(within(dialog).queryByLabelText(/pilih survei/i)).not.toBeInTheDocument();
    expect(within(dialog).getByText('Survei Uji 2026')).toBeInTheDocument();
  });

  test('"Buat akun TPD" dari menu Akun TPD → survei ini sudah terpilih', async () => {
    await bukaSurvei();
    fireEvent.click(screen.getByRole('button', { name: /akun tpd/i, expanded: false }));
    fireEvent.click(screen.getByRole('menuitem', { name: 'Buat akun TPD' }));
    const dialog = await screen.findByRole('dialog', { name: 'Buat akun TPD' });
    expect(within(dialog).getByLabelText(/tugaskan ke survei/i)).toHaveValue('srv-1');
    expect(within(dialog).getByRole('button', { name: 'Buat akun' })).toBeInTheDocument();
  });
});

// ─── Perbaikan hasil review (fokus, nomor, terisi, menu, mode massal) ───────
const surveyorFetches = () => api.get.mock.calls.filter(([u]) => u === '/surveyors').length;

describe('Fokus modal tugaskan (F1)', () => {
  test('sebagian gagal → fokus tetap di "Coba lagi yang gagal" walau daftar dimuat ulang; "Selesai" → fokus kembali ke "+ Tugaskan TPD"', async () => {
    await bukaSurvei();
    api.post.mockImplementation((url) => (url === '/surveyors/t3/quota'
      ? Promise.reject({ response: { status: 409, data: { error: 'Nomor bentrok' } } })
      : Promise.resolve({ data: {} })));
    const trigger = tombolTugaskan();
    trigger.focus();
    fireEvent.click(trigger);
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    // Fokus awal modal (satu frame setelah dibuka) — seperti pengguna sungguhan.
    await waitFor(() => expect(within(dialog).getByLabelText(/kuota per tpd/i)).toHaveFocus());
    fireEvent.click(within(dialog).getByText('Budi Kandidat'));
    fireEvent.click(within(dialog).getByText('Sari Kandidat'));
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '5' } });
    const before = surveyorFetches();
    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 2 tpd$/i }));

    await within(dialog).findByText('1 gagal:');
    // onFinished memuat ulang daftar → halaman render ulang dengan onClose baru.
    await waitFor(() => expect(surveyorFetches()).toBeGreaterThan(before));
    await act(async () => { await new Promise((r) => setTimeout(r, 50)); });
    expect(within(dialog).getByRole('button', { name: 'Coba lagi yang gagal' })).toHaveFocus();

    fireEvent.click(within(dialog).getByRole('button', { name: 'Selesai' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /tugaskan tpd ke survei/i })).not.toBeInTheDocument());
    expect(tombolTugaskan()).toHaveFocus();
  });

  test('mode pick: isian kuota lebih dulu di DOM (urutan Tab = urutan tampak) dan mendapat fokus awal', async () => {
    await bukaSurvei();
    fireEvent.click(tombolTugaskan());
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    const quota = within(dialog).getByLabelText(/kuota per tpd/i);
    const search = within(dialog).getByLabelText('Cari TPD');
    expect(quota.compareDocumentPosition(search) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(dialog.innerHTML).not.toMatch(/order-first/);
    await waitFor(() => expect(quota).toHaveFocus());
  });
});

describe('Mode massal: urut nama, TPD tertugas & akun nonaktif (F6), gagal sebagian + coba lagi', () => {
  async function bukaDaftarSemua({ tpds = tpdDenganKuota, assignments = [] } = {}) {
    setUser('admin');
    mockSurveyApi({ tpds, assignments });
    renderPage();
    await screen.findByRole('checkbox', { name: 'Pilih Sudah Tertugas' });
  }

  test('"Tugaskan ke Survei": tertugas disebut (kuota diganti), nonaktif dilewati, nomor dibagi urut nama', async () => {
    await bukaDaftarSemua({ assignments: [{ surveyor_id: 't1', name: 'Sudah Tertugas', assigned_numbers: ['001', '002', '003'] }] });
    api.post.mockResolvedValue({ data: {} });
    for (const n of ['Sudah Tertugas', 'Nonaktif', 'Sari Kandidat', 'Budi Kandidat']) {
      fireEvent.click(screen.getByRole('checkbox', { name: `Pilih ${n}` }));
    }
    fireEvent.click(within(screen.getByRole('region', { name: 'Aksi massal' })).getByRole('button', { name: 'Tugaskan ke Survei' }));
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    fireEvent.change(within(dialog).getByLabelText('Survei'), { target: { value: 'srv-1' } });
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '2' } });
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /bagikan nomor kuesioner otomatis/i }));

    expect(within(dialog).getByTestId('assign-overwrite-note'))
      .toHaveTextContent('1 TPD sudah tertugas di survei ini — kuota dan nomor kuesioner-nya akan diganti: Sudah Tertugas.');
    expect(within(dialog).getByTestId('assign-skipped-note'))
      .toHaveTextContent('1 akun nonaktif tidak ikut ditugaskan: Nonaktif. Aktifkan akunnya dulu');
    expect(within(dialog).getByTestId('assign-total')).toHaveTextContent('3 TPD × 2 = 6 kuesioner');
    await within(dialog).findByText(/Mulai dari 004\./);

    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 3 tpd$/i }));
    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(3));
    // Urut nama (bukan urutan daftar/akun dibuat): Budi, Sari, Sudah Tertugas.
    expect(api.post).toHaveBeenCalledWith('/surveyors/t2/quota', { survey_id: 'srv-1', quota: 2, assigned_numbers: ['004', '005'] });
    expect(api.post).toHaveBeenCalledWith('/surveyors/t3/quota', { survey_id: 'srv-1', quota: 2, assigned_numbers: ['006', '007'] });
    expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', { survey_id: 'srv-1', quota: 2, assigned_numbers: ['008', '009'] });
    expect(api.post.mock.calls.map(([u]) => u)).not.toContain('/surveyors/t4/quota');
    expect(await screen.findByText('2 TPD ditugaskan ke “Survei Uji 2026”, 1 kuota diperbarui.')).toBeInTheDocument();
  });

  test('"Tugaskan ke Survei": sebagian gagal → "Coba lagi yang gagal" hanya mengirim yang gagal', async () => {
    await bukaDaftarSemua();
    let failSari = true;
    api.post.mockImplementation((url) => (url === '/surveyors/t3/quota' && failSari
      ? Promise.reject({ response: { status: 500, data: { error: 'Server sibuk' } } })
      : Promise.resolve({ data: {} })));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pilih Budi Kandidat' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pilih Sari Kandidat' }));
    fireEvent.click(screen.getByRole('button', { name: 'Tugaskan ke Survei' }));
    const dialog = await screen.findByRole('dialog', { name: /tugaskan tpd ke survei/i });
    await waitFor(() => expect(within(dialog).getByLabelText('Survei')).toHaveFocus());
    fireEvent.change(within(dialog).getByLabelText('Survei'), { target: { value: 'srv-1' } });
    fireEvent.change(within(dialog).getByLabelText(/kuota per tpd/i), { target: { value: '7' } });
    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 2 tpd$/i }));

    expect(await within(dialog).findByText('1 gagal:')).toBeInTheDocument();
    expect(within(dialog).getByText(/Server sibuk/)).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Coba lagi yang gagal' })).toHaveFocus());

    failSari = false;
    api.post.mockClear();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Coba lagi yang gagal' }));
    expect(within(dialog).getByText((_, el) => el?.tagName === 'P'
      && el.textContent === '1 TPD terpilih: Sari Kandidat (hanya yang gagal sebelumnya).')).toBeInTheDocument();
    await waitFor(() => expect(within(dialog).getByLabelText(/kuota per tpd/i)).toHaveFocus());
    fireEvent.click(within(dialog).getByRole('button', { name: /^tugaskan 1 tpd$/i }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/surveyors/t3/quota', { survey_id: 'srv-1', quota: 7 });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: /tugaskan tpd ke survei/i })).not.toBeInTheDocument());
    expect(await screen.findByText('1 TPD ditugaskan ke “Survei Uji 2026”.')).toBeInTheDocument();
  });

  test('"Ubah kuota" (per survei): sebagian gagal → coba lagi hanya yang gagal', async () => {
    const duaTertugas = [
      tpdDenganKuota[0],
      {
        id: 't5', name: 'Andi Tertugas', email: 'andi@test.com', is_active: true, response_count: 0, created_at: '2026-01-01T00:00:00Z',
        quotas: [{ survey_id: 'srv-1', quota: 10, response_count: 0, assigned_numbers: ['004', '005'] }],
      },
    ];
    await bukaSurvei({ tpds: duaTertugas });
    let failAndi = true;
    api.post.mockImplementation((url) => (url === '/surveyors/t5/quota' && failAndi
      ? Promise.reject({ response: { status: 400, data: { error: 'Kuota tidak valid' } } })
      : Promise.resolve({ data: {} })));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Pilih semua TPD (semua halaman)' }));
    fireEvent.click(within(screen.getByRole('region', { name: 'Aksi massal' })).getByRole('button', { name: 'Ubah kuota' }));
    const dialog = await screen.findByRole('dialog', { name: 'Ubah kuota 2 TPD' });
    fireEvent.change(within(dialog).getByLabelText(/kuota baru per tpd/i), { target: { value: '40' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan kuota 2 TPD' }));

    expect(await within(dialog).findByText('1 TPD diperbarui.')).toBeInTheDocument();
    expect(within(dialog).getByText(/Kuota tidak valid/)).toBeInTheDocument();

    failAndi = false;
    api.post.mockClear();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Coba lagi yang gagal' }));
    expect(screen.getByRole('dialog', { name: 'Ubah kuota 1 TPD' })).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan kuota 1 TPD' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/surveyors/t5/quota', { survey_id: 'srv-1', quota: 40 });
    expect(await screen.findByText('Kuota 1 TPD diperbarui.')).toBeInTheDocument();
  });
});

describe('"Terisi" memakai filled = hitungan gerbang kuota (F3)', () => {
  const denganFilled = [{
    ...tpdDenganKuota[0],
    // 5 respons, 2 di antaranya dikecualikan/PENDING → gerbang kuota menghitung 3.
    quotas: [{ survey_id: 'srv-1', quota: 5, response_count: 5, filled: 3, assigned_numbers: ['001', '002', '003'] }],
  }];

  test('tabel: "3/5", bilah belum penuh, ringkasan terisi 3', async () => {
    await bukaSurvei({ tpds: denganFilled });
    const row = screen.getByRole('row', { name: /sudah tertugas/i });
    expect(within(row).getByText('3/5')).toBeInTheDocument();
    const bar = within(row).getByRole('progressbar');
    expect(bar).toHaveAttribute('aria-valuenow', '3');
    expect(bar.firstChild.className).not.toMatch(/bg-green-500/);
    expect(screen.getByText(/1 TPD ditugaskan · total kuota 5 · terisi 3/)).toBeInTheDocument();
  });

  test('kartu (grid): Terisi "3/5"', async () => {
    await bukaSurvei({ tpds: denganFilled });
    fireEvent.click(screen.getByRole('button', { name: 'Tampilan Grid' }));
    expect(await screen.findByText('3/5')).toBeInTheDocument();
    expect(screen.queryByText('5/5')).not.toBeInTheDocument();
  });

  test('"Ubah penugasan": "Sudah terisi 3"', async () => {
    await bukaSurvei({ tpds: denganFilled });
    fireEvent.click(screen.getByRole('button', { name: 'Ubah penugasan Sudah Tertugas' }));
    const dialog = await screen.findByRole('dialog', { name: /penugasan sudah tertugas/i });
    expect(within(dialog).getByText(/Sudah terisi 3\. Jika kuota di bawah 3/)).toBeInTheDocument();
  });
});

describe('Menu "Akun TPD" (F5)', () => {
  // Posisi tombol pemicu yang diukur di Chromium sungguhan (lebar layar → kiri/kanan tombol).
  test.each([
    [320, 97.6, 220],
    [360, 97.6, 220],
    [430, 97.6, 220],
    [460, 321.6, 444],
    [500, 361.6, 484],
    [600, 461.6, 584],
    [640, 501.6, 624],
    [1280, 1100, 1222],
  ])('menu tetap di dalam layar %ipx (tombol %p–%p)', (vw, left, right) => {
    const { width, offset } = accountMenuPlacement({ left, right }, vw);
    const menuLeft = left + offset;
    expect(menuLeft).toBeGreaterThanOrEqual(16);
    expect(menuLeft + width).toBeLessThanOrEqual(vw - 16 + 0.5);
    expect(width).toBe(Math.min(256, vw - 32));
    // Bila muat, menu rata kiri dengan tombol (tidak digeser tanpa perlu).
    if (left + 256 <= vw - 16) expect(offset).toBe(0);
  });

  test('panah atas/bawah berputar, Escape menutup & mengembalikan fokus', async () => {
    await bukaSurvei();
    const trigger = screen.getByRole('button', { name: /akun tpd/i, expanded: false });
    fireEvent.click(trigger);
    const menu = screen.getByRole('menu', { name: 'Akun TPD' });
    expect(menu.style.width).toBe('256px');

    const [buat, upload] = within(menu).getAllByRole('menuitem');
    await waitFor(() => expect(buat).toHaveFocus());
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(upload).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowDown' });
    expect(buat).toHaveFocus();
    fireEvent.keyDown(menu, { key: 'ArrowUp' });
    expect(upload).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu', { name: 'Akun TPD' })).not.toBeInTheDocument();
    expect(trigger).toHaveFocus();
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });
});

describe('Nomor kuesioner di form Edit akun (F2) & ganti survei (handleSurveyChange)', () => {
  test('bentrok dibanding sebagai angka; nomor baru diberi nol sesuai survei', async () => {
    await bukaSurvei({
      assignments: [
        { surveyor_id: 't1', name: 'Sudah Tertugas', assigned_numbers: ['001', '002', '003'] },
        { surveyor_id: 't9', name: 'Lain', assigned_numbers: ['010', '011'] },
      ],
    });
    api.put.mockResolvedValue({ data: {} });
    api.post.mockResolvedValue({ data: {} });
    fireEvent.click(screen.getByRole('button', { name: 'Edit akun Sudah Tertugas' }));
    const dialog = await screen.findByRole('dialog', { name: /edit akun tpd/i });
    const box = within(dialog).getByLabelText(/nomor kuesioner yang ditugaskan/i);
    await waitFor(() => expect(within(dialog).getByText(/tertinggi/)).toBeInTheDocument());

    // "10" = "010" milik TPD lain.
    fireEvent.change(box, { target: { value: '001\n002\n003\n10' } });
    expect(within(dialog).getByText(/1 nomor bentrok dengan TPD lain: 10/)).toBeInTheDocument();
    // "1" = "001" → ganda.
    fireEvent.change(box, { target: { value: '001\n002\n003\n1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan perubahan' }));
    expect(await within(dialog).findByText(/tidak boleh duplikat: 1/)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();

    fireEvent.change(box, { target: { value: '001\n002\n003\n4\n5' } });
    expect(within(dialog).getByTestId('tpd-numbers-summary'))
      .toHaveTextContent('5 nomor kuesioner akan ditugaskan2 nomor angka disimpan 3 digit mengikuti survei ini (mis. 4 → 004).');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan perubahan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', {
      survey_id: 'srv-1', quota: 20, assigned_numbers: ['001', '002', '003', '004', '005'],
    }));
  });

  test('ganti survei di Edit akun → kuota & nomor survei itu terisi; simpan kuota saja tidak menghapus nomor', async () => {
    setUser('admin');
    const survei2 = { ...survei, id: 'srv-2', title: 'Survei Dua' };
    const duaSurvei = [{
      id: 't1', name: 'Dua Survei', email: 'dua@test.com', is_active: true, response_count: 0, created_at: '2026-01-01T00:00:00Z',
      quotas: [
        { survey_id: 'srv-1', quota: 20, response_count: 0, assigned_numbers: ['001', '002', '003'] },
        // Server lama: assigned_numbers tak dikirim → diambil dari /assigned-numbers.
        { survey_id: 'srv-2', quota: 10, response_count: 0 },
      ],
    }];
    api.get.mockImplementation((url) => {
      if (url === '/surveys') return Promise.resolve({ data: [survei, survei2] });
      if (url === '/surveyors/assigned-numbers/srv-2') {
        return Promise.resolve({ data: { assignments: [{ surveyor_id: 't1', assigned_numbers: ['A-1', 'A-2'] }] } });
      }
      if (url.startsWith('/surveyors/assigned-numbers/')) {
        return Promise.resolve({ data: { assignments: [{ surveyor_id: 't1', assigned_numbers: ['001', '002', '003'] }] } });
      }
      return Promise.resolve({ data: duaSurvei });
    });
    api.put.mockResolvedValue({ data: {} });
    api.post.mockResolvedValue({ data: {} });
    renderPage();

    fireEvent.click(await screen.findByRole('button', { name: 'Edit akun Dua Survei' }));
    const dialog = await screen.findByRole('dialog', { name: /edit akun tpd/i });
    const select = within(dialog).getByLabelText(/tugaskan ke survei/i);
    expect(select).toHaveValue('');

    fireEvent.change(select, { target: { value: 'srv-2' } });
    expect(within(dialog).getByLabelText(/^kuota/i)).toHaveValue(10);
    await waitFor(() => expect(within(dialog).getByLabelText(/nomor kuesioner yang ditugaskan/i).value).toBe('A-1\nA-2'));

    fireEvent.change(select, { target: { value: 'srv-1' } });
    expect(within(dialog).getByLabelText(/^kuota/i)).toHaveValue(20);
    expect(within(dialog).getByLabelText(/nomor kuesioner yang ditugaskan/i).value).toBe('001\n002\n003');

    fireEvent.change(select, { target: { value: 'srv-2' } });
    await waitFor(() => expect(within(dialog).getByLabelText(/nomor kuesioner yang ditugaskan/i).value).toBe('A-1\nA-2'));
    fireEvent.change(within(dialog).getByLabelText(/^kuota/i), { target: { value: '12' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Simpan perubahan' }));

    await waitFor(() => expect(api.post).toHaveBeenCalledTimes(1));
    expect(api.post).toHaveBeenCalledWith('/surveyors/t1/quota', { survey_id: 'srv-2', quota: 12 });
    expect(api.post.mock.calls[0][1]).not.toHaveProperty('assigned_numbers');
  });
});

describe('"Unduh penugasan" gagal', () => {
  test('galat JSON di dalam blob → toast berisi pesan server', async () => {
    await bukaSurvei();
    const body = new Blob([JSON.stringify({ error: 'Survei tidak ditemukan.' })], { type: 'application/json' });
    const prev = api.get.getMockImplementation();
    api.get.mockImplementation((url, ...rest) => (url.includes('/export')
      ? Promise.reject({ response: { status: 404, data: body } })
      : prev(url, ...rest)));
    fireEvent.click(screen.getByRole('button', { name: 'Unduh penugasan' }));
    expect(await screen.findByText('Survei tidak ditemukan.')).toBeInTheDocument();
    expect(saveBlob).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Unduh penugasan' })).toBeEnabled();
  });

  test('blob bukan JSON → pesan cadangan', async () => {
    await bukaSurvei();
    const prev = api.get.getMockImplementation();
    api.get.mockImplementation((url, ...rest) => (url.includes('/export')
      ? Promise.reject({ response: { status: 502, data: new Blob(['<html>502</html>'], { type: 'text/html' }) } })
      : prev(url, ...rest)));
    fireEvent.click(screen.getByRole('button', { name: 'Unduh penugasan' }));
    expect(await screen.findByText('Gagal mengunduh penugasan.')).toBeInTheDocument();
  });
});

describe('Satu tombol utama per layar (H6)', () => {
  test('landing: satu-satunya tombol utama "Buat akun TPD"', async () => {
    setUser('admin');
    mockSurveyApi();
    const { container } = render(
      <MemoryRouter>
        <ToastProvider>
          <Surveyors />
        </ToastProvider>
      </MemoryRouter>
    );
    await screen.findByRole('button', { name: /Survei Uji 2026/i });
    const primaries = container.querySelectorAll('button.bg-primary-600');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toHaveTextContent('Buat akun TPD');
    // "Upload penugasan" bersifat per survei → tidak di landing.
    expect(screen.queryByRole('button', { name: /upload penugasan/i })).not.toBeInTheDocument();
  });

  test('tampilan per survei: satu-satunya tombol utama "+ Tugaskan TPD"', async () => {
    const { container } = await bukaSurvei();
    const primaries = container.querySelectorAll('button.bg-primary-600');
    expect(primaries).toHaveLength(1);
    expect(primaries[0]).toHaveTextContent('Tugaskan TPD');
  });
});

// ─── Delete surveyor functionality ───────────────────────────────────────────

describe('Delete surveyor functionality', () => {
  test('tombol "Hapus" muncul untuk setiap baris ketika currentUser.role === "admin"', async () => {
    setUser('admin', '99'); // id 99 so not matching any surveyor
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Surveyor One')).toBeInTheDocument();
    });

    // Both rows should have a "Hapus TPD" button
    const hapusButtons = screen.getAllByRole('button', { name: /hapus akun tpd/i });
    expect(hapusButtons).toHaveLength(2);
  });

  test('tombol "Hapus" tidak muncul ketika currentUser.role === "supervisor"', async () => {
    setUser('supervisor', '99');
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Surveyor One')).toBeInTheDocument();
    });

    expect(screen.queryByRole('button', { name: /hapus akun tpd/i })).not.toBeInTheDocument();
  });

  test('klik "Hapus" menampilkan ConfirmDialog dengan nama TPD', async () => {
    setUser('admin', '99');
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Surveyor One')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /hapus akun tpd surveyor one/i }));

    const dialog = await screen.findByRole('dialog', { name: /hapus tpd permanen/i });
    expect(within(dialog).getByText(/Akun "Surveyor One" akan dihapus secara permanen/i)).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: /ya, hapus/i })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Batal' })).toBeInTheDocument();
  });

  test('klik "Batal" menutup dialog tanpa memanggil api.delete', async () => {
    setUser('admin', '99');
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Surveyor One')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /hapus akun tpd surveyor one/i }));

    const dialog = await screen.findByRole('dialog', { name: /hapus tpd permanen/i });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Batal' }));

    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /hapus tpd permanen/i })).not.toBeInTheDocument();
    });

    expect(api.delete).not.toHaveBeenCalled();
  });

  test('klik "Ya, Hapus" memanggil api.delete(\'/surveyors/{id}\')', async () => {
    setUser('admin', '99');
    api.delete.mockResolvedValue({ data: { message: 'Akun Surveyor One berhasil dihapus' } });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Surveyor One')).toBeInTheDocument();
    });

    fireEvent.click(screen.getByRole('button', { name: /hapus akun tpd surveyor one/i }));

    const dialog = await screen.findByRole('dialog', { name: /hapus tpd permanen/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /ya, hapus/i }));

    await waitFor(() => {
      expect(api.delete).toHaveBeenCalledWith('/surveyors/1');
    });
  });

  test('setelah sukses — toast sukses muncul, list di-refresh', async () => {
    setUser('admin', '99');
    api.delete.mockResolvedValue({ data: { message: 'Akun Surveyor One berhasil dihapus' } });
    renderPage();

    await waitFor(() => {
      expect(screen.getByText('Surveyor One')).toBeInTheDocument();
    });

    const initialGetCallCount = api.get.mock.calls.length;

    fireEvent.click(screen.getByRole('button', { name: /hapus akun tpd surveyor one/i }));

    const dialog = await screen.findByRole('dialog', { name: /hapus tpd permanen/i });
    fireEvent.click(within(dialog).getByRole('button', { name: /ya, hapus/i }));

    await waitFor(() => {
      expect(screen.getByRole('status')).toHaveTextContent(/berhasil dihapus/i);
    });

    expect(api.get.mock.calls.length).toBeGreaterThan(initialGetCallCount);
  });
});

// ─── Riwayat pesan TPD — hapus KHUSUS admin ──────────────────────────────────
describe('Riwayat pesan — hapus (khusus admin)', () => {
  const riwayat = {
    surveyor: { id: '1', name: 'Surveyor One' },
    counts: { manual: 2, review: 0, quality: 0, unread: 1 },
    notifications: [
      { id: 'n1', type: 'manual', title: 'Data belum masuk', body: 'Mohon sinkronkan.', read_at: null, created_at: '2026-11-09T04:00:00Z', sender_name: 'Admin', survey_title: null },
      { id: 'n2', type: 'manual', title: 'Terima kasih', body: 'Kerja bagus.', read_at: '2026-11-09T05:00:00Z', created_at: '2026-11-09T04:30:00Z', sender_name: 'Admin', survey_title: null },
    ],
  };

  async function bukaRiwayat(role) {
    setUser(role, '99');
    api.get.mockImplementation((url) => Promise.resolve({
      data: url.startsWith('/notifications/surveyor/') ? riwayat : mockSurveyors,
    }));
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Riwayat pesan Surveyor One' }));
    const dialog = await screen.findByRole('dialog', { name: /riwayat pesan — surveyor one/i });
    await within(dialog).findByText('Data belum masuk');
    return dialog;
  }

  test('admin: hapus satu pesan → DELETE /notifications/:id, baris & rekap ikut berkurang', async () => {
    api.delete.mockResolvedValue({ data: { deleted: 1 } });
    const dialog = await bukaRiwayat('admin');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hapus pesan "Data belum masuk"' }));
    const konfirmasi = within(dialog).getByRole('group', { name: /konfirmasi hapus pesan/i });
    fireEvent.click(within(konfirmasi).getByRole('button', { name: 'Hapus' }));

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/notifications/n1'));
    await waitFor(() => expect(within(dialog).queryByText('Data belum masuk')).not.toBeInTheDocument());
    expect(within(dialog).getByText('Terima kasih')).toBeInTheDocument();
    // Rekap: pesan manual 2→1, belum dibaca 1→0 (yang dihapus belum dibaca).
    expect(within(dialog).getByText('Pesan manual').querySelector('span')).toHaveTextContent('1');
    expect(within(dialog).getByText('Belum dibaca', { selector: 'span.rounded' }).querySelector('span')).toHaveTextContent('0');
  });

  test('admin: hapus semua wajib ketik HAPUS → DELETE /notifications/surveyor/:id', async () => {
    api.delete.mockResolvedValue({ data: { deleted: 2 } });
    const dialog = await bukaRiwayat('admin');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hapus semua riwayat' }));
    const tombol = within(dialog).getByRole('button', { name: 'Hapus Permanen' });
    expect(tombol).toBeDisabled();
    fireEvent.change(within(dialog).getByPlaceholderText('HAPUS'), { target: { value: 'hapus' } });
    fireEvent.click(tombol);

    await waitFor(() => expect(api.delete).toHaveBeenCalledWith('/notifications/surveyor/1'));
    expect(await within(dialog).findByText(/riwayatnya bersih/i)).toBeInTheDocument();
  });

  test('supervisor: bisa melihat riwayat, TIDAK ada tombol hapus', async () => {
    const dialog = await bukaRiwayat('supervisor');

    expect(within(dialog).queryByRole('button', { name: /^Hapus pesan/ })).not.toBeInTheDocument();
    expect(within(dialog).queryByRole('button', { name: 'Hapus semua riwayat' })).not.toBeInTheDocument();
  });

  test('konfirmasi hapus: fokus ke "Batal" (bukan jatuh ke body); Escape menutup modal', async () => {
    const dialog = await bukaRiwayat('admin');

    fireEvent.click(within(dialog).getByRole('button', { name: 'Hapus pesan "Data belum masuk"' }));
    const konfirmasi = within(dialog).getByRole('group', { name: /konfirmasi hapus pesan/i });
    expect(within(konfirmasi).getByRole('button', { name: 'Batal' })).toHaveFocus();

    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: /riwayat pesan/i })).not.toBeInTheDocument();
    });
    expect(api.delete).not.toHaveBeenCalled();
  });
});
