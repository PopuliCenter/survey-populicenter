import React, { useEffect, useState } from 'react';
import Icon from './Icon';
import QuotaProgress from './QuotaProgress';
import { SurveyStatusBadge } from './SurveyBadges';
import api from '../services/api';

// ─── Status Badge ─────────────────────────────────────────────────────────────
/**
 * Renders a colored badge for TPD active/inactive status.
 *
 * @param {{ isActive: boolean }} props
 */
export function StatusBadge({ isActive }) {
  return isActive ? (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-800 whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full bg-green-500" aria-hidden="true" />
      Aktif
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-gray-600 whitespace-nowrap">
      <span className="w-1.5 h-1.5 rounded-full bg-gray-400" aria-hidden="true" />
      Nonaktif
    </span>
  );
}

// ─── Quota Panel ──────────────────────────────────────────────────────────────
/**
 * Expandable panel showing quota summary per survey for a TPD.
 *
 * `surveyId` (opsional): di tampilan per survei hanya kuota survei itu yang
 * ditampilkan. Admin/supervisor menerima semua status survei (survey_status)
 * — penugasan ke survei Draf/Nonaktif tidak lagi tampak "kosong".
 *
 * @param {{ surveyorId: string | number, surveyId?: string }} props
 */
export function QuotaPanel({ surveyorId, surveyId }) {
  const [quotas, setQuotas] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    // Quota endpoint sekarang sudah include submitted_numbers dan assigned_numbers
    api.get(`/surveyors/${surveyorId}/quota`)
      .then((quotaRes) => {
        if (!cancelled) {
          setQuotas(quotaRes.data);
        }
      })
      .catch((err) => {
        if (!cancelled)
          setError(
            err.response?.data?.error ||
              err.response?.data?.message ||
              err.message ||
              'Gagal memuat data kuota.'
          );
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => { cancelled = true; };
  }, [surveyorId]);

  if (loading) {
    return (
      <div className="px-5 py-3 text-xs text-gray-500" role="status" aria-live="polite">
        Memuat data kuota…
      </div>
    );
  }

  if (error) {
    return (
      <div className="px-5 py-3 text-xs text-red-500" role="alert">
        {error}
      </div>
    );
  }

  const shown = surveyId ? quotas.filter((q) => q.survey_id === surveyId) : quotas;

  if (shown.length === 0) {
    return (
      <div className="px-5 py-3 text-xs text-gray-500">
        {surveyId ? 'TPD ini belum punya kuota di survei ini.' : 'Belum ada data kuota untuk TPD ini.'}
      </div>
    );
  }

  return (
    <div className="px-5 py-3 bg-gray-50 border-t border-gray-100">
      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-3">
        {surveyId ? 'Kuota di survei ini' : 'Ringkasan Kuota per Survei'}
      </p>
      <div className="space-y-3">
        {shown.map((item) => {
          const assignedNums = item.assigned_numbers || [];
          const submittedNums = item.submitted_numbers || [];
          // Hitung status per nomor yang ditugaskan
          const submittedSet = new Set(submittedNums);

          return (
            <div key={item.survey_id} className="bg-white rounded-lg border border-gray-200 px-4 py-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-medium text-gray-800 truncate" title={item.survey_title}>
                  {item.survey_title}
                </p>
                {item.survey_status && <SurveyStatusBadge status={item.survey_status} />}
              </div>
              <QuotaProgress filled={item.filled} quota={item.quota} showLabel />

              {/* Nomor kuesioner yang ditugaskan (Fitur #1 & #6) */}
              {assignedNums.length > 0 && (
                <div>
                  <p className="text-xs text-gray-500 mb-1.5 font-medium">
                    Nomor kuesioner ditugaskan ({assignedNums.length}):
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {assignedNums.map((num) => {
                      const isDone = submittedSet.has(num);
                      return (
                        <span
                          key={num}
                          className={`inline-flex items-center px-2 py-0.5 rounded text-xs font-medium border ${
                            isDone
                              ? 'bg-green-50 text-green-700 border-green-200'
                              : 'bg-amber-50 text-amber-700 border-amber-200'
                          }`}
                          title={isDone ? 'Sudah diisi' : 'Belum diisi'}
                        >
                          <Icon name={isDone ? 'check' : 'circle'} className="w-3 h-3 mr-1 shrink-0" />{num}
                        </span>
                      );
                    })}
                  </div>
                  <p className="text-xs text-gray-500 mt-1">
                    {submittedNums.filter((n) => assignedNums.includes(n)).length}/{assignedNums.length} nomor sudah diisi
                  </p>
                </div>
              )}

              {/* Nomor kuesioner yang sudah tersimpan (tanpa penugasan spesifik) */}
              {assignedNums.length === 0 && submittedNums.length > 0 && (
                <div>
                  <p className="text-xs text-gray-500 mb-1">Nomor kuesioner tersimpan:</p>
                  <div className="flex flex-wrap gap-1">
                    {submittedNums.map((qn) => (
                      <span
                        key={qn}
                        className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-50 text-green-700 border border-green-200"
                      >
                        <Icon name="check" className="w-3 h-3 mr-1 shrink-0" />{qn}
                      </span>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
