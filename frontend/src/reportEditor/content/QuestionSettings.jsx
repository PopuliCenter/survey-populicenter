import AutoField from '../components/AutoField';
import NarrativeEditor from '../components/NarrativeEditor';
import DataGlance from './DataGlance';
import { CHART_LABELS, SORT_LABELS } from '../contracts';
import { COPY } from '../copy';
import { CHECKBOX, HINT, INPUT, INPUT_INVALID, LABEL } from '../styles';

/** Tipe yang bisa mendapat kurung jumlah 2 teratas/terbawah (skala Likert, bukan pilihan ganda). */
const BRACKET_TYPES = new Set(['single_choice', 'rating_scale', 'numeric_scale']);

const TITLE_SPEC = Object.freeze({
  group: 'question', key: 'title', kind: 'text', label: 'Judul slide', auto_kind: 'derived', maxLength: 120, allowEmpty: false,
});
const TEXT_SPEC = Object.freeze({
  group: 'question', key: 'question_text', kind: 'textarea', label: 'Teks pertanyaan di slide', auto_kind: 'derived', maxLength: 500,
  allowEmpty: false,
});

/** Nilai tri-state `hidden` untuk select: 'auto' | 'show' | 'hide'. */
export function hiddenChoice(settings) {
  if (settings && settings.hidden === true) return 'hide';
  if (settings && settings.hidden === false) return 'show';
  return 'auto';
}

/**
 * QuestionSettings — panel pengaturan satu pertanyaan (dibuka dari baris di
 * tab Isi Laporan): judul & teks di slide, jenis grafik, urutan kategori, tren
 * gelombang, kurung jumlah, tampil/sembunyi, ringkasan data, dan narasi.
 *
 * @param {object} props
 * @param {object} props.question — bundle.questions[i]
 * @param {object} props.settings — draft.questions[qid] (atau {})
 * @param {string} props.autoTitle — judul otomatis menurut bagian saat ini
 * @param {{ autoText: string, value: string|null, stale: boolean, legacy: boolean }} props.narrative
 * @param {Record<string,string>} [props.errors]
 * @param {boolean} [props.readOnly]
 * @param {(patch: object) => void} props.onSet
 * @param {(text: string|null) => void} props.onNarrative
 * @param {() => void} props.onKeepMine
 */
export default function QuestionSettings({
  question,
  settings = {},
  autoTitle,
  narrative,
  errors = {},
  readOnly = false,
  onSet,
  onNarrative,
  onKeepMine,
}) {
  const q = question;
  const base = `q-${q.id}`;
  const chartOptions = Array.isArray(q.chart_options) && q.chart_options.length ? q.chart_options : ['auto'];
  const sortOptions = Array.isArray(q.sort_options) && q.sort_options.length ? q.sort_options : ['auto'];
  const matched = Number.isFinite(q.matched_waves) ? q.matched_waves : 0;
  const chart = settings.chart || 'auto';
  const sort = settings.sort || 'auto';
  const autoHidden = !!(q.auto && q.auto.hidden);
  const err = (k) => errors[`questions.${q.id}.${k}`];

  const entryOf = (k) => (typeof settings[k] === 'string' ? { value: settings[k] } : undefined);
  const select = (id, label, value, options, onChange, extra) => (
    <label htmlFor={id} className="flex flex-col gap-1.5 min-w-0">
      <span className={LABEL}>{label}</span>
      <select
        id={id}
        value={value}
        disabled={readOnly}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={extra && extra.error ? 'true' : undefined}
        className={`${INPUT} ${extra && extra.error ? INPUT_INVALID : ''}`}
      >
        {options}
      </select>
      {extra && extra.hint && <span className={HINT}>{extra.hint}</span>}
      {extra && extra.error && <span className="text-xs font-medium text-red-700">{extra.error}</span>}
    </label>
  );

  return (
    <div className="flex flex-col gap-4 border-t border-gray-100 pt-3">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="flex min-w-0 flex-col gap-4">
          <AutoField
            domId={`field-${base}-title`}
            spec={TITLE_SPEC}
            mode="tatap_muka"
            field={{ auto_value: autoTitle, auto_display: autoTitle, source: 'Dari nama bagian', warnings: [] }}
            entry={entryOf('title')}
            onChange={(entry) => onSet({ title: entry ? entry.value : undefined })}
            error={err('title')}
            readOnly={readOnly}
            help="Huruf kapital, maks. 2 baris."
          />
          <AutoField
            domId={`field-${base}-question_text`}
            spec={TEXT_SPEC}
            mode="tatap_muka"
            field={{ auto_value: q.text || '', auto_display: q.text || '', source: 'Dari teks pertanyaan di kuesioner', warnings: [] }}
            entry={entryOf('question_text')}
            onChange={(entry) => onSet({ question_text: entry ? entry.value : undefined })}
            error={err('question_text')}
            readOnly={readOnly}
          />
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {select(`${base}-chart`, 'Jenis grafik', chart, chartOptions.map((c) => {
              const lineOff = c === 'line' && matched === 0 && chart !== 'line';
              return (
                <option key={c} value={c} disabled={lineOff}>
                  {CHART_LABELS[c] || c}{lineOff ? ` ${COPY.content.lineDisabled}` : ''}
                </option>
              );
            }), (v) => onSet({ chart: v === 'auto' ? undefined : v }), { error: err('chart') })}
            {select(`${base}-sort`, 'Urutan kategori', sort, sortOptions.map((s) => (
              <option key={s} value={s}>{SORT_LABELS[s] || s}</option>
            )), (v) => onSet({ sort: v === 'auto' ? undefined : v }), { error: err('sort') })}
            {select(`${base}-hidden`, 'Tampil di laporan', hiddenChoice(settings), [
              <option key="auto" value="auto">{`Otomatis (${autoHidden ? 'disembunyikan' : 'tampil'})`}</option>,
              <option key="show" value="show">Tampil</option>,
              <option key="hide" value="hide">Sembunyikan</option>,
            ], (v) => onSet({ hidden: v === 'auto' ? undefined : v === 'hide' }), {
              hint: autoHidden && hiddenChoice(settings) === 'auto'
                ? 'Otomatis disembunyikan: terlalu banyak nilai berbeda untuk dibuat grafik. Gunakan kelompok di Tabel Silang, atau pilih Tampil.'
                : undefined,
            })}
          </div>
          <div className="flex flex-col gap-2">
            <label className="inline-flex items-start gap-2 text-sm text-gray-800">
              <input
                type="checkbox"
                className={`${CHECKBOX} mt-0.5`}
                checked={settings.trend !== false && matched > 0}
                disabled={readOnly || matched === 0}
                onChange={(e) => onSet({ trend: e.target.checked ? undefined : false })}
              />
              <span>{COPY.content.trendToggle(matched)}</span>
            </label>
            {BRACKET_TYPES.has(q.type) && (
              <label className="inline-flex items-start gap-2 text-sm text-gray-800">
                <input
                  type="checkbox"
                  className={`${CHECKBOX} mt-0.5`}
                  checked={settings.brackets === 'hide'}
                  disabled={readOnly}
                  onChange={(e) => onSet({ brackets: e.target.checked ? 'hide' : undefined })}
                />
                <span>{COPY.content.hideBrackets}</span>
              </label>
            )}
          </div>
        </div>
        <DataGlance question={q} />
      </div>
      <NarrativeEditor
        id={`field-${base}-narrative`}
        autoText={narrative.autoText}
        value={narrative.value}
        stale={narrative.stale}
        legacy={narrative.legacy}
        error={errors[`narratives.${q.id}`]}
        readOnly={readOnly}
        onChange={onNarrative}
        onUseAuto={() => onNarrative(null)}
        onKeepMine={onKeepMine}
      />
    </div>
  );
}
