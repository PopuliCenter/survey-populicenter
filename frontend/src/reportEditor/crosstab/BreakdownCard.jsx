import IconButton from '../../components/IconButton';
import MoveButtons from '../components/MoveButtons';
import StatusDot from '../components/StatusDot';
import { fmtCount } from '../format';
import { UI } from '../waves/waveUtils';
import GroupingEditor from './GroupingEditor';
import RegionSchemeEditor from './RegionSchemeEditor';
import AgeBandsEditor from './AgeBandsEditor';
import {
  CROSSTAB_COPY, CT_LIMITS, DEFAULT_AGE_BANDS, defaultSource, kindsForType, sourceOptions, switchBreakdownSource,
} from './crosstabUtils';

/**
 * Satu kategori pembanding (data §6.2 "Breakdown card"): nama (→ judul slide
 * "KATEGORI {NAMA}: INDIKATIF"), sumber data, cara pengelompokan, dan n per
 * kategori dari pratinjau (dengan tanda "n kecil" di bawah ambang).
 *
 * @param {object} props
 * @param {object} props.bd — {id, label, source}
 * @param {number} props.index
 * @param {number} props.count
 * @param {object[]} props.sources — sumber yang layak (crosstab-sources.sources)
 * @param {Set<string>} props.targetIds — pertanyaan yang sedang dirinci (tidak bisa jadi sumber)
 * @param {object|null} props.counts — breakdown_counts untuk kategori ini
 * @param {boolean} props.counting
 * @param {number} props.threshold — low_n_threshold
 * @param {object} props.schemes — region_schemes
 * @param {{key: string, label: string}[]} props.provinces
 * @param {object[]} props.defaultAgeBands
 * @param {boolean} props.canEdit
 * @param {(bd: object) => void} props.onChange
 * @param {() => void} props.onRemove
 * @param {(dir: 'up'|'down') => void} props.onMove
 */
/** Catatan bertitik yang boleh membungkus (StatusDot tidak membungkus teks panjang). */
function DotNote({ children }) {
  return (
    <p className="flex items-start gap-1.5 text-xs font-medium text-amber-800">
      <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" aria-hidden="true" />
      <span className="min-w-0">{children}</span>
    </p>
  );
}

const KIND_LABEL = {
  question: 'Pakai opsi apa adanya',
  question_groups: 'Gabungkan opsi',
  province_region: 'Wilayah dari provinsi',
  age_bands: 'Kelompok usia',
};

export default function BreakdownCard({
  bd, index, count, sources, targetIds, counts, counting, threshold, schemes, provinces, defaultAgeBands = DEFAULT_AGE_BANDS,
  canEdit, onChange, onRemove, onMove,
}) {
  const src = bd.source || {};
  const idBase = `bd-${bd.id}`;
  const source = (sources || []).find((s) => s.question_id === src.question_id) || null;
  const kinds = source ? (Array.isArray(source.kinds) && source.kinds.length ? source.kinds : kindsForType(source.type)) : [src.kind].filter(Boolean);
  const options = sourceOptions(source);
  const mode = src.kind === 'question' ? (Array.isArray(src.groups) ? 'question_groups' : 'question') : src.kind;
  const modes = [];
  if (kinds.includes('question')) modes.push('question', 'question_groups');
  if (kinds.includes('province_region')) modes.push('province_region');
  if (kinds.includes('age_bands')) modes.push('age_bands');
  if (mode && !modes.includes(mode)) modes.push(mode);

  const setSource = (next) => onChange({ ...bd, source: next });
  function changeMode(next) {
    if (next === mode) return;
    if (next === 'question') setSource({ kind: 'question', question_id: src.question_id, groups: null, rest_label: null });
    else if (next === 'question_groups') setSource({ kind: 'question', question_id: src.question_id, groups: [{ label: 'Kelompok 1', values: [] }], rest_label: null });
    else setSource(defaultSource(next, src.question_id, defaultAgeBands));
  }
  function changeQuestion(qid) {
    const s = (sources || []).find((x) => x.question_id === qid);
    if (!s || qid === src.question_id) return;
    onChange(switchBreakdownSource(bd, source, s, defaultAgeBands));
  }

  const cats = counts && Array.isArray(counts.categories) ? counts.categories : [];
  const unclassified = counts && typeof counts.unclassified === 'number' ? counts.unclassified : 0;
  const labelId = `${idBase}-label`;
  const labelErr = !String(bd.label || '').trim();

  return (
    <article className="flex flex-col gap-3 rounded-lg border border-gray-200 p-3 sm:p-4" aria-labelledby={`${idBase}-h`} data-breakdown={bd.id}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id={`${idBase}-h`} className="text-sm font-semibold text-gray-900">{(bd.label || 'Tanpa nama').toLocaleUpperCase('id-ID')}</h4>
        {canEdit && (
          <span className="flex items-center gap-1">
            <MoveButtons
              label={`kategori ${bd.label || index + 1}`}
              canUp={index > 0}
              canDown={index < count - 1}
              onUp={() => onMove('up')}
              onDown={() => onMove('down')}
            />
            <IconButton icon="trash" label={`Hapus kategori ${bd.label || index + 1}`} onClick={onRemove} />
          </span>
        )}
      </div>

      <fieldset className="flex flex-col gap-3" disabled={!canEdit}>
        <legend className="sr-only">{`Pengaturan kategori ${bd.label || index + 1}`}</legend>
        <div className="flex flex-col gap-1">
          <label htmlFor={labelId} className="text-xs font-medium text-gray-700">Nama kategori</label>
          <input
            id={labelId}
            type="text"
            maxLength={CT_LIMITS.label}
            value={bd.label ?? ''}
            onChange={(e) => onChange({ ...bd, label: e.target.value })}
            aria-invalid={labelErr ? 'true' : undefined}
            aria-describedby={`${labelId}-hint`}
            className={`${UI.input} ${labelErr ? UI.invalid : ''}`}
          />
          <span id={`${labelId}-hint`} className={UI.tiny}>{CROSSTAB_COPY.slideTitle(bd.label)}</span>
          {labelErr && <span className={UI.error}>Nama kategori wajib diisi</span>}
        </div>

        <div className="flex flex-col gap-1">
          <label htmlFor={`${idBase}-src`} className="text-xs font-medium text-gray-700">Sumber data</label>
          <select id={`${idBase}-src`} value={src.question_id || ''} onChange={(e) => changeQuestion(e.target.value)} className={UI.input}>
            {!source && <option value={src.question_id || ''}>{src.question_id ? `${src.question_id} (tidak ditemukan)` : '— pilih —'}</option>}
            {(sources || []).map((s) => (
              <option key={s.question_id} value={s.question_id} disabled={s.question_id !== src.question_id && targetIds.has(s.question_id)}>
                {s.text}
              </option>
            ))}
          </select>
        </div>

        {modes.length > 0 && (
          <fieldset className="flex flex-col gap-1">
            <legend className="text-xs font-medium text-gray-700">Cara pengelompokan</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {modes.map((m) => (
                <label key={m} className="flex items-center gap-2 text-sm text-gray-800">
                  <input
                    type="radio"
                    name={`${idBase}-mode`}
                    checked={mode === m}
                    onChange={() => changeMode(m)}
                    className="h-4 w-4 text-primary-600 focus:ring-primary-400"
                  />
                  {KIND_LABEL[m] || m}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </fieldset>

      {mode === 'question' && options.length > 0 && (
        <p className={UI.small}>{`Opsi: ${options.map((o) => o.label).join(', ')}`}</p>
      )}
      {mode === 'question_groups' && (
        <GroupingEditor
          idBase={idBase}
          options={options}
          groups={src.groups}
          restLabel={src.rest_label ?? null}
          canEdit={canEdit}
          onChange={({ groups, rest_label: rest }) => setSource({ ...src, groups, rest_label: rest })}
        />
      )}
      {mode === 'province_region' && (
        <RegionSchemeEditor
          idBase={idBase}
          scheme={src.scheme}
          groups={src.groups}
          schemes={schemes}
          provinces={provinces}
          canEdit={canEdit}
          onChange={({ scheme, groups }) => setSource({ ...src, scheme, groups })}
        />
      )}
      {mode === 'age_bands' && (
        <AgeBandsEditor
          idBase={idBase}
          bands={src.bands}
          defaultBands={defaultAgeBands}
          canEdit={canEdit}
          onChange={(bands) => setSource({ ...src, bands })}
        />
      )}

      <div className="flex flex-col gap-1 border-t border-gray-100 pt-2">
        <span className="text-xs font-medium text-gray-700">n per kategori</span>
        {counting && cats.length === 0 && <p role="status" className={UI.small}>{CROSSTAB_COPY.counting}</p>}
        {cats.length > 0 && (
          <ul className="flex flex-col gap-1" aria-busy={counting || undefined}>
            {cats.map((c) => {
              const low = typeof c.n === 'number' && c.n < threshold;
              return (
                <li key={c.key} className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-800">
                  <span>
                    {c.label}
                    {c.note && <span className="text-xs text-gray-500">{` (${c.note})`}</span>}
                  </span>
                  <span className="tabular-nums text-gray-600">{`n = ${fmtCount(c.n)}`}</span>
                  {low && (
                    <span title={CROSSTAB_COPY.lowNTip}>
                      <StatusDot tone="warning">{CROSSTAB_COPY.lowN}</StatusDot>
                    </span>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {!counting && !counts && <p className={UI.small}>Belum ada data n.</p>}
        {unclassified > 0 && <DotNote>{CROSSTAB_COPY.unclassified(fmtCount(unclassified))}</DotNote>}
        {cats.length > 12 && <DotNote>{CROSSTAB_COPY.tooManyRows(cats.length)}</DotNote>}
      </div>
    </article>
  );
}
