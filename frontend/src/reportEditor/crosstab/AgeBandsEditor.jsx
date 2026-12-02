import { useState } from 'react';
import IconButton from '../../components/IconButton';
import { UI } from '../waves/waveUtils';
import { CT_LIMITS, DEFAULT_AGE_BANDS, ageBandIssues, parseAgeInput } from './crosstabUtils';

/**
 * "Kelompok usia" (data §6.2): tabel "Label | Dari | Sampai (kosong = ke atas)",
 * maksimal 10 baris. Usia dihitung dari angka atau tanggal lahir pada tanggal
 * wawancara (WIB). Rentang tumpang tindih / tidak valid ditandai.
 *
 * @param {object} props
 * @param {string} props.idBase
 * @param {{label: string, min: number, max: number|null}[]} props.bands
 * @param {object[]} [props.defaultBands]
 * @param {boolean} props.canEdit
 * @param {(bands: object[]) => void} props.onChange
 */
function AgeInput({ id, value, label, onCommit, disabled }) {
  const [text, setText] = useState(null);
  const shown = text === null ? (value === null || value === undefined ? '' : String(value)) : text;
  const commit = () => {
    const v = parseAgeInput(shown);
    setText(null);
    if (!Number.isNaN(v) && v !== (value ?? null)) onCommit(v);
  };
  return (
    <input
      id={id}
      type="text"
      inputMode="numeric"
      aria-label={label}
      value={shown}
      disabled={disabled}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') commit();
      }}
      aria-invalid={Number.isNaN(parseAgeInput(shown)) ? 'true' : undefined}
      className={`${UI.inputSm} w-20`}
    />
  );
}

export default function AgeBandsEditor({ idBase, bands, defaultBands = DEFAULT_AGE_BANDS, canEdit, onChange }) {
  const list = Array.isArray(bands) ? bands : [];
  const { errors, overlaps } = ageBandIssues(list);
  const set = (i, patch) => onChange(list.map((b, j) => (j === i ? { ...b, ...patch } : b)));

  return (
    <div className="flex flex-col gap-2">
      <div className="relative overflow-x-auto">
        <table className="min-w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-600">
              <th scope="col" className="py-1.5 pr-2 font-medium">Label</th>
              <th scope="col" className="py-1.5 pr-2 font-medium">Dari</th>
              <th scope="col" className="py-1.5 pr-2 font-medium">Sampai (kosong = ke atas)</th>
              {canEdit && <th scope="col" className="py-1.5 font-medium"><span className="sr-only">Aksi</span></th>}
            </tr>
          </thead>
          <tbody>
            {list.map((b, i) => (
              <tr key={i} className="border-b border-gray-100">
                <td className="py-1.5 pr-2">
                  <input
                    type="text"
                    aria-label={`Label kelompok usia ${i + 1}`}
                    maxLength={CT_LIMITS.label}
                    value={b.label ?? ''}
                    disabled={!canEdit}
                    onChange={(e) => set(i, { label: e.target.value })}
                    className={`${UI.inputSm} w-40`}
                  />
                </td>
                <td className="py-1.5 pr-2">
                  <AgeInput id={`${idBase}-min-${i}`} label={`Usia dari, ${b.label || `baris ${i + 1}`}`} value={b.min} disabled={!canEdit} onCommit={(v) => set(i, { min: v })} />
                </td>
                <td className="py-1.5 pr-2">
                  <AgeInput id={`${idBase}-max-${i}`} label={`Usia sampai, ${b.label || `baris ${i + 1}`}`} value={b.max} disabled={!canEdit} onCommit={(v) => set(i, { max: v })} />
                </td>
                {canEdit && (
                  <td className="py-1.5">
                    <IconButton icon="trash" label={`Hapus kelompok usia ${b.label || i + 1}`} onClick={() => onChange(list.filter((_, j) => j !== i))} />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {canEdit && (
        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            className={UI.link}
            disabled={list.length >= CT_LIMITS.bands}
            onClick={() => {
              const last = list[list.length - 1];
              const start = last && Number.isInteger(last.max) ? last.max + 1 : 17;
              onChange([...list, { label: `${start} tahun ke atas`, min: start, max: null }]);
            }}
          >
            + Kelompok usia
          </button>
          <button type="button" className={UI.link} onClick={() => onChange(defaultBands.map((b) => ({ ...b })))}>
            Pakai kelompok bawaan
          </button>
        </div>
      )}
      {errors.map((e, i) => <p key={`e${i}`} className={UI.error}>{e.message}</p>)}
      {overlaps.map((o, i) => <p key={`o${i}`} className={UI.hint}>{o.message}</p>)}
      <p className={UI.small}>Responden di luar rentang tidak dihitung pada baris tabel (tetap ada di BASELINE).</p>
    </div>
  );
}
