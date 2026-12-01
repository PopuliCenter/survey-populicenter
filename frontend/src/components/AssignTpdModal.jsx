import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../services/api';
import useModalA11y from '../hooks/useModalA11y';
import { useToast } from './Toast';
import { SurveyStatusBadge } from './SurveyBadges';
import SurveyStatusNotice from './SurveyStatusNotice';
import {
  buildNumberBlocks,
  collectAssignedNumbers,
  detectPadWidth,
  findClashes,
  maxNumericSuffix,
  minNumericSuffix,
} from '../utils/questionnaireNumbers';

const STATUS_LABEL = { draft: 'Draf', active: 'Aktif', inactive: 'Nonaktif' };
const CONCURRENCY = 4;

// Alasan gagal per TPD — pesan server (mis. 409 "Nomor kuesioner sudah
// dipakai TPD lain…") lebih berguna daripada sekadar hitungan gagal.
export function failureReason(err) {
  const data = err?.response?.data;
  if (data?.error) return data.error;
  if (data?.message) return data.message;
  if (err?.code === 'ECONNABORTED') return 'Waktu tunggu habis — periksa koneksi lalu coba lagi.';
  if (!err?.response) return 'Tidak terhubung ke server.';
  return err?.message || 'Gagal diproses.';
}

// Jalankan permintaan dengan batas paralel agar progres terbaca & server tak
// dibanjiri ratusan request sekaligus. Tidak pernah melempar.
async function runPool(items, worker, limit, onProgress) {
  const results = new Array(items.length);
  let next = 0;
  let done = 0;
  async function lane() {
    while (next < items.length) {
      const i = next;
      next += 1;
      try {
        results[i] = { ok: true, value: await worker(items[i]) };
      } catch (error) {
        results[i] = { ok: false, error };
      }
      done += 1;
      onProgress(done);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, lane));
  return results;
}

const byName = (a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'id', { sensitivity: 'base' });

// "Ani, Budi, Citra dan 4 lainnya"
function namesPreview(list, max = 5) {
  const names = list.slice(0, max).map((t) => t.name).join(', ');
  return list.length > max ? `${names} dan ${list.length - max} lainnya` : names;
}

/**
 * Modal menugaskan TPD ke survei (atau mengubah kuota beberapa TPD sekaligus).
 *
 * mode:
 *  - 'pick'     — dari tampilan per survei: survei terkunci, pilih TPD dari
 *                 `candidates` (akun aktif yang belum tertugas).
 *  - 'selected' — dari daftar semua TPD: TPD = baris terpilih (`tpds`),
 *                 survei dipilih dari `surveys`. Sebelum dikirim, modal
 *                 menyebut TPD yang SUDAH tertugas di survei itu (kuotanya
 *                 diganti) dan melewati akun nonaktif yang belum tertugas
 *                 (sama dengan upload penugasan: penugasan baru untuk akun
 *                 nonaktif ditolak).
 *  - 'requota'  — dari tampilan per survei: ubah kuota baris terpilih;
 *                 nomor kuesioner yang sudah ada TIDAK diubah.
 *
 * Modal tetap terbuka selama proses, menampilkan progres, lalu alasan gagal
 * per TPD dengan tombol "Coba lagi yang gagal". Ditutup otomatis (dengan
 * toast) hanya bila semuanya berhasil. Dipasang hanya saat terbuka → state
 * selalu segar setiap dibuka.
 *
 * @param {{
 *   mode: 'pick' | 'selected' | 'requota',
 *   survey?: object | null,
 *   surveys?: object[],
 *   candidates?: object[],
 *   tpds?: object[],
 *   onClose: () => void,
 *   onFinished?: (r: { okCount: number, failCount: number }) => void,
 * }} props
 */
export default function AssignTpdModal({
  mode,
  survey: fixedSurvey = null,
  surveys = [],
  candidates = [],
  tpds = [],
  onClose,
  onFinished,
}) {
  const toast = useToast();
  const isPick = mode === 'pick';
  const isRequota = mode === 'requota';
  const isSelected = mode === 'selected';

  const [surveyId, setSurveyId] = useState(fixedSurvey?.id || '');
  const survey = fixedSurvey || surveys.find((s) => s.id === surveyId) || null;

  const [pickIds, setPickIds] = useState(() => new Set());
  const [search, setSearch] = useState('');
  const [retryIds, setRetryIds] = useState(null); // mode selected/requota: hanya yang gagal
  const [quota, setQuota] = useState('');
  const [autoNumbers, setAutoNumbers] = useState(false);
  const [startNumber, setStartNumber] = useState('');
  const [startTouched, setStartTouched] = useState(false);
  const [assignments, setAssignments] = useState(null); // null = belum dimuat
  const [reloadKey, setReloadKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState({ done: 0, total: 0 });
  const [outcome, setOutcome] = useState(null); // { okCount, failed: [{ tpd, message }] }

  const mountedRef = useRef(true);
  useEffect(() => () => { mountedRef.current = false; }, []);
  // Tombol kirim lenyap saat hasil tampil → pindahkan fokus ke "Coba lagi";
  // sebaliknya setelah "Coba lagi" fokus ke isian kuota (bukan jatuh ke body).
  const retryRef = useRef(null);
  const quotaRef = useRef(null);
  const focusQuotaRef = useRef(false);
  useEffect(() => {
    if (outcome) retryRef.current?.focus();
    else if (focusQuotaRef.current) {
      focusQuotaRef.current = false;
      quotaRef.current?.focus();
    }
  }, [outcome]);

  const dialogRef = useRef(null);
  const busyRef = useRef(false);
  busyRef.current = busy;
  // onClose dari induk bisa berupa fungsi baru tiap render (onFinished memuat
  // ulang daftar → induk render ulang). Bila diteruskan langsung, efek
  // useModalA11y berjalan ulang: fokus melompat ke tombol pertama dan pemicu
  // asal ("+ Tugaskan TPD") terlupa sehingga fokus jatuh ke <body> saat ditutup.
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const handleClose = useCallback(() => {
    if (busyRef.current) return; // jangan tutup di tengah proses
    closeRef.current?.();
  }, []);
  useModalA11y(true, handleClose, dialogRef);

  // Nomor yang sudah dipakai di survei ini → nomor awal default = tertinggi + 1.
  useEffect(() => {
    if (!surveyId || isRequota) { setAssignments(null); return undefined; }
    let cancelled = false;
    setAssignments(null);
    api.get(`/surveyors/assigned-numbers/${surveyId}`)
      .then((res) => { if (!cancelled) setAssignments(res.data?.assignments || []); })
      .catch(() => { if (!cancelled) setAssignments([]); });
    return () => { cancelled = true; };
  }, [surveyId, isRequota, reloadKey]);

  const allUsed = useMemo(() => collectAssignedNumbers(assignments), [assignments]);
  const usedMax = useMemo(() => maxNumericSuffix(allUsed), [allUsed]);
  const usedMin = useMemo(() => minNumericSuffix(allUsed), [allUsed]);
  const padWidth = useMemo(() => detectPadWidth(allUsed, 3), [allUsed]);
  const padTo = (n) => String(n).padStart(padWidth, '0');
  const usedTpdCount = (assignments || []).length;

  useEffect(() => {
    if (assignments && !startTouched) setStartNumber(String(usedMax + 1));
  }, [assignments, usedMax, startTouched]);

  const sortedCandidates = useMemo(() => [...candidates].sort(byName), [candidates]);
  // Urut nama di SEMUA mode — blok nomor otomatis dibagikan "urut nama".
  const pool = useMemo(() => {
    if (isPick) return sortedCandidates.filter((t) => pickIds.has(t.id));
    return [...(retryIds ? tpds.filter((t) => retryIds.has(t.id)) : tpds)].sort(byName);
  }, [isPick, sortedCandidates, pickIds, tpds, retryIds]);
  // Mode 'selected': TPD yang sudah tertugas di survei terpilih (kuota diganti)
  // dan akun nonaktif yang belum tertugas (dilewati — penugasan baru ditolak).
  const { targets, overwriting, skippedInactive } = useMemo(() => {
    if (!isSelected || !surveyId) return { targets: pool, overwriting: [], skippedInactive: [] };
    const assignedHere = (t) => Array.isArray(t.quotas) && t.quotas.some((x) => x.survey_id === surveyId);
    const skipped = pool.filter((t) => t.is_active === false && !assignedHere(t));
    const kept = skipped.length ? pool.filter((t) => !skipped.includes(t)) : pool;
    return { targets: kept, overwriting: kept.filter(assignedHere), skippedInactive: skipped };
  }, [isSelected, surveyId, pool]);
  const k = targets.length;
  const q = quota === '' ? NaN : Number(quota);
  const quotaValid = Number.isInteger(q) && q >= 1;

  const blocks = useMemo(() => {
    if (!autoNumbers || isRequota || !quotaValid || k < 1 || startNumber === '') return null;
    return buildNumberBlocks(targets.map((t) => t.id), q, startNumber, padWidth);
  }, [autoNumbers, isRequota, quotaValid, k, startNumber, targets, q, padWidth]);
  const clashes = useMemo(() => {
    if (!blocks || blocks.error) return [];
    const usedByOthers = new Set(collectAssignedNumbers(assignments, { excludeIds: targets.map((t) => t.id) }));
    return findClashes(Object.values(blocks.byId).flat(), usedByOthers);
  }, [blocks, assignments, targets]);

  const numbersReady = !autoNumbers || isRequota || (blocks && !blocks.error && clashes.length === 0);
  const canSubmit = !busy && k >= 1 && quotaValid && !!surveyId && numbersReady;

  let hint = '';
  if (!canSubmit && !busy) {
    if (isPick && (k < 1 || !quotaValid)) hint = 'Centang minimal satu TPD dan isi kuota.';
    else if (!surveyId) hint = 'Pilih survei dan isi kuota.';
    else if (k < 1) hint = 'Tidak ada TPD yang bisa ditugaskan.';
    else if (!quotaValid) hint = 'Isi kuota (bilangan bulat ≥ 1).';
    else if (clashes.length) hint = 'Nomor bentrok dengan TPD lain — ubah nomor awal.';
    else if (blocks?.error) hint = blocks.error;
    else if (autoNumbers && startNumber === '') hint = 'Memuat nomor yang sudah dipakai…';
  }

  const surveyTitle = survey?.title || 'survei ini';
  const verbDone = isRequota ? 'diperbarui' : 'ditugaskan';

  async function handleSubmit() {
    if (!canSubmit) return;
    const list = targets;
    const updatingIds = new Set(overwriting.map((t) => t.id));
    const byId = blocks?.byId || null;
    setBusy(true);
    setOutcome(null);
    setProgress({ done: 0, total: list.length });
    const results = await runPool(
      list,
      (t) => api.post(`/surveyors/${t.id}/quota`, {
        survey_id: surveyId,
        quota: q,
        ...(byId ? { assigned_numbers: byId[t.id] } : {}),
      }),
      CONCURRENCY,
      (done) => { if (mountedRef.current) setProgress({ done, total: list.length }); }
    );
    if (!mountedRef.current) return;
    const failed = results
      .map((r, i) => (r.ok ? null : { tpd: list[i], message: failureReason(r.error) }))
      .filter(Boolean);
    const okCount = list.length - failed.length;
    setBusy(false);
    busyRef.current = false;
    if (okCount > 0) onFinished?.({ okCount, failCount: failed.length });
    if (failed.length === 0) {
      const updated = list.filter((t) => updatingIds.has(t.id)).length;
      let message;
      if (isRequota) message = `Kuota ${okCount} TPD diperbarui.`;
      else if (updated === 0) message = `${okCount} TPD ditugaskan ke “${surveyTitle}”.`;
      else if (updated === okCount) message = `Kuota ${okCount} TPD di “${surveyTitle}” diperbarui.`;
      else message = `${okCount - updated} TPD ditugaskan ke “${surveyTitle}”, ${updated} kuota diperbarui.`;
      toast.success(message);
      closeRef.current?.();
      return;
    }
    setOutcome({ okCount, failed });
  }

  function retryFailed() {
    const ids = new Set(outcome.failed.map((f) => f.tpd.id));
    if (isPick) setPickIds(ids);
    else setRetryIds(ids);
    focusQuotaRef.current = true;
    setOutcome(null);
    setStartTouched(false);
    setReloadKey((x) => x + 1);
  }

  // ── Bagian: survei ─────────────────────────────────────────────────────────
  const surveySection = fixedSurvey ? null : (
    <div className="mb-4">
      <label htmlFor="assign-survey-pick" className="block text-sm font-medium text-gray-700 mb-1">Survei</label>
      <select
        id="assign-survey-pick"
        value={surveyId}
        disabled={busy}
        onChange={(e) => { setSurveyId(e.target.value); setStartTouched(false); }}
        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-primary-400"
      >
        <option value="">— Pilih survei —</option>
        {[...surveys]
          .sort((a, b) => Number(a.status === 'inactive') - Number(b.status === 'inactive'))
          .map((s) => (
            <option key={s.id} value={s.id}>
              {s.title} ({STATUS_LABEL[s.status] || s.status})
            </option>
          ))}
      </select>
    </div>
  );

  // ── Bagian: daftar centang (mode pick) / daftar terpilih ──────────────────
  let tpdSection = null;
  if (isPick) {
    const term = search.trim().toLowerCase();
    const shown = sortedCandidates.filter((t) => !term || `${t.name} ${t.email || ''}`.toLowerCase().includes(term));
    const allShownPicked = shown.length > 0 && shown.every((t) => pickIds.has(t.id));
    const shownIds = new Set(shown.map((t) => t.id));
    const hiddenPicked = term ? [...pickIds].filter((id) => !shownIds.has(id)).length : 0;
    const togglePick = (id) => setPickIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
    const toggleShown = () => setPickIds((prev) => {
      const next = new Set(prev);
      shown.forEach((t) => { if (allShownPicked) next.delete(t.id); else next.add(t.id); });
      return next;
    });
    let selectAllLabel;
    if (term) selectAllLabel = allShownPicked ? `Batalkan pilihan hasil pencarian (${shown.length})` : `Pilih semua hasil pencarian (${shown.length})`;
    else selectAllLabel = allShownPicked ? 'Batalkan semua' : `Pilih semua (${shown.length})`;

    tpdSection = (
      <div>
        <div className="flex items-center justify-between gap-2 mb-1">
          <span className="block text-sm font-medium text-gray-700">
            Pilih TPD{' '}
            <span className="font-normal text-gray-500" aria-live="polite">
              ({pickIds.size} dipilih{hiddenPicked ? `, ${hiddenPicked} tidak tampil karena pencarian` : ''})
            </span>
          </span>
          {shown.length > 0 && (
            <button
              type="button"
              disabled={busy}
              onClick={toggleShown}
              className="text-xs font-medium text-primary-600 hover:text-primary-800 disabled:opacity-50 text-right"
            >
              {selectAllLabel}
            </button>
          )}
        </div>
        <input
          type="text"
          value={search}
          disabled={busy}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Cari nama / email…"
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-2 focus:outline-none focus:ring-2 focus:ring-primary-400"
          aria-label="Cari TPD"
        />
        {sortedCandidates.length === 0 ? (
          <p className="text-sm text-gray-500 italic px-1 py-2">
            Semua akun TPD aktif sudah tertugas di survei ini.
          </p>
        ) : (
          <ul className="max-h-[40vh] sm:max-h-80 overflow-y-auto border border-gray-200 rounded-lg divide-y divide-gray-100">
            {shown.map((t) => (
              <li key={t.id}>
                <label className="flex items-center gap-3 px-3 py-2 cursor-pointer hover:bg-gray-50">
                  <input
                    type="checkbox"
                    checked={pickIds.has(t.id)}
                    disabled={busy}
                    onChange={() => togglePick(t.id)}
                    className="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400"
                  />
                  <span className="min-w-0">
                    <span className="block text-sm text-gray-800 truncate">{t.name}</span>
                    <span className="block text-xs text-gray-500 truncate">{t.email}</span>
                  </span>
                </label>
              </li>
            ))}
            {shown.length === 0 && (
              <li className="px-3 py-2 text-sm text-gray-500 italic">Tidak ada yang cocok dengan pencarian.</li>
            )}
          </ul>
        )}
      </div>
    );
  } else {
    const n = pool.length;
    tpdSection = (
      <div className="mb-4 space-y-2">
        <p className="text-sm text-gray-600">
          <b>{n}</b> TPD terpilih
          {n > 0 && n <= 3 ? `: ${pool.map((t) => t.name).join(', ')}` : ''}
          {retryIds ? ' (hanya yang gagal sebelumnya)' : ''}.
        </p>
        {overwriting.length > 0 && (
          <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800" data-testid="assign-overwrite-note">
            <b>{overwriting.length} TPD sudah tertugas di survei ini</b> — kuota
            {autoNumbers ? ' dan nomor kuesioner' : ''}-nya akan diganti: {namesPreview(overwriting)}.
          </div>
        )}
        {skippedInactive.length > 0 && (
          <div className="rounded-md border border-gray-200 bg-gray-50 px-3 py-2 text-xs text-gray-700" data-testid="assign-skipped-note">
            <b>{skippedInactive.length} akun nonaktif tidak ikut ditugaskan</b>: {namesPreview(skippedInactive)}.
            Aktifkan akunnya dulu bila ingin menugaskannya.
          </div>
        )}
      </div>
    );
  }

  // ── Bagian: kuota & nomor ──────────────────────────────────────────────────
  const quotaSection = (
    <div>
      <label htmlFor="assign-quota" className="block text-sm font-medium text-gray-700 mb-1">
        {isRequota ? 'Kuota baru per TPD' : 'Kuota per TPD'}
      </label>
      <input
        id="assign-quota"
        ref={quotaRef}
        type="number"
        min={1}
        step={1}
        inputMode="numeric"
        value={quota}
        disabled={busy}
        onChange={(e) => setQuota(e.target.value)}
        placeholder="mis. 30"
        aria-describedby="assign-quota-help"
        className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
      />
      <p id="assign-quota-help" className="mt-1 text-xs text-gray-500">
        Batas jumlah kuesioner yang bisa dikirim tiap TPD di survei ini. Bisa diubah per TPD nanti.
      </p>
      <p className="mt-1 text-xs text-gray-700 tabular-nums" data-testid="assign-total">
        {k} TPD × {quotaValid ? q : 0} = <b>{quotaValid ? k * q : 0}</b> kuesioner
      </p>

      {isRequota ? (
        <p className="mt-3 text-xs text-gray-500">Nomor kuesioner yang sudah ditugaskan tidak berubah.</p>
      ) : (
        <div className="mt-4">
          <label className="flex items-start gap-2 mb-2 cursor-pointer">
            <input
              type="checkbox"
              checked={autoNumbers}
              disabled={busy}
              onChange={(e) => setAutoNumbers(e.target.checked)}
              className="mt-0.5 w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400"
            />
            <span className="text-sm text-gray-700">
              Bagikan <b>nomor kuesioner</b> otomatis
              <span className="block text-xs text-gray-500">Tiap TPD menerima blok nomor berurutan sesuai kuota, urut nama.</span>
            </span>
          </label>

          {autoNumbers && (
            <div className="pl-6">
              {usedTpdCount > 0 && usedMax > 0 && (
                <p className="text-xs text-gray-600 mb-2">
                  Nomor {padTo(usedMin)}–{padTo(usedMax)} sudah dipakai {usedTpdCount} TPD. Mulai dari {padTo(usedMax + 1)}.
                </p>
              )}
              <label htmlFor="assign-start" className="block text-sm font-medium text-gray-700 mb-1">Nomor awal</label>
              <input
                id="assign-start"
                type="number"
                min={0}
                inputMode="numeric"
                value={startNumber}
                disabled={busy}
                onChange={(e) => { setStartNumber(e.target.value); setStartTouched(true); }}
                className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
              />
              {blocks && !blocks.error ? (
                <div className="text-xs text-gray-500 mt-2">
                  <p>
                    {k} TPD × {q} = <b>{k * q}</b> nomor: <b>{blocks.first}</b>–<b>{blocks.last}</b>.
                  </p>
                  <ul className="mt-1 space-y-0.5">
                    {targets.slice(0, 5).map((t) => {
                      const b = blocks.byId[t.id];
                      return (
                        <li key={t.id} className="truncate">
                          {t.name} — {b[0]}–{b[b.length - 1]}
                        </li>
                      );
                    })}
                    {k > 5 && <li>dan {k - 5} TPD lainnya, berurutan.</li>}
                  </ul>
                </div>
              ) : (
                <p className="text-xs text-gray-500 mt-2">Isi kuota & nomor awal untuk melihat pembagian.</p>
              )}
              {clashes.length > 0 && (
                <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700" role="alert">
                  {clashes.length} nomor sudah dipakai TPD lain ({clashes.slice(0, 5).join(', ')}{clashes.length > 5 ? '…' : ''}).
                  <button
                    type="button"
                    onClick={() => { setStartNumber(String(usedMax + 1)); setStartTouched(true); }}
                    className="ml-1 font-medium underline hover:text-red-800"
                  >
                    Mulai dari {padTo(usedMax + 1)}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );

  // ── Hasil (ada yang gagal) ─────────────────────────────────────────────────
  const outcomeSection = outcome && (
    <div role="alert" className="space-y-3">
      <p className="text-sm text-gray-800">
        <b>{outcome.okCount} TPD {verbDone}.</b>{' '}
        <span className="text-red-700 font-medium">{outcome.failed.length} gagal:</span>
      </p>
      <ul className="max-h-[50vh] overflow-y-auto divide-y divide-gray-100 border border-red-200 rounded-lg">
        {outcome.failed.map((f) => (
          <li key={f.tpd.id} className="px-3 py-2 text-sm">
            <span className="font-medium text-gray-800">{f.tpd.name}</span>
            <span className="text-gray-600"> — {f.message}</span>
          </li>
        ))}
      </ul>
      <p className="text-xs text-gray-500">
        {isPick
          ? 'TPD yang gagal tetap tercentang bila Anda mencoba lagi. Periksa kuota atau nomor awal lebih dulu.'
          : 'Coba lagi hanya memproses TPD yang gagal.'}
      </p>
    </div>
  );

  const title = isRequota ? `Ubah kuota ${k} TPD` : 'Tugaskan TPD ke survei';
  let submitLabel = isRequota ? `Simpan kuota ${k} TPD` : `Tugaskan ${k} TPD`;
  if (busy) submitLabel = `${isRequota ? 'Menyimpan' : 'Menugaskan'} ${progress.done} dari ${progress.total}…`;

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="presentation">
      <button type="button" aria-label="Tutup" tabIndex={-1} onClick={handleClose} className="absolute inset-0 bg-black/50 cursor-default" />
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-tpd-title"
        tabIndex={-1}
        className={`relative bg-white rounded-xl shadow-xl w-full ${isPick && !outcome ? 'max-w-3xl' : 'max-w-md'} max-h-[90vh] flex flex-col focus:outline-none`}
      >
        <div className="px-6 pt-6 shrink-0">
          <h3 id="assign-tpd-title" className="text-lg font-bold text-gray-900">{title}</h3>
          {survey ? (
            <p className="text-sm text-gray-600 mt-0.5 mb-3 flex items-center gap-2 flex-wrap">
              <span className="font-medium text-gray-800">{survey.title}</span>
              <SurveyStatusBadge status={survey.status} />
            </p>
          ) : (
            <p className="text-sm text-gray-500 mt-0.5 mb-3">Pilih survei tujuan dan kuota untuk tiap TPD terpilih.</p>
          )}
        </div>

        <div className="px-6 pb-4 overflow-y-auto flex-1 min-h-0">
          {survey && !outcome && <SurveyStatusNotice status={survey.status} className="mb-4" />}
          {/* Mode pick: kuota lebih dulu di DOM DAN di layar (kiri/atas) agar
              urutan Tab sama dengan urutan tampak; tanpa order-* CSS. */}
          {outcome ? outcomeSection : isPick ? (
            <div className="grid sm:grid-cols-5 gap-x-6 gap-y-4">
              <div className="sm:col-span-2">{quotaSection}</div>
              <div className="sm:col-span-3">{tpdSection}</div>
            </div>
          ) : (
            <>
              {surveySection}
              {tpdSection}
              {quotaSection}
            </>
          )}
        </div>

        <div className="px-6 py-4 border-t border-gray-100 flex items-center justify-end gap-3 shrink-0 flex-wrap">
          {outcome ? (
            <>
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-300"
              >
                Selesai
              </button>
              <button
                ref={retryRef}
                type="button"
                onClick={retryFailed}
                className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-400"
              >
                Coba lagi yang gagal
              </button>
            </>
          ) : (
            <>
              {hint && <p className="mr-auto text-xs text-gray-500" aria-live="polite">{hint}</p>}
              <button
                type="button"
                onClick={handleClose}
                disabled={busy}
                className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-gray-300"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleSubmit}
                disabled={!canSubmit}
                aria-busy={busy}
                className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:bg-gray-400 focus:outline-none focus:ring-2 focus:ring-primary-400"
              >
                {submitLabel}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
