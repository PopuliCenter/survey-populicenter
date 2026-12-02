import { useEffect, useRef, useState } from 'react';
import StatusDot from '../components/StatusDot';
import {
  MATCH_FILTERS, UI, WAVES_COPY, filterCounts, filterMatchRows, hasUnmatchedOptions, matchChip,
  summarizeMatch, summaryText,
} from './waveUtils';

/**
 * Tabel pencocokan pertanyaan (data §6.1 "Pencocokan pertanyaan"): baris =
 * pertanyaan survei ini, kolom = gelombang tertaut. Setiap sel menampilkan chip
 * status; editor bisa membuka laci pencocokan dengan mengeklik sel. Saringan
 * "Semua | Perlu dicek | Tidak ditemukan | Manual" berupa tombol aria-pressed.
 *
 * @param {object} props
 * @param {object} props.report — MatchReport (data §4.5)
 * @param {Record<string, string>} props.waveLabels — survey_id → kode gelombang
 * @param {Record<string, number>} [props.orderById] — qid → nomor urut kuesioner (1-based)
 * @param {Set<string>} [props.hiddenIds] — pertanyaan yang disembunyikan dari laporan
 * @param {boolean} props.canEdit
 * @param {(qid: string, sid: string) => void} props.onOpen
 * @param {string|null} [props.focusQid] — tautan dalam ?q=
 */
const short = (s, n = 80) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};

export default function MatchReviewTable({ report, waveLabels, orderById, hiddenIds, canEdit, onOpen, focusQid }) {
  const [filter, setFilter] = useState('all');
  const tableRef = useRef(null);
  const focusedRef = useRef(null);
  const waves = Array.isArray(report && report.waves) ? report.waves : [];
  const waveIds = waves.map((w) => w.survey_id);
  const questions = Array.isArray(report && report.questions) ? report.questions : [];
  const rows = filterMatchRows(questions, filter, waveIds);
  const counts = filterCounts(questions, waveIds);
  const prevText = new Map();
  for (const w of waves) {
    for (const q of (w && w.questions) || []) prevText.set(`${w.survey_id}|${q.id}`, q);
  }

  // Tautan dalam ?q=: gulir & fokus SEKALI saat barisnya pertama kali ada (laporan
  // pencocokan dimuat ulang setiap draf berubah — jangan merebut fokus lagi).
  useEffect(() => {
    if (!focusQid || !tableRef.current || focusedRef.current === focusQid) return;
    const esc = typeof CSS !== 'undefined' && typeof CSS.escape === 'function' ? CSS.escape(focusQid) : focusQid.replace(/"/g, '');
    const row = tableRef.current.querySelector(`[data-match-row="${esc}"]`);
    if (!row) return;
    focusedRef.current = focusQid;
    if (typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
    const btn = row.querySelector('button');
    if (btn) btn.focus();
  }, [focusQid, report]);

  if (!waves.length) return null;

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <p className="text-sm font-medium text-gray-800">{summaryText(summarizeMatch(report))}</p>
      <p className={UI.muted}>{WAVES_COPY.matchIntro}</p>
      <div role="group" aria-label="Saring pencocokan" className="flex flex-wrap gap-2">
        {MATCH_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            aria-pressed={filter === f.id}
            onClick={() => setFilter(f.id)}
            className={`${UI.chip} ${filter === f.id ? UI.chipOn : UI.chipOff}`}
          >
            {`${f.label} (${counts[f.id]})`}
          </button>
        ))}
      </div>

      <div className="relative overflow-x-auto" ref={tableRef}>
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-600">
              <th scope="col" className="sticky left-0 z-[1] bg-white py-2 pr-3 font-medium">Pertanyaan survei ini</th>
              {waves.map((w) => (
                <th key={w.survey_id} scope="col" className="py-2 pr-3 font-medium" title={w.title || undefined}>
                  {waveLabels[w.survey_id] || w.code || w.title || 'Gelombang'}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={waves.length + 1} className="py-3 text-sm text-gray-600">Tidak ada pertanyaan pada saringan ini.</td>
              </tr>
            )}
            {rows.map((q) => {
              const no = orderById && orderById[q.question_id];
              const label = `${no ? `P${no}. ` : ''}${short(q.text)}`;
              return (
                <tr key={q.question_id} data-match-row={q.question_id} className="border-b border-gray-100 align-top">
                  <th scope="row" className="sticky left-0 z-[1] bg-white py-2 pr-3 text-left font-normal">
                    <span className="flex min-w-[12rem] max-w-sm flex-col gap-1">
                      <span className="text-gray-900">{label}</span>
                      {hiddenIds && hiddenIds.has(q.question_id) && <span className={UI.badge}>{WAVES_COPY.hiddenChip}</span>}
                    </span>
                  </th>
                  {waves.map((w) => {
                    const cell = q.cells && q.cells[w.survey_id];
                    const chip = matchChip(cell);
                    const prev = cell && cell.question_id ? prevText.get(`${w.survey_id}|${cell.question_id}`) : null;
                    const code = waveLabels[w.survey_id] || w.code || 'gelombang';
                    const body = (
                      <span className="flex min-w-[9rem] flex-col items-start gap-1">
                        <span className={chip.struck ? 'line-through' : undefined}>
                          <StatusDot tone={chip.tone}>{chip.label}</StatusDot>
                        </span>
                        {prev && <span className="text-xs text-gray-600">{short(prev.text, 48)}</span>}
                        {hasUnmatchedOptions(cell) && (
                          <span className="inline-flex items-center gap-1 text-2xs text-amber-800">
                            <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                            {`${cell.options.unmatchedPrev.length} opsi lama tanpa padanan`}
                          </span>
                        )}
                      </span>
                    );
                    return (
                      <td key={w.survey_id} className="py-2 pr-3">
                        {canEdit ? (
                          <button
                            type="button"
                            onClick={() => onOpen(q.question_id, w.survey_id)}
                            aria-label={`Pencocokan "${short(q.text, 60)}" dengan gelombang ${code}: ${chip.label}`}
                            className="rounded-lg border border-transparent p-1 text-left hover:border-gray-200 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-primary-300"
                          >
                            {body}
                          </button>
                        ) : body}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
