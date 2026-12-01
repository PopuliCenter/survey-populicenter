import React, { useState, useRef, useCallback } from 'react';
import api from '../services/api';
import useModalA11y from '../hooks/useModalA11y';
import {
  BULK_TIMEOUT_MS,
  describeUploadError,
  downloadTemplate,
  precheckFile,
} from '../utils/bulkUpload';

/**
 * Modal unggah akun TPD massal dari file CSV/Excel.
 *
 * @param {{
 *   open: boolean,
 *   onClose: () => void,
 *   onSuccess: (data: { created_count: number }) => void,
 * }} props
 */
function BulkUploadModal({ open, onClose, onSuccess }) {
  const [file, setFile] = useState(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState(null); // { general, summary, rows }
  const [result, setResult] = useState(null);
  const fileInputRef = useRef(null);
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const stableClose = useCallback(() => closeRef.current?.(), []);
  useModalA11y(open, stableClose, dialogRef);

  function reset() {
    setFile(null);
    setUploading(false);
    setProblem(null);
    setResult(null);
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
    if (!file || precheckFile(file)) return;

    setUploading(true);
    setProblem(null);
    setResult(null);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await api.post('/surveyors/bulk-upload', formData, {
        headers: { 'Content-Type': 'multipart/form-data' },
        timeout: BULK_TIMEOUT_MS,
      });
      setResult(res.data);
      onSuccess(res.data);
    } catch (err) {
      setProblem(describeUploadError(err, 'Terjadi kesalahan saat upload akun TPD.'));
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
      aria-labelledby="bulk-upload-modal-title"
      onClick={handleClose}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-6 focus:outline-none"
      >
        <h2
          id="bulk-upload-modal-title"
          className="text-lg font-semibold text-gray-800 mb-4"
        >
          Upload akun TPD
        </h2>

        {/* Success state */}
        {result && (
          <div className="space-y-4">
            <div
              className="bg-green-50 border border-green-200 text-green-700 rounded-lg px-4 py-3 text-sm"
              role="status"
              aria-live="polite"
            >
              <p className="font-medium">Upload berhasil.</p>
              <p className="mt-1">
                {result.created_count ?? 0} akun TPD dibuat. Tugaskan mereka ke survei lewat menu survei.
              </p>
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
              Upload file Excel (.xlsx) atau CSV berisi akun TPD baru, satu baris per akun.
              Maksimal 500 baris per file.
            </p>

            {/* Download template (CSV atau Excel) */}
            <div className="flex items-center gap-3 text-sm flex-wrap">
              <span className="text-gray-500">Template:</span>
              <button type="button" onClick={() => downloadTemplate('tpd', 'xlsx')}
                className="text-primary-600 hover:text-primary-800 underline focus:outline-none focus:ring-2 focus:ring-primary-300 rounded">
                Excel (.xlsx)
              </button>
              <button type="button" onClick={() => downloadTemplate('tpd', 'csv')}
                className="text-primary-600 hover:text-primary-800 underline focus:outline-none focus:ring-2 focus:ring-primary-300 rounded">
                CSV
              </button>
            </div>

            {/* File input */}
            <div>
              <label
                htmlFor="bulk-upload-file"
                className="block text-sm font-medium text-gray-700 mb-1"
              >
                Pilih file
              </label>
              <input
                id="bulk-upload-file"
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                onChange={handleFileChange}
                disabled={uploading}
                className="block w-full text-sm text-gray-600 file:mr-3 file:py-2 file:px-4 file:rounded-lg file:border-0 file:text-sm file:font-medium file:bg-gray-100 file:text-gray-800 hover:file:bg-gray-200 focus:outline-none"
                aria-describedby="bulk-upload-file-hint"
              />
              <p id="bulk-upload-file-hint" className="mt-1 text-xs text-gray-500">
                Kolom: nama, email, password (urutan bebas); maksimal 5 MB. Petunjuk lengkap ada di sheet &quot;Petunjuk&quot; template Excel.
              </p>
            </div>

            {uploading && (
              <p className="text-sm text-gray-600" role="status" aria-live="polite">
                Memeriksa dan membuat akun… File besar bisa memakan waktu hingga beberapa menit — jangan tutup halaman ini.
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
                <p className="text-xs text-red-700 mb-2">Tidak ada akun yang dibuat — perbaiki lalu upload ulang.</p>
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
                disabled={!file || uploading || !!precheckFile(file)}
                className="px-4 py-2 text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 disabled:bg-gray-400 rounded-lg transition-colors focus:outline-none focus:ring-2 focus:ring-primary-400"
              >
                {uploading ? 'Mengupload…' : 'Upload akun'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

export default BulkUploadModal;
