import React, { useState, useRef, useCallback } from 'react';
import api from '../services/api';
import useModalA11y from '../hooks/useModalA11y';
import {
  BULK_TIMEOUT_MS,
  describeUploadError,
  downloadTemplate,
  precheckFile,
} from '../utils/bulkUpload';

const STATUS_LABEL = { draft: 'Draf', active: 'Aktif', inactive: 'Nonaktif' };

/**
 * "12 TPD baru ditugaskan, 3 kuota diperbarui." dari { created, updated,
 * unchanged? } (POST /surveyors/bulk-assign/:surveyId).
 */
export function describeAssignResult(data) {
  const created = Number(data?.created);
  const updated = Number(data?.updated);
  const unchanged = Number(data?.unchanged) || 0;
  if (!Number.isFinite(created) && !Number.isFinite(updated)) {
    return `${data?.assigned_count ?? 0} TPD ditugaskan.`;
  }
  const parts = [];
  if (created > 0) parts.push(`${created} TPD baru ditugaskan`);
  if (updated > 0) parts.push(`${updated} kuota diperbarui`);
  if (!parts.length) {
    return unchanged > 0 ? `Tidak ada perubahan — ${unchanged} baris sama dengan data saat ini.` : 'Tidak ada perubahan.';
  }
  if (unchanged > 0) parts.push(`${unchanged} tidak berubah`);
  return `${parts.join(', ')}.`;
}

/**
 * Modal upload penugasan TPD (kuota & nomor kuesioner) dari file CSV/Excel.
 * Di tampilan per survei, `surveyId` + `surveyTitle` dikirim sehingga survei
 * terkunci; selain itu admin memilih survei dari daftar.
 *
 * @param {{
 *   open: boolean,
 *   surveyId?: string | null,
 *   surveyTitle?: string,
 *   surveys?: Array<{ id: string, title: string, status?: string }>,
 *   onClose: () => void,
 *   onSuccess: (data: object) => void,
 * }} props
 */
function BulkAssignModal({ open, surveyId: propSurveyId, surveyTitle, surveys, onClose, onSuccess }) {
  const [selectedSurveyId, setSelectedSurveyId] = useState(propSurveyId || '');
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState(null); // { general, summary, rows }
  const [result, setResult] = useState(null);
  const fileInputRef = useRef(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const stableClose = useCallback(() => closeRef.current?.(), []);
  useModalA11y(open, stableClose, dialogRef);

  // Use prop surveyId if provided, otherwise use selected from dropdown
  const activeSurveyId = propSurveyId || selectedSurveyId;

  function reset() {
    setFile(null);
    setUploading(false);
    setProblem(null);
    setResult(null);
    if (!propSurveyId) setSelectedSurveyId('');
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function handleClose() {
    if (uploading) return;
    reset();
    onClose();
  }

  function handleFileChange(e) {
    const selected = e.target.files?.[0] || null;
    setFile(selected);
    setResult(null);
    // .xls lama & file > 5 MB ditolak sebelum mengunggah (pesan sama dengan server).
    const reject = precheckFile(selected);
    setProblem(reject ? { general: reject, summary: null, rows: [] } : null);
  }

  async function handleUpload() {
    if (!file || !activeSurveyId || precheckFile(file)) return;

    setUploading(true);
    setProblem(null);
    setResult(null);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await api.post(
        `/surveyors/bulk-assign/${activeSurveyId}`,
        formData,
        { headers: { 'Content-Type': 'multipart/form-data' }, timeout: BULK_TIMEOUT_MS }
      );
      setResult(res.data);
      onSuccess(res.data);
    } catch (err) {
      setProblem(describeUploadError(err, 'Terjadi kesalahan saat upload penugasan.'));
    } finally {
      setUploading(false);
    }
  }

  closeRef.current = handleClose;

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="bulk-assign-modal-title"
      onClick={handleClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 focus:outline-none"
      >
        <h2
          id="bulk-assign-modal-title"
          className="text-lg font-semibold text-gray-800 mb-4"
        >
          Upload penugasan TPD
        </h2>

        {/* Success state */}
        {result && (
          <div className="space-y-4">
            <div
              className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm"
              role="status"
              aria-live="polite"
            >
              <p className="font-medium">Penugasan tersimpan.</p>
              <p className="mt-1">{describeAssignResult(result)}</p>
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-gray-300"
              >
                Tutup
              </button>
            </div>
          </div>
        )}

        {/* Upload form */}
        {!result && (
          <div className="space-y-4">
            <p className="text-sm text-gray-600">
              Upload file Excel (.xlsx) atau CSV berisi email TPD, kuota, dan (opsional) rentang nomor kuesioner.
              TPD yang sudah tertugas diperbarui; maksimal 500 baris dan 5 MB per file.
            </p>

            {/* Survey selector — only shown when surveyId is not provided via prop */}
            {!propSurveyId && surveys && surveys.length > 0 && (
              <div>
                <label
                  htmlFor="bulk-assign-survey"
                  className="block text-sm font-medium text-gray-700 mb-1"
                >
                  Pilih Survei <span aria-hidden="true" className="text-red-500">*</span>
                </label>
                <select
                  id="bulk-assign-survey"
                  value={selectedSurveyId}
                  onChange={(e) => setSelectedSurveyId(e.target.value)}
                  disabled={uploading}
                  className="w-full border border-gray-300 rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-primary-400 bg-white"
                >
                  <option value="">— Pilih survei —</option>
                  {surveys.map((s) => (
                    <option key={s.id} value={s.id}>
                      {s.title}{s.status ? ` (${STATUS_LABEL[s.status] || s.status})` : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Show selected survey title when provided via prop */}
            {propSurveyId && surveyTitle && (
              <div className="bg-gray-50 border border-gray-200 rounded-lg px-4 py-2 text-sm text-gray-700">
                Survei: <span className="font-medium text-gray-900">{surveyTitle}</span>
              </div>
            )}

            {/* Download template (CSV atau Excel) */}
            <div className="flex items-center gap-3 text-sm flex-wrap">
              <span className="text-gray-500">Template:</span>
              <button type="button" onClick={() => downloadTemplate('assign', 'xlsx')}
                className="text-primary-600 hover:text-primary-800 underline focus:outline-none focus:ring-2 focus:ring-primary-300 rounded">
                Excel (.xlsx)
              </button>
              <button type="button" onClick={() => downloadTemplate('assign', 'csv')}
                className="text-primary-600 hover:text-primary-800 underline focus:outline-none focus:ring-2 focus:ring-primary-300 rounded">
                CSV
              </button>
            </div>

            {/* File input */}
            <div>
              <label
                htmlFor="bulk-assign-file"
                className="block text-sm font-medium text-gray-700 mb-1"
              >
                Pilih file
              </label>
              <input
                id="bulk-assign-file"
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                onChange={handleFileChange}
                disabled={uploading}
                className="block w-full text-sm text-gray-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-gray-100 file:text-gray-800 hover:file:bg-gray-200 focus:outline-none"
                aria-describedby="bulk-assign-file-hint"
              />
              <p id="bulk-assign-file-hint" className="mt-1 text-xs text-gray-500">
                Kolom wajib: email_tpd, kuota. Opsional: nomor_awal, nomor_akhir (isi keduanya). File dari
                &quot;Unduh penugasan&quot; bisa langsung diedit lalu di-upload ulang.
              </p>
            </div>

            {uploading && (
              <p className="text-sm text-gray-600" role="status" aria-live="polite">
                Memeriksa dan menyimpan penugasan…
              </p>
            )}

            {/* File/header-level error — satu pesan, tanpa nomor baris */}
            {problem?.general && (
              <div
                className="bg-red-50 border border-red-200 text-red-700 rounded-lg px-4 py-3 text-sm"
                role="alert"
              >
                {problem.general}
              </div>
            )}

            {/* Row-level errors */}
            {problem?.rows.length > 0 && (
              <div
                className="bg-red-50 border border-red-200 rounded-lg px-4 py-3"
                role="alert"
              >
                <p className="text-sm font-medium text-red-700">
                  {problem.summary || `Ditemukan ${problem.rows.length} masalah.`}
                </p>
                <p className="text-xs text-red-700 mb-2">Tidak ada penugasan yang disimpan — perbaiki lalu upload ulang.</p>
                <ul className="space-y-1 max-h-48 overflow-y-auto">
                  {problem.rows.map((err, idx) => (
                    <li key={idx} className="text-xs text-red-600">
                      <span className="font-medium">Baris {err.row}:</span>{' '}
                      {err.message}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Actions */}
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={handleClose}
                disabled={uploading}
                className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg transition-colors disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-gray-300"
              >
                Batal
              </button>
              <button
                type="button"
                onClick={handleUpload}
                disabled={!file || !activeSurveyId || uploading || !!precheckFile(file)}
                className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 disabled:bg-gray-400 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400"
              >
                {uploading ? 'Mengupload…' : 'Upload penugasan'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default BulkAssignModal;
