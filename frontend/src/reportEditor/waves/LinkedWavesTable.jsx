import IconButton from '../../components/IconButton';
import MoveButtons from '../components/MoveButtons';
import StatusDot from '../components/StatusDot';
import { fmtCount } from '../format';
import {
  UI, WAVES_COPY, codeInput, effectiveCode, itemIssues, methodLabel, moveItem, newestFirst,
  PERIOD_MAX, updateItem, wavePeriodText, WAVE_CODE_MAX,
} from './waveUtils';

/**
 * Tabel gelombang sebelumnya (data §6.1): TERBARU di atas; ↑ menjadikan baris
 * lebih baru, ↓ lebih lama (`order` ditulis ulang setiap pindah). Baris tertaut
 * menampilkan periode lapangan hasil hitung; baris manual (riwayat di luar
 * aplikasi) punya isian periode & wajib berkode, dan tidak pernah tampil di grafik.
 *
 * @param {object} props
 * @param {object[]} props.items — waves.items (urutan apa pun)
 * @param {Map<string, object>} props.contextById — survey_id → waves_context
 * @param {{byId: Record<string, string|null>}} props.autos — kode otomatis per baris
 * @param {boolean} props.canEdit
 * @param {(items: object[]) => void} props.onChangeItems
 * @param {(item: object) => void} props.onRemove
 */
export default function LinkedWavesTable({ items, contextById, autos, canEdit, onChangeItems, onRemove }) {
  const rows = newestFirst(items);
  const ctxOf = (it) => (it.survey_id && contextById ? contextById.get(it.survey_id) : null) || null;
  const update = (id, patch) => onChangeItems(updateItem(items, id, patch));

  return (
    // relative: span sr-only (absolut) di kepala tabel tetap terkurung wadah gulir —
    // tanpa ini ia lolos dan melebarkan <main> di layar sempit.
    <div className="relative overflow-x-auto">
      <table className="min-w-full text-sm">
        <thead>
          <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-600">
            {canEdit && <th scope="col" className="py-2 pr-2 font-medium"><span className="sr-only">Urutan</span></th>}
            <th scope="col" className="py-2 pr-3 font-medium">Kode</th>
            <th scope="col" className="py-2 pr-3 font-medium">Survei</th>
            <th scope="col" className="py-2 pr-3 font-medium">Periode</th>
            <th scope="col" className="py-2 pr-3 font-medium">Metode</th>
            <th scope="col" className="py-2 pr-3 text-right font-medium">n</th>
            <th scope="col" className="py-2 pr-3 text-center font-medium">Grafik</th>
            <th scope="col" className="py-2 pr-3 text-center font-medium">Riwayat</th>
            {canEdit && <th scope="col" className="py-2 font-medium"><span className="sr-only">Aksi</span></th>}
          </tr>
        </thead>
        <tbody>
          {rows.map((it, i) => {
            const ctx = ctxOf(it);
            const missing = !!it.survey_id && !!ctx && ctx.exists === false;
            const auto = autos && autos.byId ? autos.byId[it.id] : null;
            const eff = effectiveCode(it, auto);
            const name = eff.code || (ctx && ctx.title) || WAVES_COPY.manualRow;
            const issues = itemIssues(it);
            const codeId = `wave-code-${it.id}`;
            const errId = `${codeId}-error`;
            const title = it.survey_id ? (ctx && ctx.title) || it.survey_id : WAVES_COPY.manualRow;
            return (
              <tr key={it.id} data-wave-row={it.id} className="border-b border-gray-100 align-top">
                {canEdit && (
                  <td className="py-2 pr-2">
                    {!missing && (
                      <MoveButtons
                        label={`gelombang ${name}`}
                        canUp={i > 0}
                        canDown={i < rows.length - 1}
                        onUp={() => onChangeItems(moveItem(items, it.id, 'newer'))}
                        onDown={() => onChangeItems(moveItem(items, it.id, 'older'))}
                      />
                    )}
                  </td>
                )}
                <td className="py-2 pr-3">
                  {missing ? (
                    <span className="text-gray-500">–</span>
                  ) : canEdit ? (
                    <div className="flex w-32 flex-col gap-1">
                      <input
                        id={codeId}
                        type="text"
                        maxLength={WAVE_CODE_MAX}
                        value={it.code ?? ''}
                        placeholder={it.survey_id ? (auto || '') : 'Wajib diisi'}
                        aria-label={`Kode gelombang ${title}`}
                        aria-invalid={issues.length ? 'true' : undefined}
                        aria-describedby={issues.length ? errId : undefined}
                        onChange={(e) => update(it.id, { code: e.target.value === '' ? null : e.target.value.slice(0, WAVE_CODE_MAX) })}
                        onBlur={(e) => {
                          const next = codeInput(e.target.value);
                          if (next !== (it.code ?? null)) update(it.id, { code: next });
                        }}
                        className={`${UI.inputSm} w-full ${issues.length ? UI.invalid : ''}`}
                      />
                      {it.survey_id && !it.code && <span className={UI.tiny}>{WAVES_COPY.auto}</span>}
                      {issues.length > 0 && <span id={errId} className={UI.error}>{issues.join('. ')}</span>}
                    </div>
                  ) : (
                    <span className="font-medium text-gray-900">
                      {eff.code || '–'}
                      {eff.auto && eff.code && <span className={`ml-1 ${UI.tiny}`}>(otomatis)</span>}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3">
                  <div className="flex min-w-[10rem] max-w-xs flex-col gap-1">
                    {missing ? (
                      <span className="font-medium text-red-700">{WAVES_COPY.deleted}</span>
                    ) : (
                      <span className={it.survey_id ? 'text-gray-900' : 'italic text-gray-600'}>{title}</span>
                    )}
                    {ctx && ctx.status === 'draft' && <StatusDot tone="warning">{WAVES_COPY.draft}</StatusDot>}
                    {ctx && !missing && ctx.n === 0 && <StatusDot tone="warning">{WAVES_COPY.zero}</StatusDot>}
                  </div>
                </td>
                <td className="py-2 pr-3">
                  {it.survey_id ? (
                    <span className="whitespace-nowrap text-gray-800">{missing ? '–' : (it.period_override || wavePeriodText(ctx) || '–')}</span>
                  ) : canEdit ? (
                    <input
                      type="text"
                      maxLength={PERIOD_MAX}
                      value={it.period_override ?? ''}
                      placeholder={WAVES_COPY.periodPlaceholder}
                      aria-label={`Periode ${name}`}
                      onChange={(e) => update(it.id, { period_override: e.target.value === '' ? null : e.target.value })}
                      onBlur={(e) => {
                        const t = e.target.value.replace(/\s+/g, ' ').trim();
                        if ((t || null) !== (it.period_override ?? null)) update(it.id, { period_override: t || null });
                      }}
                      className={`${UI.inputSm} w-40`}
                    />
                  ) : (
                    <span className="text-gray-800">{it.period_override || '–'}</span>
                  )}
                </td>
                <td className="py-2 pr-3">
                  {missing ? (
                    <span className="text-gray-500">–</span>
                  ) : canEdit ? (
                    <select
                      value={it.mode_override || ''}
                      aria-label={`Metode ${name}`}
                      onChange={(e) => update(it.id, { mode_override: e.target.value || null })}
                      className={`${UI.inputSm} w-44`}
                    >
                      <option value="">
                        {it.survey_id ? `Otomatis (${methodLabel(ctx && ctx.mode)})` : 'Tidak disebut'}
                      </option>
                      <option value="online">{methodLabel('online')}</option>
                      <option value="tatap_muka">{methodLabel('tatap_muka')}</option>
                    </select>
                  ) : (
                    <span className="whitespace-nowrap text-gray-800">
                      {it.mode_override ? methodLabel(it.mode_override) : it.survey_id ? methodLabel(ctx && ctx.mode) : '–'}
                    </span>
                  )}
                </td>
                <td className="py-2 pr-3 text-right tabular-nums text-gray-800">
                  {ctx && typeof ctx.n === 'number' ? fmtCount(ctx.n) : '–'}
                </td>
                <td className="py-2 pr-3 text-center">
                  {it.survey_id && !missing ? (
                    <input
                      type="checkbox"
                      checked={it.in_charts !== false}
                      disabled={!canEdit}
                      aria-label={`Tampilkan ${name} di grafik`}
                      onChange={(e) => update(it.id, { in_charts: e.target.checked })}
                      className={UI.checkbox}
                    />
                  ) : (
                    <span className="text-gray-500" aria-label="Tidak tampil di grafik">–</span>
                  )}
                </td>
                <td className="py-2 pr-3 text-center">
                  {missing ? (
                    <span className="text-gray-500">–</span>
                  ) : (
                    <input
                      type="checkbox"
                      checked={it.in_history !== false}
                      disabled={!canEdit}
                      aria-label={`Tampilkan ${name} di tabel riwayat`}
                      onChange={(e) => update(it.id, { in_history: e.target.checked })}
                      className={UI.checkbox}
                    />
                  )}
                </td>
                {canEdit && (
                  <td className="py-2">
                    <IconButton icon="unassign" label={`${WAVES_COPY.remove} ${name}`} onClick={() => onRemove(it)} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
