import { useState } from 'react';
import MoveButtons from '../components/MoveButtons';
import { QUESTION_TYPE_LABELS } from '../contracts';
import { UI } from '../waves/waveUtils';
import { CROSSTAB_COPY, CT_LIMITS, effectiveBreakdownIds, moveIndex, selfPair, toggleTargetBreakdown } from './crosstabUtils';

/**
 * Pertanyaan yang dirinci (data §6.2 "Target list", editor §6.5 TargetPicker).
 * Yang terpilih tampil di atas sesuai urutan konfigurasi (↑↓), masing-masing
 * dengan chip kategori pembanding (`breakdown_ids`; null = semua). Pasangan
 * dengan pertanyaan yang sama tidak bisa dipakai (chip nonaktif). Matriks wajib
 * memilih satu "Baris matriks" — satu pertanyaan hanya boleh dirinci sekali (server
 * menolak target ganda: TARGET_DUPLICATE; kunci slide & narasi xt:<qid>:<bd> harus unik).
 *
 * @param {object} props
 * @param {object[]} props.targets — crosstabs.targets
 * @param {object[]} props.eligible — [{question_id, text, type, matrix_rows}]
 * @param {object[]} props.breakdowns
 * @param {boolean} props.showDividers
 * @param {Record<string, number>} props.orderById — qid → nomor urut (1-based)
 * @param {boolean} props.canEdit
 * @param {(targets: object[]) => void} props.onChange
 */
const short = (s, n = 90) => {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1).trimEnd()}…` : t;
};
const norm = (s) => String(s == null ? '' : s).toLocaleLowerCase('id-ID');

export default function TargetPicker({ targets, eligible, breakdowns, showDividers, orderById = {}, canEdit, onChange }) {
  const [query, setQuery] = useState('');
  const list = Array.isArray(targets) ? targets : [];
  const byQ = new Map((eligible || []).map((e) => [e.question_id, e]));
  const q = norm(query).trim();
  const matches = (e) => !q || norm(e.text).includes(q);
  const full = list.length >= CT_LIMITS.targets;
  const selectedQ = new Set(list.map((t) => t.question_id));
  const unselected = (eligible || []).filter((e) => !selectedQ.has(e.question_id) && matches(e));
  const label = (qid) => {
    const e = byQ.get(qid);
    const no = orderById[qid] ? `P${orderById[qid]}. ` : '';
    return `${no}${short(e ? e.text : qid)}`;
  };

  const setAt = (i, patch) => onChange(list.map((t, j) => (j === i ? { ...t, ...patch } : t)));
  function add(e) {
    if (full) return;
    const rows = Array.isArray(e.matrix_rows) ? e.matrix_rows : null;
    onChange([...list, { question_id: e.question_id, matrix_row: rows && rows.length ? rows[0] : null, breakdown_ids: null, column_groups: null, title: null }]);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor="ct-target-search" className="text-xs font-medium text-gray-700">Cari pertanyaan</label>
        <input
          id="ct-target-search"
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Cari pertanyaan…"
          className={UI.input}
        />
      </div>

      {list.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Pertanyaan terpilih">
          {list.map((t, i) => {
            if (!matches({ text: (byQ.get(t.question_id) || {}).text || '' })) return null;
            const e = byQ.get(t.question_id);
            const type = e ? e.type : null;
            const ids = new Set(effectiveBreakdownIds(t, breakdowns));
            const rows = e && Array.isArray(e.matrix_rows) ? e.matrix_rows : null;
            const tid = `ct-target-${i}`;
            return (
              <li key={`${t.question_id}|${t.matrix_row || ''}|${i}`} className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3" data-target={t.question_id}>
                <div className="flex items-start gap-2">
                  <input
                    id={tid}
                    type="checkbox"
                    checked
                    disabled={!canEdit}
                    onChange={() => onChange(list.filter((_, j) => j !== i))}
                    className={`${UI.checkbox} mt-0.5`}
                  />
                  <label htmlFor={tid} className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="text-sm text-gray-900">{label(t.question_id)}</span>
                    {type && <span className={UI.tiny}>{QUESTION_TYPE_LABELS[type] || type}</span>}
                    {!e && <span className="text-xs text-red-700">Pertanyaan tidak ditemukan atau tidak bisa dirinci.</span>}
                  </label>
                  {canEdit && (
                    <MoveButtons
                      label={`pertanyaan ${orderById[t.question_id] ? `P${orderById[t.question_id]}` : short(label(t.question_id), 24)}`}
                      canUp={i > 0}
                      canDown={i < list.length - 1}
                      onUp={() => onChange(moveIndex(list, i, 'up'))}
                      onDown={() => onChange(moveIndex(list, i, 'down'))}
                      disabledReason={q ? 'Kosongkan pencarian untuk mengubah urutan' : undefined}
                    />
                  )}
                </div>
                {type === 'multiple_choice' && <p className={UI.small}>Total per baris bisa lebih dari 100%.</p>}
                {rows && (
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${tid}-row`} className="text-xs font-medium text-gray-700">Baris matriks</label>
                    <select
                      id={`${tid}-row`}
                      value={t.matrix_row || ''}
                      disabled={!canEdit}
                      onChange={(ev) => setAt(i, { matrix_row: ev.target.value || null })}
                      className={UI.inputSm}
                    >
                      {!t.matrix_row && <option value="">— pilih baris —</option>}
                      {rows.map((r) => <option key={r} value={r}>{r}</option>)}
                    </select>
                  </div>
                )}
                {breakdowns.length > 0 ? (
                  <div role="group" aria-label={`Kategori pembanding untuk ${label(t.question_id)}`} className="flex flex-wrap gap-1.5">
                    {breakdowns.map((b) => {
                      const self = selfPair(t, b);
                      const on = !self && ids.has(b.id);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          aria-pressed={on}
                          disabled={!canEdit || self}
                          title={self ? CROSSTAB_COPY.sameQuestion : undefined}
                          onClick={() => onChange(list.map((x, j) => (j === i ? toggleTargetBreakdown(x, b.id, !on, breakdowns) : x)))}
                          className={`${UI.chip} ${on ? UI.chipOn : UI.chipOff}`}
                        >
                          {b.label || b.id}
                          {self && <span className="text-2xs">{` (${CROSSTAB_COPY.sameQuestion})`}</span>}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className={UI.small}>Tambahkan kategori pembanding agar pertanyaan ini bisa dirinci.</p>
                )}
                {showDividers && (
                  <div className="flex flex-col gap-1">
                    <label htmlFor={`${tid}-title`} className="text-xs font-medium text-gray-700">Judul slide pembatas</label>
                    <input
                      id={`${tid}-title`}
                      type="text"
                      maxLength={CT_LIMITS.title}
                      value={t.title ?? ''}
                      placeholder={e ? short(e.text, 80) : ''}
                      disabled={!canEdit}
                      onChange={(ev) => setAt(i, { title: ev.target.value === '' ? null : ev.target.value })}
                      className={UI.inputSm}
                    />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {canEdit && (
        <ul className="flex flex-col gap-1" aria-label="Pertanyaan lain yang bisa dirinci">
          {unselected.map((e) => {
            const id = `ct-cand-${e.question_id}`;
            return (
              <li key={e.question_id} className="flex items-start gap-2">
                <input id={id} type="checkbox" checked={false} disabled={full} onChange={() => add(e)} className={`${UI.checkbox} mt-0.5`} />
                <label htmlFor={id} className="flex min-w-0 flex-col">
                  <span className="text-sm text-gray-800">{label(e.question_id)}</span>
                  <span className={UI.tiny}>{QUESTION_TYPE_LABELS[e.type] || e.type}</span>
                </label>
              </li>
            );
          })}
          {unselected.length === 0 && q && <li className={UI.small}>Tidak ada pertanyaan yang cocok.</li>}
        </ul>
      )}
      {!canEdit && list.length === 0 && <p className={UI.small}>Belum ada pertanyaan yang dirinci.</p>}
      {full && canEdit && <p className={UI.small}>{`Maksimal ${CT_LIMITS.targets} pertanyaan yang dirinci.`}</p>}
      <p className={UI.tiny}>Hanya pertanyaan pilihan tunggal, pilihan ganda, skala penilaian, dan matriks yang bisa dirinci.</p>
    </div>
  );
}
