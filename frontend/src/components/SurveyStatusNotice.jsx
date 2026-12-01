import React from 'react';
import Icon from './Icon';

/**
 * Banner status survei untuk layar penugasan TPD. Penugasan ke survei Draf
 * tetap boleh (persiapan sebelum rilis), tapi TPD belum melihatnya di
 * aplikasi; survei Nonaktif tidak bisa diisi sama sekali. Survei Aktif → null.
 *
 * @param {{ status?: string, className?: string }} props
 */
export default function SurveyStatusNotice({ status, className = '' }) {
  if (status === 'draft') {
    return (
      <div
        role="note"
        className={`flex items-start gap-2 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-sm text-blue-800 ${className}`}
      >
        <Icon name="clock" className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <b>Survei masih Draf</b> — TPD yang ditugaskan baru bisa melihat dan mengisinya setelah survei diaktifkan.
        </span>
      </div>
    );
  }
  if (status === 'inactive') {
    return (
      <div
        role="note"
        className={`flex items-start gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800 ${className}`}
      >
        <Icon name="alert" className="w-4 h-4 shrink-0 mt-0.5" />
        <span>
          <b>Survei Nonaktif</b> — TPD tidak bisa mengisi sampai survei diaktifkan lagi.
        </span>
      </div>
    );
  }
  return null;
}
