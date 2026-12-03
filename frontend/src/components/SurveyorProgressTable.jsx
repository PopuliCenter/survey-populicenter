import React, { useState } from 'react';
import { tpdState } from '../utils/dashboardInsight';

const FIRST = 25;
const FILTERS = [
  ['all', 'Semua'],
  ['notStarted', 'Belum mulai'],
  ['idle', 'Tidak aktif 2 hari'],
  ['running', 'Berjalan'],
  ['done', 'Selesai'],
];

function lastSeen(at) {
  if (!at) return '—';
  return new Date(at).toLocaleString('id-ID', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * Tabel breakdown progress per TPD dalam satu survei, dengan saringan keadaan
 * (belum mulai / tidak aktif / berjalan / selesai) agar yang perlu ditindak
 * langsung ketemu di antara ratusan TPD.
 * Menerima data melalui props, tidak melakukan fetch API.
 *
 * @param {{ surveyors: Array<{
 *   surveyorId: string,
 *   surveyorName: string,
 *   quota: number,
 *   collected: number,
 *   percentage: number,
 *   remaining: number,
 *   today?: number,
 *   lastResponseAt?: string|null,
 *   excluded?: number,
 * }> }} props
 */
function SurveyorProgressTable({ surveyors = [] }) {
  const [filter, setFilter] = useState('all');
  const [all, setAll] = useState(false);

  if (surveyors.length === 0) {
    return (
      <p className="text-sm text-gray-500 text-center py-8">
        Belum ada TPD yang ditugaskan untuk survei ini.
      </p>
    );
  }

  const now = Date.now();
  const states = surveyors.map((s) => tpdState(s, now));
  const count = (key) => (key === 'all' ? surveyors.length : states.filter((s) => s === key).length);
  const matching = surveyors.filter((_s, i) => filter === 'all' || states[i] === filter);
  const shown = all ? matching : matching.slice(0, FIRST);

  return (
    <div>
      <div className="flex flex-wrap gap-2 mb-3" role="group" aria-label="Saring TPD">
        {FILTERS.map(([key, label]) => (
          <button
            key={key}
            type="button"
            aria-pressed={filter === key}
            onClick={() => setFilter(key)}
            className={`px-2.5 py-1 rounded-md border text-xs tabular-nums ${
              filter === key ? 'border-primary-400 bg-primary-50 text-primary-700 font-medium' : 'border-gray-200 text-gray-700 hover:border-gray-300'
            }`}
          >
            {label} ({count(key)})
          </button>
        ))}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm text-left" role="table">
          <thead>
            <tr className="border-b border-gray-100">
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500 w-8">No</th>
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500">Nama TPD</th>
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500 text-right">Kuota</th>
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500 text-right">Terkumpul</th>
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500 text-right">Persentase</th>
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500 text-right">Sisa</th>
              <th scope="col" className="pb-2 pr-4 font-medium text-gray-500 text-right">Hari ini</th>
              <th scope="col" className="pb-2 font-medium text-gray-500 text-right whitespace-nowrap">Terakhir masuk</th>
            </tr>
          </thead>
          <tbody className="tabular-nums">
            {shown.map((s, index) => (
              <tr key={s.surveyorId} className="border-b border-gray-50 hover:bg-gray-50 transition-colors">
                <td className="py-2.5 pr-4 text-gray-500 font-medium">{index + 1}</td>
                <td className="py-2.5 pr-4 text-gray-800 font-medium">{s.surveyorName}</td>
                <td className="py-2.5 pr-4 text-right text-gray-600">{s.quota}</td>
                <td className="py-2.5 pr-4 text-right text-gray-600">
                  {s.collected}
                  {s.excluded > 0 && (
                    <span className="block text-2xs text-amber-700 whitespace-nowrap">{s.excluded} dikecualikan</span>
                  )}
                </td>
                <td className="py-2.5 pr-4 text-right">
                  {s.percentage >= 100 ? (
                    <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-700">
                      Selesai
                    </span>
                  ) : (
                    <span className={s.percentage < 50 ? 'text-red-600 font-medium' : 'text-gray-700'}>
                      {s.percentage}%
                    </span>
                  )}
                </td>
                <td className="py-2.5 pr-4 text-right text-gray-600">{s.remaining}</td>
                <td className="py-2.5 pr-4 text-right text-gray-600">{s.today ?? 0}</td>
                <td className="py-2.5 text-right text-gray-600 whitespace-nowrap">{lastSeen(s.lastResponseAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {matching.length === 0 && <p className="text-sm text-gray-500 text-center py-6">Tidak ada TPD dengan keadaan ini.</p>}
      {matching.length > FIRST && (
        <button type="button" onClick={() => setAll((v) => !v)} className="mt-3 text-sm text-primary-700 hover:underline">
          {all ? 'Ringkas' : `Tampilkan semua (${matching.length})`}
        </button>
      )}
    </div>
  );
}

export default SurveyorProgressTable;
