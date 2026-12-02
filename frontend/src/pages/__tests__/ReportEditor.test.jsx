/**
 * Halaman Editor Laporan (/reports/:surveyId/editor) — simpan eksplisit, konflik,
 * galat 422, mode lihat saja, galat muat, tautan dalam, unduh PPTX.
 * Data sintetis dari fixture WP0 (Survei Contoh, n = 1.230).
 */
import React from 'react';
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter, Routes, Route, useLocation } from 'react-router-dom';
import ReportEditor from '../ReportEditor.jsx';
import { ToastProvider } from '../../components/Toast';
import bundleFixture from '../../reportEditor/__fixtures__/bundle.json';
import coverMapFixture from '../../reportEditor/__fixtures__/coverMap.json';
import optionsFixture from '../../reportEditor/__fixtures__/coverMapOptions.json';
import {
  exportPptx,
  getCoverMap,
  getCoverMapOptions,
  getEditorBundle,
  resolveReportConfig,
  saveReportConfig,
  uploadCoverImage,
} from '../../reportEditor/api';
import { saveBlobResponse } from '../../utils/download';
import { localStore } from '../../utils/safeStorage';
import { draftKey } from '../../reportEditor/state/draftStore';

vi.mock('../../components/Layout', () => ({ default: ({ children }) => <div>{children}</div> }));
// Tab Gelombang & Tabel Silang diuji penuh di reportEditor/__tests__; di sini cukup tiruan
// yang memperlihatkan galat yang diteruskan halaman, dan bisa dibuat gagal (batas galat per tab).
const crash = vi.hoisted(() => ({ waves: false }));
vi.mock('../../reportEditor/tabs/WavesTab', () => ({
  default: ({ errors }) => {
    if (crash.waves) throw new Error('tab gelombang rusak');
    return <p>{`Gelombang tiruan; galat: ${Object.keys(errors || {}).join(',') || '-'}`}</p>;
  },
}));
vi.mock('../../reportEditor/tabs/CrosstabTab', () => ({
  default: ({ errors }) => <p>{`Tabel silang tiruan; galat: ${Object.keys(errors || {}).join(',') || '-'}`}</p>,
}));
vi.mock('../../reportEditor/tabs/PreviewTab', () => ({
  default: ({ canEdit, dirty, onAutoTexts }) => (
    <div>
      <p>Pratinjau tiruan {canEdit ? 'editor' : 'lihat'} {dirty ? 'kotor' : 'bersih'}</p>
      <button type="button" onClick={() => onAutoTexts({ 'q-puas': { text: 'Narasi otomatis terbaru dari pratinjau.' } })}>
        Kirim teks otomatis
      </button>
    </div>
  ),
}));
vi.mock('../../utils/download', async (importOriginal) => ({
  ...(await importOriginal()),
  saveBlobResponse: vi.fn(() => 'laporan.pptx'),
}));
vi.mock('../../reportEditor/api', async (importOriginal) => ({
  ...(await importOriginal()),
  getEditorBundle: vi.fn(),
  saveReportConfig: vi.fn(),
  resolveReportConfig: vi.fn(),
  exportPptx: vi.fn(),
  getCoverMap: vi.fn(),
  getCoverMapOptions: vi.fn(),
  getCoverImageBlob: vi.fn(() => new Promise(() => {})),
  uploadCoverImage: vi.fn(),
}));

const SV = bundleFixture.survey.id;
const clone = (x) => JSON.parse(JSON.stringify(x));

/** Bundel tatap muka (MoE berlaku) dengan opsi tambahan. */
function tatapBundle(mutate) {
  const b = clone(bundleFixture);
  b.config.mode = 'tatap_muka';
  b.resolved.mode = { value: 'tatap_muka', is_auto: false };
  b.resolved.methodology.fields.moe.applicable = true;
  b.resolved.methodology.fields.moe.visible = true;
  if (mutate) mutate(b);
  return b;
}

function LocationProbe() {
  const loc = useLocation();
  return <output data-testid="loc">{`${loc.pathname}${loc.search}`}</output>;
}

function renderAt(search = '') {
  return render(
    <ToastProvider>
      <MemoryRouter initialEntries={[`/reports/${SV}/editor${search}`]}>
        <Routes>
          <Route path="/reports/:surveyId/editor" element={<><ReportEditor /><LocationProbe /></>} />
          <Route path="/reports" element={<p>Halaman Laporan</p>} />
        </Routes>
      </MemoryRouter>
    </ToastProvider>,
  );
}

async function ready() {
  await screen.findByRole('tablist');
}

const putBodies = () => saveReportConfig.mock.calls.map((c) => c[1]);

function savedResponse(body, rev = 5) {
  const cfg = clone(bundleFixture.config);
  return { ...cfg, ...body, rev, _meta: { stored_version: 2, upgraded: false, can_edit: true, changed: true, warnings: [] } };
}

beforeEach(() => {
  vi.clearAllMocks();
  crash.waves = false;
  localStore.removeItem(draftKey(SV));
  getEditorBundle.mockResolvedValue(clone(bundleFixture));
  resolveReportConfig.mockImplementation(() => Promise.resolve({ resolved: clone(bundleFixture.resolved), errors: [], warnings: [] }));
  getCoverMap.mockResolvedValue(clone(coverMapFixture));
  getCoverMapOptions.mockResolvedValue(clone(optionsFixture));
  saveReportConfig.mockImplementation(() => Promise.resolve(savedResponse({})));
  exportPptx.mockResolvedValue({ data: new Blob(['pptx']), headers: { 'content-disposition': 'attachment; filename="laporan.pptx"' } });
});

afterEach(() => {
  localStore.removeItem(draftKey(SV));
});

describe('ReportEditor — muat', () => {
  test('memuat bundel lalu menampilkan judul, enam tab, dan Simpan', async () => {
    renderAt();
    expect(screen.getByText('Memuat editor laporan…')).toBeInTheDocument();
    await ready();
    expect(screen.getByRole('heading', { level: 1, name: 'Editor Laporan' })).toBeInTheDocument();
    expect(screen.getAllByRole('tab').map((t) => t.textContent.replace(/\d+.*$/, '').trim())).toEqual([
      'Sampul & Umum', 'Metodologi', 'Isi Laporan', 'Gelombang', 'Tabel Silang', 'Pratinjau',
    ]);
    expect(screen.getByRole('tab', { name: /Sampul & Umum/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
    expect(screen.getByText('Belum ada perubahan')).toBeInTheDocument();
    expect(getEditorBundle).toHaveBeenCalledWith(SV);
  });

  test('galat muat → "Coba lagi", tanpa formulir dan tanpa Simpan; coba lagi memuat ulang', async () => {
    getEditorBundle.mockRejectedValueOnce({ response: { status: 500, data: { error: 'Server sibuk' } } });
    renderAt();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Gagal memuat editor laporan: Server sibuk.');
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
    expect(screen.queryByRole('tablist')).toBeNull();
    expect(screen.queryAllByRole('textbox')).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    await ready();
    expect(getEditorBundle).toHaveBeenCalledTimes(2);
  });

  test('404 → survei tidak ditemukan', async () => {
    getEditorBundle.mockRejectedValueOnce({ response: { status: 404, data: { error: 'Survei tidak ditemukan' } } });
    renderAt();
    expect(await screen.findByText('Survei tidak ditemukan atau Anda tidak punya akses.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
  });

  test('ringkasan peringatan: "1 hal perlu diperiksa", tautannya membuka pertanyaan terkait di Isi Laporan', async () => {
    renderAt();
    await ready();
    expect(screen.getByText('1 hal perlu diperiksa sebelum mengunduh.')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Lihat'));
    expect(screen.getByText('Data berubah sejak narasi ini ditulis. Periksa angka di narasi.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('link', { name: 'Buka di Isi Laporan' }));
    expect(screen.getByTestId('loc').textContent).toBe(`/reports/${SV}/editor?tab=isi&q=q-rating`);
    expect(screen.getByRole('tab', { name: /Isi Laporan/ })).toHaveAttribute('aria-selected', 'true');
  });
});

describe('ReportEditor — simpan eksplisit', () => {
  test('ubah MoE lalu Simpan mengirim PUT persis {version:2, base_rev:4, methodology_fields:{moe:{value:2.9}}}', async () => {
    getEditorBundle.mockResolvedValue(tatapBundle());
    renderAt('?tab=metodologi');
    await ready();
    const moe = screen.getByLabelText('Margin of error');
    expect(moe).toHaveValue('2,8');
    fireEvent.focus(moe);
    fireEvent.change(moe, { target: { value: '2,9' } });
    fireEvent.blur(moe);
    expect(screen.getByText('1 perubahan belum disimpan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveReportConfig).toHaveBeenCalledTimes(1));
    expect(saveReportConfig.mock.calls[0][0]).toBe(SV);
    expect(putBodies()[0]).toEqual({ version: 2, base_rev: 4, methodology_fields: { moe: { value: 2.9 } } });
    expect(await screen.findByText('Pengaturan laporan tersimpan.')).toBeInTheDocument();
  });

  test('"Kembali ke otomatis" pada MoE manual mengirim {methodology_fields:{moe:null}}', async () => {
    getEditorBundle.mockResolvedValue(tatapBundle((b) => {
      b.config.methodology_fields.moe = { value: 3.1 };
    }));
    renderAt('?tab=metodologi');
    await ready();
    fireEvent.click(screen.getByRole('button', { name: /Kembali ke otomatis \(±2,8%\)/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveReportConfig).toHaveBeenCalledTimes(1));
    expect(putBodies()[0]).toEqual({ version: 2, base_rev: 4, methodology_fields: { moe: null } });
  });

  test('409 → dialog konflik; "Terapkan perubahan saya" mengirim ulang patch dengan rev terbaru', async () => {
    const current = { ...clone(bundleFixture.config), rev: 5, updated_by: { id: 'u2', email: 'lain@example.org' },
      updated_at: new Date().toISOString(), _meta: { can_edit: true } };
    saveReportConfig
      .mockRejectedValueOnce({ response: { status: 409, data: { code: 'REPORT_CONFIG_CONFLICT', error: 'Konflik', current } } })
      .mockResolvedValueOnce(savedResponse({ cover: { ...current.cover, client: { value: 'Dinas Baru' } } }, 6));
    renderAt();
    await ready();
    fireEvent.change(screen.getByLabelText('Klien'), { target: { value: 'Dinas Baru' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Pengaturan ini baru saja diubah oleh lain@example.org (baru saja).');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Terapkan perubahan saya' }));
    await waitFor(() => expect(saveReportConfig).toHaveBeenCalledTimes(2));
    expect(putBodies()[0]).toEqual({ version: 2, base_rev: 4, cover: { client: { value: 'Dinas Baru' } } });
    expect(putBodies()[1]).toEqual({ version: 2, base_rev: 5, cover: { client: { value: 'Dinas Baru' } } });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  test('422 → isian ditandai merah dari details[].path', async () => {
    getEditorBundle.mockResolvedValue(tatapBundle());
    saveReportConfig.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          code: 'REPORT_CONFIG_INVALID',
          error: 'Konfigurasi laporan tidak valid. Periksa isian yang ditandai.',
          details: [{ path: 'methodology_fields.moe.value', code: 'PCT_RANGE', message: 'Margin of error ditolak server.' }],
        },
      },
    });
    renderAt('?tab=metodologi');
    await ready();
    const moe = screen.getByLabelText('Margin of error');
    fireEvent.change(moe, { target: { value: '2,9' } });
    fireEvent.blur(moe);
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    // pesan details[] tampil di isiannya DAN di daftar rincian banner "Gagal menyimpan"
    const details = await screen.findByRole('list', { name: 'Rincian galat' });
    expect(within(details).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Margin of error ditolak server.']);
    expect(screen.getAllByText('Margin of error ditolak server.')).toHaveLength(2);
    expect(screen.getByLabelText('Margin of error')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByText('Periksa isian yang ditandai merah.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('narasi terisi otomatis; mengetik kembali teks otomatis tidak membuat perubahan; narasi manual dikirim dengan basis_hash', async () => {
    renderAt('?tab=isi&q=q-puas');
    await ready();
    const auto = bundleFixture.questions.find((q) => q.id === 'q-puas').auto;
    const box = await screen.findByLabelText('Narasi');
    expect(box).toHaveValue(auto.narrative);
    fireEvent.change(box, { target: { value: 'Teks narasi saya.' } });
    expect(screen.getByText('1 perubahan belum disimpan')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: `  ${auto.narrative.replace(/ /g, '  ')} ` } });
    expect(screen.getByText('Belum ada perubahan')).toBeInTheDocument();
    fireEvent.change(box, { target: { value: 'Teks narasi saya.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveReportConfig).toHaveBeenCalledTimes(1));
    const body = putBodies()[0];
    expect(body.narratives).toEqual({ 'q-puas': 'Teks narasi saya.' });
    expect(body.narrative_meta['q-puas'].basis_hash).toBe(auto.narrative_hash);
    expect(Object.keys(body).sort()).toEqual(['base_rev', 'narrative_meta', 'narratives', 'version']);
  });

  test('gambar peta sendiri: unggah mengisi cover.map.image lalu tersimpan saat Simpan', async () => {
    const image = { key: `uploads/report-covers/${SV}/0b4c8f2e-1111-4222-8333-944455566677.png`, mime: 'image/png', w: 800, h: 320, bytes: 20480 };
    uploadCoverImage.mockResolvedValue({ image });
    renderAt();
    await ready();
    fireEvent.change(screen.getByLabelText('Peta di sampul'), { target: { value: 'custom' } });
    expect(screen.getByText('Unggah gambar peta terlebih dahulu.')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
    const file = new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], 'peta.png', { type: 'image/png' });
    fireEvent.change(screen.getByLabelText('Pilih berkas gambar peta'), { target: { files: [file] } });
    await waitFor(() => expect(uploadCoverImage).toHaveBeenCalledWith(SV, file));
    await screen.findByRole('button', { name: 'Ganti gambar' });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveReportConfig).toHaveBeenCalledTimes(1));
    expect(putBodies()[0]).toEqual({ version: 2, base_rev: 4, cover: { map: { mode: 'custom', codes: [], image } } });
  });

  test('cermin lokal: banner pemulihan, "Pulihkan" menerapkan patch ke draft', async () => {
    localStore.setItem(draftKey(SV), JSON.stringify({ base_rev: 4, saved_at: Date.now() - 60000, patch: { cover: { client: { value: 'Klien Pulih' } } } }));
    renderAt();
    await ready();
    expect(screen.getByText(/^Ada perubahan yang belum tersimpan dari /)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pulihkan' }));
    expect(screen.getByLabelText('Klien')).toHaveValue('Klien Pulih');
    expect(screen.getByText('1 perubahan belum disimpan')).toBeInTheDocument();
  });

  test('"Pulihkan" menerapkan cermin DI ATAS perubahan yang dibuat selama banner tampil', async () => {
    localStore.setItem(draftKey(SV), JSON.stringify({ base_rev: 4, saved_at: Date.now() - 60000, patch: { cover: { client: { value: 'Klien Pulih' } } } }));
    renderAt();
    await ready();
    expect(screen.getByText(/^Ada perubahan yang belum tersimpan dari /)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Tandai CONFIDENTIAL di setiap slide'));
    expect(screen.getByText('1 perubahan belum disimpan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Pulihkan' }));
    expect(screen.getByLabelText('Klien')).toHaveValue('Klien Pulih');
    expect(screen.getByText('2 perubahan belum disimpan')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(saveReportConfig).toHaveBeenCalledTimes(1));
    expect(Object.keys(putBodies()[0]).sort()).toEqual(['base_rev', 'confidential', 'cover', 'version']);
    expect(putBodies()[0].cover).toEqual({ client: { value: 'Klien Pulih' } });
  });

  test('cermin lokal milik pengguna lain tidak ditawarkan', async () => {
    localStore.setItem('user', JSON.stringify({ id: 'u-saya', role: 'admin' }));
    try {
      const patch = { cover: { client: { value: 'Klien Orang Lain' } } };
      localStore.setItem(draftKey(SV, 'u-lain'), JSON.stringify({ base_rev: 4, saved_at: Date.now() - 60000, patch }));
      renderAt();
      await ready();
      expect(screen.queryByText(/^Ada perubahan yang belum tersimpan dari /)).toBeNull();
      expect(screen.getByLabelText('Klien')).not.toHaveValue('Klien Orang Lain');
      // cermin pengguna lain tidak disentuh (bukan miliknya untuk dihapus)
      expect(localStore.getItem(draftKey(SV, 'u-lain'))).not.toBeNull();
      expect(draftKey(SV)).toBe(draftKey(SV, 'u-saya'));
    } finally {
      localStore.removeItem(draftKey(SV, 'u-lain'));
      localStore.removeItem(draftKey(SV, 'u-saya'));
      localStore.removeItem('user');
    }
  });

  test('setelah Simpan bundel dimuat ulang (tren, gelombang cocok) tanpa mengubah draf yang sedang diketik', async () => {
    const fresh = clone(bundleFixture);
    fresh.config.rev = 5;
    fresh.questions.find((q) => q.id === 'q-puas').matched_waves = 3;
    let resolveRefresh;
    getEditorBundle
      .mockResolvedValueOnce(clone(bundleFixture))
      .mockImplementationOnce(() => new Promise((r) => { resolveRefresh = r; }));
    renderAt('?tab=isi&q=q-puas');
    await ready();
    expect(await screen.findByText('Tampilkan tren gelombang yang cocok (2)')).toBeInTheDocument();
    const box = await screen.findByLabelText('Narasi');
    fireEvent.change(box, { target: { value: 'Narasi tersimpan.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    await waitFor(() => expect(getEditorBundle).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('tablist')).toBeInTheDocument(); // editor tidak kembali ke layar muat
    // pengguna mengetik lagi selama bundel dimuat ulang
    fireEvent.change(screen.getByLabelText('Narasi'), { target: { value: 'Narasi baru setelah simpan.' } });
    await act(async () => { resolveRefresh(fresh); });
    expect(screen.getByText('Tampilkan tren gelombang yang cocok (3)')).toBeInTheDocument();
    expect(screen.getByLabelText('Narasi')).toHaveValue('Narasi baru setelah simpan.');
    expect(screen.getByText('1 perubahan belum disimpan')).toBeInTheDocument();
  });

  test('beforeunload dipasang hanya saat ada perubahan', async () => {
    const add = vi.spyOn(window, 'addEventListener');
    renderAt();
    await ready();
    expect(add.mock.calls.some(([t]) => t === 'beforeunload')).toBe(false);
    fireEvent.change(screen.getByLabelText('Klien'), { target: { value: 'X' } });
    expect(add.mock.calls.some(([t]) => t === 'beforeunload')).toBe(true);
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    add.mockRestore();
  });

  test('tautan kembali saat ada perubahan meminta konfirmasi', async () => {
    renderAt();
    await ready();
    fireEvent.change(screen.getByLabelText('Klien'), { target: { value: 'X' } });
    fireEvent.click(screen.getByRole('link', { name: /Kembali ke Laporan & Ekspor/ }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Perubahan belum disimpan. Tinggalkan halaman?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Tinggalkan halaman' }));
    expect(await screen.findByText('Halaman Laporan')).toBeInTheDocument();
  });
});

describe('ReportEditor — galat di tab Gelombang & Tabel Silang', () => {
  test('422 pada waves.* diteruskan ke tab Gelombang dan didaftar di banner Simpan', async () => {
    saveReportConfig.mockRejectedValueOnce({
      response: {
        status: 422,
        data: {
          code: 'REPORT_CONFIG_INVALID',
          error: 'Konfigurasi laporan tidak valid. Periksa isian yang ditandai.',
          details: [
            { path: 'waves.items[0].survey_id', code: 'WAVE_DRAFT', level: 'error', message: 'Survei draf tidak bisa ditautkan' },
            { path: 'waves.items[1].survey_id', code: 'WAVE_NOT_FOUND', level: 'error', message: 'Survei gelombang tidak ditemukan' },
          ],
        },
      },
    });
    renderAt();
    await ready();
    fireEvent.change(screen.getByLabelText('Klien'), { target: { value: 'Dinas Baru' } });
    fireEvent.click(screen.getByRole('button', { name: 'Simpan' }));
    const details = await screen.findByRole('list', { name: 'Rincian galat' });
    expect(within(details).getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Survei draf tidak bisa ditautkan', 'Survei gelombang tidak ditemukan',
    ]);
    expect(screen.getByRole('tab', { name: /Gelombang/ })).toHaveTextContent('(1 kesalahan)');
    fireEvent.click(screen.getByRole('tab', { name: /Gelombang/ }));
    expect(await screen.findByText('Gelombang tiruan; galat: waves.items')).toBeInTheDocument();
  });

  test('narasi tabel silang kosong: galat diteruskan ke tab Tabel Silang', async () => {
    getEditorBundle.mockResolvedValue((() => {
      const b = clone(bundleFixture);
      b.config.narratives = { ...b.config.narratives, 'xt:q-puas:bd_gender': '   ' };
      return b;
    })());
    renderAt('?tab=silang');
    await ready();
    expect(await screen.findByText('Tabel silang tiruan; galat: narratives.xt:q-puas:bd_gender')).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: /Tabel Silang/ })).toHaveTextContent('(1 kesalahan)');
    expect(screen.getByRole('button', { name: 'Simpan' })).toBeDisabled();
  });

  test('banner galat satu tab tidak terbawa ke tab lain (batas galat per tab)', async () => {
    // React (dev) melempar ulang galat render sebagai event 'error' window; jsdom mencetaknya
    // kecuali event dibatalkan. Batas galat tetap menangkapnya.
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const swallow = (e) => e.preventDefault();
    window.addEventListener('error', swallow);
    try {
      crash.waves = true;
      renderAt('?tab=gelombang');
      await ready();
      expect(await screen.findByText('Bagian ini gagal ditampilkan. Perubahan Anda yang lain tetap aman.')).toBeInTheDocument();
      fireEvent.click(screen.getByRole('tab', { name: /Tabel Silang/ }));
      expect(await screen.findByText(/^Tabel silang tiruan/)).toBeInTheDocument();
      expect(screen.queryByText('Bagian ini gagal ditampilkan. Perubahan Anda yang lain tetap aman.')).toBeNull();
      crash.waves = false;
      fireEvent.click(screen.getByRole('tab', { name: /Gelombang/ }));
      expect(await screen.findByText(/^Gelombang tiruan/)).toBeInTheDocument();
    } finally {
      window.removeEventListener('error', swallow);
      spy.mockRestore();
    }
  });
});

describe('ReportEditor — mode lihat saja', () => {
  beforeEach(() => {
    const b = clone(bundleFixture);
    b.permissions.can_edit = false;
    b._meta.can_edit = false;
    getEditorBundle.mockResolvedValue(b);
  });

  test('banner lihat saja, tanpa Simpan, isian nonaktif, Unduh PPTX tetap jalan tanpa PUT', async () => {
    renderAt();
    await ready();
    expect(screen.getByText('Mode lihat saja — hanya admin dan supervisor yang dapat mengubah pengaturan laporan.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Simpan' })).toBeNull();
    const boxes = screen.getAllByRole('textbox');
    expect(boxes.length).toBeGreaterThan(0);
    boxes.forEach((b) => expect(b).toBeDisabled());
    screen.getAllByRole('radio').forEach((r) => expect(r).toBeDisabled());
    const download = screen.getByRole('button', { name: 'Unduh PPTX' });
    expect(download).toBeEnabled();
    expect(download.className).toMatch(/bg-primary-600/);
    fireEvent.click(download);
    await waitFor(() => expect(exportPptx).toHaveBeenCalledWith(SV));
    expect(saveReportConfig).not.toHaveBeenCalled();
    expect(resolveReportConfig).not.toHaveBeenCalled();
    // Tautan antar-tab tetap bisa dipakai di dalam fieldset nonaktif.
    fireEvent.click(screen.getByRole('link', { name: 'Atur di tab Gelombang' }));
    expect(screen.getByTestId('loc').textContent).toBe(`/reports/${SV}/editor?tab=gelombang`);
  });

  test('narasi dibaca sebagai teks, bukan textarea; tombol tambah bagian tidak ada', async () => {
    renderAt('?tab=isi&q=q-puas');
    await ready();
    expect(screen.queryByLabelText('Narasi')).toBeNull();
    const auto = bundleFixture.questions.find((q) => q.id === 'q-puas').auto.narrative;
    expect(screen.getByText(auto)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Tambah bagian/ })).toBeNull();
  });
});

describe('ReportEditor — navigasi & unduh', () => {
  test('?tab=isi&q= membuka tab Isi dengan pengaturan pertanyaan itu terbuka', async () => {
    renderAt('?tab=isi&q=q-arah');
    await ready();
    expect(screen.getByRole('tab', { name: /Isi Laporan/ })).toHaveAttribute('aria-selected', 'true');
    const row = document.getElementById('q-row-q-arah');
    expect(within(row).getByLabelText('Jenis grafik')).toHaveValue('line');
    expect(within(row).getByRole('button', { name: /Atur P5/ })).toHaveAttribute('aria-expanded', 'true');
  });

  test('strip tab bergulir sendiri dan `relative` (lencana sr-only tidak melebarkan halaman)', async () => {
    getEditorBundle.mockResolvedValue((() => {
      const b = clone(bundleFixture);
      b.config.narratives = { ...b.config.narratives, 'xt:q-puas:bd_gender': '' };
      return b;
    })());
    renderAt();
    await ready();
    const strip = screen.getByRole('tablist');
    expect(strip).toHaveClass('relative', 'overflow-x-auto', 'min-w-0');
    const srOnly = strip.querySelectorAll('.sr-only');
    expect(srOnly.length).toBeGreaterThan(0); // ada lencana di tab yang di luar layar sempit
    // Leluhur berposisi terdekat setiap teks sr-only (position:absolute) = strip itu sendiri.
    srOnly.forEach((el) => {
      let p = el.parentElement;
      while (p && p !== strip && !/\b(relative|absolute|fixed|sticky)\b/.test(p.className)) p = p.parentElement;
      expect(p).toBe(strip);
    });
  });

  test('panah kanan memindah tab dan memperbarui ?tab= (replace)', async () => {
    renderAt();
    await ready();
    const first = screen.getByRole('tab', { name: /Sampul & Umum/ });
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    expect(screen.getByRole('tab', { name: /Metodologi/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByTestId('loc').textContent).toBe(`/reports/${SV}/editor?tab=metodologi`);
    fireEvent.keyDown(screen.getByRole('tab', { name: /Metodologi/ }), { key: 'End' });
    expect(await screen.findByText('Pratinjau tiruan editor bersih')).toBeInTheDocument();
  });

  test('Unduh saat ada perubahan → dialog; "Unduh versi tersimpan" tidak menyimpan; jumlah catatan X-Report-Warnings diberitahukan', async () => {
    exportPptx.mockResolvedValue({
      data: new Blob(['pptx']),
      headers: { 'content-disposition': 'attachment; filename="laporan.pptx"', 'x-report-warnings': '2' },
    });
    renderAt();
    await ready();
    fireEvent.change(screen.getByLabelText('Klien'), { target: { value: 'Dinas Baru' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unduh PPTX' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent('Perubahan belum disimpan. Unduh versi tersimpan atau simpan dulu?');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Unduh versi tersimpan' }));
    await waitFor(() => expect(exportPptx).toHaveBeenCalledTimes(1));
    expect(saveReportConfig).not.toHaveBeenCalled();
    await waitFor(() => expect(saveBlobResponse).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Laporan diunduh — 2 catatan perlu diperiksa di Pratinjau.')).toBeInTheDocument();
  });

  test('"Simpan lalu unduh" menyimpan dulu, lalu mengunduh', async () => {
    renderAt();
    await ready();
    fireEvent.change(screen.getByLabelText('Klien'), { target: { value: 'Dinas Baru' } });
    fireEvent.click(screen.getByRole('button', { name: 'Unduh PPTX' }));
    fireEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Simpan lalu unduh' }));
    await waitFor(() => expect(exportPptx).toHaveBeenCalledTimes(1));
    expect(saveReportConfig).toHaveBeenCalledTimes(1);
    expect(saveReportConfig.mock.invocationCallOrder[0]).toBeLessThan(exportPptx.mock.invocationCallOrder[0]);
  });

  test('galat unduhan dibaca dari badan blob', async () => {
    exportPptx.mockRejectedValueOnce({ response: { status: 500, data: new Blob([JSON.stringify({ error: 'Gagal menyusun laporan' })]) } });
    renderAt();
    await ready();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Unduh PPTX' }));
    });
    expect(await screen.findByText('Gagal menyusun laporan')).toBeInTheDocument();
  });

  test('teks otomatis dari pratinjau (onAutoTexts) mengisi ulang narasi otomatis di tab Isi', async () => {
    renderAt('?tab=pratinjau');
    fireEvent.click(await screen.findByRole('button', { name: 'Kirim teks otomatis' }));
    fireEvent.click(screen.getByRole('tab', { name: /Isi Laporan/ }));
    const row = document.getElementById('q-row-q-puas');
    fireEvent.click(within(row).getByRole('button', { name: /Atur P4/ }));
    await waitFor(() => expect(within(row).getByLabelText('Narasi')).toHaveValue('Narasi otomatis terbaru dari pratinjau.'));
    expect(screen.getByText('Belum ada perubahan')).toBeInTheDocument();
  });
});
