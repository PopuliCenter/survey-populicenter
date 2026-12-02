/**
 * authStorage.js — Penyimpanan sesi login TAHAN BANTING.
 *
 * Masalah yang diselesaikan: token hanya di localStorage (WebView) bisa hilang
 * saat aplikasi "dibersihkan" (app pembersih HP / evict WebView / tutup paksa
 * di sebagian ROM) → TPD mendadak logout. Solusi: cermin token+user ke
 * penyimpanan NATIF (@capacitor/preferences → SharedPreferences Android) yang
 * tidak ikut terhapus, lalu pulihkan ke localStorage saat aplikasi dibuka.
 *
 * Web/PWA: Preferences memakai localStorage juga (tanpa manfaat ekstra) —
 * seluruh API di sini aman dipanggil di web (no-op efektif).
 *
 * PENTING (insiden 2026-07-18): semua akses storage lewat safeStorage —
 * `window.localStorage` bisa NULL di sebagian WebView/iframe embed; akses
 * langsung di jalur boot membuat layar putih. Fungsi-fungsi di sini TIDAK
 * BOLEH melempar dalam kondisi apa pun.
 *
 * Catatan: "Hapus data" eksplisit dari Setelan Android menghapus SEMUANYA
 * (termasuk SharedPreferences) — itu memang reset total, tak bisa dihindari.
 */

import { localStore } from './safeStorage';

const KEYS = ['token', 'user'];

/**
 * Prefiks data lokal milik pengguna yang dihapus saat LOGOUT (PC bersama):
 * cermin draf Editor Laporan (`reportEditor/state/draftStore.js` DRAFT_PREFIX).
 */
export const USER_DATA_PREFIXES = Object.freeze(['reportEditor:draft:']);

function isNative() {
  try {
    return typeof window !== 'undefined' && !!window.Capacitor?.isNativePlatform?.();
  } catch {
    return false;
  }
}

// PENTING — JEBAKAN THENABLE (insiden layar putih #3, ditemukan via DevTools
// protocol di perangkat): JANGAN PERNAH me-return / me-resolve objek plugin
// Capacitor (Preferences dkk.) dari fungsi async. Objek plugin adalah PROXY
// yang memperlakukan SEMUA akses properti sebagai panggilan method native —
// termasuk `.then` yang diperiksa JS saat resolusi promise → di Android
// menghasilkan "Preferences.then() is not implemented" dan promise-nya
// MENGGANTUNG SELAMANYA (render tak pernah jalan). Selalu destrukturisasi
// langsung dari namespace modul: `const { Preferences } = await import(...)`.

/** Simpan sesi (dipanggil saat login sukses). localStorage + natif. */
export async function persistAuth(token, user) {
  localStore.setItem('token', token);
  localStore.setItem('user', JSON.stringify(user));
  if (!isNative()) return;
  try {
    const { Preferences } = await import('@capacitor/preferences');
    await Preferences.set({ key: 'token', value: token });
    await Preferences.set({ key: 'user', value: JSON.stringify(user) });
  } catch { /* non-kritis — localStorage tetap terisi */ }
}

// Cache Storage peninggalan versi lama yang menyimpan respons API & media
// (data responden). Dibersihkan saat boot web dan saat logout.
export const SENSITIVE_CACHE_NAMES = ['api-cache'];

/** Hapus cache berisi data responden. Tak pernah melempar. */
export function purgeSensitiveCaches() {
  try {
    if (typeof window === 'undefined' || !window.caches?.delete) return;
    SENSITIVE_CACHE_NAMES.forEach((name) => { window.caches.delete(name).catch(() => {}); });
  } catch { /* non-kritis */ }
}

/**
 * Hapus sesi di SEMUA lapisan (logout / 401 / token kedaluwarsa).
 *
 * Bawaan (logout) juga menghapus data lokal milik pengguna (USER_DATA_PREFIXES,
 * mis. cermin draf Editor Laporan). Jalur sesi kedaluwarsa (401 / token habis)
 * memanggil `{ keepUserData: true }`: cermin draf berkunci id pengguna, jadi
 * aman disimpan agar perubahan bisa dipulihkan setelah login ulang.
 *
 * @param {{ keepUserData?: boolean }} [opts]
 */
export function clearAuth({ keepUserData = false } = {}) {
  localStore.removeItem('token');
  localStore.removeItem('user');
  if (!keepUserData) {
    USER_DATA_PREFIXES.forEach((prefix) => {
      try { localStore.removeByPrefix(prefix); } catch { /* non-kritis */ }
    });
  }
  purgeSensitiveCaches();
  if (!isNative()) return;
  // Fire-and-forget: pemanggil sinkron (interceptor/route guard) tak perlu menunggu.
  import('@capacitor/preferences')
    .then(({ Preferences }) => Promise.all(KEYS.map((key) => Preferences.remove({ key }))))
    .catch(() => { /* non-kritis */ });
}

/**
 * Pulihkan sesi dari penyimpanan natif bila localStorage kosong (mis. WebView
 * dibersihkan). Panggil SEKALI di boot, SEBELUM render — agar route guard
 * langsung melihat token yang dipulihkan. TIDAK PERNAH melempar/menggantung.
 */
export async function restoreAuthIfMissing() {
  try {
    if (!isNative()) return;
    if (localStore.getItem('token')) return; // sesi masih ada — tak perlu apa-apa
    const { Preferences } = await import('@capacitor/preferences');
    const { value: token } = await Preferences.get({ key: 'token' });
    if (!token) return;
    localStore.setItem('token', token);
    const { value: user } = await Preferences.get({ key: 'user' });
    if (user) localStore.setItem('user', user);
  } catch { /* non-kritis — pengguna login ulang seperti biasa */ }
}
