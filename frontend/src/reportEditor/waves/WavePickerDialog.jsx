import { useEffect, useRef, useState } from 'react';
import useModalA11y from '../../hooks/useModalA11y';
import StatusDot from '../components/StatusDot';
import { apiError, getWaveCandidates, isAbortError } from '../api';
import { formatPeriod } from '../format';
import { MAX_WAVE_ITEMS, STATUS_LABELS, UI, countText, methodLabel } from './waveUtils';

/**
 * Dialog "Tautkan survei sebelumnya" (data §6.1, editor §6.4): cari survei
 * (GET /waves/candidates, tunda 300 ms), centang, lalu [Tautkan (k)]. Survei
 * yang sudah tertaut tampil tercentang & nonaktif; survei draf tidak bisa
 * dipilih. Jumlah gelombang dibatasi MAX_WAVE_ITEMS (24).
 *
 * @param {object} props
 * @param {boolean} props.open
 * @param {string} props.surveyId
 * @param {Set<string>} props.linkedIds — survey_id yang sudah tertaut di draf
 * @param {number} props.slotsLeft — sisa baris yang boleh ditambah
 * @param {() => void} props.onClose
 * @param {(candidates: object[]) => void} props.onConfirm
 */
const SEARCH_DELAY_MS = 300;

export default function WavePickerDialog({ open, surveyId, linkedIds, slotsLeft, onClose, onConfirm }) {
  const boxRef = useRef(null);
  useModalA11y(open, onClose, boxRef);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [nonce, setNonce] = useState(0);
  const [state, setState] = useState({ status: 'loading', list: [], error: null });
  const [picked, setPicked] = useState(() => new Map());

  useEffect(() => {
    if (!open) return undefined;
    const t = setTimeout(() => setQuery(q.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(t);
  }, [q, open]);

  useEffect(() => {
    if (!open) return undefined;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setState((s) => ({ ...s, status: 'loading', error: null }));
    getWaveCandidates(surveyId, { q: query || undefined, limit: 100 }, ctrl ? { signal: ctrl.signal } : undefined)
      .then((res) => {
        if (ctrl && ctrl.signal.aborted) return;
        setState({ status: 'ready', list: Array.isArray(res && res.candidates) ? res.candidates : [], error: null });
      })
      .catch((err) => {
        if ((ctrl && ctrl.signal.aborted) || isAbortError(err)) return;
        setState({ status: 'error', list: [], error: apiError(err, 'Daftar survei gagal dimuat.').message });
      });
    return () => {
      if (ctrl) ctrl.abort();
    };
  }, [open, surveyId, query, nonce]);

  useEffect(() => {
    if (!open) {
      setPicked(new Map());
      setQ('');
      setQuery('');
    }
  }, [open]);

  if (!open) return null;

  const full = picked.size >= Math.max(0, slotsLeft);
  const toggle = (c, on) => {
    setPicked((prev) => {
      const next = new Map(prev);
      if (on) next.set(c.survey_id, c);
      else next.delete(c.survey_id);
      return next;
    });
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-labelledby="wave-picker-title">
      <button type="button" aria-label="Tutup" onClick={onClose} className="absolute inset-0 cursor-default bg-black/50" />
      <div ref={boxRef} tabIndex={-1} className="relative flex max-h-[90vh] w-full max-w-xl flex-col gap-3 rounded-t-xl bg-white p-4 shadow-2xl sm:rounded-xl sm:p-6">
        <h3 id="wave-picker-title" className="text-lg font-bold text-gray-900">Tautkan survei sebelumnya</h3>
        <div className="flex flex-col gap-1">
          <label htmlFor="wave-picker-search" className={UI.label}>Cari judul survei</label>
          <input
            id="wave-picker-search"
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value.slice(0, 100))}
            placeholder="Cari judul survei…"
            className={UI.input}
          />
        </div>

        <div className="relative min-h-[8rem] flex-1 overflow-y-auto">
          {state.status === 'loading' && state.list.length === 0 && (
            <p role="status" className={UI.muted}>Memuat daftar survei…</p>
          )}
          {state.status === 'error' && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-red-700">
              <span>{state.error}</span>
              <button type="button" className={UI.btn} onClick={() => setNonce((n) => n + 1)}>Coba lagi</button>
            </div>
          )}
          {state.status === 'ready' && state.list.length === 0 && (
            <p className={UI.muted}>Tidak ada survei lain yang bisa ditautkan.</p>
          )}
          {state.list.length > 0 && (
            <ul className="flex flex-col divide-y divide-gray-100" aria-busy={state.status === 'loading' || undefined}>
              {state.list.map((c) => {
                const already = linkedIds.has(c.survey_id);
                const blocked = !already && c.linkable === false;
                const checked = already || picked.has(c.survey_id);
                const disabled = already || blocked || (!checked && full);
                const id = `wave-cand-${c.survey_id}`;
                const period = formatPeriod({ start: c.fieldwork && c.fieldwork.start_date, end: c.fieldwork && c.fieldwork.end_date }, 'method');
                const meta = [
                  period ? `Periode ${period}` : null,
                  countText(c.response_count),
                  c.mode ? methodLabel(c.mode) : null,
                ].filter(Boolean).join(' · ');
                return (
                  <li key={c.survey_id} className="py-2">
                    <div className="flex items-start gap-3">
                      <input
                        id={id}
                        type="checkbox"
                        checked={checked}
                        disabled={disabled}
                        onChange={(e) => toggle(c, e.target.checked)}
                        className={`${UI.checkbox} mt-0.5`}
                      />
                      <label htmlFor={id} className={`flex min-w-0 flex-col gap-0.5 ${disabled && !already ? 'opacity-70' : ''}`}>
                        <span className="text-sm font-medium text-gray-900">{c.title}</span>
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-gray-600">
                          {c.status && <span className={UI.badge}>{STATUS_LABELS[c.status] || c.status}</span>}
                          {meta && <span>{meta}</span>}
                        </span>
                        {c.suggested_code && <span className="text-xs text-gray-600">{`Kode usulan: ${c.suggested_code}`}</span>}
                        {already && <StatusDot tone="positive">Sudah terhubung</StatusDot>}
                        {blocked && <StatusDot tone="neutral">{c.reason || 'Tidak bisa ditautkan'}</StatusDot>}
                      </label>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        {full && (
          <p className="text-xs text-amber-800" role="status">{`Maksimal ${MAX_WAVE_ITEMS} gelombang.`}</p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-gray-100 pt-3">
          <button type="button" className={UI.btn} onClick={onClose}>Batal</button>
          <button
            type="button"
            className={UI.primary}
            disabled={picked.size === 0}
            onClick={() => onConfirm([...picked.values()])}
          >
            {`Tautkan (${picked.size})`}
          </button>
        </div>
      </div>
    </div>
  );
}
