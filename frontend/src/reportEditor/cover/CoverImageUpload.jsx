import { useEffect, useRef, useState } from 'react';
import { apiError, getCoverImageBlob, uploadCoverImage } from '../api';
import { COVER_IMAGE_MAX_BYTES, COVER_IMAGE_TYPES } from '../contracts';
import { COPY } from '../copy';
import { fmtCount, fmtDec } from '../format';
import { BTN_SECONDARY, HINT } from '../styles';

/** PNG/JPG ≤ 5 MB. Server tetap memeriksa byte awal berkas (MIME klien diabaikan). */
export function isAcceptableCoverImage(file) {
  if (!file) return false;
  const type = file.type || '';
  const okType = type ? COVER_IMAGE_TYPES.includes(type) : /\.(png|jpe?g)$/i.test(file.name || '');
  return okType && Number.isFinite(file.size) && file.size > 0 && file.size <= COVER_IMAGE_MAX_BYTES;
}

function fmtBytes(n) {
  if (!Number.isFinite(n)) return '';
  if (n >= 1024 * 1024) return `${fmtDec(n / (1024 * 1024), 1)} MB`;
  return `${fmtCount(Math.max(1, Math.round(n / 1024)))} KB`;
}

/**
 * CoverImageUpload — "Gambar sendiri" untuk peta sampul.
 *
 * Unggahan TIDAK mengubah konfigurasi di server; komponen memanggil
 * `onUploaded(image)` dan pemanggil menulis cover.map = {mode:'custom', codes:[], image}
 * ke draft (tersimpan saat Simpan). Pratinjau diambil sebagai blob lewat `api`
 * (berautentikasi; <img src> biasa gagal di dev/APK).
 *
 * @param {{ surveyId: string, image: {key,mime,w,h,bytes}|null, readOnly?: boolean,
 *           onUploaded: (image) => void, onRemove: () => void }} props
 */
export default function CoverImageUpload({ surveyId, image, readOnly = false, onUploaded, onRemove }) {
  const inputRef = useRef(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [thumb, setThumb] = useState({ url: null, failed: false });
  const key = image && image.key ? image.key : null;

  useEffect(() => {
    if (!key) {
      setThumb({ url: null, failed: false });
      return undefined;
    }
    if (typeof URL === 'undefined' || typeof URL.createObjectURL !== 'function') return undefined;
    let alive = true;
    let url = null;
    getCoverImageBlob(surveyId, key)
      .then((blob) => {
        if (!alive) return;
        url = URL.createObjectURL(blob);
        setThumb({ url, failed: false });
      })
      .catch(() => {
        if (alive) setThumb({ url: null, failed: true });
      });
    return () => {
      alive = false;
      if (url && typeof URL.revokeObjectURL === 'function') URL.revokeObjectURL(url);
    };
  }, [surveyId, key]);

  async function onFile(e) {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;
    if (!isAcceptableCoverImage(file)) {
      setErr(COPY.coverImage.invalid);
      return;
    }
    setErr(null);
    setBusy(true);
    try {
      const res = await uploadCoverImage(surveyId, file);
      if (res && res.image && res.image.key) onUploaded(res.image);
      else setErr(COPY.coverImage.invalid);
    } catch (er) {
      setErr(apiError(er, COPY.coverImage.invalid).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {key ? (
        <div className="flex flex-col gap-2">
          <div className="bg-paper flex items-center justify-center rounded-lg border border-gray-200 p-3" style={{ aspectRatio: '8.75 / 3.55' }}>
            {thumb.url ? (
              <img src={thumb.url} alt={COPY.coverImage.thumbAlt} className="max-h-full max-w-full object-contain" />
            ) : (
              <span className="text-xs text-paper-ink">{thumb.failed ? COPY.coverImage.thumbFail : 'Memuat gambar…'}</span>
            )}
          </div>
          <p className={HINT}>
            {image.w && image.h ? `${fmtCount(image.w)} × ${fmtCount(image.h)} px` : ''}
            {image.bytes ? ` · ${fmtBytes(image.bytes)}` : ''}
          </p>
        </div>
      ) : (
        <p className="text-sm text-gray-700">{COPY.coverImage.empty}</p>
      )}
      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={inputRef}
            type="file"
            accept="image/png,image/jpeg"
            className="sr-only"
            tabIndex={-1}
            aria-label="Pilih berkas gambar peta"
            onChange={onFile}
          />
          <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={() => inputRef.current && inputRef.current.click()}>
            {busy ? COPY.coverImage.uploading : key ? COPY.coverImage.replace : COPY.coverImage.upload}
          </button>
          {key && (
            <button type="button" className={BTN_SECONDARY} disabled={busy} onClick={onRemove}>
              {COPY.coverImage.remove}
            </button>
          )}
        </div>
      )}
      {busy && <p role="status" className={HINT}>{COPY.coverImage.uploading}</p>}
      {err && <p role="alert" className="text-xs font-medium text-red-700">{err}</p>}
    </div>
  );
}
