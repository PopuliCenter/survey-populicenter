import React, { useEffect, useState, useCallback, useMemo, useRef } from 'react';
import Icon from '../components/Icon';
import Layout from '../components/Layout';
import { StatusBadge, QuotaPanel } from '../components/SurveyorBadges';
import { SurveyStatusBadge } from '../components/SurveyBadges';
import ViewToggle, { useViewMode } from '../components/ViewToggle';
import SurveyorCard from '../components/SurveyorCard';
import BulkUploadModal from '../components/BulkUploadModal';
import BulkAssignModal from '../components/BulkAssignModal';
import ConfirmDialog from '../components/ConfirmDialog';
import TypedDeleteConfirm from '../components/TypedDeleteConfirm';
import IconButton from '../components/IconButton';
import PasswordInput from '../components/PasswordInput';
import BulkActionBar from '../components/BulkActionBar';
import AssignTpdModal from '../components/AssignTpdModal';
import AssignmentEditModal from '../components/AssignmentEditModal';
import SurveyStatusNotice from '../components/SurveyStatusNotice';
import { describeAssignResult } from '../components/BulkAssignModal';
import { useToast } from '../components/Toast';
import useModalA11y from '../hooks/useModalA11y';
import api from '../services/api';
import { filenameFromDisposition, saveBlob, slugify } from '../utils/spreadsheet';
import {
  collectAssignedNumbers,
  detectPadWidth,
  findClashes,
  findDuplicates,
  formatNumberRanges,
  leadingZeroWidth,
  numberKey,
  padNewNumbers,
  sameNumberSet,
} from '../utils/questionnaireNumbers';

// "Terisi" per survei = hitungan gerbang kuota (status ≠ PENDING, tidak
// dikecualikan) — sama dengan kolom "terisi" file ekspor. Server lama tanpa
// `filled` → response_count.
const filledOf = (entry) => Number(entry?.filled ?? entry?.response_count) || 0;

// Ringkas label perangkat terikat (dari User-Agent) jadi teks pendek + deteksi
// KOMPUTER/WEB vs HP. Insiden lapangan: akun terikat ke browser web (karena web
// mengisi survei duluan) tapi badge dulu selalu bertulis "HP" → admin mengira
// kunci "tak berfungsi" padahal terkunci ke perangkat yang salah.
function describeBoundDevice(label) {
  const s = String(label || '');
  if (/Android/i.test(s)) {
    const m = s.match(/Android[^;]*;?\s*([^;)]+)?/i);
    const model = (m && m[1] ? m[1].trim() : '').replace(/build.*$/i, '').trim();
    return { short: model ? `Android · ${model}`.slice(0, 22) : 'Android', isDesktop: false };
  }
  if (/iPhone|iPad|iOS/i.test(s)) return { short: 'iPhone/iPad', isDesktop: false };
  if (/Windows/i.test(s)) return { short: 'Komputer (Windows)', isDesktop: true };
  if (/Macintosh|Mac OS/i.test(s)) return { short: 'Komputer (Mac)', isDesktop: true };
  if (/Linux/i.test(s)) return { short: 'Komputer (Linux)', isDesktop: true };
  if (!s) return { short: 'Perangkat', isDesktop: false };
  return { short: s.slice(0, 20), isDesktop: false };
}

// Tipe/skala survei — selaras dengan halaman Manajemen Survei (nasional/daerah/lainnya).
const SURVEY_TYPE_META = [
  { value: 'nasional', label: 'Nasional', dot: 'bg-primary-500' },
  { value: 'daerah', label: 'Daerah', dot: 'bg-gray-500' },
  { value: 'lainnya', label: 'Lainnya', dot: 'bg-gray-400' },
];

// ─── Password Validation ──────────────────────────────────────────────────────
/**
 * Validates a password against the platform rules:
 * - Minimum 8 characters
 * - At least one uppercase letter
 * - At least one lowercase letter
 * - At least one number
 *
 * @param {string} password
 * @returns {{ valid: boolean, errors: string[] }}
 */
function validatePassword(password) {
  const errors = [];
  if (!password || password.length < 8) {
    errors.push('Minimal 8 karakter');
  }
  if (!/[A-Z]/.test(password)) {
    errors.push('Minimal satu huruf besar');
  }
  if (!/[a-z]/.test(password)) {
    errors.push('Minimal satu huruf kecil');
  }
  if (!/[0-9]/.test(password)) {
    errors.push('Minimal satu angka');
  }
  return { valid: errors.length === 0, errors };
}

// ─── TPD Form Modal ──────────────────────────────────────────────────────
/**
 * Modal form for creating or editing a TPD account.
 *
 * @param {{
 *   mode: 'create' | 'edit',
 *   initial: object | null,
 *   onClose: () => void,
 *   onSaved: () => void,
 *   defaultSurveyId?: string,
 * }} props
 *
 * Mode edit: kuota & nomor kuesioner survei terpilih DIISI dari data yang ada
 * (dulu kosong → menyimpan kuota saja menghapus nomor TPD). Nomor hanya
 * dikirim ke server bila benar-benar diubah.
 */
function TPDFormModal({ mode, initial, onClose, onSaved, surveys, defaultSurveyId = '' }) {
  const isEdit = mode === 'edit';
  // Penugasan TPD ini di survei tertentu (dari GET /surveyors → quotas[]).
  const quotaEntryFor = (sid) => (isEdit && sid && Array.isArray(initial?.quotas)
    ? initial.quotas.find((q) => q.survey_id === sid) || null
    : null);
  const initialEntry = quotaEntryFor(defaultSurveyId);
  // assigned_numbers: array|null bila server mengirimnya; undefined = belum
  // diketahui → diisi dari /assigned-numbers saat dimuat.
  const knownNumbers = (entry) => (entry && entry.assigned_numbers !== undefined
    ? (entry.assigned_numbers || []).map((n) => String(n).trim())
    : null);

  const [name, setName] = useState(initial?.name || '');
  const [email, setEmail] = useState(initial?.email || '');
  const [password, setPassword] = useState('');
  const [surveyId, setSurveyId] = useState(defaultSurveyId || '');
  const [quota, setQuota] = useState(initialEntry?.quota != null ? String(initialEntry.quota) : '');
  // Fitur #1: nomor kuesioner yang ditugaskan ke surveyor
  const [assignedNumbersText, setAssignedNumbersText] = useState(
    () => (knownNumbers(initialEntry) || []).join('\n')
  );
  // Nomor tersimpan sebagai pembanding (null = belum diketahui) + apakah
  // admin menyentuh daftar nomor. Tanpa sentuhan → assigned_numbers tak dikirim.
  const [numbersBaseline, setNumbersBaseline] = useState(() => (initialEntry ? knownNumbers(initialEntry) : []));
  const [numbersTouched, setNumbersTouched] = useState(false);
  const baselineRef = useRef(numbersBaseline);
  baselineRef.current = numbersBaseline;
  // Generator rentang nomor kuesioner (agar tak perlu ketik satu per satu)
  const [rangeFrom, setRangeFrom] = useState('');
  const [rangeTo, setRangeTo] = useState('');
  const [rangePrefix, setRangePrefix] = useState('');
  const [rangePad, setRangePad] = useState('3');
  // Digit generator mengikuti lebar nomor di survei, kecuali sudah diubah admin.
  const rangePadTouchedRef = useRef(false);
  const [rangeError, setRangeError] = useState('');
  // Nomor yang sudah ditugaskan di survei terpilih (lanjut-terakhir & deteksi bentrok)
  const [surveyAssignments, setSurveyAssignments] = useState([]);
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState(null);
  const [fieldErrors, setFieldErrors] = useState({});

  const dialogRef = useRef(null);
  useModalA11y(true, onClose, dialogRef);

  // Muat nomor yang sudah ditugaskan di survei ini saat survei dipilih.
  useEffect(() => {
    if (!surveyId) { setSurveyAssignments([]); return undefined; }
    let cancelled = false;
    api.get(`/surveyors/assigned-numbers/${surveyId}`)
      .then((res) => {
        if (cancelled) return;
        const list = res.data?.assignments || [];
        setSurveyAssignments(list);
        if (!rangePadTouchedRef.current) setRangePad(String(detectPadWidth(collectAssignedNumbers(list), 3)));
        // Server lama tak mengirim assigned_numbers di daftar TPD → isi dari sini.
        if (isEdit && initial?.id && baselineRef.current === null) {
          const mine = list.find((a) => String(a.surveyor_id) === String(initial.id));
          const nums = (mine?.assigned_numbers || []).map((n) => String(n).trim());
          setNumbersBaseline(nums);
          setAssignedNumbersText((txt) => (txt.trim() === '' ? nums.join('\n') : txt));
        }
      })
      .catch(() => {
        if (cancelled) return;
        setSurveyAssignments([]);
        if (baselineRef.current === null) setNumbersBaseline([]);
      });
    return () => { cancelled = true; };
  }, [surveyId, isEdit, initial?.id]);

  // Ganti survei di dropdown → isi kuota & nomor dari penugasan yang ada.
  function handleSurveyChange(sid) {
    const entry = quotaEntryFor(sid);
    setSurveyId(sid);
    setQuota(entry?.quota != null ? String(entry.quota) : '');
    const known = entry ? knownNumbers(entry) : [];
    setNumbersBaseline(known);
    setAssignedNumbersText((known || []).join('\n'));
    setNumbersTouched(false);
  }
  function setNumbersText(text) {
    setAssignedNumbersText(text);
    setNumbersTouched(true);
  }

  // Himpunan nomor yang dipakai TPD LAIN (kecuali TPD yang sedang diedit).
  function otherAssignedSet() {
    const others = new Set();
    for (const a of surveyAssignments) {
      if (String(a.surveyor_id) === String(initial?.id)) continue;
      for (const n of (a.assigned_numbers || [])) others.add(String(n).trim());
    }
    return others;
  }
  // Nomor pada daftar saat ini yang bentrok dengan TPD lain — dibanding
  // sebagai angka ("1" bentrok dengan "001"), sama dengan server.
  function conflictNumbers() {
    const mine = parseAssignedNumbers(assignedNumbersText) || [];
    return findClashes(mine, otherAssignedSet());
  }
  // Lebar nol di depan untuk nomor yang diketik: hanya bila survei ini sudah
  // memakai nomor bernol di depan (nomor semua TPD + nomor TPD ini).
  const numbersWidth = leadingZeroWidth(
    [...collectAssignedNumbers(surveyAssignments), ...(numbersBaseline || [])]
  );
  // Daftar yang akan disimpan: nomor tersimpan apa adanya; nomor angka BARU
  // yang lebih pendek diberi nol ("5" → "005" bila survei memakai 3 digit).
  function typedNumbers() {
    const raw = parseAssignedNumbers(assignedNumbersText) || [];
    const res = padNewNumbers(raw, { keep: numbersBaseline || [], width: numbersWidth });
    const i = res.numbers.findIndex((n, idx) => n !== raw[idx]);
    return { ...res, example: i >= 0 ? { from: raw[i], to: res.numbers[i] } : null };
  }
  // Angka tertinggi (suffix digit) di seluruh penugasan survei ini.
  function maxAssignedNumeric() {
    let mx = 0;
    for (const a of surveyAssignments) {
      for (const n of (a.assigned_numbers || [])) {
        const m = String(n).match(/(\d+)$/);
        if (m) mx = Math.max(mx, parseInt(m[1], 10));
      }
    }
    return mx;
  }
  // Isi rentang mulai dari nomor terakhir + 1 (hindari bentrok antar-TPD).
  function handleContinueFromLast() {
    const mx = maxAssignedNumeric();
    const q = parseInt(quota, 10);
    setRangeFrom(String(mx + 1));
    if (Number.isInteger(q) && q > 0) setRangeTo(String(mx + q));
    // Lebar nol di depan mengikuti nomor yang sudah ada di survei (mis. 001).
    setRangePad(String(detectPadWidth(collectAssignedNumbers(surveyAssignments), 3)));
    setRangeError('');
  }
  // Buang nomor yang bentrok dari daftar.
  function handleRemoveConflicts() {
    const conf = new Set(conflictNumbers());
    const kept = (parseAssignedNumbers(assignedNumbersText) || []).filter((n) => !conf.has(n));
    setNumbersText(kept.join('\n'));
  }

  // Parse assigned numbers dari textarea (satu per baris atau koma-separated)
  function parseAssignedNumbers(text) {
    if (!text.trim()) return null;
    return text
      .split(/[\n,]+/)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
  }

  // Buat daftar nomor dari rentang (Dari–Sampai) + awalan + nol di depan,
  // lalu gabungkan ke daftar yang ada (tanpa duplikat).
  function handleGenerateRange() {
    setRangeError('');
    const a = parseInt(rangeFrom, 10);
    const b = parseInt(rangeTo, 10);
    if (!Number.isInteger(a) || !Number.isInteger(b)) {
      setRangeError('Isi angka "Dari" dan "Sampai".');
      return;
    }
    // Di atas 15 digit angka JS tak tepat lagi (i + 1 bisa sama dengan i).
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || b > 999999999999999) {
      setRangeError('Nomor terlalu besar (maks. 15 digit).');
      return;
    }
    if (a > b) {
      setRangeError('"Dari" harus lebih kecil atau sama dengan "Sampai".');
      return;
    }
    const count = b - a + 1;
    if (count > 2000) {
      setRangeError(`Rentang terlalu besar (${count}). Maksimal 2000 nomor sekali buat.`);
      return;
    }
    const pad = parseInt(rangePad, 10);
    const prefix = rangePrefix.trim();
    const generated = [];
    for (let i = a; i <= b; i++) {
      const num = Number.isInteger(pad) && pad > 0 ? String(i).padStart(pad, '0') : String(i);
      generated.push(`${prefix}${num}`);
    }
    const existing = parseAssignedNumbers(assignedNumbersText) || [];
    const seen = new Set(existing.map(numberKey));
    const merged = [...existing];
    for (const n of generated) {
      const key = numberKey(n);
      if (!seen.has(key)) { seen.add(key); merged.push(n); }
    }
    setNumbersText(merged.join('\n'));
  }

  function validate() {
    const errors = {};
    if (!name.trim()) errors.name = 'Nama wajib diisi';
    if (!email.trim()) {
      errors.email = 'Email wajib diisi';
    } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      errors.email = 'Format email tidak valid';
    }

    if (!isEdit) {
      if (!password) {
        errors.password = 'Password wajib diisi';
      } else {
        const { valid, errors: pwErrors } = validatePassword(password);
        if (!valid) errors.password = pwErrors.join(', ');
      }
    } else if (password) {
      const { valid, errors: pwErrors } = validatePassword(password);
      if (!valid) errors.password = pwErrors.join(', ');
    }

    if (surveyId) {
      const q = Number(quota);
      if (!quota || !Number.isInteger(q) || q <= 0) {
        errors.quota = 'Kuota harus berupa bilangan bulat positif lebih dari 0';
      }
      // Validasi nomor kuesioner jika diisi
      if (assignedNumbersText.trim()) {
        const nums = parseAssignedNumbers(assignedNumbersText);
        if (nums) {
          // "001" dan "1" dihitung nomor yang sama.
          const dup = findDuplicates(nums);
          if (dup.length > 0) {
            errors.assignedNumbers = `Nomor kuesioner tidak boleh duplikat: ${dup.slice(0, 10).join(', ')}${dup.length > 10 ? '…' : ''}`;
          }
        }
        if (!errors.assignedNumbers) {
          const conf = conflictNumbers();
          if (conf.length > 0) {
            errors.assignedNumbers = `Ada ${conf.length} nomor bentrok dengan TPD lain: ${conf.slice(0, 10).join(', ')}${conf.length > 10 ? '…' : ''}`;
          }
        }
      }
    }

    return errors;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    setFormError(null);

    const errors = validate();
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }
    setFieldErrors({});

    const payload = { name: name.trim(), email: email.trim() };
    if (!isEdit || password) payload.password = password;
    if (!isEdit && surveyId) {
      payload.survey_id = surveyId;
      payload.quota = Number(quota);
    }

    setSubmitting(true);
    try {
      let surveyorId;
      if (isEdit) {
        await api.put(`/surveyors/${initial.id}`, payload);
        surveyorId = initial.id;
        if (surveyId && quota) {
          const entry = quotaEntryFor(surveyId);
          const nums = typedNumbers().numbers;
          // Kirim nomor HANYA bila diubah: menyimpan kuota saja tidak boleh
          // menghapus nomor kuesioner yang sudah ditugaskan.
          const numbersChanged = numbersTouched && !sameNumberSet(nums, numbersBaseline || []);
          const quotaChanged = !entry || Number(quota) !== Number(entry.quota);
          if (quotaChanged || numbersChanged) {
            await api.post(`/surveyors/${initial.id}/quota`, {
              survey_id: surveyId,
              quota: Number(quota),
              ...(numbersChanged ? { assigned_numbers: nums.length ? nums : null } : {}),
            });
          }
        }
      } else {
        const res = await api.post('/surveyors', payload);
        surveyorId = res.data.id;
        // Jika ada nomor kuesioner yang ditugaskan, update quota record
        if (surveyId && assignedNumbersText.trim()) {
          const assignedNums = typedNumbers().numbers;
          await api.post(`/surveyors/${surveyorId}/quota`, {
            survey_id: surveyId,
            quota: Number(quota),
            assigned_numbers: assignedNums,
          });
        }
      }
      onSaved();
    } catch (err) {
      setFormError(
        err.response?.data?.error ||
          err.response?.data?.message ||
          err.message ||
          'Terjadi kesalahan. Silakan coba lagi.'
      );
    } finally {
      setSubmitting(false);
    }
  }

  // Ringkasan daftar nomor (jumlah + contoh nomor yang diberi nol).
  const typed = assignedNumbersText.trim() ? typedNumbers() : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 overflow-y-auto py-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tpd-modal-title"
      onClick={onClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-xl shadow-xl w-full max-w-md mx-4 p-6 focus:outline-none"
      >
        <h2
          id="tpd-modal-title"
          className="text-lg font-semibold text-gray-800 mb-5"
        >
          {isEdit ? 'Edit akun TPD' : 'Buat akun TPD'}
        </h2>

        {formError && (
          <div
            className="mb-4 bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm"
            role="alert"
          >
            {formError}
          </div>
        )}

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          {/* Name */}
          <div>
            <label htmlFor="tpd-name" className="block text-sm font-medium text-gray-700 mb-1">
              Nama <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <input
              id="tpd-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 ${fieldErrors.name ? 'border-red-400' : 'border-gray-300'}`}
              autoComplete="name"
              aria-invalid={!!fieldErrors.name}
            />
            {fieldErrors.name && <p className="mt-1 text-xs text-red-600">{fieldErrors.name}</p>}
          </div>

          {/* Email */}
          <div>
            <label htmlFor="tpd-email" className="block text-sm font-medium text-gray-700 mb-1">
              Email <span aria-hidden="true" className="text-red-500">*</span>
            </label>
            <input
              id="tpd-email"
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 ${fieldErrors.email ? 'border-red-400' : 'border-gray-300'}`}
              autoComplete="email"
              aria-invalid={!!fieldErrors.email}
            />
            {fieldErrors.email && <p className="mt-1 text-xs text-red-600">{fieldErrors.email}</p>}
          </div>

          {/* Password */}
          <div>
            <label htmlFor="tpd-password" className="block text-sm font-medium text-gray-700 mb-1">
              Password{' '}
              {!isEdit && <span aria-hidden="true" className="text-red-500">*</span>}
              {isEdit && <span className="text-gray-500 font-normal text-xs ml-1">(kosongkan jika tidak ingin mengubah)</span>}
            </label>
            <PasswordInput
              id="tpd-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 ${fieldErrors.password ? 'border-red-400' : 'border-gray-300'}`}
              autoComplete="new-password"
              aria-invalid={!!fieldErrors.password}
            />
            <p className="mt-1 text-xs text-gray-500">Min. 8 karakter, huruf besar, huruf kecil, dan angka</p>
            {fieldErrors.password && <p className="mt-1 text-xs text-red-600">{fieldErrors.password}</p>}
          </div>

          {/* Survey selector */}
          <div>
            <label htmlFor="tpd-survey" className="block text-sm font-medium text-gray-700 mb-1">
              Tugaskan ke Survei{' '}
              <span className="text-gray-500 font-normal text-xs ml-1">(opsional)</span>
            </label>
            <select
              id="tpd-survey"
              value={surveyId}
              onChange={(e) => handleSurveyChange(e.target.value)}
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 bg-white"
            >
              <option value="">— Pilih survei —</option>
              {(surveys || []).map((s) => (
                <option key={s.id} value={s.id}>
                  {s.title}{quotaEntryFor(s.id) ? ' — sudah ditugaskan' : ''}
                </option>
              ))}
            </select>
            {isEdit ? (
              <p className="mt-1 text-xs text-gray-500">Kuota & nomor kuesioner terisi dari penugasan yang ada; nomor hanya berubah bila Anda mengubahnya.</p>
            ) : surveyId ? (
              <p className="mt-1 text-xs text-gray-500">Akun baru langsung ditugaskan ke survei ini. Pilih “— Pilih survei —” bila belum ingin menugaskan.</p>
            ) : null}
          </div>

          {surveyId && (
            <>
              {/* Kuota */}
              <div>
                <label htmlFor="tpd-quota" className="block text-sm font-medium text-gray-700 mb-1">
                  Kuota <span aria-hidden="true" className="text-red-500">*</span>
                </label>
                <input
                  id="tpd-quota"
                  type="number"
                  min="1"
                  step="1"
                  value={quota}
                  onChange={(e) => setQuota(e.target.value)}
                  placeholder="Contoh: 10"
                  className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 ${fieldErrors.quota ? 'border-red-400' : 'border-gray-300'}`}
                  aria-invalid={!!fieldErrors.quota}
                />
                <p className="mt-1 text-xs text-gray-500">Jumlah maksimum kuesioner yang boleh diisi TPD untuk survei ini</p>
                {fieldErrors.quota && <p className="mt-1 text-xs text-red-600">{fieldErrors.quota}</p>}
              </div>

              {/* Nomor kuesioner yang ditugaskan (Fitur #1) */}
              <div>
                <label htmlFor="tpd-assigned-numbers" className="block text-sm font-medium text-gray-700 mb-1">
                  Nomor Kuesioner yang Ditugaskan{' '}
                  <span className="text-gray-500 font-normal text-xs ml-1">(opsional)</span>
                </label>

                {/* Generator rentang — isi cepat tanpa ketik satu per satu */}
                <div className="mb-2 rounded-lg border border-gray-200 bg-gray-50 p-3">
                  <p className="text-xs font-semibold text-gray-600 mb-2">Buat cepat dari rentang</p>
                  <div className="flex flex-wrap items-end gap-2">
                    <div>
                      <label htmlFor="range-from" className="block text-2xs text-gray-500 mb-0.5">Dari</label>
                      <input id="range-from" type="number" inputMode="numeric" value={rangeFrom}
                        onChange={(e) => setRangeFrom(e.target.value)} placeholder="1"
                        className="w-20 border border-gray-300 rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400" />
                    </div>
                    <div>
                      <label htmlFor="range-to" className="block text-2xs text-gray-500 mb-0.5">Sampai</label>
                      <input id="range-to" type="number" inputMode="numeric" value={rangeTo}
                        onChange={(e) => setRangeTo(e.target.value)} placeholder="50"
                        className="w-20 border border-gray-300 rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400" />
                    </div>
                    <div>
                      <label htmlFor="range-prefix" className="block text-2xs text-gray-500 mb-0.5">Awalan</label>
                      <input id="range-prefix" type="text" value={rangePrefix}
                        onChange={(e) => setRangePrefix(e.target.value)} placeholder="mis. SBY-"
                        className="w-24 border border-gray-300 rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400" />
                    </div>
                    <div>
                      <label htmlFor="range-pad" className="block text-2xs text-gray-500 mb-0.5" title="Jumlah digit dengan nol di depan; 0/kosong = tanpa nol">Digit</label>
                      <input id="range-pad" type="number" inputMode="numeric" min={0} value={rangePad}
                        onChange={(e) => { rangePadTouchedRef.current = true; setRangePad(e.target.value); }} placeholder="3"
                        className="w-16 border border-gray-300 rounded-md px-2 py-1.5 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400" />
                    </div>
                    <button type="button" onClick={handleGenerateRange}
                      className="px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-md focus:outline-none focus:ring-2 focus:ring-primary-300">
                      Buat daftar nomor
                    </button>
                    {maxAssignedNumeric() > 0 && (
                      <button type="button" onClick={handleContinueFromLast}
                        title="Isi rentang mulai dari nomor tertinggi + 1 agar tak bentrok dengan TPD lain"
                        className="px-2.5 py-1.5 text-xs font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-md focus:outline-none focus:ring-2 focus:ring-primary-300">
                        Lanjut dari terakhir ({maxAssignedNumeric() + 1})
                      </button>
                    )}
                    {assignedNumbersText.trim() && (
                      <button type="button" onClick={() => setNumbersText('')}
                        className="px-2 py-1.5 text-xs text-gray-500 hover:text-gray-700 focus:outline-none focus:underline">
                        Kosongkan
                      </button>
                    )}
                  </div>
                  {rangeError && <p className="mt-1.5 text-xs text-red-600">{rangeError}</p>}
                  {surveyId && surveyAssignments.length > 0 && (
                    <p className="mt-1.5 text-2xs text-gray-500">
                      Sudah dipakai {surveyAssignments.reduce((s, a) => s + (a.assigned_numbers?.length || 0), 0)} nomor di survei ini · tertinggi <b>{maxAssignedNumeric()}</b>.
                    </p>
                  )}
                  <p className="mt-1.5 text-2xs text-gray-500">Contoh: Dari <b>1</b>, Sampai <b>50</b>, Digit <b>3</b> → 001…050. Awalan opsional (mis. "SBY-001"). Hasil bisa diedit manual di bawah.</p>
                </div>

                <textarea
                  id="tpd-assigned-numbers"
                  value={assignedNumbersText}
                  onChange={(e) => setNumbersText(e.target.value)}
                  rows={4}
                  placeholder={'Masukkan nomor kuesioner, satu per baris atau pisahkan dengan koma:\n001\n002\n003\natau: 001, 002, 003'}
                  className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 font-mono resize-none ${fieldErrors.assignedNumbers ? 'border-red-400' : 'border-gray-300'}`}
                  aria-invalid={!!fieldErrors.assignedNumbers}
                />
                <p className="mt-1 text-xs text-gray-500">
                  TPD akan melihat daftar nomor ini sebagai tugas yang harus diisi.
                  Kosongkan jika tidak ingin menentukan nomor spesifik.
                </p>
                {typed && (
                  <p className="mt-1 text-xs text-primary-600" data-testid="tpd-numbers-summary">
                    {typed.numbers.length} nomor kuesioner akan ditugaskan
                    {typed.example && (
                      <span className="block text-gray-500">
                        {typed.padded} nomor angka disimpan {numbersWidth} digit mengikuti survei ini
                        (mis. {typed.example.from} → {typed.example.to}).
                      </span>
                    )}
                  </p>
                )}
                {conflictNumbers().length > 0 && (
                  <div className="mt-1.5 rounded-md border border-red-200 bg-red-50 px-3 py-2">
                    <p className="text-xs text-red-700 flex items-start gap-1.5">
                      <Icon name="alert" className="w-3.5 h-3.5 shrink-0 mt-px" />
                      <span>{conflictNumbers().length} nomor bentrok dengan TPD lain: {conflictNumbers().slice(0, 15).join(', ')}{conflictNumbers().length > 15 ? '…' : ''}</span>
                    </p>
                    <button type="button" onClick={handleRemoveConflicts}
                      className="mt-1 text-xs font-medium text-red-700 underline hover:text-red-800 focus:outline-none">
                      Buang yang bentrok
                    </button>
                  </div>
                )}
                {fieldErrors.assignedNumbers && <p className="mt-1 text-xs text-red-600">{fieldErrors.assignedNumbers}</p>}
              </div>
            </>
          )}

          {/* Actions */}
          <div className="flex justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300"
            >
              Batal
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 disabled:bg-gray-400 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400"
            >
              {submitting ? 'Menyimpan…' : isEdit ? 'Simpan perubahan' : 'Buat akun'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ─── Tombol & potongan UI halaman ───────────────────────────────────────────
// Satu tombol utama (primary) per layar; sisanya outline.
const BTN_PRIMARY = 'inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400';
const BTN_SECONDARY = 'inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-300';
const BTN_BULK = 'px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-primary-300';
const MONTHS = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

/** Keadaan kosong di kartu tabel: judul, penjelasan, lalu aksi (opsional). */
function EmptyState({ title, body, children }) {
  return (
    <div className="flex flex-col items-center justify-center text-center gap-2 px-6 py-12">
      <p className="text-sm font-semibold text-gray-800">{title}</p>
      {body && <p className="text-sm text-gray-500 max-w-md">{body}</p>}
      {children && <div className="mt-2 flex items-center justify-center gap-2 flex-wrap">{children}</div>}
    </div>
  );
}

/**
 * Menu "Akun TPD" (outline) di tampilan per survei: aksi akun (buat/upload)
 * bukan aksi utama layar itu — tombol utamanya "+ Tugaskan TPD".
 * Di HP tombolnya di kiri baris yang terlipat → menu rata KIRI (rata kanan
 * mendorongnya keluar layar 375 px); mulai sm rata kanan seperti biasa.
 */
// Lebar menu & jarak aman dari tepi layar (px).
const MENU_WIDTH = 256;
const MENU_GUTTER = 16;

/**
 * Posisi menu relatif terhadap tombol pemicunya: rata kiri dengan tombol bila
 * muat, selain itu digeser seperlunya agar tetap di dalam layar. Tombol bisa di
 * kiri (header terlipat di HP) atau di kanan (layar lebar) — satu rumus untuk
 * semua lebar layar.
 */
export function accountMenuPlacement(triggerRect, viewportWidth) {
  const width = Math.min(MENU_WIDTH, Math.max(0, viewportWidth - 2 * MENU_GUTTER));
  const maxLeft = viewportWidth - MENU_GUTTER - width;
  const left = Math.max(MENU_GUTTER, Math.min(triggerRect.left, maxLeft));
  return { width, offset: Math.round(left - triggerRect.left) };
}

function AccountMenu({ onCreate, onUpload }) {
  const [open, setOpen] = useState(false);
  const [placement, setPlacement] = useState({ width: MENU_WIDTH, offset: 0 });
  const wrapRef = useRef(null);
  const triggerRef = useRef(null);

  function toggle() {
    if (!open && triggerRef.current) {
      setPlacement(accountMenuPlacement(triggerRef.current.getBoundingClientRect(), window.innerWidth));
    }
    setOpen((o) => !o);
  }

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    const raf = requestAnimationFrame(() => wrapRef.current?.querySelector('[role="menuitem"]')?.focus());
    return () => {
      cancelAnimationFrame(raf);
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  function onMenuKeyDown(e) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    const items = [...(wrapRef.current?.querySelectorAll('[role="menuitem"]') || [])];
    const i = items.indexOf(document.activeElement);
    const next = e.key === 'ArrowDown' ? (i + 1) % items.length : (i - 1 + items.length) % items.length;
    items[next]?.focus();
  }

  const pick = (fn) => { setOpen(false); fn(); };
  const itemCls = 'block w-full text-left px-3 py-2 text-sm text-gray-800 hover:bg-gray-50 focus:bg-gray-50 focus:outline-none';

  return (
    <div ref={wrapRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={toggle}
        className={BTN_SECONDARY}
      >
        Akun TPD
        <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
        </svg>
      </button>
      {open && (
        <div
          role="menu"
          aria-label="Akun TPD"
          onKeyDown={onMenuKeyDown}
          style={{ left: placement.offset, width: placement.width }}
          className="absolute z-40 mt-1 rounded-lg border border-gray-200 bg-white py-1 shadow-lg"
        >
          <button type="button" role="menuitem" onClick={() => pick(onCreate)} className={itemCls}>
            Buat akun TPD
          </button>
          <button type="button" role="menuitem" onClick={() => pick(onUpload)} className={itemCls}>
            Upload akun TPD (Excel/CSV)
          </button>
        </div>
      )}
    </div>
  );
}

// ─── TPD Page ───────────────────────────────────────────────────────────────
/**
 * TPD management page.
 *
 * Features:
 * - Landing per survei → tampilan per survei (Nama+email, Kuota, Terisi,
 *   Nomor kuesioner, Akun) dengan "+ Tugaskan TPD", Upload/Unduh penugasan,
 *   dan "Ubah penugasan" per baris; atau daftar semua TPD (Nama, Email,
 *   Status, Jumlah Responden, Tanggal Bergabung)
 * - "Buat akun TPD" opens a create modal (survei terbuka sudah terpilih)
 * - Edit akun per row opens an edit modal (kuota & nomor terisi, tidak terhapus)
 * - Deactivate/Activate toggle button per row (with inline confirmation for deactivate)
 * - Delete button per row (admin only) with inline confirmation
 * - Expandable quota summary per TPD via "Lihat Kuota" button
 */
function Surveyors() {
  const currentUser = (() => {
    try {
      return JSON.parse(localStorage.getItem('user') || '{}');
    } catch {
      return {};
    }
  })();

  const toast = useToast();

  const [viewMode, handleViewChange] = useViewMode('surveyors_view_mode');
  const [tpdList, setTpdList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [fetchError, setFetchError] = useState(null);

  // Modal state
  const [modalMode, setModalMode] = useState(null); // 'create' | 'edit'
  const [editTarget, setEditTarget] = useState(null);

  // Deactivate confirmation: stores the TPD object being confirmed
  const [deactivateTarget, setDeactivateTarget] = useState(null);
  const [deactivating, setDeactivating] = useState(false);

  // Delete confirmation: stores the TPD object being confirmed for deletion
  const [deleteTarget, setDeleteTarget] = useState(null);
  const [deleting, setDeleting] = useState(false);

  // Lepas-penugasan (per survei): hapus kuota TPD untuk survei terpilih, akun tetap
  const [unassignTarget, setUnassignTarget] = useState(null);

  // Expanded quota panel: stores the TPD id whose quota panel is open
  const [expandedQuotaId, setExpandedQuotaId] = useState(null);

  // Client-side pagination — jumlah baris per halaman bisa dipilih TPD admin
  const PAGE_SIZE_OPTIONS = [10, 25, 50, 100, 150];
  const [pageSize, setPageSize] = useState(25);
  const [page, setPage] = useState(1);

  // Organisasi per survei (Opsi C): tampilkan landing pemilih survei dulu.
  // Set default ke false bila kelak ingin kembali ke daftar datar (Opsi B).
  const [projectView, setProjectView] = useState(true);
  const [surveySearch, setSurveySearch] = useState('');
  const [surveyTypeFilter, setSurveyTypeFilter] = useState(''); // '' = semua tipe

  // Bulk upload / assign modal state (berbasis file CSV)
  const [bulkUploadOpen, setBulkUploadOpen] = useState(false);
  const [bulkAssignOpen, setBulkAssignOpen] = useState(false);
  const [surveys, setSurveys] = useState([]);

  // ── Seleksi massal berbasis baris (tampilan tabel) ──────────────────────────
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkConfirm, setBulkConfirm] = useState(null); // { type: 'deactivate'|'delete'|'unassign', ids: string[] }
  // Modal tugaskan/ubah kuota: null | { mode: 'pick'|'selected'|'requota', tpds? }.
  // 'pick' = dari tampilan per survei (pilih TPD dari daftar centang),
  // 'selected' = baris terpilih di daftar semua TPD, 'requota' = ubah kuota
  // baris terpilih di tampilan per survei. Lihat components/AssignTpdModal.
  const [assignModal, setAssignModal] = useState(null);
  // "Ubah penugasan" satu TPD di survei terbuka (kuota + nomor kuesioner).
  const [assignmentTarget, setAssignmentTarget] = useState(null);
  const [exportingAssignments, setExportingAssignments] = useState(false);
  // Penutup modal STABIL: useModalA11y menjalankan ulang efeknya bila onClose
  // berubah — fokus melompat ke elemen pertama & pemicu asal terlupa (fokus
  // jatuh ke <body> saat ditutup). Induk render ulang setiap daftar dimuat ulang.
  const closeTpdForm = useCallback(() => {
    setModalMode(null);
    setEditTarget(null);
  }, []);
  const closeAssignModal = useCallback(() => setAssignModal(null), []);
  const closeAssignmentEdit = useCallback(() => setAssignmentTarget(null), []);
  // Kirim pesan (kotak pesan / ikon amplop app TPD) ke TPD terpilih.
  const [msgOpen, setMsgOpen] = useState(false);
  const [msgTitle, setMsgTitle] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgBusy, setMsgBusy] = useState(false);
  // Riwayat peringatan/pesan seorang TPD — bahan pembinaan: mengulang
  // kesalahan yang sama atau tidak, sudah ditegur berapa kali, sudah dibaca?
  const [historyModal, setHistoryModal] = useState(null); // { tpd, data?, error? }
  // Hapus riwayat (KHUSUS admin): satu pesan = konfirmasi dua klik di barisnya;
  // seluruh riwayat = ketik HAPUS. Hilang dari kotak pesan aplikasi TPD saat ia
  // online berikutnya; notifikasi yang sudah tampil di HP-nya tidak ditarik.
  const [historyConfirmId, setHistoryConfirmId] = useState(null);
  const [historyConfirmAll, setHistoryConfirmAll] = useState(false);
  const [historyBusy, setHistoryBusy] = useState(false);
  const historyRef = useRef(null);
  // Stabil (useCallback): useModalA11y bergantung pada onClose — fungsi baru
  // tiap render membuat efeknya berulang dan fokus melompat ke elemen pertama.
  const closeHistory = useCallback(() => {
    setHistoryModal(null);
    setHistoryConfirmId(null);
    setHistoryConfirmAll(false);
  }, []);
  useModalA11y(!!historyModal, closeHistory, historyRef);
  // Tombol yang difokus bisa lenyap dari DOM (tempat sampah → baris konfirmasi,
  // baris terhapus). Pindahkan fokus secara eksplisit agar tak jatuh ke <body>.
  function focusInHistory(selector) {
    requestAnimationFrame(() => {
      const root = historyRef.current;
      const el = root && (root.querySelector(selector) || root.querySelector('#tpd-history-title'));
      if (el) el.focus();
    });
  }
  async function deleteHistoryItem(tpd, n) {
    setHistoryBusy(true);
    try {
      await api.delete(`/notifications/${n.id}`);
      // Rekap disesuaikan di tempat (tanpa memuat ulang): hitungannya mencakup
      // seluruh riwayat, jadi kurangi jenis & status-baca baris yang dihapus.
      setHistoryModal((cur) => {
        if (!cur || cur.tpd.id !== tpd.id || !cur.data) return cur;
        const counts = { ...cur.data.counts };
        if (counts[n.type] > 0) counts[n.type] -= 1;
        if (!n.read_at && counts.unread > 0) counts.unread -= 1;
        return {
          ...cur,
          data: {
            ...cur.data,
            counts,
            notifications: cur.data.notifications.filter((x) => x.id !== n.id),
          },
        };
      });
      toast.success('Pesan dihapus dari riwayat.');
      focusInHistory('#tpd-history-title');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal menghapus pesan.');
      focusInHistory(`[data-trash-for="${n.id}"]`);
    } finally {
      setHistoryBusy(false);
      setHistoryConfirmId(null);
    }
  }
  async function deleteHistoryAll(tpd) {
    setHistoryBusy(true);
    try {
      const res = await api.delete(`/notifications/surveyor/${tpd.id}`);
      setHistoryModal((cur) => (cur && cur.tpd.id === tpd.id && cur.data
        ? {
          ...cur,
          data: {
            ...cur.data,
            counts: { manual: 0, review: 0, quality: 0, unread: 0 },
            notifications: [],
          },
        }
        : cur));
      toast.success(`Riwayat ${tpd.name} dihapus (${res.data?.deleted ?? 0} pesan).`);
      focusInHistory('#tpd-history-title');
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal menghapus riwayat.');
    } finally {
      setHistoryBusy(false);
      setHistoryConfirmAll(false);
    }
  }
  async function openHistory(tpd) {
    setHistoryConfirmId(null);
    setHistoryConfirmAll(false);
    setHistoryModal({ tpd });
    try {
      const res = await api.get(`/notifications/surveyor/${tpd.id}`);
      setHistoryModal((cur) => (cur && cur.tpd.id === tpd.id ? { tpd, data: res.data } : cur));
    } catch (err) {
      setHistoryModal((cur) => (cur && cur.tpd.id === tpd.id
        ? { tpd, error: err.response?.data?.error || 'Gagal memuat riwayat.' }
        : cur));
    }
  }

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);
  const toggleSelect = useCallback((id) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }, []);

  // Filter state
  const [filterName, setFilterName] = useState('');
  const [filterSurveyId, setFilterSurveyId] = useState('');
  const [filterYear, setFilterYear] = useState('');
  const [filterMonth, setFilterMonth] = useState('');

  // ── Fetch surveys (for bulk assign dropdown) ────────────────────────────────
  const fetchSurveys = useCallback(async () => {
    try {
      const res = await api.get('/surveys');
      setSurveys(res.data);
    } catch {
      // Non-critical — the dropdown will just be empty
    }
  }, []);

  // ── Fetch TPD ─────────────────────────────────────────────────────────────
  const fetchSurveyors = useCallback(async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const res = await api.get('/surveyors');
      setTpdList(res.data);
    } catch (err) {
      setFetchError(
        err.response?.data?.message ||
          err.message ||
          'Gagal memuat daftar TPD.'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchSurveyors();
    fetchSurveys();
  }, [fetchSurveyors, fetchSurveys]);

  // Reset seleksi saat filter/tampilan berubah (hindari aksi ke baris tak tampak).
  useEffect(() => {
    setSelectedIds(new Set());
  }, [filterName, filterSurveyId, filterYear, filterMonth, viewMode]);

  // ── Deactivate handler ──────────────────────────────────────────────────────
  async function handleDeactivate(tpd) {
    setDeactivating(true);
    try {
      await api.patch(`/surveyors/${tpd.id}/deactivate`);
      toast.success(`Akun "${tpd.name}" berhasil dinonaktifkan.`);
      setDeactivateTarget(null);
      fetchSurveyors();
    } catch (err) {
      toast.error(
        err.response?.data?.message ||
          err.message ||
          'Gagal menonaktifkan TPD.'
      );
      setDeactivateTarget(null);
    } finally {
      setDeactivating(false);
    }
  }

  // ── Activate handler ────────────────────────────────────────────────────────
  async function handleActivate(tpd) {
    try {
      await api.patch(`/surveyors/${tpd.id}/activate`);
      toast.success(`Akun "${tpd.name}" berhasil diaktifkan kembali.`);
      fetchSurveyors();
    } catch (err) {
      toast.error(
        err.response?.data?.message ||
          err.message ||
          'Gagal mengaktifkan TPD.'
      );
    }
  }

  // ── Reset perangkat (kunci perangkat 1 user = 1 device) ────────────────────
  async function handleResetDevice(tpd) {
    try {
      await api.post(`/surveyors/${tpd.id}/reset-device`);
      toast.success(`Perangkat "${tpd.name}" direset — HP baru akan terikat saat pengisian berikutnya.`);
      fetchSurveyors();
    } catch (err) {
      toast.error(
        err.response?.data?.error ||
          err.response?.data?.message ||
          err.message ||
          'Gagal mereset perangkat.'
      );
    }
  }

  // ── Delete handler ──────────────────────────────────────────────────────────
  async function handleDeleteSurveyor(tpd) {
    setDeleting(true);
    try {
      await api.delete(`/surveyors/${tpd.id}`);
      toast.success(`Akun "${tpd.name}" berhasil dihapus.`);
      setDeleteTarget(null);
      fetchSurveyors();
    } catch (err) {
      toast.error(
        err.response?.data?.error ||
          err.response?.data?.message ||
          err.message ||
          'Gagal menghapus TPD.'
      );
      setDeleteTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  // ── Aksi massal (loop endpoint per-item yang sudah teruji) ──────────────────
  async function runBulk(ids, fn, verb) {
    setBulkBusy(true);
    const results = await Promise.allSettled(ids.map(fn));
    const ok = results.filter((r) => r.status === 'fulfilled').length;
    const fail = results.length - ok;
    if (ok) toast.success(`${ok} TPD ${verb}.`);
    if (fail) toast.error(`${fail} TPD gagal diproses.`);
    setBulkBusy(false);
    setBulkConfirm(null);
    clearSelection();
    fetchSurveyors();
  }
  const bulkActivate = (ids) => runBulk(ids, (id) => api.patch(`/surveyors/${id}/activate`), 'diaktifkan');
  const bulkDeactivate = (ids) => runBulk(ids, (id) => api.patch(`/surveyors/${id}/deactivate`), 'dinonaktifkan');
  const bulkDelete = (ids) => runBulk(ids, (id) => api.delete(`/surveyors/${id}`), 'dihapus');
  const bulkUnassign = (ids) => runBulk(ids, (id) => api.delete(`/surveyors/${id}/quota/${filterSurveyId}`), 'dilepas dari survei');

  // Kandidat utk "+ Tugaskan TPD": akun aktif yang BELUM tertugas di survei ini.
  const addPickCandidates = useMemo(() => {
    if (!filterSurveyId) return [];
    return tpdList.filter((t) =>
      t.is_active !== false &&
      !(Array.isArray(t.quotas) && t.quotas.some((q) => q.survey_id === filterSurveyId))
    );
  }, [tpdList, filterSurveyId]);

  async function submitMessage() {
    if (!msgTitle.trim() || !msgBody.trim()) { toast.error('Judul dan isi pesan wajib diisi.'); return; }
    setMsgBusy(true);
    try {
      const res = await api.post('/notifications', {
        surveyor_ids: [...selectedIds],
        survey_id: filterSurveyId || null,
        title: msgTitle.trim(),
        body: msgBody.trim(),
      });
      toast.success(`Pesan terkirim ke ${res.data.sent} TPD (muncul di ikon amplop aplikasinya).`);
      setMsgOpen(false);
      clearSelection();
    } catch (err) {
      toast.error(err.response?.data?.error || 'Gagal mengirim pesan.');
    } finally {
      setMsgBusy(false);
    }
  }

  function openAddTpdPicker() {
    setAssignModal({ mode: 'pick' });
  }

  // Seleksi bisa lintas halaman — urutkan sesuai daftar yang tampil.
  function selectedTpdsInOrder() {
    const ordered = filteredSurveyors.filter((t) => selectedIds.has(t.id));
    return ordered.length ? ordered : tpdList.filter((t) => selectedIds.has(t.id));
  }

  // ── Unduh penugasan survei ini (xlsx) — bisa diedit & di-upload ulang ──────
  async function handleExportAssignments() {
    if (!filterSurveyId) return;
    setExportingAssignments(true);
    try {
      const res = await api.get(`/surveyors/bulk-assign/${filterSurveyId}/export?format=xlsx`, {
        responseType: 'blob',
        timeout: 115000, // di bawah proxy_read_timeout nginx (120 s)
      });
      const name = filenameFromDisposition(res.headers?.['content-disposition'])
        || `penugasan-${slugify(selectedSurvey?.title)}.xlsx`;
      saveBlob(res.data, name);
    } catch (err) {
      let msg = 'Gagal mengunduh penugasan.';
      const data = err.response?.data;
      if (data && typeof data.text === 'function') {
        try { msg = JSON.parse(await data.text()).error || msg; } catch { /* bukan JSON */ }
      } else if (data?.error) {
        msg = data.error;
      }
      toast.error(msg);
    } finally {
      setExportingAssignments(false);
    }
  }

  // ── Lepas TPD dari survei terpilih (hapus penugasan, akun tetap ada) ─────────
  async function handleUnassign(tpd) {
    if (!filterSurveyId) return;
    setDeleting(true);
    try {
      await api.delete(`/surveyors/${tpd.id}/quota/${filterSurveyId}`);
      toast.success(`"${tpd.name}" dilepas dari survei ini.`);
      setUnassignTarget(null);
      fetchSurveyors();
    } catch (err) {
      toast.error(
        err.response?.data?.error || err.message || 'Gagal melepas TPD dari survei.'
      );
      setUnassignTarget(null);
    } finally {
      setDeleting(false);
    }
  }

  // ── Toggle quota panel ──────────────────────────────────────────────────────
  function toggleQuotaPanel(tpdId) {
    setExpandedQuotaId((prev) => (prev === tpdId ? null : tpdId));
  }

  // ── Format date ─────────────────────────────────────────────────────────────
  function formatDate(dateStr) {
    if (!dateStr) return '—';
    return new Date(dateStr).toLocaleDateString('id-ID', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  }

  // ── Filtered TPD ────────────────────────────────────────────────────────────
  const filteredSurveyors = tpdList.filter((tpd) => {
    if (filterName) {
      const q = filterName.toLowerCase();
      const matchName = (tpd.name || '').toLowerCase().includes(q);
      const matchEmail = (tpd.email || '').toLowerCase().includes(q);
      if (!matchName && !matchEmail) return false;
    }
    if (filterSurveyId) {
      const hasSurvey = Array.isArray(tpd.quotas) && tpd.quotas.some((q) => q.survey_id === filterSurveyId);
      if (!hasSurvey) return false;
    }
    // Tahun/bulan BERGABUNG (tanggal akun dibuat) hanya di daftar semua TPD;
    // di tampilan per survei filter ini disembunyikan & diabaikan.
    if (!projectView && (filterYear || filterMonth)) {
      const date = new Date(tpd.created_at);
      if (filterYear && date.getFullYear() !== parseInt(filterYear, 10)) return false;
      if (filterMonth && (date.getMonth() + 1) !== parseInt(filterMonth, 10)) return false;
    }
    return true;
  });

  // ── Client-side pagination ──────────────────────────────────────────────────
  const totalPages = Math.max(1, Math.ceil(filteredSurveyors.length / pageSize));
  // Clamp current page if the filtered set shrank (e.g. after delete/filter).
  const currentPage = Math.min(page, totalPages);
  const pageStart = (currentPage - 1) * pageSize;
  const paginatedSurveyors = filteredSurveyors.slice(pageStart, pageStart + pageSize);

  // Seleksi massal beroperasi pada SELURUH hasil filter (lintas halaman).
  const filteredIds = filteredSurveyors.map((t) => t.id);
  const allSelected = filteredIds.length > 0 && filteredIds.every((id) => selectedIds.has(id));
  const someSelected = filteredIds.some((id) => selectedIds.has(id)) && !allSelected;
  const toggleSelectAll = () => {
    if (allSelected) clearSelection();
    else setSelectedIds(new Set(filteredIds));
  };

  // Reset to page 1 whenever the search/filter atau jumlah baris per halaman berubah.
  useEffect(() => {
    setPage(1);
  }, [filterName, filterSurveyId, filterYear, filterMonth, pageSize]);

  // Get unique years from TPD list for the dropdown
  const availableYears = [...new Set(tpdList.map((tpd) => new Date(tpd.created_at).getFullYear()))].sort((a, b) => b - a);

  // ── Organisasi per survei (Opsi C) ──────────────────────────────────────────
  // Hitung jumlah TPD unik yang ditugaskan ke tiap survei (lewat kuota).
  const tpdCountBySurvey = {};
  for (const tpd of tpdList) {
    if (!Array.isArray(tpd.quotas)) continue;
    const seen = new Set();
    for (const q of tpd.quotas) {
      if (q.survey_id && !seen.has(q.survey_id)) {
        seen.add(q.survey_id);
        tpdCountBySurvey[q.survey_id] = (tpdCountBySurvey[q.survey_id] || 0) + 1;
      }
    }
  }
  const selectedSurvey = surveys.find((s) => s.id === filterSurveyId) || null;
  const showLanding = projectView && !filterSurveyId;
  // Tampilan per survei: survei terbuka dari landing (bukan filter daftar datar).
  const inSurveyView = projectView && !!filterSurveyId;
  const quotaEntryOf = (tpd) => (Array.isArray(tpd.quotas)
    ? tpd.quotas.find((q) => q.survey_id === filterSurveyId) || null
    : null);
  const assignedInSurvey = inSurveyView ? tpdList.filter((t) => quotaEntryOf(t)) : [];
  const surveyTotals = assignedInSurvey.reduce((acc, t) => {
    const q = quotaEntryOf(t);
    acc.quota += Number(q?.quota) || 0;
    acc.filled += filledOf(q);
    return acc;
  }, { quota: 0, filled: 0 });
  // Ringkas daftar nomor untuk sel tabel: "001–030" (lebih dari 2 rentang → "+N").
  const numbersLabelOf = (entry) => {
    const list = entry?.assigned_numbers;
    if (!Array.isArray(list) || list.length === 0) return '';
    return formatNumberRanges(list);
  };
  const shortNumbersLabel = (full) => {
    const parts = full ? full.split(', ') : [];
    return parts.length > 2 ? `${parts.slice(0, 2).join(', ')} +${parts.length - 2}` : full;
  };

  // Jumlah responden yang ditampilkan: saat drill-in ke satu survei, pakai angka
  // PER SURVEI itu (dari quota.response_count); selain itu pakai total global.
  const responseCountFor = (tpd) => {
    if (filterSurveyId && Array.isArray(tpd.quotas)) {
      const q = tpd.quotas.find((x) => x.survey_id === filterSurveyId);
      return q?.response_count ?? 0;
    }
    return tpd.response_count ?? 0;
  };
  const visibleSurveys = surveys.filter(
    (s) =>
      (!surveySearch || (s.title || '').toLowerCase().includes(surveySearch.toLowerCase())) &&
      (!surveyTypeFilter || (s.type || 'lainnya') === surveyTypeFilter)
  );
  // Kelompokkan survei per tipe (urut: Nasional, Daerah, Lainnya) agar terorganisir.
  const groupedSurveys = SURVEY_TYPE_META
    .map((t) => ({ ...t, items: visibleSurveys.filter((s) => (s.type || 'lainnya') === t.value) }))
    .filter((g) => g.items.length > 0);

  // Dari tampilan per survei, akun baru langsung ditugaskan ke survei itu
  // (kalau tidak, akun "menghilang" dari daftar survei yang sedang dibuka).
  function openCreateAccount() {
    setEditTarget(null);
    setModalMode('create');
  }

  // Di tampilan per survei, survei terbuka BUKAN filter — "Reset" tak boleh
  // menutupnya (dulu melempar admin kembali ke daftar survei).
  const hasActiveFilter = inSurveyView
    ? !!filterName
    : !!(filterName || filterSurveyId || filterYear || filterMonth);
  function resetFilters() {
    setFilterName('');
    if (!projectView) {
      setFilterSurveyId('');
      setFilterYear('');
      setFilterMonth('');
    }
  }

  // Badge kunci perangkat di sebelah nama TPD.
  function deviceBadge(tpd) {
    if (!tpd.device_bound) return null;
    const d = describeBoundDevice(tpd.device_label);
    return (
      <span
        className={`ml-2 inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-2xs font-medium align-middle border whitespace-nowrap ${
          d.isDesktop
            ? 'bg-amber-50 text-amber-700 border-amber-200'
            : 'bg-white text-gray-600 border-gray-300'
        }`}
        title={`Terkunci ke perangkat${tpd.device_label ? `: ${tpd.device_label}` : ''}${tpd.device_bound_at ? ` (sejak ${new Date(tpd.device_bound_at).toLocaleDateString('id-ID')})` : ''}${d.isDesktop ? ' — ini KOMPUTER/WEB, bukan HP lapangan. Reset lalu kunci dari HP TPD.' : ''}`}
      >
        <Icon name="lock" className="w-3 h-3" />
        {d.short}
      </span>
    );
  }

  // ── Render ──────────────────────────────────────────────────────────────────
  return (
    <Layout>
      <div className="space-y-5">
        {/* Page header — SATU tombol utama per layar:
            landing & daftar semua TPD → "Buat akun TPD";
            tampilan per survei → "+ Tugaskan TPD" (aksi akun masuk menu "Akun TPD"). */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 className="text-2xl font-bold text-gray-800">Manajemen TPD</h1>
          <div className="flex flex-wrap items-center gap-2">
            {!showLanding && <ViewToggle viewMode={viewMode} onViewChange={handleViewChange} />}
            {inSurveyView ? (
              <AccountMenu
                onCreate={openCreateAccount}
                onUpload={() => setBulkUploadOpen(true)}
              />
            ) : (
              <>
                {!projectView && (
                  <button
                    type="button"
                    onClick={() => setBulkAssignOpen(true)}
                    className={BTN_SECONDARY}
                  >
                    Upload penugasan
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setBulkUploadOpen(true)}
                  className={BTN_SECONDARY}
                >
                  Upload akun TPD
                </button>
                <button
                  type="button"
                  onClick={openCreateAccount}
                  className={BTN_PRIMARY}
                >
                  <span aria-hidden="true">+</span> Buat akun TPD
                </button>
              </>
            )}
          </div>
        </div>

        {/* Sub-header: breadcrumb (mode per survei) / kembali ke pengelompokan */}
        {inSurveyView && selectedSurvey && (
          <div className="space-y-3">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => { setFilterSurveyId(''); setFilterName(''); }}
                className="inline-flex items-center gap-1 text-sm font-medium text-primary-600 hover:text-primary-800"
              >
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
                </svg>
                Semua Survei
              </button>
              <span className="text-gray-300" aria-hidden="true">/</span>
              <span className="text-sm font-semibold text-gray-800">{selectedSurvey.title}</span>
              <SurveyStatusBadge status={selectedSurvey.status} />
              <div className="w-full sm:w-auto sm:ml-auto flex items-center gap-2 flex-wrap">
                <button
                  type="button"
                  onClick={handleExportAssignments}
                  disabled={exportingAssignments}
                  className={BTN_SECONDARY}
                >
                  {exportingAssignments ? 'Mengunduh…' : 'Unduh penugasan'}
                </button>
                <button
                  type="button"
                  onClick={() => setBulkAssignOpen(true)}
                  className={BTN_SECONDARY}
                >
                  Upload penugasan
                </button>
                {/* "Tugaskan" (menautkan akun yang ada ke survei ini) — BUKAN
                    "Buat akun": dua tombol seragam beda aksi = jebakan. */}
                <button
                  type="button"
                  onClick={openAddTpdPicker}
                  className={`${BTN_PRIMARY} order-first sm:order-none`}
                >
                  <span aria-hidden="true">+</span> Tugaskan TPD
                </button>
              </div>
            </div>
            <SurveyStatusNotice status={selectedSurvey.status} />
          </div>
        )}

        {!projectView && (
          <div>
            <button
              onClick={() => { setProjectView(true); setFilterSurveyId(''); }}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-600 hover:text-primary-800"
            >
              <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M3.75 6A2.25 2.25 0 016 3.75h2.25A2.25 2.25 0 0110.5 6v2.25a2.25 2.25 0 01-2.25 2.25H6a2.25 2.25 0 01-2.25-2.25V6zM3.75 15.75A2.25 2.25 0 016 13.5h2.25a2.25 2.25 0 012.25 2.25V18a2.25 2.25 0 01-2.25 2.25H6A2.25 2.25 0 013.75 18v-2.25zM13.5 6a2.25 2.25 0 012.25-2.25H18A2.25 2.25 0 0120.25 6v2.25A2.25 2.25 0 0118 10.5h-2.25a2.25 2.25 0 01-2.25-2.25V6zM13.5 15.75a2.25 2.25 0 012.25-2.25H18a2.25 2.25 0 012.25 2.25V18A2.25 2.25 0 0118 20.25h-2.25A2.25 2.25 0 0113.5 18v-2.25z" />
              </svg>
              Kelompokkan per survei
            </button>
          </div>
        )}

        {showLanding ? (
          /* ── Landing: pilih survei dulu (Opsi C) ── */
          <div className="space-y-4">
            <div className="flex items-center justify-between flex-wrap gap-3">
              <div>
                <h2 className="text-sm font-semibold text-gray-700">Pilih Survei</h2>
                <p className="text-xs text-gray-500 mt-0.5">Pilih survei untuk melihat & mengelola TPD yang ditugaskan padanya.</p>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <select
                  value={surveyTypeFilter}
                  onChange={(e) => setSurveyTypeFilter(e.target.value)}
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
                  aria-label="Filter tipe survei"
                >
                  <option value="">Semua Tipe</option>
                  {SURVEY_TYPE_META.map((t) => (
                    <option key={t.value} value={t.value}>{t.label}</option>
                  ))}
                </select>
                <input
                  type="text"
                  value={surveySearch}
                  onChange={(e) => setSurveySearch(e.target.value)}
                  placeholder="Cari survei…"
                  className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 w-full sm:w-52"
                  aria-label="Cari survei"
                />
                <button
                  onClick={() => setProjectView(false)}
                  className="px-3 py-2 text-sm font-medium text-gray-600 hover:text-gray-800 underline whitespace-nowrap"
                >
                  Lihat semua TPD
                </button>
              </div>
            </div>

            {loading ? (
              <div className="flex items-center justify-center h-48 text-gray-500 text-sm" role="status" aria-live="polite">
                Memuat…
              </div>
            ) : visibleSurveys.length === 0 ? (
              <div className="bg-white rounded-xl shadow flex items-center justify-center h-40 text-gray-500 text-sm">
                {surveys.length === 0 ? 'Belum ada survei.' : 'Tidak ada survei yang cocok.'}
              </div>
            ) : (
              <div className="space-y-6">
                {groupedSurveys.map((group) => (
                  <div key={group.value}>
                    {/* Heading kelompok tipe survei */}
                    <div className="flex items-center gap-2 mb-3">
                      <span className={`w-2 h-2 rounded-full ${group.dot}`} aria-hidden="true" />
                      <h3 className="text-sm font-semibold text-gray-700">{group.label}</h3>
                      <span className="text-xs text-gray-500">({group.items.length})</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                      {group.items.map((s) => {
                        const count = tpdCountBySurvey[s.id] || 0;
                        return (
                          <button
                            key={s.id}
                            onClick={() => { setFilterSurveyId(s.id); setFilterName(''); }}
                            className="text-left bg-white rounded-xl shadow border border-gray-100 hover:shadow-md hover:border-primary-200 transition p-5 flex flex-col gap-3 focus:outline-none focus:ring-2 focus:ring-primary-400"
                          >
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-sm font-semibold text-gray-800 line-clamp-2">{s.title}</h3>
                        <SurveyStatusBadge status={s.status} />
                      </div>
                      <div className="mt-auto flex items-center justify-between gap-2">
                        <div className="flex items-center gap-3 flex-wrap text-xs text-gray-600 tabular-nums">
                          <span>{count} TPD</span>
                          <span>{(s.response_count ?? 0).toLocaleString('id-ID')} responden</span>
                        </div>
                        <span className="inline-flex items-center gap-1 text-xs text-primary-600 font-medium shrink-0">
                          Kelola
                          <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                            <path strokeLinecap="round" strokeLinejoin="round" d="M9 5l7 7-7 7" />
                          </svg>
                        </span>
                      </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : (
        <>
        {/* Filter bar */}
        <div className="flex items-center gap-3 flex-wrap">
          <input
            type="text"
            value={filterName}
            onChange={(e) => setFilterName(e.target.value)}
            placeholder="Cari nama / email TPD…"
            className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 w-full sm:w-56"
            aria-label="Cari nama atau email TPD"
          />
          {!projectView && (
            <select
              value={filterSurveyId}
              onChange={(e) => setFilterSurveyId(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
              aria-label="Filter berdasarkan survei"
            >
              <option value="">Semua Survei</option>
              {surveys.map((s) => (
                <option key={s.id} value={s.id}>{s.title}</option>
              ))}
            </select>
          )}
          {/* Tahun/bulan = tanggal AKUN dibuat, bukan waktu lapangan — hanya
              di daftar semua TPD, dengan label yang menyebutnya. */}
          {!projectView && (
            <select
              value={filterYear}
              onChange={(e) => setFilterYear(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
              aria-label="Filter tahun bergabung"
            >
              <option value="">Semua tahun bergabung</option>
              {availableYears.map((y) => (
                <option key={y} value={y}>Bergabung {y}</option>
              ))}
            </select>
          )}
          {!projectView && (
            <select
              value={filterMonth}
              onChange={(e) => setFilterMonth(e.target.value)}
              className="border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400"
              aria-label="Filter bulan bergabung"
            >
              <option value="">Semua bulan bergabung</option>
              {MONTHS.map((m, i) => (
                <option key={m} value={i + 1}>{m}</option>
              ))}
            </select>
          )}
          {hasActiveFilter && (
            <button
              type="button"
              onClick={resetFilters}
              className="px-3 py-2 text-sm text-gray-600 hover:text-gray-800 underline"
            >
              {inSurveyView ? 'Hapus pencarian' : 'Reset Filter'}
            </button>
          )}
          <span className="text-xs text-gray-500 sm:ml-auto tabular-nums" aria-live="polite">
            {inSurveyView ? (
              <>
                {filterName
                  ? `${filteredSurveyors.length} dari ${assignedInSurvey.length} TPD ditugaskan`
                  : `${assignedInSurvey.length} TPD ditugaskan`}
                {assignedInSurvey.length > 0 && ` · total kuota ${surveyTotals.quota.toLocaleString('id-ID')} · terisi ${surveyTotals.filled.toLocaleString('id-ID')}`}
              </>
            ) : (
              `${filteredSurveyors.length} dari ${tpdList.length} TPD`
            )}
          </span>
        </div>

        {/* Table card */}
        <div className="bg-white rounded-xl shadow overflow-hidden">
          {loading ? (
            <div
              className="flex items-center justify-center h-48 text-gray-500 text-sm"
              role="status"
              aria-live="polite"
            >
              Memuat daftar TPD…
            </div>
          ) : fetchError ? (
            <div
              className="flex flex-col items-center justify-center h-48 gap-3"
              role="alert"
            >
              <p className="text-red-600 text-sm">{fetchError}</p>
              <button
                onClick={fetchSurveyors}
                className="text-sm text-primary-600 underline hover:text-primary-800"
              >
                Coba lagi
              </button>
            </div>
          ) : tpdList.length === 0 ? (
            <EmptyState
              title="Belum ada akun TPD."
              body={inSurveyView ? 'Buat akun dulu, lalu tugaskan ke survei ini.' : 'Buat akun satu per satu atau upload dari Excel/CSV.'}
            >
              {inSurveyView && (
                <>
                  <button type="button" onClick={openCreateAccount} className={BTN_SECONDARY}>
                    Buat akun TPD
                  </button>
                  <button type="button" onClick={() => setBulkUploadOpen(true)} className={BTN_SECONDARY}>
                    Upload akun TPD
                  </button>
                </>
              )}
            </EmptyState>
          ) : inSurveyView && assignedInSurvey.length === 0 ? (
            <EmptyState
              title="Belum ada TPD di survei ini"
              body="Tugaskan TPD agar mereka bisa mulai mengisi kuesioner survei ini."
            >
              <button type="button" onClick={openAddTpdPicker} className={BTN_SECONDARY}>
                <span aria-hidden="true">+</span> Tugaskan TPD
              </button>
              <button
                type="button"
                onClick={() => setBulkAssignOpen(true)}
                className="px-3 py-2 text-sm font-medium text-primary-600 hover:text-primary-800 underline"
              >
                Upload penugasan (Excel/CSV)
              </button>
            </EmptyState>
          ) : filteredSurveyors.length === 0 ? (
            filterName && (inSurveyView || (!filterSurveyId && !filterYear && !filterMonth)) ? (
              <EmptyState title={`Tidak ada TPD yang cocok dengan “${filterName}”.`}>
                <button
                  type="button"
                  onClick={() => setFilterName('')}
                  className="px-3 py-2 text-sm font-medium text-primary-600 hover:text-primary-800 underline"
                >
                  Hapus pencarian
                </button>
              </EmptyState>
            ) : (
              <EmptyState title="Tidak ada TPD yang sesuai filter.">
                <button
                  type="button"
                  onClick={resetFilters}
                  className="px-3 py-2 text-sm font-medium text-primary-600 hover:text-primary-800 underline"
                >
                  Reset Filter
                </button>
              </EmptyState>
            )
          ) : viewMode === 'grid' ? (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 p-4">
              {paginatedSurveyors.map((tpd) => {
                const entry = inSurveyView ? quotaEntryOf(tpd) : null;
                return (
                  <SurveyorCard
                    key={tpd.id}
                    surveyor={tpd}
                    responseCount={responseCountFor(tpd)}
                    currentUser={currentUser}
                    onEdit={(s) => { setEditTarget(s); setModalMode('edit'); }}
                    onActivate={handleActivate}
                    onDeactivate={handleDeactivate}
                    onDelete={handleDeleteSurveyor}
                    confirmDeactivateId={null}
                    onConfirmDeactivate={() => setDeactivateTarget(tpd)}
                    onCancelDeactivate={() => setDeactivateTarget(null)}
                    confirmDeleteId={null}
                    onConfirmDelete={() => setDeleteTarget(tpd)}
                    onCancelDelete={() => setDeleteTarget(null)}
                    surveyContext={!!filterSurveyId}
                    onUnassign={() => setUnassignTarget(tpd)}
                    expandedQuotaId={expandedQuotaId}
                    onToggleQuota={toggleQuotaPanel}
                    formatDate={formatDate}
                    assignment={entry ? {
                      quota: entry.quota,
                      filled: filledOf(entry),
                      numbersLabel: numbersLabelOf(entry),
                    } : null}
                    onEditAssignment={inSurveyView ? (s) => setAssignmentTarget(s) : undefined}
                    quotaSurveyId={inSurveyView ? filterSurveyId : undefined}
                  />
                );
              })}
            </div>
          ) : (
            <div>
              <BulkActionBar count={selectedIds.size} onClear={clearSelection} busy={bulkBusy}>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => bulkActivate([...selectedIds])}
                  className={BTN_BULK}
                >
                  Aktifkan
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setBulkConfirm({ type: 'deactivate', ids: [...selectedIds] })}
                  className={BTN_BULK}
                >
                  Nonaktifkan
                </button>
                {/* Per survei: baris terpilih SUDAH tertugas → yang relevan
                    mengubah kuotanya. Daftar semua TPD: tugaskan ke survei. */}
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => setAssignModal({ mode: inSurveyView ? 'requota' : 'selected', tpds: selectedTpdsInOrder() })}
                  className={BTN_BULK}
                >
                  {inSurveyView ? 'Ubah kuota' : 'Tugaskan ke Survei'}
                </button>
                <button
                  type="button"
                  disabled={bulkBusy}
                  onClick={() => { setMsgTitle(''); setMsgBody(''); setMsgOpen(true); }}
                  className={BTN_BULK}
                >
                  Kirim Pesan
                </button>
                {filterSurveyId ? (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setBulkConfirm({ type: 'unassign', ids: [...selectedIds] })}
                    className={BTN_BULK}
                  >
                    Lepas dari Survei
                  </button>
                ) : currentUser.role === 'admin' ? (
                  <button
                    type="button"
                    disabled={bulkBusy}
                    onClick={() => setBulkConfirm({ type: 'delete', ids: [...selectedIds] })}
                    className="px-3 py-1.5 text-sm font-medium text-red-700 bg-red-50 hover:bg-red-100 rounded-lg disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-red-300"
                  >
                    Hapus
                  </button>
                ) : null}
              </BulkActionBar>
              <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-gray-50 border-b border-gray-100">
                  <tr>
                    <th className="px-5 py-3 w-10">
                      <input
                        type="checkbox"
                        checked={allSelected}
                        ref={(el) => { if (el) el.indeterminate = someSelected; }}
                        onChange={toggleSelectAll}
                        aria-label="Pilih semua TPD (semua halaman)"
                        className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400"
                      />
                    </th>
                    {inSurveyView ? (
                      <>
                        <th className="px-5 py-3 font-medium text-gray-500">Nama</th>
                        <th className="px-5 py-3 font-medium text-gray-500">Kuota</th>
                        <th className="px-5 py-3 font-medium text-gray-500">Terisi</th>
                        <th className="px-5 py-3 font-medium text-gray-500">Nomor kuesioner</th>
                        <th className="px-5 py-3 font-medium text-gray-500">Akun</th>
                      </>
                    ) : (
                      <>
                        <th className="px-5 py-3 font-medium text-gray-500">Nama</th>
                        <th className="px-5 py-3 font-medium text-gray-500">Email</th>
                        <th className="px-5 py-3 font-medium text-gray-500">Status</th>
                        <th className="px-5 py-3 font-medium text-gray-500">
                          Jumlah Responden
                        </th>
                        <th className="px-5 py-3 font-medium text-gray-500">
                          Tanggal Bergabung
                        </th>
                      </>
                    )}
                    <th className="px-5 py-3 font-medium text-gray-500 text-right">
                      Aksi
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {paginatedSurveyors.map((tpd) => {
                    const isQuotaExpanded = expandedQuotaId === tpd.id;
                    const entry = inSurveyView ? quotaEntryOf(tpd) : null;
                    const quotaNum = Number(entry?.quota) || 0;
                    const filledNum = filledOf(entry);
                    const numbersFull = numbersLabelOf(entry);

                    return (
                      <React.Fragment key={tpd.id}>
                        <tr className={`transition-colors ${selectedIds.has(tpd.id) ? 'bg-primary-50/60' : 'hover:bg-gray-50'}`}>
                          {/* Pilih */}
                          <td className="px-5 py-3">
                            <input
                              type="checkbox"
                              checked={selectedIds.has(tpd.id)}
                              onChange={() => toggleSelect(tpd.id)}
                              aria-label={`Pilih ${tpd.name}`}
                              className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400"
                            />
                          </td>

                          {inSurveyView ? (
                            <>
                              {/* Nama + email */}
                              <td className="px-5 py-3">
                                <div className="font-medium text-gray-800">
                                  {tpd.name}
                                  {deviceBadge(tpd)}
                                </div>
                                <div className="text-xs text-gray-500">{tpd.email}</div>
                              </td>

                              {/* Kuota */}
                              <td className="px-5 py-3 text-gray-800 tabular-nums">
                                {entry?.quota ?? '—'}
                              </td>

                              {/* Terisi */}
                              <td className="px-5 py-3">
                                <div className="flex items-center gap-2 whitespace-nowrap">
                                  <span className="tabular-nums text-gray-800">
                                    {filledNum}/{entry?.quota ?? '—'}
                                  </span>
                                  {quotaNum > 0 && (
                                    <div
                                      className="w-14 h-1.5 rounded-full bg-gray-100 overflow-hidden"
                                      role="progressbar"
                                      aria-valuenow={filledNum}
                                      aria-valuemin={0}
                                      aria-valuemax={quotaNum}
                                      aria-label={`Terisi ${filledNum} dari ${quotaNum}`}
                                    >
                                      <div
                                        className={`h-full rounded-full ${filledNum >= quotaNum ? 'bg-green-500' : 'bg-primary-500'}`}
                                        style={{ width: `${Math.min(100, Math.round((filledNum / quotaNum) * 100))}%` }}
                                      />
                                    </div>
                                  )}
                                </div>
                              </td>

                              {/* Nomor kuesioner */}
                              <td className="px-5 py-3 text-gray-700 font-mono text-xs whitespace-nowrap" title={numbersFull || undefined}>
                                {numbersFull ? shortNumbersLabel(numbersFull) : '—'}
                              </td>

                              {/* Akun */}
                              <td className="px-5 py-3">
                                <StatusBadge isActive={tpd.is_active} />
                              </td>
                            </>
                          ) : (
                            <>
                              {/* Name */}
                              <td className="px-5 py-3 font-medium text-gray-800">
                                {tpd.name}
                                {deviceBadge(tpd)}
                              </td>

                              {/* Email */}
                              <td className="px-5 py-3 text-gray-600">
                                {tpd.email}
                              </td>

                              {/* Status */}
                              <td className="px-5 py-3">
                                <StatusBadge isActive={tpd.is_active} />
                              </td>

                              {/* Response Count */}
                              <td className="px-5 py-3 text-gray-600">
                                {responseCountFor(tpd)}
                              </td>

                              {/* Joined Date */}
                              <td className="px-5 py-3 text-gray-500">
                                {formatDate(tpd.created_at)}
                              </td>
                            </>
                          )}

                          {/* Actions */}
                          <td className="px-5 py-3">
                            <div className="flex items-center justify-end gap-1.5">
                              {/* Ubah penugasan (kuota + nomor) — per survei */}
                              {inSurveyView && (
                                <IconButton
                                  icon="assignment"
                                  variant="primary"
                                  label={`Ubah penugasan ${tpd.name}`}
                                  onClick={() => setAssignmentTarget(tpd)}
                                />
                              )}

                              {/* Lihat Kuota */}
                              <IconButton
                                icon={isQuotaExpanded ? 'quotaHide' : 'quota'}
                                variant="info"
                                label={isQuotaExpanded ? `Sembunyikan kuota ${tpd.name}` : `Lihat kuota ${tpd.name}`}
                                onClick={() => toggleQuotaPanel(tpd.id)}
                                aria-expanded={isQuotaExpanded}
                              />

                              {/* Riwayat peringatan/pesan — bahan pembinaan */}
                              <IconButton
                                icon="history"
                                variant="accent"
                                label={`Riwayat pesan ${tpd.name}`}
                                onClick={() => openHistory(tpd)}
                              />

                              {/* Edit akun */}
                              <IconButton
                                icon="edit"
                                variant="primary"
                                label={`Edit akun ${tpd.name}`}
                                onClick={() => {
                                  setEditTarget(tpd);
                                  setModalMode('edit');
                                }}
                              />

                              {/* Reset Perangkat (kunci perangkat) — hanya bila terikat */}
                              {tpd.device_bound && (
                                <IconButton
                                  icon="deviceReset"
                                  variant="warning"
                                  label={`Reset perangkat ${tpd.name} (lepas kunci HP)`}
                                  onClick={() => handleResetDevice(tpd)}
                                />
                              )}

                              {/* Nonaktifkan / Aktifkan */}
                              {tpd.is_active ? (
                                <IconButton
                                  icon="deactivate"
                                  variant="warning"
                                  label={`Nonaktifkan TPD ${tpd.name}`}
                                  onClick={() => setDeactivateTarget(tpd)}
                                />
                              ) : (
                                <IconButton
                                  icon="activate"
                                  variant="success"
                                  label={`Aktifkan kembali TPD ${tpd.name}`}
                                  onClick={() => handleActivate(tpd)}
                                />
                              )}

                              {/* Per survei: Lepas dari survei ini. Mode datar: Hapus akun (admin) */}
                              {filterSurveyId ? (
                                <IconButton
                                  icon="unassign"
                                  variant="warning"
                                  label={`Lepas ${tpd.name} dari survei ini`}
                                  onClick={() => setUnassignTarget(tpd)}
                                />
                              ) : currentUser.role === 'admin' ? (
                                <IconButton
                                  icon="trash"
                                  variant="danger"
                                  label={`Hapus akun TPD ${tpd.name}`}
                                  onClick={() => setDeleteTarget(tpd)}
                                />
                              ) : null}
                            </div>
                          </td>
                        </tr>

                        {/* Expandable quota panel row */}
                        {isQuotaExpanded && (
                          <tr>
                            <td colSpan={7} className="p-0">
                              <QuotaPanel surveyorId={tpd.id} surveyId={inSurveyView ? filterSurveyId : undefined} />
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
              </div>
            </div>
          )}
        </div>

        {/* Pagination controls */}
        {!loading && !fetchError && filteredSurveyors.length > 0 && (
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3 flex-wrap">
              <span className="text-xs text-gray-500">
                Menampilkan {pageStart + 1}–{Math.min(pageStart + pageSize, filteredSurveyors.length)} dari {filteredSurveyors.length} TPD
              </span>
              {/* Pemilih jumlah baris per halaman */}
              <label className="flex items-center gap-1.5 text-xs text-gray-500">
                Tampilkan
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="border border-gray-300 rounded-md px-2 py-1 text-xs text-gray-700 focus:outline-none focus:ring-2 focus:ring-primary-400"
                  aria-label="Jumlah TPD per halaman"
                >
                  {PAGE_SIZE_OPTIONS.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                / halaman
              </label>
            </div>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                disabled={currentPage <= 1}
                className="px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300"
                aria-label="Halaman sebelumnya"
              >
                Sebelumnya
              </button>
              <span className="text-sm text-gray-600" aria-live="polite">
                Halaman {currentPage} dari {totalPages}
              </span>
              <button
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                disabled={currentPage >= totalPages}
                className="px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 disabled:opacity-50 disabled:cursor-not-allowed rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300"
                aria-label="Halaman berikutnya"
              >
                Berikutnya
              </button>
            </div>
          </div>
        )}
        </>
        )}
      </div>

      {/* Modal */}
      {modalMode && (
        <TPDFormModal
          mode={modalMode}
          initial={editTarget}
          surveys={surveys}
          defaultSurveyId={inSurveyView ? filterSurveyId : ''}
          onClose={closeTpdForm}
          onSaved={() => {
            const wasEdit = modalMode === 'edit';
            setModalMode(null);
            setEditTarget(null);
            toast.success(
              wasEdit
                ? 'Data akun TPD berhasil diperbarui.'
                : 'Akun TPD berhasil dibuat.'
            );
            fetchSurveyors();
          }}
        />
      )}

      {/* Bulk Upload Modal */}
      <BulkUploadModal
        open={bulkUploadOpen}
        onClose={() => setBulkUploadOpen(false)}
        onSuccess={(data) => {
          toast.success(`${data?.created_count ?? 0} akun TPD dibuat.`);
          fetchSurveyors();
        }}
      />

      {/* Bulk Assign Modal */}
      {/* Di tampilan per survei survei-nya terkunci (tak perlu memilih ulang). */}
      <BulkAssignModal
        open={bulkAssignOpen}
        surveys={surveys}
        surveyId={inSurveyView ? filterSurveyId : undefined}
        surveyTitle={inSurveyView ? selectedSurvey?.title : undefined}
        onClose={() => setBulkAssignOpen(false)}
        onSuccess={(data) => {
          toast.success(describeAssignResult(data));
          fetchSurveyors();
        }}
      />

      {/* Ubah penugasan satu TPD (kuota + nomor kuesioner) */}
      {assignmentTarget && selectedSurvey && (
        <AssignmentEditModal
          tpd={assignmentTarget}
          survey={selectedSurvey}
          onClose={closeAssignmentEdit}
          onSaved={() => {
            toast.success(`Penugasan "${assignmentTarget.name}" diperbarui.`);
            setAssignmentTarget(null);
            fetchSurveyors();
          }}
          onUnassign={() => {
            const t = assignmentTarget;
            setAssignmentTarget(null);
            setUnassignTarget(t);
          }}
        />
      )}

      {/* Deactivate confirmation */}
      <ConfirmDialog
        open={!!deactivateTarget}
        title="Nonaktifkan TPD?"
        description={
          deactivateTarget
            ? `Akun "${deactivateTarget.name}" akan dinonaktifkan dan tidak dapat login hingga diaktifkan kembali. Anda bisa mengaktifkannya lagi nanti.`
            : ''
        }
        confirmLabel="Nonaktifkan"
        cancelLabel="Batal"
        tone="danger"
        loading={deactivating}
        onConfirm={() => deactivateTarget && handleDeactivate(deactivateTarget)}
        onCancel={() => setDeactivateTarget(null)}
      />

      {/* Permanent delete confirmation */}
      <ConfirmDialog
        open={!!deleteTarget}
        title="Hapus TPD permanen?"
        description={
          deleteTarget
            ? `Akun "${deleteTarget.name}" akan dihapus secara permanen beserta data terkaitnya. Tindakan ini tidak dapat dibatalkan.`
            : ''
        }
        confirmLabel="Ya, Hapus"
        cancelLabel="Batal"
        tone="danger"
        loading={deleting}
        onConfirm={() => deleteTarget && handleDeleteSurveyor(deleteTarget)}
        onCancel={() => setDeleteTarget(null)}
      />

      {/* Lepas dari survei ini (hapus penugasan, akun tetap) */}
      <ConfirmDialog
        open={!!unassignTarget}
        title="Lepas TPD dari survei ini?"
        description={
          unassignTarget
            ? `Penugasan "${unassignTarget.name}" untuk survei "${selectedSurvey?.title || 'ini'}" akan dihapus. Akun TPD TETAP ada (tidak terhapus) dan masih bisa ditugaskan ke survei lain. Respons yang sudah masuk tidak dihapus.`
            : ''
        }
        confirmLabel="Lepas dari Survei"
        cancelLabel="Batal"
        tone="danger"
        loading={deleting}
        onConfirm={() => unassignTarget && handleUnassign(unassignTarget)}
        onCancel={() => setUnassignTarget(null)}
      />

      {/* Konfirmasi aksi massal (nonaktifkan / hapus / lepas) */}
      <ConfirmDialog
        open={!!bulkConfirm}
        title={
          bulkConfirm?.type === 'delete'
            ? `Hapus ${bulkConfirm.ids.length} TPD terpilih?`
            : bulkConfirm?.type === 'unassign'
              ? `Lepas ${bulkConfirm.ids.length} TPD dari survei ini?`
              : `Nonaktifkan ${bulkConfirm?.ids.length || ''} TPD terpilih?`
        }
        description={
          bulkConfirm?.type === 'delete'
            ? `${bulkConfirm.ids.length} akun TPD akan dihapus permanen beserta data terkaitnya. Tindakan ini tidak dapat dibatalkan.`
            : bulkConfirm?.type === 'unassign'
              ? `Penugasan ${bulkConfirm.ids.length} TPD untuk survei "${selectedSurvey?.title || 'ini'}" akan dihapus. Akun TPD tetap ada.`
              : `${bulkConfirm?.ids.length || 0} akun TPD akan dinonaktifkan dan tidak dapat login hingga diaktifkan kembali.`
        }
        confirmLabel={
          bulkConfirm?.type === 'delete' ? 'Ya, Hapus'
            : bulkConfirm?.type === 'unassign' ? 'Lepas dari Survei'
              : 'Nonaktifkan'
        }
        cancelLabel="Batal"
        tone="danger"
        loading={bulkBusy}
        onConfirm={() => {
          if (!bulkConfirm) return;
          const { type, ids } = bulkConfirm;
          if (type === 'delete') bulkDelete(ids);
          else if (type === 'unassign') bulkUnassign(ids);
          else bulkDeactivate(ids);
        }}
        onCancel={() => setBulkConfirm(null)}
      />

      {/* Kirim pesan ke TPD terpilih → ikon amplop aplikasi mereka */}
      {msgOpen && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Kirim pesan ke TPD">
          <button type="button" aria-label="Tutup" onClick={() => setMsgOpen(false)} className="absolute inset-0 bg-black/50 cursor-default" />
          <div className="relative bg-white rounded-xl shadow-xl w-full max-w-md p-6">
            <h3 className="text-lg font-bold text-gray-900 mb-1">Kirim Pesan ke {selectedIds.size} TPD</h3>
            <p className="text-sm text-gray-500 mb-4">
              Pesan satu arah: muncul di ikon amplop aplikasi TPD dengan nada notifikasi,
              dan TPD tidak dapat membalas. Mis. &quot;data Anda belum masuk&quot;, teguran,
              atau instruksi lapangan.
            </p>

            <label htmlFor="msg-title" className="block text-sm font-medium text-gray-700 mb-1">Judul</label>
            <input
              id="msg-title"
              type="text"
              maxLength={150}
              value={msgTitle}
              onChange={(e) => setMsgTitle(e.target.value)}
              placeholder="mis. Data Anda belum masuk"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-4 focus:outline-none focus:ring-2 focus:ring-primary-400"
            />

            <label htmlFor="msg-body" className="block text-sm font-medium text-gray-700 mb-1">Isi pesan</label>
            <textarea
              id="msg-body"
              rows={4}
              maxLength={2000}
              value={msgBody}
              onChange={(e) => setMsgBody(e.target.value)}
              placeholder="Tulis pesan untuk TPD…"
              className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm mb-1 focus:outline-none focus:ring-2 focus:ring-primary-400"
            />
            <p className="text-2xs text-gray-500 text-right mb-4">{msgBody.length}/2000</p>

            <div className="flex justify-end gap-3">
              <button type="button" onClick={() => setMsgOpen(false)} disabled={msgBusy}
                className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg disabled:opacity-50">
                Batal
              </button>
              <button type="button" onClick={submitMessage} disabled={msgBusy}
                className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 rounded-lg disabled:bg-gray-400">
                {msgBusy ? 'Mengirim…' : 'Kirim'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Riwayat peringatan/pesan seorang TPD — bahan pembinaan */}
      {historyModal && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center p-4 bg-black/50" role="dialog" aria-modal="true" aria-labelledby="tpd-history-title">
          <div ref={historyRef} className="w-full max-w-2xl bg-white rounded-xl shadow-xl max-h-[90vh] flex flex-col">
            <div className="flex items-start justify-between gap-3 p-5 pb-3 border-b border-gray-100">
              <div>
                <h3 id="tpd-history-title" tabIndex={-1} className="text-lg font-bold text-gray-900 focus:outline-none">
                  Riwayat Pesan — {historyModal.tpd.name}
                </h3>
                <p className="text-sm text-gray-500 mt-0.5">
                  Semua pesan satu arah & teguran yang pernah dikirim ke TPD ini, beserta status dibacanya.
                </p>
              </div>
              <button
                type="button"
                onClick={closeHistory}
                aria-label="Tutup"
                className="shrink-0 p-1.5 rounded-lg text-gray-500 hover:bg-gray-100"
              >
                <svg className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18L18 6M6 6l12 12" /></svg>
              </button>
            </div>

            <div className="p-5 overflow-y-auto">
              {historyModal.error ? (
                <p className="text-sm text-red-600" role="alert">{historyModal.error}</p>
              ) : !historyModal.data ? (
                <p className="text-sm text-gray-500">Memuat riwayat…</p>
              ) : (
                <>
                  {/* Rekap — sekali lihat: pola kesalahan & beban teguran */}
                  <div className="flex flex-wrap gap-2 mb-4">
                    {[
                      { label: 'Pesan manual', value: historyModal.data.counts.manual, cls: 'bg-primary-50 text-primary-700' },
                      { label: 'Ditandai bermasalah', value: historyModal.data.counts.review, cls: 'bg-red-50 text-red-700' },
                      { label: 'Durasi singkat', value: historyModal.data.counts.quality, cls: 'bg-amber-50 text-amber-700' },
                      { label: 'Belum dibaca', value: historyModal.data.counts.unread, cls: 'bg-gray-100 text-gray-700' },
                    ].map((c) => (
                      <span key={c.label} className={`inline-flex items-center gap-1.5 rounded px-3 py-1 text-xs font-medium ${c.cls}`}>
                        {c.label}
                        <span className="font-bold tabular-nums">{c.value}</span>
                      </span>
                    ))}
                  </div>

                  {historyModal.data.notifications.length === 0 ? (
                    <p className="text-sm text-gray-500 italic">
                      Belum ada pesan/teguran untuk TPD ini — riwayatnya bersih.
                    </p>
                  ) : (
                    <ul className="divide-y divide-gray-100 border border-gray-100 rounded-xl">
                      {historyModal.data.notifications.map((n) => (
                        <li key={n.id} className="px-4 py-3">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className={`inline-flex rounded px-2 py-0.5 text-2xs font-medium ${
                              n.type === 'manual' ? 'bg-primary-50 text-primary-700'
                                : n.type === 'review' ? 'bg-red-50 text-red-700'
                                  : 'bg-amber-50 text-amber-700'
                            }`}>
                              {n.type === 'manual' ? 'Pesan' : n.type === 'review' ? 'Ditandai SPV' : 'Durasi singkat'}
                            </span>
                            {!n.read_at && (
                              <span className="inline-flex rounded bg-gray-200 text-gray-600 px-2 py-0.5 text-2xs font-medium" title="TPD belum membuka pemberitahuan ini">
                                Belum dibaca
                              </span>
                            )}
                            <span className="text-2xs text-gray-500 ml-auto">
                              {new Date(n.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' })}
                            </span>
                            {currentUser.role === 'admin' && historyConfirmId !== n.id && (
                              <IconButton
                                icon="trash"
                                variant="danger"
                                label={`Hapus pesan "${n.title}"`}
                                disabled={historyBusy}
                                data-trash-for={n.id}
                                onClick={() => { setHistoryConfirmAll(false); setHistoryConfirmId(n.id); }}
                              />
                            )}
                          </div>
                          <p className="text-sm font-semibold text-gray-800 mt-1">{n.title}</p>
                          <p className="text-sm text-gray-600 whitespace-pre-wrap">{n.body}</p>
                          {(n.sender_name || n.survey_title) && (
                            <p className="text-2xs text-gray-500 mt-1">
                              {n.sender_name ? `Oleh ${n.sender_name}` : 'Otomatis sistem'}
                              {n.survey_title ? ` · ${n.survey_title}` : ''}
                            </p>
                          )}
                          {historyConfirmId === n.id && (
                            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-lg bg-red-50 px-3 py-2" role="group" aria-label="Konfirmasi hapus pesan">
                              <span className="text-xs text-red-700 mr-auto">
                                Hapus pesan ini? Hilang dari kotak pesan aplikasi TPD saat ia online berikutnya.
                              </span>
                              <button
                                type="button"
                                disabled={historyBusy}
                                onClick={() => deleteHistoryItem(historyModal.tpd, n)}
                                className="px-3 py-1.5 text-xs font-medium text-white bg-red-500 hover:bg-red-600 rounded-md disabled:opacity-50"
                              >
                                {historyBusy ? 'Menghapus…' : 'Hapus'}
                              </button>
                              <button
                                type="button"
                                disabled={historyBusy}
                                // Fokus ke pilihan AMAN: tombol pemicunya baru saja lenyap dari DOM.
                                autoFocus
                                onClick={() => { setHistoryConfirmId(null); focusInHistory(`[data-trash-for="${n.id}"]`); }}
                                className="px-3 py-1.5 text-xs font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-md"
                              >
                                Batal
                              </button>
                            </div>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </div>

            {/* Hapus SELURUH riwayat — khusus admin, ketik HAPUS (menyapu banyak baris) */}
            {currentUser.role === 'admin' && historyModal.data && historyModal.data.notifications.length > 0 && (
              <div className="border-t border-gray-100 px-5 py-3">
                {historyConfirmAll ? (
                  <TypedDeleteConfirm
                    onConfirm={() => deleteHistoryAll(historyModal.tpd)}
                    onCancel={() => setHistoryConfirmAll(false)}
                    loading={historyBusy}
                  >
                    Semua {historyModal.data.counts.manual + historyModal.data.counts.review + historyModal.data.counts.quality} pesan
                    &amp; teguran untuk {historyModal.tpd.name} akan dihapus, juga dari kotak pesan aplikasinya
                    saat ia online berikutnya (notifikasi yang sudah tampil di HP tidak ditarik).
                  </TypedDeleteConfirm>
                ) : (
                  <button
                    type="button"
                    disabled={historyBusy}
                    onClick={() => { setHistoryConfirmId(null); setHistoryConfirmAll(true); }}
                    className="text-sm font-medium text-red-700 hover:underline disabled:opacity-50"
                  >
                    Hapus semua riwayat
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tugaskan ke survei / ubah kuota massal — tetap terbuka selama proses,
          menampilkan alasan gagal per TPD + "Coba lagi yang gagal". */}
      {assignModal && (
        <AssignTpdModal
          mode={assignModal.mode}
          survey={assignModal.mode === 'selected' ? null : selectedSurvey}
          surveys={surveys}
          candidates={addPickCandidates}
          tpds={assignModal.tpds || []}
          onClose={closeAssignModal}
          onFinished={() => {
            if (assignModal.mode !== 'pick') clearSelection();
            fetchSurveyors();
          }}
        />
      )}
    </Layout>
  );
}

export default Surveyors;
