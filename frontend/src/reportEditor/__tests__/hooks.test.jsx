/**
 * useResolve (debounce 400 ms, nomor urut, tanpa narasi) dan useReportEditor
 * (cermin draf lokal 500 ms, dibersihkan setelah Simpan).
 */
import { describe, test, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import bundleFixture from '../__fixtures__/bundle.json';
import useResolve, { RESOLVE_DEBOUNCE_MS, mergeIssues, resolveBody, resolveWarnings } from '../hooks/useResolve';
import useReportEditor, { DRAFT_MIRROR_MS } from '../hooks/useReportEditor';
import { getEditorBundle, resolveReportConfig, saveReportConfig } from '../api';
import { stripMeta } from '../state/configPatch';
import { reviewWarnings } from '../state/validate';
import { draftKey } from '../state/draftStore';
import { localStore } from '../../utils/safeStorage';

vi.mock('../api', async (importOriginal) => ({
  ...(await importOriginal()),
  getEditorBundle: vi.fn(),
  resolveReportConfig: vi.fn(),
  saveReportConfig: vi.fn(),
}));

const clone = (x) => JSON.parse(JSON.stringify(x));
const SV = bundleFixture.survey.id;
const base = stripMeta(clone(bundleFixture.config));
const flush = () => act(async () => {});

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
  localStore.removeItem(draftKey(SV));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useResolve', () => {
  test('draft sama dengan versi bundel → pakai resolved bundel tanpa permintaan', async () => {
    const { result } = renderHook(() => useResolve(SV, base, { initial: bundleFixture.resolved, baseline: base }));
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS + 50); });
    expect(resolveReportConfig).not.toHaveBeenCalled();
    expect(result.current.resolved).toBe(bundleFixture.resolved);
    expect(result.current.pending).toBe(false);
  });

  test('perubahan → satu POST setelah 400 ms, tanpa narasi; hasil menggantikan resolved', async () => {
    const fresh = { ...clone(bundleFixture.resolved), wave_code: 'Des 26' };
    resolveReportConfig.mockResolvedValue({ resolved: fresh, errors: [{ code: 'X', level: 'error', path: 'cover.client.value', message: 'm' }], warnings: [] });
    const draft = { ...base, mode: 'tatap_muka' };
    const { result } = renderHook(() => useResolve(SV, draft, { initial: bundleFixture.resolved, baseline: base }));
    expect(result.current.pending).toBe(true);
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS - 10); });
    expect(resolveReportConfig).not.toHaveBeenCalled();
    await act(async () => { vi.advanceTimersByTime(20); });
    expect(resolveReportConfig).toHaveBeenCalledTimes(1);
    const [id, body] = resolveReportConfig.mock.calls[0];
    expect(id).toBe(SV);
    expect(body).toEqual(resolveBody(draft));
    expect(body.narratives).toBeUndefined();
    expect(body.narrative_meta).toBeUndefined();
    expect(body.mode).toBe('tatap_muka');
    await flush();
    expect(result.current.resolved.wave_code).toBe('Des 26');
    expect(result.current.errors).toHaveLength(1);
    expect(result.current.pending).toBe(false);
  });

  test('perubahan beruntun: hanya permintaan terakhir; jawaban basi dibuang', async () => {
    let resolveFirst;
    resolveReportConfig
      .mockImplementationOnce(() => new Promise((r) => { resolveFirst = r; }))
      .mockResolvedValueOnce({ resolved: { ...clone(bundleFixture.resolved), wave_code: 'BARU' }, errors: [], warnings: [] });
    const { result, rerender } = renderHook(({ d }) => useResolve(SV, d, { initial: bundleFixture.resolved, baseline: base }), {
      initialProps: { d: { ...base, mode: 'tatap_muka' } },
    });
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS); });
    rerender({ d: { ...base, mode: 'tatap_muka', confidential: { enabled: false } } });
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS); });
    await flush();
    expect(result.current.resolved.wave_code).toBe('BARU');
    await act(async () => { resolveFirst({ resolved: { ...clone(bundleFixture.resolved), wave_code: 'LAMA' }, errors: [], warnings: [] }); });
    expect(result.current.resolved.wave_code).toBe('BARU');
    // Narasi tidak memengaruhi resolve.
    rerender({ d: { ...base, mode: 'tatap_muka', confidential: { enabled: false }, narratives: { x: 'y' } } });
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS * 2); });
    expect(resolveReportConfig).toHaveBeenCalledTimes(2);
  });

  test('peringatan = penormal (warnings) ∪ resolver (resolved.warnings), tanpa duplikat — tetap ada setelah suntingan', async () => {
    const moeFar = { code: 'W_MOE_FAR', level: 'warning', message: 'MoE jauh dari hitungan otomatis.', path: 'methodology_fields.moe' };
    const stale = bundleFixture.resolved.warnings.find((w) => w.code === 'W_NARRATIVE_STALE');
    const norm = { code: 'N_EMPTY_DROPPED', level: 'warning', message: 'Isian kosong dibuang.', path: 'cover.client' };
    resolveReportConfig.mockResolvedValue({
      resolved: { ...clone(bundleFixture.resolved), warnings: [moeFar, clone(stale)] },
      errors: [],
      warnings: [norm, clone(moeFar)], // W_MOE_FAR juga di daftar penormal → satu saja
    });
    const draft = { ...base, mode: 'tatap_muka', methodology_fields: { ...base.methodology_fields, moe: { value: 12 } } };
    const { result } = renderHook(() => useResolve(SV, draft, { initial: bundleFixture.resolved, baseline: base }));
    // sebelum respons: peringatan resolver bawaan bundel
    expect(result.current.warnings.map((w) => w.code)).toContain('W_NARRATIVE_STALE');
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS); });
    await flush();
    expect(result.current.warnings.map((w) => w.code)).toEqual(['N_EMPTY_DROPPED', 'W_MOE_FAR', 'W_NARRATIVE_STALE']);
    // ringkasan "hal perlu diperiksa" & lencana tab memakai daftar gabungan ini
    expect(reviewWarnings(bundleFixture, result.current.warnings).map((w) => w.code)).toEqual(
      expect.arrayContaining(['W_MOE_FAR', 'W_NARRATIVE_STALE']),
    );
  });

  test('mergeIssues / resolveWarnings: kunci code + path + context', () => {
    const a = { code: 'X', path: 'p', context: { k: 1 }, message: 'satu' };
    const b = { code: 'X', path: 'p', context: { k: 2 }, message: 'dua' };
    expect(mergeIssues([a, null, 'x'], [{ ...a, message: 'salinan' }, b])).toEqual([a, b]);
    expect(resolveWarnings({ warnings: [a], resolved: { warnings: [a, b] } })).toEqual([a, b]);
    expect(resolveWarnings({ warnings: [a] })).toEqual([a]);
    expect(resolveWarnings(null)).toEqual([]);
  });

  test('nonaktif (lihat saja) → tidak pernah memanggil server', async () => {
    renderHook(() => useResolve(SV, { ...base, mode: 'tatap_muka' }, { enabled: false, initial: bundleFixture.resolved, baseline: base }));
    await act(async () => { vi.advanceTimersByTime(2000); });
    expect(resolveReportConfig).not.toHaveBeenCalled();
  });

  test('gagal → failed, resolved terakhir dipertahankan', async () => {
    resolveReportConfig.mockRejectedValue(new Error('jaringan'));
    const { result } = renderHook(() => useResolve(SV, { ...base, mode: 'tatap_muka' }, { initial: bundleFixture.resolved, baseline: base }));
    await act(async () => { vi.advanceTimersByTime(RESOLVE_DEBOUNCE_MS); });
    await flush();
    expect(result.current.failed).toBe(true);
    expect(result.current.resolved).toBe(bundleFixture.resolved);
  });
});

describe('useReportEditor — cermin draf lokal', () => {
  test('perubahan dicerminkan setelah 500 ms; Simpan membersihkannya', async () => {
    getEditorBundle.mockResolvedValue(clone(bundleFixture));
    saveReportConfig.mockImplementation(() => Promise.resolve({ ...base, cover: { ...base.cover, client: { value: 'Baru' } }, rev: 5, _meta: { changed: true } }));
    const { result } = renderHook(() => useReportEditor(SV));
    await flush();
    expect(result.current.state.phase).toBe('ready');
    act(() => result.current.actions.setEntry('cover', 'client', { value: 'Baru' }));
    expect(result.current.dirty).toBe(true);
    expect(result.current.dirtyCount).toBe(1);
    await act(async () => { vi.advanceTimersByTime(DRAFT_MIRROR_MS - 10); });
    expect(localStore.getItem(draftKey(SV))).toBeNull();
    await act(async () => { vi.advanceTimersByTime(20); });
    const stored = JSON.parse(localStore.getItem(draftKey(SV)));
    expect(stored).toMatchObject({ base_rev: 4, patch: { cover: { client: { value: 'Baru' } } } });
    let ok;
    await act(async () => { ok = await result.current.save(); });
    expect(ok).toBe(true);
    expect(saveReportConfig.mock.calls[0][1]).toEqual({ version: 2, base_rev: 4, cover: { client: { value: 'Baru' } } });
    expect(localStore.getItem(draftKey(SV))).toBeNull();
    expect(result.current.dirty).toBe(false);
    expect(result.current.state.saved.rev).toBe(5);
  });

  test('setelah Simpan bundel dimuat ulang di latar; draf yang diketik selama itu utuh', async () => {
    const fresh = clone(bundleFixture);
    fresh.config.rev = 5;
    fresh.questions[0].matched_waves = 9;
    fresh.current_wave = { ...fresh.current_wave, code: 'Des 26' };
    let resolveRefresh;
    getEditorBundle
      .mockResolvedValueOnce(clone(bundleFixture))
      .mockImplementationOnce(() => new Promise((r) => { resolveRefresh = r; }));
    saveReportConfig.mockResolvedValue({ ...base, mode: 'tatap_muka', rev: 5, _meta: { changed: true } });
    const { result } = renderHook(() => useReportEditor(SV));
    await flush();
    act(() => result.current.actions.setKey('mode', 'tatap_muka'));
    await act(async () => { await result.current.save(); });
    expect(getEditorBundle).toHaveBeenCalledTimes(2);
    expect(result.current.state.phase).toBe('ready');
    act(() => result.current.actions.setEntry('cover', 'client', { value: 'Sedang diketik' }));
    await act(async () => { resolveRefresh(clone(fresh)); });
    const st = result.current.state;
    expect(st.bundle.questions[0].matched_waves).toBe(9);
    expect(st.bundle.current_wave.code).toBe('Des 26');
    expect(st.saved.rev).toBe(5);
    expect(st.draft.cover.client).toEqual({ value: 'Sedang diketik' });
    expect(result.current.dirtyCount).toBe(1);
  });

  test('muat ulang latar gagal → bundel lama tetap, tanpa galat', async () => {
    getEditorBundle.mockResolvedValueOnce(clone(bundleFixture)).mockRejectedValueOnce(new Error('jaringan'));
    saveReportConfig.mockResolvedValue({ ...base, mode: 'tatap_muka', rev: 5, _meta: {} });
    const { result } = renderHook(() => useReportEditor(SV));
    await flush();
    const before = result.current.state.bundle;
    act(() => result.current.actions.setKey('mode', 'tatap_muka'));
    let ok;
    await act(async () => { ok = await result.current.save(); });
    await flush();
    expect(ok).toBe(true);
    expect(result.current.state.bundle).toBe(before);
    expect(result.current.state.saveError).toBeNull();
  });

  test('tanpa hak ubah: tidak ada cermin dan save() tidak memanggil server', async () => {
    const b = clone(bundleFixture);
    b.permissions.can_edit = false;
    getEditorBundle.mockResolvedValue(b);
    const { result } = renderHook(() => useReportEditor(SV));
    await flush();
    act(() => result.current.actions.setEntry('cover', 'client', { value: 'Baru' }));
    expect(result.current.dirty).toBe(false);
    let ok;
    await act(async () => { ok = await result.current.save(); });
    expect(ok).toBe(false);
    expect(saveReportConfig).not.toHaveBeenCalled();
  });

  test('bundel tak lengkap dianggap galat muat', async () => {
    getEditorBundle.mockResolvedValue({ survey: {} });
    const { result } = renderHook(() => useReportEditor(SV));
    await flush();
    expect(result.current.state.phase).toBe('error');
    expect(result.current.state.loadError).toBe('Respons editor tidak lengkap.');
  });
});
