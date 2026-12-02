/**
 * Aset gambar pratinjau (PLAN §5 WP7 butir 2, C15).
 *
 * Gambar diambil LEWAT `api` sebagai blob, bukan `<img src="/public/...">`:
 * di dev baseURL axios adalah '/api' (proxy Vite) dan di APK alamat server
 * berbeda, sehingga URL relatif polos tidak selalu sampai ke backend.
 * Hasilnya dijadikan object URL dan dimemo per sesi (satu unduhan per aset).
 */
import { useEffect, useState } from 'react';
import { getReportAssetBlob, getCoverImageBlob } from '../api';
import { REPORT_ASSET_NAMES } from '../contracts';

const cache = new Map(); // kunci → Promise<string|null>
const created = new Set(); // object URL yang perlu di-revoke saat reset

function toObjectUrl(blob) {
  if (!blob) return null;
  if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return null;
  const url = URL.createObjectURL(blob);
  created.add(url);
  return url;
}

function load(key, fetcher) {
  if (!cache.has(key)) {
    const p = Promise.resolve()
      .then(fetcher)
      .then(toObjectUrl)
      .catch(() => {
        // Gagal: jangan dimemo, supaya pembukaan berikutnya mencoba lagi.
        cache.delete(key);
        return null;
      });
    cache.set(key, p);
  }
  return cache.get(key);
}

/** URL objek untuk aset merek (watermark | dots | logo); nama lain → null. */
export function getAssetUrl(name) {
  if (!REPORT_ASSET_NAMES.includes(name)) return Promise.resolve(null);
  return load(`asset:${name}`, () => getReportAssetBlob(name));
}

/** URL objek untuk gambar sampul unggahan (GET /cover-image?key=). */
export function getUploadUrl(surveyId, key) {
  if (!surveyId || !key) return Promise.resolve(null);
  return load(`upload:${surveyId}:${key}`, () => getCoverImageBlob(surveyId, key));
}

function useResolved(factory, deps) {
  const [state, setState] = useState({ key: null, url: null, failed: false });
  const key = deps.join('|');
  useEffect(() => {
    let alive = true;
    const p = factory();
    if (!p) return undefined;
    p.then((url) => {
      if (alive) setState({ key, url, failed: !url });
    });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- deps sudah dirangkum di `key`
  }, [key]);
  if (state.key !== key) return { url: null, failed: false };
  return { url: state.url, failed: state.failed };
}

/** Hook: `{url, failed}` untuk aset merek; null name → tidak memuat apa pun. */
export function useAssetUrl(name) {
  return useResolved(() => (name ? getAssetUrl(name) : null), ['asset', name || '']);
}

/** Hook: `{url, failed}` untuk gambar sampul unggahan. */
export function useUploadUrl(surveyId, uploadKey) {
  return useResolved(
    () => (surveyId && uploadKey ? getUploadUrl(surveyId, uploadKey) : null),
    ['upload', surveyId || '', uploadKey || ''],
  );
}

/** Kosongkan memo & cabut object URL (dipakai tes; aman dipanggil kapan saja). */
export function resetAssetCache() {
  cache.clear();
  if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
    for (const u of created) URL.revokeObjectURL(u);
  }
  created.clear();
}
