import StatusDot from './StatusDot';
import { normalizeWhitespace } from '../format';
import { COPY } from '../copy';
import { BTN_LINK, BTN_SECONDARY_SM } from '../styles';

/**
 * NarrativeEditor — narasi slide, terisi otomatis dan bisa diubah manual.
 *
 * Kontrak (PLAN §5 WP0, dibekukan):
 *   - `value` null = memakai narasi otomatis; textarea tetap terisi `autoText`.
 *   - Mengetik teks yang (setelah normalisasi spasi) sama dengan `autoText`
 *     memanggil onChange(null) — kembali otomatis, tidak disimpan sebagai manual.
 *   - `stale` (data berubah sejak narasi manual ditulis) menampilkan kotak kuning
 *     dengan [Pakai narasi otomatis] → onUseAuto() dan [Tetap pakai narasi saya] →
 *     onKeepMine() (pemanggil memperbarui basis_hash).
 *   - `readOnly` menampilkan teks biasa, bukan textarea nonaktif.
 *
 * Tambahan opsional (tidak mengubah kontrak):
 *   - `legacy`: narasi manual dari pengaturan lama (tanpa basis_hash) → catatan netral.
 *   - `label`: label isian (bawaan "Narasi").
 *   - `error`: pesan galat (mis. narasi kosong / terlalu panjang).
 *
 * @param {object} props
 * @param {string} props.id
 * @param {string|null} props.autoText
 * @param {string|null} props.value
 * @param {boolean} [props.stale]
 * @param {(text: string|null) => void} props.onChange
 * @param {() => void} props.onUseAuto
 * @param {() => void} props.onKeepMine
 * @param {boolean} [props.readOnly]
 * @param {number} [props.softLimit=480]
 * @param {boolean} [props.legacy]
 * @param {string} [props.label]
 * @param {string} [props.error]
 */
export default function NarrativeEditor({
  id,
  autoText,
  value,
  stale = false,
  onChange,
  onUseAuto,
  onKeepMine,
  readOnly = false,
  softLimit = 480,
  legacy = false,
  label = COPY.narrative.label,
  error,
}) {
  const auto = autoText || '';
  const isCustom = value !== null && value !== undefined;
  const text = isCustom ? value : auto;
  const over = text.length > softLimit;
  const status = (
    <StatusDot tone={isCustom && stale ? 'warning' : 'neutral'}>
      {isCustom ? COPY.field.manual : COPY.field.auto}
    </StatusDot>
  );

  if (readOnly) {
    return (
      <div className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-medium text-gray-800">{label}</span>
          {status}
        </div>
        <p id={id} className="whitespace-pre-wrap text-sm text-gray-800">{text || '—'}</p>
      </div>
    );
  }

  function handleChange(e) {
    const next = e.target.value;
    onChange(normalizeWhitespace(next) === normalizeWhitespace(auto) ? null : next);
  }

  const describedBy = [`${id}-count`, error ? `${id}-error` : null].filter(Boolean).join(' ');

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label htmlFor={id} className="text-sm font-medium text-gray-800">{label}</label>
        {status}
      </div>
      <textarea
        id={id}
        value={text}
        onChange={handleChange}
        rows={5}
        placeholder={COPY.narrative.empty}
        aria-describedby={describedBy}
        aria-invalid={error ? 'true' : undefined}
        className={`w-full border rounded-lg px-3 py-2 text-sm focus:outline-none focus:ring-2 ${error ? 'border-red-500 focus:ring-red-300' : 'border-gray-300 focus:ring-primary-400'}`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2 text-2xs">
        <span id={`${id}-count`} className={over ? 'font-medium text-amber-700' : 'text-gray-500'}>
          {text.length} / ±{softLimit} karakter
        </span>
        {isCustom && !stale && (
          <button type="button" onClick={onUseAuto} className={BTN_LINK}>
            {COPY.narrative.reset}
          </button>
        )}
      </div>
      {error && <p id={`${id}-error`} className="text-xs text-red-700">{error}</p>}
      {isCustom && legacy && !stale && (
        <p className="text-xs text-gray-600">{COPY.narrative.legacy}</p>
      )}
      {isCustom && stale && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">
          <p>{COPY.narrative.stale}</p>
          <blockquote className="border-l-2 border-amber-300 pl-2 text-gray-800">{auto || '—'}</blockquote>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={onUseAuto} className={BTN_SECONDARY_SM}>{COPY.narrative.useAuto}</button>
            <button type="button" onClick={onKeepMine} className={BTN_SECONDARY_SM}>{COPY.narrative.keepMine}</button>
          </div>
        </div>
      )}
    </div>
  );
}
