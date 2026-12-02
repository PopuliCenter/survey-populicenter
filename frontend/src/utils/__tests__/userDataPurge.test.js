/**
 * Logout menghapus data lokal milik pengguna (cermin draf Editor Laporan) di PC
 * bersama; sesi kedaluwarsa (401) menyimpannya agar bisa dipulihkan setelah login
 * ulang. safeStorage.removeByPrefix tidak pernah melempar.
 */
import { describe, test, expect, vi, afterEach } from 'vitest';
import { localStore } from '../safeStorage';
import { USER_DATA_PREFIXES, clearAuth } from '../authStorage';
import { DRAFT_PREFIX, draftKey, saveDraft } from '../../reportEditor/state/draftStore';

const realLocal = window.localStorage;

afterEach(() => {
  Object.defineProperty(window, 'localStorage', { value: realLocal, configurable: true });
  vi.resetModules();
  window.localStorage.clear();
});

function seed() {
  localStore.setItem('token', 'jwt');
  localStore.setItem('user', JSON.stringify({ id: 'u-1', role: 'admin' }));
  saveDraft('sv-a', { base_rev: 1, patch: { mode: 'online' } });
  localStore.setItem(draftKey('sv-b', 'u-2'), '{"saved_at":1,"patch":{"mode":"online"}}');
  localStore.setItem('theme', 'dark');
}

describe('clearAuth & data milik pengguna', () => {
  test('prefiks cermin draf terdaftar di USER_DATA_PREFIXES', () => {
    expect(USER_DATA_PREFIXES).toContain(DRAFT_PREFIX);
  });

  test('logout (bawaan) menghapus sesi DAN semua cermin draf editor laporan', () => {
    seed();
    expect(localStore.getItem(draftKey('sv-a', 'u-1'))).not.toBeNull();
    clearAuth();
    expect(localStore.getItem('token')).toBeNull();
    expect(localStore.getItem('user')).toBeNull();
    expect(localStore.getItem(draftKey('sv-a', 'u-1'))).toBeNull();
    expect(localStore.getItem(draftKey('sv-b', 'u-2'))).toBeNull();
    expect(localStore.getItem('theme')).toBe('dark'); // data lain tidak tersentuh
  });

  test('sesi kedaluwarsa (keepUserData) menghapus sesi tetapi menyimpan cermin draf', () => {
    seed();
    clearAuth({ keepUserData: true });
    expect(localStore.getItem('token')).toBeNull();
    expect(localStore.getItem(draftKey('sv-a', 'u-1'))).not.toBeNull();
  });
});

describe('safeStorage.removeByPrefix', () => {
  test('menghapus kunci berawalan dari storage asli, mengembalikan jumlahnya', () => {
    localStore.setItem('p:1', 'a');
    localStore.setItem('p:2', 'b');
    localStore.setItem('q:1', 'c');
    expect(localStore.removeByPrefix('p:')).toBe(2);
    expect(localStore.getItem('p:1')).toBeNull();
    expect(localStore.getItem('q:1')).toBe('c');
    expect(localStore.removeByPrefix('')).toBe(0);
    expect(localStore.removeByPrefix(null)).toBe(0);
  });

  test('localStorage NULL → memori; tidak melempar', async () => {
    Object.defineProperty(window, 'localStorage', { value: null, configurable: true });
    vi.resetModules();
    const { localStore: mem } = await import('../safeStorage');
    mem.setItem('reportEditor:draft:u:s', 'x');
    mem.setItem('lain', 'y');
    expect(() => mem.removeByPrefix('reportEditor:draft:')).not.toThrow();
    expect(mem.getItem('reportEditor:draft:u:s')).toBeNull();
    expect(mem.getItem('lain')).toBe('y');
  });

  test('storage yang melempar saat dienumerasi tetap aman', async () => {
    const throwing = {
      getItem() { return null; },
      setItem() { throw new Error('penuh'); },
      removeItem() { throw new Error('ditolak'); },
      key() { throw new Error('ditolak'); },
      get length() { throw new Error('ditolak'); },
    };
    Object.defineProperty(window, 'localStorage', { value: throwing, configurable: true });
    vi.resetModules();
    const { localStore: s } = await import('../safeStorage');
    s.setItem('reportEditor:draft:u:s', 'x'); // jatuh ke memori
    expect(s.removeByPrefix('reportEditor:draft:')).toBe(1);
    expect(s.getItem('reportEditor:draft:u:s')).toBeNull();
  });
});
