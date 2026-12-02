import IconButton from '../../components/IconButton';
import MoveButtons from '../components/MoveButtons';
import { UI } from '../waves/waveUtils';
import { CT_LIMITS, groupValueIssues, memberOwner, moveIndex, setMember } from './crosstabUtils';

/**
 * "Gabungkan opsi" (data §6.2): kelompok opsi `[{label, values}]` + nasib opsi
 * yang tidak masuk kelompok (`rest_label`: null = tidak dihitung, teks = digabung
 * sebagai baris itu). Mencentang opsi yang sudah ada di kelompok lain
 * memindahkannya — satu opsi hanya boleh di satu kelompok.
 *
 * @param {object} props
 * @param {string} props.idBase
 * @param {{key: string, label: string}[]} props.options
 * @param {{label: string, values: string[]}[]} props.groups
 * @param {string|null} props.restLabel
 * @param {boolean} props.canEdit
 * @param {(next: {groups: object[], rest_label: string|null}) => void} props.onChange
 */
export default function GroupingEditor({ idBase, options, groups, restLabel, canEdit, onChange }) {
  const list = Array.isArray(groups) ? groups : [];
  const { errors, ungrouped } = groupValueIssues(list, options);
  const emit = (nextGroups, nextRest = restLabel ?? null) => onChange({ groups: nextGroups, rest_label: nextRest });
  const labelOf = (key) => (options.find((o) => o.key === key) || {}).label || key;

  return (
    <div className="flex flex-col gap-3">
      {list.map((g, gi) => {
        const gid = `${idBase}-g${gi}`;
        const gErrors = errors.filter((e) => e.index === gi);
        return (
          <fieldset key={gi} className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3" disabled={!canEdit}>
            <legend className="sr-only">{`Kelompok ${gi + 1}`}</legend>
            <div className="flex flex-wrap items-end gap-2">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor={`${gid}-label`} className="text-xs font-medium text-gray-700">Nama kelompok</label>
                <input
                  id={`${gid}-label`}
                  type="text"
                  maxLength={CT_LIMITS.label}
                  value={g.label ?? ''}
                  onChange={(e) => emit(list.map((x, i) => (i === gi ? { ...x, label: e.target.value } : x)))}
                  aria-invalid={gErrors.some((e) => /Nama/.test(e.message)) ? 'true' : undefined}
                  className={UI.inputSm}
                />
              </div>
              {canEdit && (
                <span className="flex items-center gap-1">
                  <MoveButtons
                    label={`kelompok ${g.label || gi + 1}`}
                    canUp={gi > 0}
                    canDown={gi < list.length - 1}
                    onUp={() => emit(moveIndex(list, gi, 'up'))}
                    onDown={() => emit(moveIndex(list, gi, 'down'))}
                  />
                  <IconButton icon="trash" label={`Hapus kelompok ${g.label || gi + 1}`} onClick={() => emit(list.filter((_, i) => i !== gi))} />
                </span>
              )}
            </div>
            <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
              {options.map((o) => {
                const owner = memberOwner(list, o.key);
                const mine = Array.isArray(g.values) && g.values.includes(o.key);
                const elsewhere = !mine && owner >= 0 ? list[owner] : null;
                const cid = `${gid}-o-${o.key}`;
                return (
                  <label key={o.key} htmlFor={cid} className="flex items-start gap-2 text-sm text-gray-800">
                    <input
                      id={cid}
                      type="checkbox"
                      checked={mine}
                      onChange={(e) => emit(setMember(list, gi, o.key, e.target.checked))}
                      className={`${UI.checkbox} mt-0.5`}
                    />
                    <span>
                      {o.label}
                      {elsewhere && <span className="text-xs text-gray-500">{` (di ${elsewhere.label || `kelompok ${owner + 1}`})`}</span>}
                    </span>
                  </label>
                );
              })}
            </div>
            {gErrors.map((e, i) => <p key={i} className={UI.error}>{e.message}</p>)}
          </fieldset>
        );
      })}

      {canEdit && (
        <button
          type="button"
          className={`${UI.link} self-start`}
          disabled={list.length >= CT_LIMITS.groups}
          onClick={() => emit([...list, { label: `Kelompok ${list.length + 1}`, values: [] }])}
        >
          + Kelompok
        </button>
      )}

      <fieldset className="flex flex-col gap-2" disabled={!canEdit}>
        <legend className="text-xs font-medium text-gray-700">Opsi yang tidak masuk kelompok:</legend>
        <label className="flex items-center gap-2 text-sm text-gray-800">
          <input
            type="radio"
            name={`${idBase}-rest`}
            checked={restLabel === null || restLabel === undefined}
            onChange={() => emit(list, null)}
            className="h-4 w-4 text-primary-600 focus:ring-primary-400"
          />
          tidak dihitung
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-sm text-gray-800">
            <input
              type="radio"
              name={`${idBase}-rest`}
              checked={restLabel !== null && restLabel !== undefined}
              onChange={() => emit(list, 'Lainnya')}
              className="h-4 w-4 text-primary-600 focus:ring-primary-400"
            />
            digabung sebagai
          </label>
          <input
            type="text"
            aria-label="Nama baris untuk opsi lainnya"
            maxLength={CT_LIMITS.label}
            value={restLabel ?? ''}
            disabled={restLabel === null || restLabel === undefined}
            onChange={(e) => emit(list, e.target.value)}
            className={`${UI.inputSm} w-40`}
          />
        </div>
      </fieldset>

      {(restLabel === null || restLabel === undefined) && ungrouped.length > 0 && (
        <p className={UI.hint}>{`Belum masuk kelompok (tidak dihitung): ${ungrouped.join(', ')}`}</p>
      )}
      {list.length === 0 && <p className={UI.small}>{`Belum ada kelompok. Opsi: ${options.map((o) => labelOf(o.key)).join(', ')}.`}</p>}
    </div>
  );
}
