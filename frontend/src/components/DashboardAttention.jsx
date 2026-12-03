import React, { useState } from 'react';
import Icon from './Icon';

const FIRST = 6;

/**
 * DashboardAttention — daftar hal yang butuh tindakan (utils/dashboardInsight).
 * Tanpa masalah, kartunya satu baris saja agar tidak memakan tempat.
 *
 * @param {{ items: Array, showSurvey: boolean, onPick: (surveyId: string) => void }} props
 */
function DashboardAttention({ items, showSurvey, onPick }) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, FIRST);

  return (
    <section className="bg-white rounded-lg border border-gray-200 p-5" aria-label="Perlu perhatian">
      <h2 className="text-sm font-semibold text-gray-900">
        Perlu perhatian
        {items.length > 0 && <span className="text-gray-500 font-normal tabular-nums"> · {items.length}</span>}
      </h2>
      {items.length === 0 ? (
        <p className="text-sm text-gray-600 mt-2 inline-flex items-center gap-1.5">
          <Icon name="check" className="w-4 h-4 text-green-700" />
          Tidak ada. Laju, kuota, dan aktivitas TPD wajar.
        </p>
      ) : (
        <>
          <ul className="mt-2 divide-y divide-gray-100">
            {shown.map((item, i) => (
              <li key={`${item.surveyId}-${item.text}`} className="py-2.5 flex items-start gap-2.5 text-sm">
                <Icon
                  name={item.urgent ? 'alert' : 'clock'}
                  title={item.urgent ? 'Mendesak' : 'Pantau'}
                  className={`w-4 h-4 mt-0.5 flex-shrink-0 ${item.urgent ? 'text-red-600' : 'text-amber-600'}`}
                />
                <div className="min-w-0">
                  {/* Judul cukup sekali untuk peringatan survei yang sama berturut-turut. */}
                  {showSurvey && shown[i - 1]?.surveyId !== item.surveyId && (
                    <button type="button" onClick={() => onPick(item.surveyId)}
                      className="block max-w-full truncate text-left font-medium text-gray-900 hover:text-primary-700 hover:underline">
                      {item.title}
                    </button>
                  )}
                  <p className="text-gray-700">{item.text}</p>
                </div>
              </li>
            ))}
          </ul>
          {items.length > FIRST && (
            <button type="button" onClick={() => setAll((v) => !v)} className="mt-2 text-sm text-primary-700 hover:underline">
              {all ? 'Ringkas' : `Tampilkan semua (${items.length})`}
            </button>
          )}
        </>
      )}
    </section>
  );
}

export default DashboardAttention;
