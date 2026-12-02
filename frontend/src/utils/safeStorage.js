/**
 * safeStorage.js — Akses localStorage/sessionStorage yang TAK PERNAH melempar.
 *
 * Insiden produksi 2026-07-18: `window.localStorage` bisa NULL / dilarang di
 * sebagian konteks (WebView dengan DOM storage nonaktif, mode privasi ketat,
 * iframe embed lintas-origin dengan cookie pihak-ketiga diblokir). Akses
 * langsung `localStorage.getItem(...)` di jalur boot melempar
 * "Cannot read properties of null (reading 'getItem')" SEBELUM render →
 * layar putih permanen.
 *
 * Wrapper ini: pakai storage asli bila bisa dibaca; tulisan yang ditolak jatuh ke
 * Map di memori (bertahan selama tab hidup — cukup agar aplikasi tetap BERFUNGSI
 * walau sesi tak persisten di perangkat seperti itu). Storage penuh menolak tulis
 * tetapi datanya masih sah, jadi tak boleh dianggap hilang: token & preferensi
 * yang sudah tersimpan tetap terbaca.
 */

function makeStore(kind) {
  let store = null;
  try {
    store = typeof window !== 'undefined' ? window[kind] : null;
    // Probe baca: sebagian browser menyediakan objeknya tapi melempar saat diakses.
    if (store) store.getItem('__storage_probe__');
  } catch {
    store = null;
  }
  const mem = new Map();
  function removeItem(key) {
    try {
      if (store) store.removeItem(key);
    } catch { /* abaikan */ }
    mem.delete(key);
  }
  return {
    getItem(key) {
      if (mem.has(key)) return mem.get(key); // nilai terbaru yang gagal ditulis ke store
      try {
        if (store) return store.getItem(key);
      } catch { /* anggap kosong */ }
      return null;
    },
    setItem(key, value) {
      try {
        if (store) { store.setItem(key, value); mem.delete(key); return; }
      } catch { /* jatuh ke memori */ }
      mem.set(key, String(value));
    },
    removeItem,
    /** Hapus semua kunci berawalan `prefix` (storage asli + memori). Mengembalikan jumlahnya. */
    removeByPrefix(prefix) {
      if (typeof prefix !== 'string' || !prefix) return 0;
      const found = new Set();
      try {
        if (store) {
          for (let i = 0; i < store.length; i += 1) {
            const k = store.key(i);
            if (typeof k === 'string' && k.startsWith(prefix)) found.add(k);
          }
        }
      } catch { /* storage tak bisa dienumerasi — cukup memori */ }
      for (const k of mem.keys()) if (k.startsWith(prefix)) found.add(k);
      found.forEach(removeItem);
      return found.size;
    },
  };
}

/** Pengganti aman untuk window.localStorage. */
export const localStore = makeStore('localStorage');

/** Pengganti aman untuk window.sessionStorage. */
export const sessionStore = makeStore('sessionStorage');
