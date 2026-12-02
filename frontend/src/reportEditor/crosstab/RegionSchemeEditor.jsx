import { useState } from 'react';
import IconButton from '../../components/IconButton';
import MoveButtons from '../components/MoveButtons';
import { UI } from '../waves/waveUtils';
import { CT_LIMITS, SCHEME_LABELS, copySchemeGroups, memberOwner, moveIndex, regionGroupIssues, setMember } from './crosstabUtils';

/**
 * "Wilayah dari provinsi" (data §6.2): skema populi4 | pulau7 | custom.
 * Beralih dari skema prasetel ke "Kustom" menyalin kelompok prasetel sebagai
 * titik awal. Wilayah kustom: nama, "Keterangan (baris ke-2)", dan provinsi
 * (mencentang provinsi yang ada di wilayah lain memindahkannya).
 *
 * @param {object} props
 * @param {string} props.idBase
 * @param {'populi4'|'pulau7'|'custom'} props.scheme
 * @param {object[]|null} props.groups — hanya untuk custom: [{label, note, provinces}]
 * @param {Record<string, {label: string, groups: object[]}>} props.schemes — region_schemes
 * @param {{key: string, label: string}[]} props.provinces
 * @param {boolean} props.canEdit
 * @param {(next: {scheme: string, groups: object[]|null}) => void} props.onChange
 */
export default function RegionSchemeEditor({ idBase, scheme, groups, schemes, provinces, canEdit, onChange }) {
  const [copiedFrom, setCopiedFrom] = useState(null);
  const presets = Object.keys(schemes || {}).filter((k) => k !== 'custom');
  const current = scheme || 'populi4';
  const list = current === 'custom' && Array.isArray(groups) ? groups : [];
  const provLabel = new Map((provinces || []).map((p) => [p.key, p.label]));
  const { errors, missing } = current === 'custom' ? regionGroupIssues(list, provinces) : { errors: [], missing: [] };
  const emitGroups = (next) => onChange({ scheme: 'custom', groups: next });

  function changeScheme(next) {
    if (next === current) return;
    if (next === 'custom') {
      const src = schemes && schemes[current];
      setCopiedFrom(src ? (SCHEME_LABELS[current] || src.label || current) : null);
      onChange({ scheme: 'custom', groups: src ? copySchemeGroups(src) : [] });
    } else {
      setCopiedFrom(null);
      onChange({ scheme: next, groups: null });
    }
  }

  const sel = `${idBase}-scheme`;
  const preset = current !== 'custom' && schemes ? schemes[current] : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <label htmlFor={sel} className="text-xs font-medium text-gray-700">Skema wilayah</label>
        <select id={sel} value={current} disabled={!canEdit} onChange={(e) => changeScheme(e.target.value)} className={UI.input}>
          {(presets.length ? presets : ['populi4', 'pulau7']).map((k) => (
            <option key={k} value={k}>{SCHEME_LABELS[k] || (schemes && schemes[k] && schemes[k].label) || k}</option>
          ))}
          <option value="custom">{SCHEME_LABELS.custom}</option>
        </select>
      </div>

      {preset && (
        <ul className="flex flex-col gap-1 text-sm text-gray-800">
          {(preset.groups || []).map((g) => (
            <li key={g.key || g.label}>
              <span className="font-medium">{g.label}</span>
              {g.note && <span className="text-gray-600">{` (${g.note})`}</span>}
              <span className="text-xs text-gray-600">{` — ${(g.provinces || []).length} provinsi`}</span>
            </li>
          ))}
        </ul>
      )}

      {current === 'custom' && (
        <div className="flex flex-col gap-3">
          {copiedFrom && <p className={UI.small}>{`Salinan dari ${copiedFrom}. Ubah sesuai kebutuhan.`}</p>}
          {list.map((g, gi) => {
            const gid = `${idBase}-r${gi}`;
            const gErrors = errors.filter((e) => e.index === gi);
            const count = Array.isArray(g.provinces) ? g.provinces.length : 0;
            return (
              <fieldset key={gi} className="flex flex-col gap-2 rounded-lg border border-gray-200 p-3" disabled={!canEdit}>
                <legend className="sr-only">{`Wilayah ${gi + 1}`}</legend>
                <div className="flex flex-wrap items-end gap-2">
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor={`${gid}-label`} className="text-xs font-medium text-gray-700">Nama wilayah</label>
                    <input
                      id={`${gid}-label`}
                      type="text"
                      maxLength={CT_LIMITS.label}
                      value={g.label ?? ''}
                      onChange={(e) => emitGroups(list.map((x, i) => (i === gi ? { ...x, label: e.target.value } : x)))}
                      className={UI.inputSm}
                    />
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <label htmlFor={`${gid}-note`} className="text-xs font-medium text-gray-700">Keterangan (baris ke-2)</label>
                    <input
                      id={`${gid}-note`}
                      type="text"
                      maxLength={CT_LIMITS.label}
                      value={g.note ?? ''}
                      onChange={(e) => emitGroups(list.map((x, i) => (i === gi ? { ...x, note: e.target.value || null } : x)))}
                      className={UI.inputSm}
                    />
                  </div>
                  {canEdit && (
                    <span className="flex items-center gap-1">
                      <MoveButtons
                        label={`wilayah ${g.label || gi + 1}`}
                        canUp={gi > 0}
                        canDown={gi < list.length - 1}
                        onUp={() => emitGroups(moveIndex(list, gi, 'up'))}
                        onDown={() => emitGroups(moveIndex(list, gi, 'down'))}
                      />
                      <IconButton icon="trash" label={`Hapus wilayah ${g.label || gi + 1}`} onClick={() => emitGroups(list.filter((_, i) => i !== gi))} />
                    </span>
                  )}
                </div>
                <details>
                  <summary className="cursor-pointer text-sm font-medium text-gray-800">{`Provinsi (${count})`}</summary>
                  <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {(provinces || []).map((p) => {
                      const owner = memberOwner(list, p.key, 'provinces');
                      const mine = Array.isArray(g.provinces) && g.provinces.includes(p.key);
                      const elsewhere = !mine && owner >= 0 ? list[owner] : null;
                      const cid = `${gid}-p-${p.key.replace(/\s+/g, '_')}`;
                      return (
                        <label key={p.key} htmlFor={cid} className="flex items-start gap-2 text-sm text-gray-800">
                          <input
                            id={cid}
                            type="checkbox"
                            checked={mine}
                            onChange={(e) => emitGroups(setMember(list, gi, p.key, e.target.checked, 'provinces'))}
                            className={`${UI.checkbox} mt-0.5`}
                          />
                          <span>
                            {p.label}
                            {elsewhere && <span className="text-xs text-gray-500">{` (di ${elsewhere.label || `wilayah ${owner + 1}`})`}</span>}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </details>
                {count > 0 && (
                  <p className={UI.tiny}>{(g.provinces || []).map((k) => provLabel.get(k) || k).join(', ')}</p>
                )}
                {gErrors.map((e, i) => <p key={i} className={UI.error}>{e.message}</p>)}
              </fieldset>
            );
          })}
          {canEdit && (
            <button
              type="button"
              className={`${UI.link} self-start`}
              disabled={list.length >= CT_LIMITS.groups}
              onClick={() => emitGroups([...list, { label: `Wilayah ${list.length + 1}`, note: null, provinces: [] }])}
            >
              + Wilayah
            </button>
          )}
          {missing.length > 0 && (
            <p className={UI.hint}>{`Provinsi belum masuk wilayah mana pun: ${missing.join(', ')}`}</p>
          )}
        </div>
      )}
    </div>
  );
}
