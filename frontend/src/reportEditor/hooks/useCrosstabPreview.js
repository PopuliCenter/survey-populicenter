/**
 * useCrosstabPreview — n per kategori & pratinjau tabel silang untuk tab
 * Tabel Silang (PLAN §4 #8, §5 WP6).
 *
 *  - POST /reports/surveys/:id/crosstab-preview `{crosstabs}` dari DRAF
 *    (editor); peran baca mengirim badan kosong (server memakai konfigurasi
 *    tersimpan, C18).
 *  - Ditunda 800 ms setelah perubahan terakhir, permintaan lama dibatalkan.
 *  - Tidak memanggil apa pun bila belum ada kategori pembanding (n per
 *    kategori tetap dihitung walau belum ada pertanyaan yang dirinci).
 *
 * Respons: `{ total_n, breakdowns: [{breakdown_id, total, unclassified, categories:[{key,label,note,n}]}],
 *             tables: [CrosstabTable & {narrative_key, narrative_auto, narrative_hash}], warnings }`.
 */
import { useCallback, useMemo, useRef } from 'react';
import { previewCrosstabs } from '../api';
import { fingerprint } from './useDeckPreview';
import { useDebouncedRequest } from './useMatchReport';

export const CROSSTAB_PREVIEW_DELAY_MS = 800;

export default function useCrosstabPreview({ surveyId, canEdit, crosstabs, enabled = true, delay = CROSSTAB_PREVIEW_DELAY_MS }) {
  const hasBreakdowns = Array.isArray(crosstabs && crosstabs.breakdowns) && crosstabs.breakdowns.length > 0;
  const active = !!(enabled && surveyId && hasBreakdowns);
  const body = useMemo(() => (canEdit ? { crosstabs: crosstabs || {} } : {}), [canEdit, crosstabs]);
  const key = useMemo(() => fingerprint(body), [body]);
  const bodyRef = useRef(body);
  bodyRef.current = body;
  const fetcher = useCallback(
    (signal) => previewCrosstabs(surveyId, bodyRef.current, signal ? { signal } : undefined),
    [surveyId],
  );
  const { status, data, error, refresh } = useDebouncedRequest(fetcher, {
    active,
    key: `${surveyId}|${key}`,
    delay,
    fallbackError: 'Terjadi kesalahan saat menghitung tabel silang.',
  });
  return { data, status, error, refresh };
}
