/**
 * useDeckPreview — ambil DeckSpec untuk tab Pratinjau (PLAN §5 WP7 butir 5).
 *
 *  - POST /reports/surveys/:id/deck-spec dengan `{config: draft}` untuk editor,
 *    tanpa config untuk peran baca (server memakai konfigurasi tersimpan).
 *    Batas waktu 90 dtk (api.js). Dipanggil saat tab pertama kali aktif (mount)
 *    dan saat `refresh()`; permintaan lama dibatalkan.
 *  - Dek terakhir dimemo per survei & peran selama sesi: membuka tab lagi tanpa
 *    perubahan draf langsung menampilkan dek itu tanpa menyusun ulang (3–6 dtk);
 *    bila draf sudah berubah, dek lama tetap tampil (redup) sambil disusun ulang.
 *  - `stale` = sidik draf sekarang ≠ sidik draf yang dikirim. Sidik mengabaikan kunci
 *    milik server (rev, updated_at, updated_by, version, _meta, narrative_meta.*.edited_at)
 *    yang ditulis ulang saat Simpan walau isi dek tidak berubah.
 *  - Setelah berhasil memanggil `onAutoTexts({[narrative.key]: {text: narrative.auto, hash}})`
 *    agar narasi otomatis di tab lain sama dengan dek (G7). `hash` = sha1 teks
 *    yang dinormalisasi spasi, 12 hex (sama dengan narrativeHash server); dihitung
 *    dengan Web Crypto bila tersedia (konteks aman), selain itu dihilangkan.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { getDeckSpec, isAbortError, apiError } from '../api';

/** JSON dengan kunci terurut (sidik draf tidak bergantung urutan kunci). */
export function stableStringify(value) {
  if (value === undefined) return 'undefined';
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map((v) => (v === undefined ? 'null' : stableStringify(v))).join(',')}]`;
  const keys = Object.keys(value).filter((k) => value[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(',')}}`;
}

/** Sidik ringkas (FNV-1a 32-bit, hex) dari nilai apa pun. */
export function fingerprint(value) {
  const s = stableStringify(value);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i += 1) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${h.toString(16)}:${s.length}`;
}

/** Kunci tingkat atas yang ditulis server saat Simpan dan tidak memengaruhi dek. */
export const FINGERPRINT_IGNORED_KEYS = Object.freeze(['rev', 'updated_at', 'updated_by', 'version', '_meta']);

/**
 * Draf tanpa pembukuan server: kunci FINGERPRINT_IGNORED_KEYS dan `edited_at` di
 * tiap entri narrative_meta (basis_hash tetap dihitung). Tidak mengubah masukan.
 */
export function previewRelevant(draft) {
  if (!draft || typeof draft !== 'object' || Array.isArray(draft)) return draft;
  const out = {};
  for (const [k, v] of Object.entries(draft)) {
    if (FINGERPRINT_IGNORED_KEYS.includes(k)) continue;
    if (k === 'narrative_meta' && v && typeof v === 'object' && !Array.isArray(v)) {
      const meta = {};
      for (const [nk, entry] of Object.entries(v)) {
        if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
          const { edited_at: _editedAt, ...rest } = entry;
          meta[nk] = rest;
        } else {
          meta[nk] = entry;
        }
      }
      out[k] = meta;
      continue;
    }
    out[k] = v;
  }
  return out;
}

/** Sidik draf untuk status "pratinjau basi" (hanya isi yang memengaruhi dek). */
export function draftFingerprint(draft) {
  return fingerprint(previewRelevant(draft));
}

/** `{[key]: {text}}` dari narasi otomatis setiap slide di dek. */
export function autoTextsFromDeck(deck) {
  const out = {};
  for (const s of (deck && Array.isArray(deck.slides) ? deck.slides : [])) {
    const n = s && s.narrative;
    if (n && typeof n.key === 'string' && typeof n.auto === 'string') out[n.key] = { text: n.auto };
  }
  return out;
}

/** sha1(teks dinormalisasi spasi).slice(0, 12) — cermin narrativeHash server; null bila Web Crypto tak ada. */
export async function narrativeHashClient(text) {
  const subtle = typeof globalThis !== 'undefined' && globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle || typeof TextEncoder === 'undefined') return null;
  const norm = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  const buf = await subtle.digest('SHA-1', new TextEncoder().encode(norm));
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
}

/** autoTextsFromDeck + `hash` per narasi (best effort; galat hash diabaikan). */
export async function autoTextsWithHashes(deck) {
  const texts = autoTextsFromDeck(deck);
  await Promise.all(Object.values(texts).map(async (v) => {
    try {
      const h = await narrativeHashClient(v.text);
      if (h) v.hash = h;
    } catch {
      // tanpa hash: penerima membandingkan teks saja
    }
  }));
  return texts;
}

function mergeWarnings(res) {
  const list = [];
  const seen = new Set();
  const add = (arr) => {
    for (const w of Array.isArray(arr) ? arr : []) {
      if (!w) continue;
      const k = `${w.code}|${w.slideKey || ''}|${w.path || ''}|${w.message}`;
      if (seen.has(k)) continue;
      seen.add(k);
      list.push(w);
    }
  };
  add(res && res.warnings);
  add(res && res.deck && res.deck.warnings);
  return list;
}

const IDLE_STATE = Object.freeze({ status: 'idle', deck: null, warnings: [], error: null, generatedMs: null });

/** Dek terakhir per `${surveyId}|e|v` → { hash, state } (memori sesi, bukan penyimpanan). */
const lastDecks = new Map();
const MAX_CACHED_DECKS = 3;

/** Kosongkan memo dek (tes; aman dipanggil kapan saja). */
export function resetDeckPreviewCache() {
  lastDecks.clear();
}

function rememberDeck(key, hash, state) {
  lastDecks.delete(key);
  lastDecks.set(key, { hash, state });
  while (lastDecks.size > MAX_CACHED_DECKS) lastDecks.delete(lastDecks.keys().next().value);
}

export default function useDeckPreview({ surveyId, canEdit, draft, onAutoTexts, enabled = true }) {
  const cacheKey = `${surveyId || ''}|${canEdit ? 'e' : 'v'}`;
  const [state, setState] = useState(() => (lastDecks.has(cacheKey) ? lastDecks.get(cacheKey).state : IDLE_STATE));
  const [sentHash, setSentHash] = useState(() => (lastDecks.has(cacheKey) ? lastDecks.get(cacheKey).hash : null));
  const [elapsedMs, setElapsedMs] = useState(0);
  const ctrlRef = useRef(null);
  const draftRef = useRef(draft);
  draftRef.current = draft;
  const autoRef = useRef(onAutoTexts);
  autoRef.current = onAutoTexts;

  const draftHash = useMemo(() => (canEdit ? draftFingerprint(draft) : 'saved'), [canEdit, draft]);
  const draftHashRef = useRef(draftHash);
  draftHashRef.current = draftHash;

  const refresh = useCallback(() => {
    if (!surveyId) return;
    if (ctrlRef.current) ctrlRef.current.abort();
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    ctrlRef.current = ctrl;
    const config = canEdit ? draftRef.current : undefined;
    const hash = canEdit ? draftFingerprint(config) : 'saved';
    const key = `${surveyId}|${canEdit ? 'e' : 'v'}`;
    setSentHash(hash);
    setElapsedMs(0);
    setState((s) => ({ ...s, status: 'loading', error: null }));
    getDeckSpec(surveyId, { config }, ctrl ? { signal: ctrl.signal } : undefined)
      .then((res) => {
        if (ctrl && ctrl.signal.aborted) return;
        const deck = (res && res.deck) || null;
        const next = {
          status: 'ready',
          deck,
          warnings: mergeWarnings(res),
          error: null,
          generatedMs: res && typeof res.generated_ms === 'number' ? res.generated_ms : null,
        };
        setState(next);
        rememberDeck(key, hash, next);
        autoTextsWithHashes(deck).then((texts) => {
          if (ctrl && ctrl.signal.aborted) return;
          if (Object.keys(texts).length && typeof autoRef.current === 'function') autoRef.current(texts);
        });
      })
      .catch((err) => {
        if ((ctrl && ctrl.signal.aborted) || isAbortError(err)) return;
        setState((s) => ({ ...s, status: 'error', error: apiError(err, 'Terjadi kesalahan saat menyusun pratinjau.').message }));
      });
  }, [surveyId, canEdit]);

  useEffect(() => {
    // Dek di memo masih sesuai draf → tidak perlu menyusun ulang.
    const cached = lastDecks.get(`${surveyId || ''}|${canEdit ? 'e' : 'v'}`);
    if (enabled && !(cached && cached.hash === draftHashRef.current)) refresh();
    return () => {
      if (ctrlRef.current) ctrlRef.current.abort();
    };
  }, [enabled, refresh, surveyId, canEdit]);

  // Detik berjalan selama memuat (ditampilkan setelah 3 dtk).
  useEffect(() => {
    if (state.status !== 'loading') return undefined;
    const t0 = Date.now();
    const id = setInterval(() => setElapsedMs(Date.now() - t0), 1000);
    return () => clearInterval(id);
  }, [state.status]);

  const stale = !!canEdit && sentHash !== null && sentHash !== draftHash;
  return {
    deck: state.deck,
    warnings: state.warnings,
    status: state.status,
    error: state.error,
    generatedMs: state.generatedMs,
    stale,
    elapsedMs,
    refresh,
  };
}
