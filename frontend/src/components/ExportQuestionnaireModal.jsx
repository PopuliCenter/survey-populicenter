import React, { useRef, useState } from 'react';
import api from '../services/api';
import useModalA11y from '../hooks/useModalA11y';
import { downloadJson } from '../utils/spreadsheet';
import { downloadTemplateCsv, downloadTemplateXlsx, questionsToRows } from '../utils/questionnaireTemplate';

/**
 * ExportQuestionnaireModal — export pertanyaan survei ke JSON / CSV / Excel.
 *
 * JSON  : salinan persis (untuk backup/pindah survei).
 * CSV/XLSX : kolom yang sama dengan template Import (termasuk lompat & acak),
 *            sehingga bisa diedit di Excel lalu diimpor kembali. Bila ada isian
 *            yang tak bisa ditulis utuh, nomor pertanyaannya disebutkan.
 *
 * @param {{ survey: {id: string, title: string}, onClose: () => void }} props
 */
export default function ExportQuestionnaireModal({ survey, onClose }) {
  const dialogRef = useRef(null);
  useModalA11y(true, onClose, dialogRef);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [lossy, setLossy] = useState([]);

  const safeTitle = String(survey?.title || 'kuesioner').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'kuesioner';

  async function run(format) {
    setBusy(true);
    setError(null);
    setLossy([]);
    try {
      const res = await api.get(`/surveys/${survey.id}/questions/export`);
      const data = res.data;
      const questions = Array.isArray(data.questions) ? data.questions : [];
      if (format === 'json') {
        downloadJson(`kuesioner-${safeTitle}.json`, data);
        onClose();
        return;
      }
      const incomplete = questionsToRows(questions).lossy;
      if (format === 'csv') downloadTemplateCsv(`kuesioner-${safeTitle}.csv`, questions);
      else await downloadTemplateXlsx(`kuesioner-${safeTitle}.xlsx`, questions);
      if (incomplete.length) setLossy(incomplete);
      else onClose();
    } catch (err) {
      setError(err.response?.data?.error || err.message || 'Gagal export kuesioner.');
    } finally {
      setBusy(false);
    }
  }

  const btn = 'flex-1 px-4 py-3 rounded-lg border text-sm font-medium transition-colors focus:outline-none focus:ring-2 disabled:opacity-60';

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Export kuesioner">
      <button type="button" aria-label="Tutup" onClick={onClose} className="absolute inset-0 bg-black/50 cursor-default" />
      <div ref={dialogRef} tabIndex={-1} className="relative bg-white rounded-xl shadow-xl w-full max-w-md p-6">
        <h3 className="text-lg font-bold text-gray-900 mb-1">Export Kuesioner</h3>
        <p className="text-sm text-gray-500 mb-4 truncate">{survey?.title}</p>

        {error && <div className="mb-3 bg-red-50 border border-red-200 text-red-700 rounded-lg px-3 py-2 text-sm" role="alert">{error}</div>}

        {lossy.length > 0 && (
          <div className="mb-3 bg-amber-50 border border-amber-200 text-amber-900 rounded-lg px-3 py-2 text-sm" role="status">
            <p>Berkas terunduh, tetapi {lossy.length} pertanyaan tidak bisa ditulis persis di Excel/CSV: {lossy.slice(0, 15).join(', ')}{lossy.length > 15 ? ', …' : ''}.</p>
            <p className="mt-1">Penyebab umum: tanda | atau = di dalam pilihan, atau kode jawaban berspasi. Untuk salinan persis, unduh JSON.</p>
          </div>
        )}

        <div className="flex gap-3">
          <button type="button" disabled={busy} onClick={() => run('xlsx')}
            className={`${btn} border-gray-300 bg-white text-gray-800 hover:bg-gray-50 focus:ring-primary-300`}>
            Excel<span className="block text-2xs font-normal text-gray-500">.xlsx</span>
          </button>
          <button type="button" disabled={busy} onClick={() => run('csv')}
            className={`${btn} border-gray-300 bg-white text-gray-800 hover:bg-gray-50 focus:ring-primary-300`}>
            CSV<span className="block text-2xs font-normal text-gray-500">.csv</span>
          </button>
          <button type="button" disabled={busy} onClick={() => run('json')}
            className={`${btn} border-gray-300 bg-white text-gray-800 hover:bg-gray-50 focus:ring-primary-300`}>
            JSON<span className="block text-2xs font-normal text-gray-500">salinan persis</span>
          </button>
        </div>

        <p className="mt-3 text-xs text-gray-500">
          Excel dan CSV memakai kolom template Import, termasuk lompat dan acak, jadi bisa diedit lalu diimpor lagi.
          Excel juga memuat sheet Kode Jawaban, Panduan, dan Codebook. JSON untuk cadangan atau pindah survei.
        </p>

        <div className="mt-4 flex justify-end">
          <button type="button" onClick={onClose} disabled={busy}
            className="px-4 py-2 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg disabled:opacity-50">
            {busy ? 'Menyiapkan…' : 'Tutup'}
          </button>
        </div>
      </div>
    </div>
  );
}
