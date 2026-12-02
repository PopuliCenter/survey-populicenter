/**
 * download.js — simpan respons berkas (axios `responseType: 'blob'`) ke perangkat
 * pengguna, dan baca pesan galat dari respons blob.
 *
 * Dipakai halaman Laporan & Ekspor dan Editor Laporan (dulu fungsi lokal
 * `triggerBlobDownload` di Reports.jsx).
 */

/**
 * Nama berkas dari header Content-Disposition. Mendukung `filename*=UTF-8''…`
 * (RFC 5987) dan `filename="…"`. Tidak ada / tidak valid → null.
 */
export function filenameFromDisposition(header) {
  if (typeof header !== 'string' || !header) return null;
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;]+)/.exec(header);
  if (star) {
    try {
      const name = decodeURIComponent(star[1].trim().replace(/^"|"$/g, ''));
      if (name) return name;
    } catch { /* jatuh ke filename biasa */ }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/.exec(header);
  const name = plain && plain[1].trim();
  return name || null;
}

function headerOf(res, name) {
  const h = res && res.headers;
  if (!h) return null;
  if (typeof h.get === 'function') return h.get(name);
  return h[name] ?? h[name.toLowerCase()] ?? null;
}

/**
 * Picu unduhan dari respons blob. Mengembalikan nama berkas yang dipakai.
 *
 * @param {{ data: Blob|ArrayBuffer|string, headers?: object }} res
 * @param {string} fallbackName — dipakai bila server tidak mengirim nama berkas
 */
export function saveBlobResponse(res, fallbackName) {
  const name = filenameFromDisposition(headerOf(res, 'content-disposition')) || fallbackName || 'unduhan';
  const data = res && res.data;
  const blob = typeof Blob !== 'undefined' && data instanceof Blob ? data : new Blob([data]);
  const url = window.URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Firefox lama membatalkan unduhan bila URL dicabut di tick yang sama.
  setTimeout(() => window.URL.revokeObjectURL(url), 0);
  return name;
}

/**
 * Pesan galat dari permintaan ber-`responseType: 'blob'`: badan galat JSON ikut
 * datang sebagai Blob, jadi harus dibaca dulu. Urutan: `error`, lalu `message`.
 *
 * @param {unknown} err — galat axios
 * @param {string} fallbackMsg
 * @returns {Promise<string>}
 */
export async function readBlobError(err, fallbackMsg) {
  const data = err && err.response && err.response.data;
  if (typeof Blob !== 'undefined' && data instanceof Blob) {
    try {
      const json = JSON.parse(await data.text());
      return (json && (json.error || json.message)) || fallbackMsg;
    } catch {
      return fallbackMsg;
    }
  }
  if (data && typeof data === 'object') {
    if (data.error || data.message) return data.error || data.message;
  }
  if (err && !err.response && err.message) return err.message;
  return fallbackMsg;
}
