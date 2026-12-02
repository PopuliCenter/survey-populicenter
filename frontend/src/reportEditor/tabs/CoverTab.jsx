import AutoField from '../components/AutoField';
import StatusDot from '../components/StatusDot';
import CoverMapPicker from '../cover/CoverMapPicker';
import { TabLink } from '../components/EditorTabs';
import { COPY } from '../copy';
import { effectiveMode } from '../state/validate';
import { BTN_LINK, CARD, CARD_TITLE, CHECKBOX, HINT, INPUT, INPUT_INVALID } from '../styles';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const MODES = [
  { id: 'online', title: COPY.mode.online, hint: COPY.mode.onlineHint },
  { id: 'tatap_muka', title: COPY.mode.tatap, hint: COPY.mode.tatapHint },
];

/**
 * Tab "Sampul & Umum": jenis survei, isian sampul (AutoField), peta sampul,
 * label rahasia, kode gelombang (baca saja), dan pratinjau teks berulang.
 *
 * @param {{ surveyId: string, canEdit: boolean, bundle: object, draft: object, saved: object,
 *           resolved: object, errors: Record<string,string>,
 *           actions: { setKey, setEntry, setCoverMap } }} props
 */
export default function CoverTab({ surveyId, canEdit, bundle, draft, saved, resolved, errors = {}, actions }) {
  const mode = effectiveMode(draft);
  const specs = (Array.isArray(bundle.field_specs) ? bundle.field_specs : []).filter((s) => s.group === 'cover');
  const fields = (resolved && resolved.cover && resolved.cover.fields) || {};
  const cover = isPlainObject(draft.cover) ? draft.cover : {};
  const savedCover = isPlainObject(saved && saved.cover) ? saved.cover : {};
  const conf = isPlainObject(draft.confidential) ? draft.confidential : {};
  const confEnabled = conf.enabled !== false;
  const confText = typeof conf.text === 'string' ? conf.text : '';
  const waveCode = (resolved && resolved.wave_code) || (bundle.current_wave && bundle.current_wave.code) || '—';
  const waveManual = !!(draft.waves && draft.waves.current_code);
  const periodText = resolved && resolved.cover ? resolved.cover.period_text : null;
  const footerText = resolved ? resolved.footer_text : null;

  function setConfidential(next) {
    const out = {};
    if (next.enabled === false) out.enabled = false;
    if (typeof next.text === 'string' && next.text.trim() && next.text !== COPY.confidential.defaultText) out.text = next.text;
    actions.setKey('confidential', Object.keys(out).length ? out : undefined);
  }

  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <section className={CARD} aria-labelledby="sampul-mode-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="sampul-mode-title" className={CARD_TITLE}>{COPY.mode.title}</h2>
          {draft.mode
            ? canEdit && (
              <button type="button" className={BTN_LINK} onClick={() => actions.setKey('mode', undefined)}>
                {COPY.field.resetAuto}
              </button>
            )
            : <StatusDot tone="neutral">{COPY.field.auto}</StatusDot>}
        </div>
        <div role="radiogroup" aria-labelledby="sampul-mode-title" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {MODES.map((m) => {
            const checked = draft.mode === m.id;
            return (
              <label
                key={m.id}
                className={`flex cursor-pointer gap-3 rounded-lg border p-3 ${checked ? 'border-primary-500 bg-primary-50' : 'border-gray-200 hover:bg-gray-50'}`}
              >
                <input
                  type="radio"
                  name="report-mode"
                  value={m.id}
                  checked={checked}
                  disabled={!canEdit}
                  onChange={() => actions.setKey('mode', m.id)}
                  className="mt-0.5 h-4 w-4 border-gray-300 text-primary-600 focus:ring-primary-400"
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm font-medium text-gray-900">{m.title}</span>
                  <span className="text-xs text-gray-600">{m.hint}</span>
                </span>
              </label>
            );
          })}
        </div>
        {!draft.mode && <p className="text-xs text-gray-700">{COPY.mode.unset}</p>}
        <p className={HINT}>{COPY.mode.helper}</p>
        {errors.mode && <p className="text-xs font-medium text-red-700">{errors.mode}</p>}
      </section>

      <section className={CARD} aria-labelledby="sampul-cover-title">
        <h2 id="sampul-cover-title" className={CARD_TITLE}>Sampul</h2>
        {specs.map((spec) => (
          <AutoField
            key={spec.key}
            spec={spec}
            mode={mode}
            field={fields[spec.key]}
            entry={cover[spec.key]}
            onChange={(entry) => actions.setEntry('cover', spec.key, entry)}
            error={errors[`cover.${spec.key}`]}
            readOnly={!canEdit}
          />
        ))}
        <div className="flex flex-col gap-1 rounded-lg bg-gray-50 px-3 py-2 text-xs text-gray-700">
          <p>Sampul: PERIODE SURVEI · {periodText || '—'}</p>
          <p>Footer tiap slide: {footerText || '—'}</p>
        </div>
      </section>

      <section className={CARD} aria-labelledby="sampul-map-title">
        <h2 id="sampul-map-title" className={CARD_TITLE}>{COPY.coverMap.title}</h2>
        <CoverMapPicker
          surveyId={surveyId}
          value={cover.map}
          savedValue={savedCover.map}
          initialPreview={bundle.cover_map || null}
          onChange={(map) => actions.setCoverMap(map)}
          readOnly={!canEdit}
          error={errors['cover.map']}
        />
      </section>

      <section className={CARD} aria-labelledby="sampul-conf-title">
        <h2 id="sampul-conf-title" className={CARD_TITLE}>{COPY.confidential.title}</h2>
        <label className="inline-flex items-center gap-2 text-sm text-gray-800">
          <input
            type="checkbox"
            className={CHECKBOX}
            checked={confEnabled}
            disabled={!canEdit}
            onChange={(e) => setConfidential({ enabled: e.target.checked ? undefined : false, text: confText })}
          />
          {COPY.confidential.toggle}
        </label>
        <details className="text-sm">
          <summary className="cursor-pointer text-xs font-medium text-gray-700">Lanjutan</summary>
          <label className="mt-2 flex flex-col gap-1 text-xs text-gray-700">
            {COPY.confidential.text}
            <input
              type="text"
              value={confText}
              placeholder={COPY.confidential.defaultText}
              disabled={!canEdit}
              onChange={(e) => setConfidential({ enabled: confEnabled ? undefined : false, text: e.target.value })}
              aria-invalid={errors.confidential ? 'true' : undefined}
              className={`${INPUT} ${errors.confidential ? INPUT_INVALID : ''}`}
            />
          </label>
        </details>
        {errors.confidential && <p className="text-xs font-medium text-red-700">{errors.confidential}</p>}
      </section>

      <section className={CARD} aria-labelledby="sampul-wave-title">
        <h2 id="sampul-wave-title" className={CARD_TITLE}>Kode gelombang</h2>
        <div className="flex flex-wrap items-center gap-3">
          <span className="text-sm font-medium text-gray-900">{waveCode}</span>
          <StatusDot tone="neutral">{waveManual ? COPY.field.manual : COPY.field.auto}</StatusDot>
          <TabLink target={{ tab: 'gelombang' }}>Atur di tab Gelombang</TabLink>
        </div>
        <p className={HINT}>Dipakai di grafik tren dan tabel riwayat gelombang, mis. &quot;Nov II 26&quot;.</p>
      </section>
    </div>
  );
}
