/**
 * Cermin lokal perubahan editor yang belum disimpan (jaring pengaman bila tab
 * tertutup, sesi habis, atau aplikasi dimuat ulang). Hanya PATCH yang disimpan,
 * bukan seluruh konfigurasi: saat dipulihkan, patch diterapkan ke versi yang
 * baru dimuat; bila base_rev sudah berbeda, Simpan berikutnya mendapat 409 dan
 * jalur konflik menanganinya.
 *
 * Kunci per PENGGUNA + survei (`reportEditor:draft:<userId>:<surveyId>`): di PC
 * bersama, editor berikutnya tidak ditawari "Pulihkan" atas perubahan orang lain
 * (yang lalu tersimpan atas namanya). Logout menghapus semua cermin
 * (`clearAuth` → prefiks `reportEditor:draft:`); sesi kedaluwarsa (401) tidak,
 * supaya perubahan tetap bisa dipulihkan setelah login ulang.
 *
 * Wajib lewat safeStorage: localStorage bisa NULL di WebView/mode privasi
 * (insiden layar putih 2026-07-18). Tidak pernah melempar.
 */
import { localStore } from '../../utils/safeStorage';

export const DRAFT_PREFIX = 'reportEditor:draft:';
export const DRAFT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Id pengguna yang sedang login (dari sesi tersimpan); 'anon' bila tak terbaca. */
export function currentUserId() {
  try {
    const user = JSON.parse(localStore.getItem('user') || 'null');
    const id = user && user.id;
    return id !== undefined && id !== null && String(id) ? String(id) : 'anon';
  } catch {
    return 'anon';
  }
}

/** Kunci cermin untuk survei ini milik pengguna yang sedang login (atau `userId`). */
export function draftKey(surveyId, userId = currentUserId()) {
  return `${DRAFT_PREFIX}${userId}:${surveyId}`;
}

/** Simpan {base_rev, saved_at, patch}. Patch kosong = hapus cermin. */
export function saveDraft(surveyId, { base_rev, patch }, now = Date.now()) {
  if (!surveyId) return;
  if (!isPlainObject(patch) || !Object.keys(patch).length) {
    clearDraft(surveyId);
    return;
  }
  try {
    localStore.setItem(draftKey(surveyId), JSON.stringify({ base_rev: Number.isInteger(base_rev) ? base_rev : 0, saved_at: now, patch }));
  } catch { /* penyimpanan penuh — cermin hanya pengaman */ }
}

/**
 * Baca cermin. Rusak, kosong, atau lebih tua dari 7 hari → dihapus dan null.
 * @returns {{ base_rev: number, saved_at: number, patch: object } | null}
 */
export function loadDraft(surveyId, { now = Date.now(), maxAgeMs = DRAFT_MAX_AGE_MS } = {}) {
  if (!surveyId) return null;
  let raw = null;
  try {
    raw = localStore.getItem(draftKey(surveyId));
  } catch {
    return null;
  }
  if (!raw) return null;
  let data = null;
  try {
    data = JSON.parse(raw);
  } catch {
    data = null;
  }
  const valid = isPlainObject(data) && Number.isFinite(data.saved_at) && isPlainObject(data.patch)
    && Object.keys(data.patch).length > 0;
  if (!valid || now - data.saved_at > maxAgeMs || data.saved_at > now + 60000) {
    clearDraft(surveyId);
    return null;
  }
  return { base_rev: Number.isInteger(data.base_rev) ? data.base_rev : 0, saved_at: data.saved_at, patch: data.patch };
}

export function clearDraft(surveyId) {
  if (!surveyId) return;
  try {
    localStore.removeItem(draftKey(surveyId));
  } catch { /* abaikan */ }
}
