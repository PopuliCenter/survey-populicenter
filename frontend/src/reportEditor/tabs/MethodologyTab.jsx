import AutoField from '../components/AutoField';
import { TabLink } from '../components/EditorTabs';
import { COPY } from '../copy';
import { fmtCount, fmtDec, formatPeriod } from '../format';
import { deepEqual } from '../state/configPatch';
import { effectiveMode, isApplicable, specLabel } from '../state/validate';
import { BTN_LINK, BTN_SECONDARY_SM, CARD, CARD_TITLE, HINT } from '../styles';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Kelompok isian metodologi (urut tampil). Kunci yang tak tercantum masuk "Lainnya". */
export const METHOD_GROUPS = Object.freeze([
  { id: 'judul', title: 'Judul slide', keys: ['title'] },
  { id: 'data', title: 'Data & periode', keys: ['sample_size', 'fieldwork_period', 'province_count', 'data_summary'] },
  { id: 'desain-online', title: 'Desain & catatan survei', keys: ['design_notes', 'population_sources'] },
  {
    id: 'desain-tatap',
    title: 'Desain sampel',
    keys: ['population', 'sampling_method', 'confidence_level', 'moe', 'coverage', 'interview_method'],
  },
  { id: 'kualitas', title: 'Kontrol kualitas', keys: ['quality_control'] },
  { id: 'tabel', title: 'Tabel di slide metodologi', keys: ['wave_history', 'sample_profile', 'province_table'] },
  { id: 'catatan', title: 'Pembobotan & catatan', keys: ['weighting_note', 'extra_notes'] },
]);

const HELP = {
  design_notes: 'Gunakan **tebal** dan *miring* untuk penekanan.',
  extra_notes: 'Poin tambahan di slide metodologi.',
  weighting_note: COPY.weightingHelp,
};

function shortValue(v) {
  if (v === undefined) return '';
  if (Array.isArray(v)) return `${v.length} poin`;
  if (isPlainObject(v)) return formatPeriod(v, 'method') || '';
  const s = String(v);
  return s.length > 60 ? `${s.slice(0, 59)}…` : s;
}

/**
 * Tab "Metodologi": isian dikelompokkan, hanya yang berlaku untuk mode survei
 * saat ini (methodology §8.4). Isian mode lain tetap tersimpan dan didaftar di
 * bagian lipat "Isian mode lain".
 *
 * Persentase laporan tidak dibobot: satu-satunya isian terkait adalah catatan
 * pembobotan bebas.
 *
 * @param {{ canEdit: boolean, bundle: object, draft: object, resolved: object, meta?: object,
 *           errors: Record<string,string>, actions: { setEntry } }} props
 */
export default function MethodologyTab({ canEdit, bundle, draft, resolved, meta, errors = {}, actions }) {
  const mode = effectiveMode(draft);
  const specs = (Array.isArray(bundle.field_specs) ? bundle.field_specs : []).filter((s) => s.group === 'methodology');
  const fields = (resolved && resolved.methodology && resolved.methodology.fields) || {};
  const entries = isPlainObject(draft.methodology_fields) ? draft.methodology_fields : {};
  const stats = bundle.stats || {};
  const byKey = new Map(specs.map((s) => [s.key, s]));
  const listed = new Set(METHOD_GROUPS.flatMap((g) => g.keys));
  const groups = [
    ...METHOD_GROUPS,
    { id: 'lain', title: 'Lainnya', keys: specs.map((s) => s.key).filter((k) => !listed.has(k)) },
  ];
  const otherMode = specs.filter((s) => !isApplicable(s, mode) && isPlainObject(entries[s.key]));

  function extraFor(spec, field) {
    if (spec.key === 'fieldwork_period') {
      const sched = stats.schedule;
      const current = isPlainObject(entries.fieldwork_period) && entries.fieldwork_period.value !== undefined
        ? entries.fieldwork_period.value
        : field && field.auto_value;
      const schedRange = sched && sched.start ? { start: sched.start, end: sched.end || sched.start } : null;
      return (
        <>
          {resolved && resolved.period && (
            <p className={HINT}>
              Tampil: {resolved.period.text_method} · sampul: {resolved.period.text_cover}
            </p>
          )}
          {canEdit && schedRange && !deepEqual(schedRange, current) && (
            <button
              type="button"
              className={`${BTN_SECONDARY_SM} self-start`}
              onClick={() => actions.setEntry('methodology_fields', 'fieldwork_period', { value: schedRange })}
            >
              Pakai jadwal survei ({formatPeriod(schedRange, 'method')})
            </button>
          )}
        </>
      );
    }
    if (spec.key === 'quality_control' && mode === 'tatap_muka' && Number.isFinite(stats.reviewed_count) && stats.n_valid > 0) {
      return (
        <p className="text-xs text-gray-600">
          {fmtCount(stats.reviewed_count)} dari {fmtCount(stats.n_valid)} respons ({fmtDec((stats.reviewed_count * 100) / stats.n_valid)}%) sudah direview di dasbor.
        </p>
      );
    }
    if (spec.key === 'wave_history' && field && field.auto_value !== true) {
      return (
        <TabLink target={{ tab: 'gelombang' }} className={`${BTN_LINK} self-start`}>
          Hubungkan gelombang di tab Gelombang
        </TabLink>
      );
    }
    if (spec.key === 'extra_notes' && meta && meta.upgraded && isPlainObject(entries.extra_notes)) {
      return <p className="text-xs text-gray-600">{COPY.legacyNotes}</p>;
    }
    return null;
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      {groups.map((g) => {
        const groupSpecs = g.keys.map((k) => byKey.get(k)).filter((s) => s && isApplicable(s, mode));
        if (!groupSpecs.length) return null;
        const titleId = `metodologi-${g.id}`;
        return (
          <section key={g.id} className={CARD} aria-labelledby={titleId}>
            <h2 id={titleId} className={CARD_TITLE}>{g.title}</h2>
            {groupSpecs.map((spec) => (
              <AutoField
                key={spec.key}
                spec={spec}
                mode={mode}
                field={fields[spec.key]}
                entry={entries[spec.key]}
                onChange={(entry) => actions.setEntry('methodology_fields', spec.key, entry)}
                error={errors[`methodology_fields.${spec.key}`]}
                readOnly={!canEdit}
                help={HELP[spec.key]}
              >
                {extraFor(spec, fields[spec.key])}
              </AutoField>
            ))}
          </section>
        );
      })}

      {otherMode.length > 0 && (
        <details className={CARD}>
          <summary className="cursor-pointer text-sm font-semibold text-gray-800">
            {COPY.otherModeFields} ({otherMode.length})
          </summary>
          <ul className="flex flex-col gap-2">
            {otherMode.map((spec) => {
              const e = entries[spec.key];
              return (
                <li key={spec.key} className="flex flex-wrap items-center justify-between gap-2 text-sm text-gray-800">
                  <span className="min-w-0">
                    <span className="font-medium">{specLabel(spec, spec.modes && spec.modes[0])}</span>
                    {e.value !== undefined ? `: ${shortValue(e.value)}` : e.hidden ? ': disembunyikan' : ''}
                  </span>
                  {canEdit && (
                    <button
                      type="button"
                      className={BTN_SECONDARY_SM}
                      onClick={() => actions.setEntry('methodology_fields', spec.key, undefined)}
                    >
                      {COPY.removeEntry}
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </details>
      )}
    </div>
  );
}
