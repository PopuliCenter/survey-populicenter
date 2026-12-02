/**
 * useReportEditor — memuat bundel editor, memegang draft, dan menyimpan secara
 * eksplisit (PLAN C2): PUT {version:2, base_rev, ...patch}. 409 → dialog konflik
 * (terapkan patch saya di atas versi terbaru, atau muat ulang); 422 → isian
 * ditandai dari details[].path. Cermin lokal (draftStore) menjaga perubahan yang
 * belum tersimpan bila tab tertutup.
 *
 * Bila pemuatan gagal, fase menjadi 'error' / 'notfound' dan halaman TIDAK
 * merender formulir maupun Simpan (regresi "wipe" modal konfigurasi lama).
 *
 * Setelah Simpan berhasil, bundel dimuat ulang di latar (BUNDLE_REFRESH) agar
 * nilai turunan server — matched_waves (opsi tren), waves_context, current_wave,
 * cover_map, auto.hidden/narasi otomatis — mengikuti versi tersimpan. Draf tidak
 * disentuh; gagal memuat ulang diabaikan (bundel lama tetap dipakai).
 */
import { useCallback, useEffect, useMemo, useReducer, useRef } from 'react';
import { apiError, getEditorBundle, saveReportConfig } from '../api';
import { editorReducer, initialState } from '../state/editorReducer';
import { applyPatch, buildPatch, countChanges, diffKeys, isEmptyPatch, stripMeta } from '../state/configPatch';
import { clearDraft, loadDraft, saveDraft } from '../state/draftStore';
import { normalizeWhitespace } from '../format';
import { COPY } from '../copy';

export const DRAFT_MIRROR_MS = 500;

/**
 * Hash narasi seperti server: sha1(teks dinormalisasi spasi), 12 heks. Dipakai
 * untuk teks otomatis dari pratinjau yang datang tanpa hash. Null bila Web Crypto
 * tak tersedia (konteks http) — deteksi "data berubah" lalu memakai hash bundel.
 */
export async function narrativeHashAsync(text) {
  try {
    const subtle = globalThis.crypto && globalThis.crypto.subtle;
    if (!subtle || typeof TextEncoder === 'undefined') return null;
    const buf = await subtle.digest('SHA-1', new TextEncoder().encode(normalizeWhitespace(text)));
    return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('').slice(0, 12);
  } catch {
    return null;
  }
}

function pendingRestore(surveyId, bundle) {
  const canEdit = !!(bundle && bundle.permissions && bundle.permissions.can_edit)
    && !(bundle && bundle._meta && bundle._meta.read_only_reason);
  if (!canEdit) return null;
  const stored = loadDraft(surveyId);
  if (!stored) return null;
  const saved = stripMeta(bundle.config);
  // Cermin yang tidak mengubah apa pun terhadap versi terbaru tak perlu ditawarkan.
  if (isEmptyPatch(buildPatch(saved, applyPatch(saved, stored.patch)))) {
    clearDraft(surveyId);
    return null;
  }
  return stored;
}

/**
 * @param {string} surveyId
 * @param {{ onSaved?: (res) => void, onInvalid?: (err) => void, onSaveError?: (err) => void }} [callbacks]
 */
export default function useReportEditor(surveyId, callbacks = {}) {
  const [state, dispatch] = useReducer(editorReducer, initialState);
  const stateRef = useRef(state);
  stateRef.current = state;
  const cbRef = useRef(callbacks);
  cbRef.current = callbacks;
  const loadSeq = useRef(0);
  const refreshSeq = useRef(0);

  const load = useCallback(async () => {
    const seq = ++loadSeq.current;
    refreshSeq.current += 1; // muat penuh menggantikan muat ulang latar yang masih berjalan
    dispatch({ type: 'LOAD_START' });
    try {
      const bundle = await getEditorBundle(surveyId);
      if (seq !== loadSeq.current) return;
      if (!bundle || typeof bundle !== 'object' || !bundle.config) throw new Error('Respons editor tidak lengkap.');
      dispatch({ type: 'LOAD_OK', bundle, restore: pendingRestore(surveyId, bundle) });
    } catch (err) {
      if (seq !== loadSeq.current) return;
      const e = apiError(err, 'Terjadi kesalahan jaringan.');
      dispatch({ type: 'LOAD_FAIL', status: e.status, message: e.message });
    }
  }, [surveyId]);

  useEffect(() => {
    load();
    return () => {
      loadSeq.current += 1;
      refreshSeq.current += 1;
    };
  }, [load]);

  /** Muat ulang bundel tanpa mengganggu editor (fase tetap 'ready', draf utuh). */
  const refreshBundle = useCallback(async () => {
    const seq = ++refreshSeq.current;
    try {
      const bundle = await getEditorBundle(surveyId);
      if (seq !== refreshSeq.current || !bundle || typeof bundle !== 'object' || !bundle.config) return false;
      dispatch({ type: 'BUNDLE_REFRESH', bundle });
      return true;
    } catch {
      return false; // non-kritis: konfigurasi sudah tersimpan
    }
  }, [surveyId]);

  // Cermin lokal (debounce 500 ms). Ditahan selama tawaran pemulihan belum dijawab,
  // supaya cermin lama tidak tertimpa sebelum pengguna memilih.
  useEffect(() => {
    if (state.phase !== 'ready' || !state.canEdit || state.restore) return undefined;
    const t = setTimeout(() => {
      const patch = buildPatch(state.saved, state.draft);
      if (isEmptyPatch(patch)) clearDraft(surveyId);
      else saveDraft(surveyId, { base_rev: state.saved && state.saved.rev, patch });
    }, DRAFT_MIRROR_MS);
    return () => clearTimeout(t);
  }, [surveyId, state.phase, state.canEdit, state.restore, state.saved, state.draft]);

  const putConfig = useCallback(async (saved, draft) => {
    const patch = buildPatch(saved, draft);
    if (isEmptyPatch(patch)) return true;
    dispatch({ type: 'SAVE_START' });
    const baseRev = saved && Number.isInteger(saved.rev) ? saved.rev : 0;
    try {
      const res = await saveReportConfig(surveyId, { version: 2, base_rev: baseRev, ...patch });
      dispatch({ type: 'SAVE_OK', response: res });
      clearDraft(surveyId);
      if (cbRef.current.onSaved) cbRef.current.onSaved(res);
      refreshBundle();
      return true;
    } catch (err) {
      const e = apiError(err, 'Terjadi kesalahan jaringan.');
      if (e.status === 409 && e.code === 'REPORT_CONFIG_FUTURE') {
        dispatch({ type: 'SAVE_FAIL', message: e.message, readOnlyReason: COPY.future });
        if (cbRef.current.onSaveError) cbRef.current.onSaveError(e);
      } else if (e.status === 409 && e.current) {
        dispatch({ type: 'SAVE_CONFLICT', current: e.current });
      } else if (e.status === 409) {
        dispatch({ type: 'SAVE_FAIL', message: e.message });
        if (cbRef.current.onSaveError) cbRef.current.onSaveError(e);
      } else if (e.status === 422) {
        dispatch({ type: 'SAVE_INVALID', details: e.details, message: e.message });
        if (cbRef.current.onInvalid) cbRef.current.onInvalid(e);
      } else {
        dispatch({ type: 'SAVE_FAIL', message: e.message });
        if (cbRef.current.onSaveError) cbRef.current.onSaveError(e);
      }
      return false;
    }
  }, [surveyId, refreshBundle]);

  /** Simpan draft saat ini. Resolves true bila tersimpan (atau tak ada perubahan). */
  const save = useCallback(() => {
    const s = stateRef.current;
    if (s.phase !== 'ready' || !s.canEdit || s.saving) return Promise.resolve(false);
    return putConfig(s.saved, s.draft);
  }, [putConfig]);

  /** "Terapkan perubahan saya": patch saya di atas versi terbaru, lalu simpan ulang dengan rev baru. */
  const applyConflict = useCallback(() => {
    const c = stateRef.current.conflict;
    if (!c || !c.current) return Promise.resolve(false);
    const draft = applyPatch(c.current, c.myPatch);
    dispatch({ type: 'CONFLICT_APPLY' });
    return putConfig(c.current, draft);
  }, [putConfig]);

  /** "Buang perubahan saya": muat ulang versi terbaru. */
  const discardConflict = useCallback(() => {
    dispatch({ type: 'CONFLICT_DISMISS' });
    clearDraft(surveyId);
    return load();
  }, [load, surveyId]);

  const actions = useMemo(() => ({
    setKey: (key, value) => dispatch({ type: 'SET_KEY', key, value }),
    setEntry: (group, id, entry) => dispatch({ type: 'SET_ENTRY', group, id, entry }),
    setCoverMap: (map) => dispatch({ type: 'SET_COVER_MAP', map }),
    setQuestion: (qid, patch) => dispatch({ type: 'SET_QUESTION', qid, patch }),
    setNarrative: (key, text, basisHash) => dispatch({ type: 'SET_NARRATIVE', key, text, basisHash }),
    setOutline: (outline) => dispatch({ type: 'SET_OUTLINE', ...outline }),
    discard: () => dispatch({ type: 'DISCARD' }),
    restoreDraft: () => dispatch({ type: 'RESTORE_DRAFT' }),
    dismissRestore: () => {
      clearDraft(surveyId);
      dispatch({ type: 'DISMISS_RESTORE' });
    },
    dismissConflict: () => dispatch({ type: 'CONFLICT_DISMISS' }),
    setAutoTexts: (map) => dispatch({ type: 'AUTO_TEXTS', map }),
    forgetDraft: () => clearDraft(surveyId),
  }), [surveyId]);

  const changes = useMemo(
    () => (state.phase === 'ready' && state.canEdit ? diffKeys(state.saved, state.draft) : []),
    [state.phase, state.canEdit, state.saved, state.draft],
  );

  return {
    state,
    changes,
    dirty: changes.length > 0,
    dirtyCount: countChanges(changes),
    actions,
    load,
    refreshBundle,
    save,
    applyConflict,
    discardConflict,
  };
}
