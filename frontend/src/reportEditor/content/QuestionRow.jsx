import IconButton from '../../components/IconButton';
import MoveButtons from '../components/MoveButtons';
import StatusDot from '../components/StatusDot';
import { TabLink } from '../components/EditorTabs';
import { CHART_LABELS, QUESTION_TYPE_LABELS } from '../contracts';
import { COPY } from '../copy';
import { BTN_SECONDARY_SM } from '../styles';

/** Nomor tampil pertanyaan: P{order_index + 1}. */
export function questionNo(q) {
  return `P${(Number.isFinite(q && q.order_index) ? q.order_index : 0) + 1}`;
}

/**
 * QuestionRow — satu pertanyaan di tab Isi Laporan.
 *
 * Baris 1: nomor + teks (2 baris). Baris 2: jenis + status (titik + teks).
 * Baris 3 (editor): ▲▼, sembunyikan/tampilkan, "Pindah ke", dan tombol atur
 * (aria-expanded). Panel pengaturan (`children`) tampil saat `expanded`.
 * Pertanyaan tersembunyi tetap di tempatnya (redup) dan tetap bisa dipindah.
 *
 * @param {object} props
 * @param {object} props.question — bundle.questions[i]
 * @param {object} [props.settings] — draft.questions[qid]
 * @param {boolean} props.hidden — status efektif
 * @param {boolean} props.hiddenIsAuto
 * @param {boolean} [props.crosstabTarget]
 * @param {{ isCustom: boolean, stale: boolean }} props.narrative
 * @param {boolean} props.expanded
 * @param {() => void} props.onToggleExpand
 * @param {boolean} [props.readOnly]
 * @param {{ canUp: boolean, canDown: boolean, onUp: () => void, onDown: () => void, disabledReason?: string } | null} [props.move]
 * @param {() => void} [props.onToggleHidden]
 * @param {{ value: string, options: Array<{ id: string, label: string }>, onChange: (id: string) => void }} [props.moveTo]
 * @param {React.ReactNode} [props.extra] — aksi tambahan (mis. "Jadikan demografi")
 * @param {React.ReactNode} [props.children] — panel pengaturan
 */
export default function QuestionRow({
  question,
  settings = {},
  hidden,
  hiddenIsAuto,
  crosstabTarget = false,
  narrative,
  expanded,
  onToggleExpand,
  readOnly = false,
  move,
  onToggleHidden,
  moveTo,
  extra,
  children,
}) {
  const q = question;
  const no = questionNo(q);
  const chart = settings.chart && settings.chart !== 'auto' ? settings.chart : null;
  const panelId = `q-panel-${q.id}`;
  const shortText = (q.text || '').length > 60 ? `${q.text.slice(0, 59)}…` : q.text || '';

  return (
    <li
      id={`q-row-${q.id}`}
      data-qid={q.id}
      className={`flex flex-col gap-2 rounded-lg border border-gray-200 px-3 py-2.5 ${hidden ? 'bg-gray-50' : 'bg-white'}`}
    >
      <div className={`flex min-w-0 flex-col gap-1.5 ${hidden ? 'opacity-60' : ''}`}>
        <p className="flex min-w-0 gap-2 text-sm text-gray-900">
          <span className="shrink-0 font-semibold text-gray-700">{no}</span>
          <span className="line-clamp-2 min-w-0 break-words">{q.text}</span>
        </p>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="rounded bg-gray-100 px-1.5 py-0.5 text-2xs font-medium text-gray-700">
            {QUESTION_TYPE_LABELS[q.type] || q.type}
          </span>
          {hidden && (
            <StatusDot tone="neutral">{hiddenIsAuto ? COPY.content.autoHiddenChip : COPY.content.hiddenChip}</StatusDot>
          )}
          {narrative && narrative.isCustom && !narrative.stale && <StatusDot tone="neutral">{COPY.content.manualNarrativeChip}</StatusDot>}
          {narrative && narrative.isCustom && narrative.stale && <StatusDot tone="warning">{COPY.content.staleChip}</StatusDot>}
          {chart && <StatusDot tone="neutral">{CHART_LABELS[chart] || chart}</StatusDot>}
          {crosstabTarget && (
            <span className="inline-flex items-center gap-2">
              <StatusDot tone="neutral">{COPY.content.crosstabChip}</StatusDot>
              <TabLink target={{ tab: 'silang' }}>Lihat di Tabel Silang</TabLink>
            </span>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {!readOnly && move && (
          <MoveButtons
            label={`${no} "${shortText}"`}
            idBase={q.id}
            canUp={move.canUp}
            canDown={move.canDown}
            onUp={move.onUp}
            onDown={move.onDown}
            disabledReason={move.disabledReason}
          />
        )}
        {!readOnly && onToggleHidden && (
          <IconButton
            icon={hidden ? 'view' : 'quotaHide'}
            label={`${hidden ? COPY.content.show : COPY.content.hide}: ${no}`}
            onClick={onToggleHidden}
            data-move-id={`${q.id}:hide`}
          />
        )}
        <IconButton
          icon="edit"
          label={`${readOnly ? 'Lihat pengaturan' : COPY.content.settings} ${no}`}
          onClick={onToggleExpand}
          aria-expanded={expanded ? 'true' : 'false'}
          aria-controls={panelId}
        />
        {!readOnly && moveTo && (
          <label className="flex min-w-0 items-center gap-1.5 text-xs text-gray-700">
            {COPY.content.moveTo}
            <select
              value={moveTo.value}
              onChange={(e) => moveTo.onChange(e.target.value)}
              aria-label={`${COPY.content.moveTo} bagian: ${no}`}
              className="max-w-[12rem] min-w-0 rounded-md border border-gray-300 bg-white px-2 py-1 text-xs text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-400"
            >
              {moveTo.options.map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </select>
          </label>
        )}
        {extra}
      </div>
      {expanded && (
        <div id={panelId}>
          {children}
        </div>
      )}
    </li>
  );
}

/** Tombol cepat "Jadikan demografi" untuk pertanyaan yang disarankan sebagai profil. */
export function MakeDemographicButton({ onClick }) {
  return (
    <span className="inline-flex items-center gap-2">
      <StatusDot tone="neutral">{COPY.content.suggestDemographic}</StatusDot>
      <button type="button" className={BTN_SECONDARY_SM} onClick={onClick}>{COPY.content.makeDemographic}</button>
    </span>
  );
}
