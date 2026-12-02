/**
 * useMatchReport — laporan pencocokan pertanyaan antargelombang untuk tab
 * Gelombang (PLAN §5 WP6, data §5.2 / §6.1).
 *
 *  - POST /reports/surveys/:id/waves/match dengan `{waves, question_map}` dari
 *    DRAF (editor) — perubahan yang belum disimpan langsung terlihat. `waves`
 *    hanya berisi baris tertaut (matchRequestWaves): kode/periode yang sedang
 *    diketik tidak bisa menggagalkan pencocokan (422) dan tidak memicu ulang.
 *    Peran baca mengirim badan kosong; server memakai konfigurasi tersimpan (C18).
 *  - Ditunda 500 ms setelah perubahan terakhir; permintaan lama dibatalkan
 *    (AbortController). Tidak memanggil apa pun bila belum ada survei tertaut.
 *  - Data lama tetap ditampilkan selama memuat ulang (tidak berkedip).
 *
 * Juga mengekspor `useDebouncedRequest`, pola yang sama untuk pratinjau tabel silang.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { apiError, isAbortError, matchWaves } from '../api';
import { fingerprint } from './useDeckPreview';
import { matchRequestWaves } from '../waves/waveUtils';

const IDLE = Object.freeze({ status: 'idle', data: null, error: null });

/**
 * Pesan galat untuk banner: 422 (isian draf tidak valid) memakai pesan rinci
 * server (maks. 3) — mis. "Rentang usia tumpang tindih: …" — bukan pesan umum.
 */
export function requestErrorMessage(err, fallback) {
  const e = apiError(err, fallback);
  if (e.status === 422 && e.details.length) {
    const msgs = [...new Set(e.details.map((d) => d && d.message).filter(Boolean))].slice(0, 3);
    if (msgs.length) return msgs.join('; ');
  }
  return e.message;
}

/**
 * Permintaan tertunda + bisa dibatalkan. `fetcher(signal)` dipanggil `delay` ms
 * setelah `key` terakhir berubah (atau segera setelah `refresh()`); hasil
 * permintaan yang sudah digantikan diabaikan.
 * @returns {{ status: 'idle'|'loading'|'ready'|'error', data: any, error: string|null, refresh: () => void }}
 */
export function useDebouncedRequest(fetcher, { active, key, delay, fallbackError }) {
  const [state, setState] = useState(IDLE);
  const [nonce, setNonce] = useState(0);
  const ctrlRef = useRef(null);
  const fetcherRef = useRef(fetcher);
  fetcherRef.current = fetcher;
  const lastNonceRef = useRef(0);

  useEffect(() => {
    if (!active) {
      if (ctrlRef.current) ctrlRef.current.abort();
      ctrlRef.current = null;
      setState((s) => (s === IDLE ? s : IDLE));
      return undefined;
    }
    const immediate = nonce !== lastNonceRef.current;
    lastNonceRef.current = nonce;
    const timer = setTimeout(() => {
      if (ctrlRef.current) ctrlRef.current.abort();
      const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      ctrlRef.current = ctrl;
      setState((s) => ({ ...s, status: 'loading', error: null }));
      Promise.resolve()
        .then(() => fetcherRef.current(ctrl ? ctrl.signal : undefined))
        .then((data) => {
          if (ctrl && ctrl.signal.aborted) return;
          setState({ status: 'ready', data: data ?? null, error: null });
        })
        .catch((err) => {
          if ((ctrl && ctrl.signal.aborted) || isAbortError(err)) return;
          setState((s) => ({ ...s, status: 'error', error: requestErrorMessage(err, fallbackError) }));
        });
    }, immediate ? 0 : delay);
    return () => clearTimeout(timer);
  }, [active, key, nonce, delay, fallbackError]);

  useEffect(() => () => {
    if (ctrlRef.current) ctrlRef.current.abort();
  }, []);

  const refresh = useCallback(() => setNonce((n) => n + 1), []);
  return { status: state.status, data: state.data, error: state.error, refresh };
}

export const MATCH_DELAY_MS = 500;

export default function useMatchReport({ surveyId, canEdit, waves, questionMap, enabled = true, delay = MATCH_DELAY_MS }) {
  const linked = Array.isArray(waves && waves.items) && waves.items.some((it) => it && it.survey_id);
  const active = !!(enabled && surveyId && linked);
  const body = useMemo(
    () => (canEdit ? { waves: matchRequestWaves(waves), question_map: questionMap || {} } : {}),
    [canEdit, waves, questionMap],
  );
  const key = useMemo(() => fingerprint(body), [body]);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const fetcher = useCallback(
    (signal) => matchWaves(surveyId, bodyRef.current, signal ? { signal } : undefined),
    [surveyId],
  );
  const { status, data, error, refresh } = useDebouncedRequest(fetcher, {
    active,
    key: `${surveyId}|${key}`,
    delay,
    fallbackError: 'Terjadi kesalahan saat mencocokkan pertanyaan.',
  });
  return { report: data, status, error, refresh };
}
