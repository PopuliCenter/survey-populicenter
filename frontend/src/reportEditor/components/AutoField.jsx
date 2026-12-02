import { useState } from 'react';
import ListField from './ListField';
import StatusDot from './StatusDot';
import { COPY, splitMarkup } from '../copy';
import { fmtCount, fmtDec, parseIdNumber, roundHalfUp } from '../format';
import { deepEqual } from '../state/configPatch';
import { isBlankValue, specAutoKind, specLabel } from '../state/validate';
import { BTN_LINK, CHECKBOX, HINT, INPUT, INPUT_INVALID, LABEL } from '../styles';

/**
 * AutoField — satu isian sampul/metodologi dengan pola Otomatis ↔ Diubah manual
 * (methodology §8.2). Entri tersimpan `{ value?, hidden? }`: tanpa `value` =
 * OTOMATIS; "Kembali ke otomatis" menghapus `value`.
 *
 *   Label · [● Otomatis | ● Teks baku | ● Diubah manual]      [x] Tampil di slide
 *   [ input … ]
 *   Sumber: …                       ← saat otomatis
 *   Kembali ke otomatis (…)         ← saat manual
 *   peringatan (kuning) / galat (merah)
 *
 * Nilai otomatis datang dari server (ResolvedField hasil /resolve); klien tidak
 * menghitungnya. Mengetik nilai yang sama persis dengan nilai otomatis lalu
 * meninggalkan isian mengembalikannya ke otomatis.
 *
 * @param {object} props
 * @param {object} props.spec — FIELD_SPECS (bundle.field_specs[i])
 * @param {'online'|'tatap_muka'} props.mode — mode efektif
 * @param {object} [props.field] — ResolvedField (resolved.cover/methodology.fields[key])
 * @param {{value?: any, hidden?: true}} [props.entry]
 * @param {(entry: object|undefined) => void} props.onChange
 * @param {string} [props.error]
 * @param {boolean} [props.readOnly]
 * @param {string} [props.help] — ganti teks bantuan spec (markah **tebal** / *miring*)
 * @param {React.ReactNode} [props.children] — info tambahan di bawah isian
 * @param {string} [props.domId] — id elemen isian (bawaan `field-<cover|methodology>-<key>`)
 */
export default function AutoField({ spec, mode, field, entry, onChange, error, readOnly = false, help, children, domId: domIdProp }) {
  const group = spec.group === 'cover' ? 'cover' : 'methodology';
  const domId = domIdProp || `field-${group}-${spec.key}`;
  const label = specLabel(spec, mode);
  const autoKind = specAutoKind(spec, mode);
  const hasValue = !!entry && entry.value !== undefined;
  const hidden = !!entry && entry.hidden === true;
  const autoValue = field ? field.auto_value : undefined;
  const hasAuto = autoKind !== 'none' && autoValue !== null && autoValue !== undefined;
  const value = hasValue ? entry.value : autoValue;
  const isToggle = spec.kind === 'toggle';
  // Nilai manual kosong → server membuangnya saat Simpan (kembali otomatis), kecuali
  // teks allowEmpty (mis. label mode sampul: "" = tanpa label). methodology §8.2.
  const blankManual = hasValue && autoKind !== 'none' && isBlankValue(spec.kind, entry.value)
    && !(spec.allowEmpty && (spec.kind === 'text' || spec.kind === 'textarea'));

  const emit = (next) => {
    const out = {};
    if (next.value !== undefined) out.value = next.value;
    if (next.hidden) out.hidden = true;
    onChange(Object.keys(out).length ? out : undefined);
  };
  const setValue = (v) => emit({ value: v, hidden });
  const reset = () => emit({ hidden });
  const setHidden = (h) => emit({ value: hasValue ? entry.value : undefined, hidden: h });
  /** Nilai sama dengan otomatis → kembali otomatis (tak menyimpan override percuma). */
  const settle = (v) => {
    if (autoKind !== 'none' && hasAuto && deepEqual(v, autoValue)) reset();
    else setValue(v);
  };

  const helpText = help !== undefined ? help : spec.help;
  const warnings = (field && Array.isArray(field.warnings) ? field.warnings : []).filter((w) => w && w.message);
  const errId = `${domId}-error`;
  const helpId = `${domId}-help`;
  const metaId = `${domId}-meta`;
  const describedBy = [error ? errId : null, helpText ? helpId : null, metaId].filter(Boolean).join(' ');
  const inputCls = `${INPUT} ${error ? INPUT_INVALID : ''}`;
  const common = {
    'aria-invalid': error ? 'true' : undefined,
    'aria-describedby': describedBy,
    disabled: readOnly,
  };

  let control = null;
  switch (spec.kind) {
    case 'text':
    case 'textarea':
      control = (
        <TextControl
          id={domId}
          multiline={spec.kind === 'textarea'}
          value={typeof value === 'string' ? value : value == null ? '' : String(value)}
          placeholder={spec.placeholder || (hasAuto ? undefined : 'Isi manual')}
          className={inputCls}
          common={common}
          onText={(v) => {
            if (autoKind === 'none' && v === '') reset();
            else setValue(v);
          }}
          onBlurText={(v) => {
            if (hasValue && hasAuto && typeof autoValue === 'string' && v.trim() === autoValue.trim()) reset();
          }}
        />
      );
      break;
    case 'int':
    case 'pct':
      control = (
        <NumberControl
          id={domId}
          kind={spec.kind}
          value={value}
          isManual={hasValue}
          className={inputCls}
          common={common}
          onNumber={(raw) => {
            if (raw.trim() === '') {
              reset();
              return;
            }
            const n = parseIdNumber(raw, { integer: spec.kind === 'int' });
            setValue(n === null ? raw : n);
          }}
          onCommit={() => {
            if (hasValue && hasAuto && typeof entry.value === 'number' && entry.value === autoValue) reset();
          }}
        />
      );
      break;
    case 'select': {
      const opts = Array.isArray(spec.options) ? spec.options : [];
      const optValue = (o) => (o && typeof o === 'object' ? o.value : o);
      const optLabel = (o) => {
        if (o && typeof o === 'object') return o.label;
        return spec.key === 'confidence_level' ? `${o}%` : String(o);
      };
      control = (
        <select
          id={domId}
          value={value === undefined || value === null ? '' : String(value)}
          onChange={(e) => {
            const opt = opts.find((o) => String(optValue(o)) === e.target.value);
            if (opt !== undefined) settle(optValue(opt));
          }}
          className={inputCls}
          {...common}
        >
          {!opts.some((o) => String(optValue(o)) === String(value)) && <option value="">—</option>}
          {opts.map((o) => (
            <option key={String(optValue(o))} value={String(optValue(o))}>{optLabel(o)}</option>
          ))}
        </select>
      );
      break;
    }
    case 'daterange': {
      const v = value && typeof value === 'object' ? value : { start: '', end: '' };
      const setRange = (next) => settle({ start: next.start || '', end: next.end || '' });
      control = (
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="flex flex-col gap-1 text-xs text-gray-700">
            Mulai
            <input
              id={domId}
              type="date"
              value={v.start || ''}
              onChange={(e) => setRange({ ...v, start: e.target.value })}
              className={inputCls}
              {...common}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs text-gray-700">
            Selesai
            <input
              id={`${domId}-end`}
              type="date"
              value={v.end || ''}
              onChange={(e) => setRange({ ...v, end: e.target.value })}
              className={inputCls}
              {...common}
            />
          </label>
        </div>
      );
      break;
    }
    case 'list': {
      const items = Array.isArray(value) ? value : [];
      control = (
        <ListField
          id={domId}
          label={label}
          items={items}
          readOnly={readOnly}
          maxItems={spec.maxItems || 20}
          minItems={spec.minItems || 0}
          invalid={!!error}
          describedBy={describedBy}
          placeholder={spec.placeholder}
          onChange={(next) => {
            if (!next.length) reset();
            else settle(next);
          }}
        />
      );
      break;
    }
    case 'lines': {
      const lines = Array.isArray(value) ? value : [];
      const warn = spec.warnLength || 28;
      const setLine = (i, text) => {
        const next = [lines[0] || '', lines[1] || ''];
        next[i] = text;
        while (next.length && next[next.length - 1] === '') next.pop();
        settle(next);
      };
      control = (
        <div className="flex flex-col gap-2">
          {[0, 1].map((i) => {
            const t = lines[i] || '';
            return (
              <label key={i} className="flex flex-col gap-1 text-xs text-gray-700">
                <span className="flex items-center justify-between gap-2">
                  <span>Baris {i + 1}{i === 1 ? ' (opsional)' : ''}</span>
                  <span className={t.length > warn ? 'font-medium text-amber-700' : 'text-gray-500'}>{t.length}/{warn}</span>
                </span>
                <input
                  id={i === 0 ? domId : `${domId}-2`}
                  type="text"
                  value={t}
                  onChange={(e) => setLine(i, e.target.value)}
                  className={inputCls}
                  {...common}
                />
              </label>
            );
          })}
        </div>
      );
      break;
    }
    case 'toggle': {
      const autoOn = autoValue === true;
      control = (
        <label className="inline-flex items-center gap-2 text-sm text-gray-800">
          <input
            id={domId}
            type="checkbox"
            className={CHECKBOX}
            checked={autoOn && !hidden}
            disabled={readOnly || !autoOn}
            onChange={(e) => setHidden(!e.target.checked)}
            aria-describedby={describedBy}
          />
          {COPY.field.showOnSlide}
        </label>
      );
      break;
    }
    default:
      control = <p className="text-sm text-gray-600">{String(value ?? '—')}</p>;
  }

  const chip = isToggle || autoKind === 'none'
    ? null
    : hasValue
      ? <Chip tone="manual">{COPY.field.manual}</Chip>
      : <Chip>{autoKind === 'boilerplate' ? COPY.field.boilerplate : COPY.field.auto}</Chip>;

  const showHideSwitch = spec.hideable && !isToggle;
  const labelFor = ['list', 'lines', 'toggle'].includes(spec.kind) ? undefined : domId;
  const LabelTag = labelFor ? 'label' : 'span';

  return (
    <div className={`flex flex-col gap-1.5 min-w-0 ${hidden && !isToggle ? 'opacity-80' : ''}`} id={`${domId}-wrap`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 min-w-0">
          <LabelTag {...(labelFor ? { htmlFor: labelFor } : {})} id={`${domId}-label`} className={LABEL}>{label}</LabelTag>
          {chip}
        </div>
        {showHideSwitch && (
          <label className="inline-flex items-center gap-2 text-xs text-gray-700">
            <input
              type="checkbox"
              className={CHECKBOX}
              checked={!hidden}
              disabled={readOnly}
              onChange={(e) => setHidden(!e.target.checked)}
              aria-label={`${label}: ${COPY.field.showOnSlide}`}
            />
            {COPY.field.showOnSlide}
          </label>
        )}
      </div>
      {['list', 'lines'].includes(spec.kind)
        ? <div role="group" aria-labelledby={`${domId}-label`}>{control}</div>
        : control}
      <div id={metaId} className="flex flex-col gap-1">
        {!hasValue && !isToggle && autoKind !== 'none' && (
          hasAuto
            ? field && field.source && <p className={HINT}>{COPY.field.source}: {field.source}</p>
            : <p className={HINT}>{COPY.field.noAuto}</p>
        )}
        {isToggle && field && field.source && <p className={HINT}>{field.source}</p>}
        {blankManual && <p className={HINT}>{COPY.field.emptyMeansAuto}</p>}
        {hasValue && autoKind !== 'none' && !readOnly && (
          <button type="button" onClick={reset} className={`${BTN_LINK} self-start text-left`}>
            {autoKind === 'boilerplate'
              ? COPY.field.resetBoilerplate
              : `${COPY.field.resetAuto}${shortDisplay(field, spec) ? ` (${shortDisplay(field, spec)})` : ''}`}
          </button>
        )}
        {warnings.map((w) => (
          w.level === 'warning'
            ? <StatusDot key={`${w.code}-${w.message}`} tone="warning">{w.message}</StatusDot>
            : <p key={`${w.code}-${w.message}`} className="text-xs text-gray-600">{w.message}</p>
        ))}
        {children}
      </div>
      {helpText && <p id={helpId} className={HINT}><Markup text={helpText} /></p>}
      {error && <p id={errId} className="text-xs font-medium text-red-700">{error}</p>}
    </div>
  );
}

function Chip({ tone, children }) {
  const cls = tone === 'manual' ? 'bg-primary-50 text-primary-700' : 'bg-gray-100 text-gray-700';
  const dot = tone === 'manual' ? 'bg-primary-600' : 'bg-gray-500';
  return (
    <span className={`inline-flex items-center gap-1.5 rounded px-1.5 py-0.5 text-2xs font-medium ${cls}`}>
      <span className={`h-1.5 w-1.5 rounded-full ${dot}`} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Teks bermarkah sederhana (**tebal**, *miring*) → elemen. */
export function Markup({ text }) {
  return splitMarkup(text).map((p, i) => {
    if (p.bold) return <strong key={i} className="font-semibold">{p.text}</strong>;
    if (p.italic) return <em key={i}>{p.text}</em>;
    return <span key={i}>{p.text}</span>;
  });
}

function shortDisplay(field, spec) {
  if (!field) return '';
  const d = field.auto_display;
  if (d === null || d === undefined || d === '') return '';
  if (Array.isArray(d)) return spec.kind === 'lines' ? d.join(' / ') : `${d.length} poin`;
  const s = String(d);
  return s.length > 48 ? `${s.slice(0, 47)}…` : s;
}

function TextControl({ id, multiline, value, placeholder, className, common, onText, onBlurText }) {
  const props = {
    id,
    value,
    placeholder,
    className,
    onChange: (e) => onText(e.target.value),
    onBlur: (e) => onBlurText(e.target.value),
    ...common,
  };
  return multiline ? <textarea rows={3} {...props} /> : <input type="text" {...props} />;
}

/** Tampilan angka di isian: bilangan bulat "1.230"; persen "2,8" / manual "2,83". */
function formatNumberInput(kind, v, isManual) {
  if (typeof v === 'string') return v;
  if (typeof v !== 'number' || !Number.isFinite(v)) return '';
  if (kind === 'int') return fmtCount(v);
  if (!isManual) return fmtDec(v, 1);
  return String(roundHalfUp(v, 2)).replace('.', ',');
}

function NumberControl({ id, kind, value, isManual, className, common, onNumber, onCommit }) {
  const [text, setText] = useState(null);
  const shown = text !== null ? text : formatNumberInput(kind, value, isManual);
  const input = (
    <input
      id={id}
      type="text"
      inputMode={kind === 'int' ? 'numeric' : 'decimal'}
      value={shown}
      onFocus={() => setText(formatNumberInput(kind, value, isManual))}
      onChange={(e) => {
        setText(e.target.value);
        onNumber(e.target.value);
      }}
      onBlur={() => {
        setText(null);
        onCommit();
      }}
      className={className}
      {...common}
    />
  );
  if (kind !== 'pct') return input;
  return (
    <div className="flex items-center gap-2">
      <span className="text-sm text-gray-700" aria-hidden="true">±</span>
      <div className="w-32">{input}</div>
      <span className="text-sm text-gray-700" aria-hidden="true">%</span>
    </div>
  );
}
