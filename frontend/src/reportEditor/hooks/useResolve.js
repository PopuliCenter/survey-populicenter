/**
 * useResolve — nilai otomatis untuk draft yang sedang diubah.
 *
 * Klien tidak menghitung ulang nilai turunan (MoE dari n, periode, label sampul,
 * perkiraan jumlah slide): ia meminta POST /surveys/:id/report-config/resolve
 * (debounce 400 ms) setiap kali bagian draft yang memengaruhinya berubah. Nomor
 * urut membuang respons basi; permintaan lama dibatalkan.
 *
 * Draft yang sama dengan versi saat bundel dimuat memakai `initial`
 * (bundle.resolved) tanpa permintaan. Pengguna tanpa hak ubah tidak memanggil
 * endpoint ini (server mengabaikan badan dari non-editor).
 *
 * Peringatan: respons membawa dua daftar — `warnings` (penormal konfigurasi) dan
 * `resolved.warnings` (resolver: W_MOE_FAR, W_PERIOD_*, W_SAMPLE_*, narasi basi,
 * susunan). `warnings` hook = gabungan keduanya tanpa duplikat, supaya peringatan
 * resolver tidak hilang setelah suntingan pertama.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { isAbortError, resolveReportConfig } from '../api';
import { stableStringify } from '../state/configPatch';

export const RESOLVE_DEBOUNCE_MS = 400;

/** Kunci draft yang memengaruhi nilai otomatis (narasi tidak ikut dikirim). */
export const RESOLVE_KEYS = Object.freeze([
  'mode', 'cover', 'confidential', 'methodology_fields', 'demographics', 'section_groups', 'questions', 'slides',
  'waves', 'crosstabs',
]);

const OMIT = new Set(['narratives', 'narrative_meta', '_meta']);

/** Badan resolve: draft tanpa narasi (PLAN §4 #4). */
export function resolveBody(draft) {
  const config = {};
  for (const [k, v] of Object.entries(draft || {})) if (!OMIT.has(k)) config[k] = v;
  return config;
}

function signature(draft) {
  const pick = {};
  for (const k of RESOLVE_KEYS) if (draft && draft[k] !== undefined) pick[k] = draft[k];
  return stableStringify(pick);
}

function issueKey(it) {
  const ctx = it.context === undefined ? '' : stableStringify(it.context);
  return `${it.code || ''}|${it.path || ''}|${ctx}`;
}

/**
 * Gabungkan beberapa daftar Issue tanpa duplikat (kunci: code + path + context);
 * urutan kemunculan pertama dipertahankan. Butir bukan objek dibuang.
 */
export function mergeIssues(...lists) {
  const out = [];
  const seen = new Set();
  for (const list of lists) {
    for (const it of Array.isArray(list) ? list : []) {
      if (!it || typeof it !== 'object') continue;
      const k = issueKey(it);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(it);
    }
  }
  return out;
}

/** Peringatan respons resolve: penormal (`warnings`) ∪ resolver (`resolved.warnings`). */
export function resolveWarnings(res) {
  return mergeIssues(res && res.warnings, res && res.resolved && res.resolved.warnings);
}

function fromInitial(initial) {
  return { resolved: initial || null, errors: [], warnings: mergeIssues(initial && initial.warnings), pending: false, failed: false };
}

/**
 * @param {string} surveyId
 * @param {object|null} draft
 * @param {{ enabled?: boolean, initial?: object|null, baseline?: object|null }} opts
 *   baseline — konfigurasi yang menghasilkan `initial` (konfigurasi tersimpan saat dimuat)
 */
export default function useResolve(surveyId, draft, { enabled = true, initial = null, baseline = null } = {}) {
  const [result, setResult] = useState(() => fromInitial(initial));
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const seq = useRef(0);

  const baseSig = useMemo(() => (baseline ? signature(baseline) : null), [baseline]);
  const sig = useMemo(() => (draft ? signature(draft) : null), [draft]);

  // Bundel dimuat ulang → mulai lagi dari resolved bawaan bundel.
  useEffect(() => {
    seq.current += 1;
    setResult(fromInitial(initial));
  }, [initial]);

  useEffect(() => {
    if (!enabled || sig === null) return undefined;
    if (sig === baseSig) {
      seq.current += 1;
      setResult((r) => (r.resolved === initial && !r.pending ? r : fromInitial(initial)));
      return undefined;
    }
    const my = ++seq.current;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setResult((r) => (r.pending ? r : { ...r, pending: true }));
    const t = setTimeout(async () => {
      try {
        const res = await resolveReportConfig(surveyId, resolveBody(draftRef.current), ctrl ? { signal: ctrl.signal } : undefined);
        if (my !== seq.current) return;
        setResult((r) => ({
          resolved: (res && res.resolved) || r.resolved,
          errors: Array.isArray(res && res.errors) ? res.errors : [],
          warnings: resolveWarnings(res),
          pending: false,
          failed: false,
        }));
      } catch (err) {
        if (isAbortError(err) || my !== seq.current) return;
        setResult((r) => ({ ...r, pending: false, failed: true }));
      }
    }, RESOLVE_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      if (ctrl) ctrl.abort();
    };
  }, [surveyId, sig, baseSig, enabled, initial]);

  return result;
}
