import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';

vi.mock('../../../services/api', () => ({ default: { post: vi.fn() } }));
vi.mock('../../../utils/storage', () => ({
  getQueueByStatus: vi.fn(),
  updateQueueStatus: vi.fn(),
  clearSyncedQueue: vi.fn(),
  deleteQueueEntry: vi.fn(),
  getPendingCount: vi.fn(),
  getMediaFilesByLocalId: vi.fn(),
  deleteMediaFilesByLocalId: vi.fn(),
}));
vi.mock('../../../utils/capacitorBridge', () => ({
  addNetworkListener: vi.fn(async () => () => {}),
  getNetworkStatus: vi.fn(async () => ({ connected: false })),
  hapticNotify: vi.fn(),
}));
vi.mock('../../../utils/toastBus', () => ({ toastSuccess: vi.fn(), toastWarning: vi.fn() }));

import api from '../../../services/api';
import * as storage from '../../../utils/storage';
import useSyncManager from '../useSyncManager';

let queue;
const httpError = (status, error = 'x') => Object.assign(new Error(String(status)), { response: { status, data: { error } } });
const calls = (url) => api.post.mock.calls.filter((c) => c[0] === url);

// Server tiruan: tiap alamat punya jawaban; default berhasil.
let server;
async function mount() {
  const view = renderHook(() => useSyncManager());
  await act(async () => {});
  return view;
}
const sync = (view) => act(async () => { await view.result.current.syncNow(); });

beforeEach(() => {
  vi.clearAllMocks();
  queue = [{ localId: 1, survey_id: 's1', answers: [{ question_id: 'q', answer_value: '1' }], geo: null, status: 'pending' }];
  server = {};
  api.post.mockImplementation(async (url, body) => {
    const h = server[url];
    if (h) return h(body);
    if (url === '/responses/start') return { data: { session_token: 'sesi-baru' } };
    return { data: { path: 'uploads/x', questionnaire_number: 'N-1' } };
  });
  storage.getQueueByStatus.mockImplementation(async (s) => queue.filter((q) => q.status === s).map((q) => ({ ...q })));
  storage.getPendingCount.mockImplementation(async () => queue.filter((q) => q.status === 'pending').length);
  storage.updateQueueStatus.mockImplementation(async (id, status) => { const q = queue.find((x) => x.localId === id); if (q) q.status = status; });
  storage.clearSyncedQueue.mockImplementation(async () => { queue = queue.filter((q) => q.status !== 'synced'); });
  storage.getMediaFilesByLocalId.mockResolvedValue([]);
});
afterEach(() => { cleanup(); vi.useRealTimers(); });

describe('useSyncManager', () => {
  it('dua layar yang sama-sama menyinkron hanya mengirim tiap data satu kali', async () => {
    const daftar = await mount();
    const form = await mount();
    server['/responses/submit'] = () => new Promise((r) => { setTimeout(() => r({ data: {} }), 20); });
    await act(async () => {
      await Promise.all([daftar.result.current.syncNow(), form.result.current.syncNow()]);
    });
    expect(calls('/responses/submit')).toHaveLength(1);
    expect(form.result.current.pendingCount).toBe(0);
  });

  it.each([401, 408, 429, 502, 503, 504])('balasan %i (server sibuk) tidak membuat data "gagal"; berhenti dan mencoba lagi sendiri', async (status) => {
    queue.push({ ...queue[0], localId: 2 });
    const view = await mount();
    server['/responses/start'] = () => { throw httpError(status); };
    vi.useFakeTimers();
    await sync(view);
    expect(queue.map((q) => q.status)).toEqual(['pending', 'pending']);
    expect(calls('/responses/start')).toHaveLength(1);

    server = {};
    await act(async () => { await vi.advanceTimersByTimeAsync(120000); });
    expect(queue).toEqual([]);
  });

  it('balasan 422 tetap ditandai gagal dan data berikutnya jalan terus', async () => {
    queue.push({ ...queue[0], localId: 2 });
    const view = await mount();
    let n = 0;
    server['/responses/submit'] = () => { n += 1; if (n === 1) throw httpError(422, 'Nomor salah'); return { data: {} }; };
    await sync(view);
    expect(queue.map((q) => [q.localId, q.status])).toEqual([[1, 'failed']]);
    expect(storage.updateQueueStatus).toHaveBeenCalledWith(1, 'failed', 'Nomor salah');
  });

  it('data dari percobaan online memakai sesi aslinya, tanpa membuka sesi baru', async () => {
    queue[0].session_token = 'sesi-asli';
    await sync(await mount());
    expect(calls('/responses/start')).toHaveLength(0);

    expect(calls('/responses/submit').map((c) => c[1].session_token)).toEqual(['sesi-asli']);
    expect(queue).toEqual([]);
  });

  it.each([404, 401])('sesi asli ditolak %i (dibersihkan/kedaluwarsa) → buka sesi baru, TPD tidak dikeluarkan dari akun', async (status) => {
    queue[0].session_token = 'sesi-asli';
    server['/responses/submit'] = (b) => { if (b.session_token === 'sesi-asli') throw httpError(status); return { data: {} }; };
    await sync(await mount());
    expect(calls('/responses/submit').map((c) => c[1].session_token)).toEqual(['sesi-asli', 'sesi-baru']);
    expect(calls('/responses/submit')[0][2]).toEqual({ keepLoginOn401: true });
    expect(queue).toEqual([]);
  });

  it('data yang masuk antrean saat sinkron berjalan ikut terkirim', async () => {
    const view = await mount();
    server['/responses/submit'] = () => { if (calls('/responses/submit').length === 1) queue.push({ localId: 2, survey_id: 's1', answers: [], status: 'pending' }); return { data: {} }; };
    await sync(view);
    expect(calls('/responses/submit')).toHaveLength(2);
    expect(queue).toEqual([]);
  });
});
