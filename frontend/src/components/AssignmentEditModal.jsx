import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import api from '../services/api';
import useModalA11y from '../hooks/useModalA11y';
import {
  collectAssignedNumbers,
  findClashes,
  formatNumberRanges,
  leadingZeroWidth,
  maxNumericSuffix,
  parseNumberList,
  sameNumberSet,
} from '../utils/questionnaireNumbers';

// Ringkasan pratinjau dibatasi agar daftar panjang tidak memenuhi modal.
const PREVIEW_MAX = 160;

/**
 * Modal "Ubah penugasan" satu TPD di satu survei: kuota + nomor kuesioner,
 * keduanya TERISI dari data yang ada. Nomor hanya dikirim ke server bila
 * benar-benar diubah — mengubah kuota saja tidak pernah menghapus nomor.
 *
 * Nomor yang sudah tersimpan dibaca apa adanya (tak pernah dipecah sebagai
 * rentang); hanya teks yang baru diketik yang dibaca sebagai rentang dan,
 * bila angka murni, diberi nol mengikuti lebar nomor di survei ("1-30" →
 * 001…030). Bentrok dibanding sebagai angka ("1" = "001").
 *
 * @param {{
 *   tpd: object,
 *   survey: { id: string, title: string },
 *   onClose: () => void,
 *   onSaved: () => void,
 *   onUnassign?: () => void,
 * }} props
 */
export default function AssignmentEditModal({ tpd, survey, onClose, onSaved, onUnassign }) {
  const entry = useMemo(
    () => (Array.isArray(tpd?.quotas) ? tpd.quotas.find((q) => q.survey_id === survey.id) : null) || null,
    [tpd, survey.id]
  );
  // "Terisi" = hitungan gerbang kuota (bukan PENDING, tidak dikecualikan);
  // server lama tanpa `filled` → response_count.
  const filled = Number(entry?.filled ?? entry?.response_count) || 0;
  // assigned_numbers dari GET /surveyors (array | null). undefined = server
  // lama yang belum mengirimnya → ambil dari /assigned-numbers.
  const listKnown = entry && entry.assigned_numbers !== undefined;
  const initialNumbers = listKnown ? (entry.assigned_numbers || []).map((n) => String(n).trim()) : null;

  const [quota, setQuota] = useState(entry?.quota != null ? String(entry.quota) : '');
  const [baseline, setBaseline] = useState(initialNumbers);
  const [numbersText, setNumbersText] = useState(initialNumbers ? formatNumberRanges(initialNumbers) : '');
  const [touched, setTouched] = useState(false);
  const [assignments, setAssignments] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const dialogRef = useRef(null);
  const savingRef = useRef(false);
  savingRef.current = saving;
  // Penutup stabil: onClose induk bisa fungsi baru tiap render — efek
  // useModalA11y tak boleh berjalan ulang (fokus melompat, pemicu terlupa).
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const handleClose = useCallback(() => { if (!savingRef.current) closeRef.current?.(); }, []);
  useModalA11y(true, handleClose, dialogRef);

  useEffect(() => {
    let cancelled = false;
    api.get(`/surveyors/assigned-numbers/${survey.id}`)
      .then((res) => {
        if (cancelled) return;
        const list = res.data?.assignments || [];
        setAssignments(list);
        if (!listKnown) {
          const mine = list.find((a) => String(a.surveyor_id) === String(tpd.id));
          const nums = (mine?.assigned_numbers || []).map((n) => String(n).trim());
          setBaseline(nums);
          setNumbersText((cur) => (cur === '' ? formatNumberRanges(nums) : cur));
        }
      })
      .catch(() => {
        if (!cancelled && !listKnown) setBaseline((b) => b ?? []);
      });
    return () => { cancelled = true; };
  }, [survey.id, tpd.id, listKnown]);

  const othersUsed = useMemo(
    () => collectAssignedNumbers(assignments, { excludeIds: [tpd.id] }),
    [assignments, tpd.id]
  );
  // Lebar nol di depan untuk nomor yang diketik: hanya bila survei sudah memakai
  // nomor bernol di depan (nomor TPD lain + nomor TPD ini).
  const padWidth = useMemo(
    () => leadingZeroWidth([...othersUsed, ...(baseline || [])]),
    [othersUsed, baseline]
  );
  const parsed = useMemo(
    () => parseNumberList(numbersText, { keep: baseline || [], width: padWidth }),
    [numbersText, baseline, padWidth]
  );
  const clashes = parsed.error ? [] : findClashes(parsed.numbers, othersUsed);
  const nextStart = maxNumericSuffix(othersUsed) + 1;
  const preview = useMemo(() => {
    if (parsed.error || parsed.numbers.length === 0) return '';
    const text = formatNumberRanges(parsed.numbers);
    return text.length > PREVIEW_MAX ? `${text.slice(0, PREVIEW_MAX)}…` : text;
  }, [parsed]);

  const q = quota === '' ? NaN : Number(quota);
  const quotaValid = Number.isInteger(q) && q >= 1;
  const numbersChanged = touched && baseline !== null && !parsed.error
    && !sameNumberSet(parsed.numbers, baseline);
  const quotaChanged = !entry || q !== Number(entry.quota);
  const loadingNumbers = baseline === null;
  const canSave = !saving && quotaValid && !parsed.error && clashes.length === 0 && !loadingNumbers;

  function fillNextRange() {
    if (!quotaValid) return;
    const pad = (n) => String(n).padStart(padWidth, '0');
    setNumbersText(`${pad(nextStart)}–${pad(nextStart + q - 1)}`);
    setTouched(true);
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!canSave) return;
    if (!quotaChanged && !numbersChanged) { onClose(); return; }
    setSaving(true);
    setError(null);
    try {
      await api.post(`/surveyors/${tpd.id}/quota`, {
        survey_id: survey.id,
        quota: q,
        ...(numbersChanged ? { assigned_numbers: parsed.numbers.length ? parsed.numbers : null } : {}),
      });
      onSaved();
    } catch (err) {
      setError(err.response?.data?.error || err.response?.data?.message || err.message || 'Gagal menyimpan penugasan.');
      setSaving(false);
    }
  }

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="presentation">
      <button type="button" aria-label="Tutup" tabIndex={-1} onClick={handleClose} className="absolute inset-0 bg-black/50 cursor-default" />
      <form
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="assignment-edit-title"
        tabIndex={-1}
        onSubmit={handleSubmit}
        noValidate
        className="relative bg-white rounded-xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6 focus:outline-none"
      >
        <h3 id="assignment-edit-title" className="text-lg font-bold text-gray-900">
          Penugasan {tpd.name} — {survey.title}
        </h3>
        <p className="text-sm text-gray-500 mt-0.5 mb-4">{tpd.email}</p>

        {error && (
          <div className="mb-4 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">
            {error}
          </div>
        )}

        <label htmlFor="assignment-quota" className="block text-sm font-medium text-gray-700 mb-1">Kuota</label>
        <input
          id="assignment-quota"
          type="number"
          min={1}
          step={1}
          inputMode="numeric"
          value={quota}
          onChange={(e) => setQuota(e.target.value)}
          aria-describedby="assignment-quota-help"
          aria-invalid={quota !== '' && !quotaValid}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
        />
        <p id="assignment-quota-help" className="mt-1 text-xs text-gray-500">
          Sudah terisi {filled}. Jika kuota di bawah {filled}, TPD tidak bisa memulai wawancara baru.
        </p>
        {quotaValid && q < filled && (
          <p className="mt-1 text-xs text-amber-700">Kuota {q} di bawah jumlah terisi ({filled}).</p>
        )}
        {quota !== '' && !quotaValid && (
          <p className="mt-1 text-xs text-red-600">Kuota harus bilangan bulat ≥ 1.</p>
        )}

        <label htmlFor="assignment-numbers" className="block text-sm font-medium text-gray-700 mt-4 mb-1">
          Nomor kuesioner <span className="font-normal text-gray-500 text-xs">(opsional)</span>
        </label>
        <textarea
          id="assignment-numbers"
          rows={3}
          value={numbersText}
          disabled={loadingNumbers}
          onChange={(e) => { setNumbersText(e.target.value); setTouched(true); }}
          placeholder={loadingNumbers ? 'Memuat nomor…' : 'mis. 001–030 atau 001, 002, 005'}
          aria-describedby="assignment-numbers-help"
          aria-invalid={!!parsed.error || clashes.length > 0}
          className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm font-mono focus:outline-none focus:ring-2 focus:ring-primary-400"
        />
        <p id="assignment-numbers-help" className="mt-1 text-xs text-gray-500">
          Pisahkan dengan koma atau baris baru; rentang boleh ditulis 001–030. Kosongkan bila TPD tidak perlu nomor tertentu.
        </p>
        {!parsed.error && parsed.numbers.length > 0 && (
          <p className="mt-1 text-xs text-gray-700" data-testid="assignment-numbers-preview">
            {parsed.numbers.length} nomor: <span className="font-mono">{preview}</span>
            {parsed.padded > 0 && (
              <span className="block text-gray-500">
                Nomor angka ditulis {padWidth} digit, mengikuti nomor lain di survei ini.
              </span>
            )}
          </p>
        )}
        {!parsed.error && quotaValid && parsed.numbers.length > 0 && parsed.numbers.length < q && (
          <p className="mt-1 text-xs text-amber-700">
            Kuota {q}, tetapi hanya {parsed.numbers.length} nomor — TPD hanya bisa mengisi nomor yang terdaftar.
          </p>
        )}
        {parsed.error && <p className="mt-1 text-xs text-red-600" role="alert">{parsed.error}</p>}
        {clashes.length > 0 && (
          <p className="mt-1 text-xs text-red-600" role="alert">
            {clashes.length} nomor sudah dipakai TPD lain: {clashes.slice(0, 10).join(', ')}{clashes.length > 10 ? '…' : ''}
          </p>
        )}
        {!loadingNumbers && numbersText.trim() === '' && quotaValid && (
          <button
            type="button"
            onClick={fillNextRange}
            className="mt-2 px-3 py-1.5 text-xs font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-md focus:outline-none focus:ring-2 focus:ring-primary-300"
          >
            Isi {String(nextStart).padStart(padWidth, '0')}–{String(nextStart + q - 1).padStart(padWidth, '0')}
          </button>
        )}

        <div className="mt-6 flex items-center gap-3 flex-wrap">
          {onUnassign && (
            <button
              type="button"
              onClick={onUnassign}
              disabled={saving}
              className="mr-auto text-sm text-gray-600 underline hover:text-gray-800 disabled:opacity-50"
            >
              Lepas dari survei
            </button>
          )}
          <button
            type="button"
            onClick={handleClose}
            disabled={saving}
            className={`${onUnassign ? '' : 'ml-auto '}px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-gray-300`}
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={!canSave}
            className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:bg-gray-400 focus:outline-none focus:ring-2 focus:ring-primary-400"
          >
            {saving ? 'Menyimpan…' : 'Simpan'}
          </button>
        </div>
      </form>
    </div>
  );
}
