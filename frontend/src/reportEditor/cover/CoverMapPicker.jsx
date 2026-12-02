import { useEffect, useMemo, useRef, useState } from 'react';
import Icon from '../../components/Icon';
import StatusDot from '../components/StatusDot';
import CoverImageUpload from './CoverImageUpload';
import { apiError, getCoverMap, getCoverMapOptions, isAbortError } from '../api';
import { COVER_MAP_MAX_CODES, COVER_MAP_MODES, COVER_MAP_MODE_LABELS, COVER_ORANGE } from '../contracts';
import { COPY } from '../copy';
import { deepEqual } from '../state/configPatch';
import { HINT, INPUT, INPUT_INVALID, LABEL } from '../styles';

export const COVER_MAP_DEBOUNCE_MS = 300;
const MAX_LISTED = 60;
const SVG_VIEWBOX = '0 0 630 255.6';

/** CoverMapConfig → bentuk lengkap; tak ada / 'auto' → {mode:'auto'}. */
export function normalizeCoverMap(map) {
  if (!map || typeof map !== 'object' || !map.mode || map.mode === 'auto') return { mode: 'auto', codes: [], image: null };
  return {
    mode: map.mode,
    codes: Array.isArray(map.codes) ? map.codes.map(String) : [],
    image: map.image && typeof map.image === 'object' ? map.image : null,
  };
}

/**
 * CoverMapPicker — pilihan peta sampul (PLAN §3.10 / §5 WP5.4):
 * Otomatis · Nasional · Provinsi… · Kab/Kota… · Tanpa peta · Gambar sendiri…
 *
 * Pratinjau = <svg viewBox> dengan path oranye sampul, dari GET …/cover-map
 * (debounce 300 ms) atau `initialPreview` (bundle.cover_map) bila pilihan sama
 * dengan yang tersimpan. Nilai `undefined` = otomatis (entri cover.map dihapus).
 *
 * @param {{ surveyId: string, value?: object, savedValue?: object, initialPreview?: object|null,
 *           onChange: (map: object|undefined) => void, readOnly?: boolean, error?: string }} props
 */
export default function CoverMapPicker({ surveyId, value, savedValue, initialPreview = null, onChange, readOnly = false, error }) {
  const cur = normalizeCoverMap(value);
  const { mode, codes } = cur;
  const lastImage = useRef(cur.image);
  if (cur.image) lastImage.current = cur.image;

  const [options, setOptions] = useState(null);
  const [optionsError, setOptionsError] = useState(null);
  const needsOptions = mode === 'provinsi' || mode === 'kabkota';

  useEffect(() => {
    if (!needsOptions || options) return undefined;
    let alive = true;
    setOptionsError(null);
    getCoverMapOptions(surveyId)
      .then((d) => {
        if (alive) setOptions({ provinces: (d && d.provinces) || [], regencies: (d && d.regencies) || [] });
      })
      .catch((err) => {
        if (alive) setOptionsError(apiError(err, COPY.coverMap.optionsFailed).message || COPY.coverMap.optionsFailed);
      });
    return () => { alive = false; };
  }, [needsOptions, options, surveyId]);

  const isSaved = deepEqual(cur, normalizeCoverMap(savedValue));
  const codesKey = codes.join(',');
  const [preview, setPreview] = useState(() => (
    initialPreview && isSaved ? { status: 'ok', data: initialPreview } : { status: 'idle', data: null }
  ));

  useEffect(() => {
    if (mode === 'none' || mode === 'custom' || (needsOptions && !codesKey)) {
      setPreview({ status: 'idle', data: null });
      return undefined;
    }
    if (isSaved && initialPreview && initialPreview.kind === 'geo') {
      setPreview({ status: 'ok', data: initialPreview });
      return undefined;
    }
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setPreview((p) => ({ status: 'loading', data: p.data }));
    const t = setTimeout(async () => {
      try {
        const data = await getCoverMap(surveyId, { mode, codes: codesKey ? codesKey.split(',') : [] }, ctrl ? { signal: ctrl.signal } : undefined);
        setPreview({ status: 'ok', data });
      } catch (err) {
        if (!isAbortError(err)) setPreview({ status: 'error', data: null });
      }
    }, COVER_MAP_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
      if (ctrl) ctrl.abort();
    };
  }, [surveyId, mode, codesKey, needsOptions, isSaved, initialPreview]);

  function changeMode(next) {
    if (next === mode) return;
    if (next === 'auto') onChange(undefined);
    else if (next === 'custom') onChange({ mode: 'custom', codes: [], image: lastImage.current || null });
    else onChange({ mode: next, codes: [], image: null });
  }

  const data = preview.data;
  const geo = data && data.kind === 'geo' && data.path ? data : null;
  const unknown = geo && Array.isArray(geo.unknown) ? geo.unknown.filter(Boolean) : [];
  const selectId = `cover-map-mode-${surveyId}`;

  return (
    <div className="flex flex-col gap-3 min-w-0">
      <div className="flex flex-col gap-1.5">
        <label htmlFor={selectId} className={LABEL}>{COPY.coverMap.select}</label>
        <select
          id={selectId}
          value={mode}
          disabled={readOnly}
          onChange={(e) => changeMode(e.target.value)}
          aria-invalid={error ? 'true' : undefined}
          aria-describedby={error ? `${selectId}-error` : undefined}
          className={`${INPUT} ${error ? INPUT_INVALID : ''}`}
        >
          {COVER_MAP_MODES.map((m) => <option key={m} value={m}>{COVER_MAP_MODE_LABELS[m]}</option>)}
        </select>
      </div>

      {needsOptions && (
        options ? (
          <RegionPicker
            kind={mode}
            options={options}
            codes={codes}
            readOnly={readOnly}
            onChange={(next) => onChange({ mode, codes: next, image: null })}
          />
        ) : optionsError ? (
          <p role="alert" className="text-xs font-medium text-red-700">{optionsError}</p>
        ) : (
          <p role="status" className={HINT}>Memuat daftar wilayah…</p>
        )
      )}
      {needsOptions && !codes.length && <p className={HINT}>{COPY.coverMap.pickHint}</p>}

      {mode === 'custom' ? (
        <CoverImageUpload
          surveyId={surveyId}
          image={cur.image}
          readOnly={readOnly}
          onUploaded={(image) => {
            lastImage.current = image;
            onChange({ mode: 'custom', codes: [], image });
          }}
          onRemove={() => {
            lastImage.current = null;
            onChange({ mode: 'custom', codes: [], image: null });
          }}
        />
      ) : mode === 'none' ? (
        <p className="text-sm text-gray-700">{COPY.coverMap.none}</p>
      ) : (
        <div className="flex flex-col gap-2">
          <div className="bg-paper rounded-lg border border-gray-200 p-3">
            <div className="relative w-full" style={{ aspectRatio: '630 / 255.6' }}>
              {geo ? (
                <svg
                  viewBox={geo.viewBox || SVG_VIEWBOX}
                  role="img"
                  aria-label={COPY.coverMap.alt(geo.label || '')}
                  preserveAspectRatio="xMidYMid meet"
                  className="absolute inset-0 h-full w-full"
                  style={{ filter: 'drop-shadow(2px 2px 5px rgba(128,128,128,.45))' }}
                >
                  <path d={geo.path} fill={`#${COVER_ORANGE}`} />
                </svg>
              ) : (
                <span className="absolute inset-0 flex items-center justify-center text-xs text-paper-ink">
                  {preview.status === 'loading' ? COPY.coverMap.loading : preview.status === 'error' ? COPY.coverMap.failed : '—'}
                </span>
              )}
            </div>
          </div>
          {preview.status === 'loading' && geo && <p role="status" className={HINT}>{COPY.coverMap.loading}</p>}
          {preview.status === 'error' && <p role="alert" className="text-xs font-medium text-red-700">{COPY.coverMap.failed}</p>}
          {mode === 'auto' && geo && geo.label && <p className="text-sm text-gray-800">{COPY.coverMap.autoHint(geo.label)}</p>}
          {unknown.length > 0 && <StatusDot tone="warning">{COPY.coverMap.unknown(unknown.join(', '))}</StatusDot>}
          {geo && <p className={HINT}>{COPY.coverMap.credit}</p>}
        </div>
      )}
      {error && <p id={`${selectId}-error`} className="text-xs font-medium text-red-700">{error}</p>}
    </div>
  );
}

/** Pilih banyak wilayah (maks. 10) dengan pencarian. */
function RegionPicker({ kind, options, codes, readOnly, onChange }) {
  const [q, setQ] = useState('');
  const list = kind === 'provinsi' ? options.provinces : options.regencies;
  const provName = useMemo(() => new Map(options.provinces.map((p) => [String(p.code), p.name])), [options.provinces]);
  const byCode = useMemo(() => new Map(list.map((o) => [String(o.code), o])), [list]);
  const needle = q.trim().toLowerCase();
  const filtered = needle
    ? list.filter((o) => String(o.name).toLowerCase().includes(needle) || String(o.code).startsWith(needle))
    : list;
  const shown = filtered.slice(0, MAX_LISTED);
  const full = codes.length >= COVER_MAP_MAX_CODES;
  const placeholder = kind === 'provinsi' ? COPY.coverMap.searchProv : COPY.coverMap.searchKab;
  const toggle = (code, on) => onChange(on ? [...codes, code] : codes.filter((c) => c !== code));

  return (
    <div className="flex flex-col gap-2 min-w-0">
      {codes.length > 0 && (
        <ul aria-label="Wilayah terpilih" className="flex flex-wrap gap-2">
          {codes.map((c) => {
            const name = (byCode.get(c) && byCode.get(c).name) || c;
            return (
              <li key={c} className="inline-flex items-center gap-1 rounded-md border border-gray-300 bg-gray-50 py-0.5 pl-2 pr-1 text-xs text-gray-800">
                {name}
                {!readOnly && (
                  <button
                    type="button"
                    aria-label={`Hapus ${name}`}
                    onClick={() => toggle(c, false)}
                    className="rounded p-0.5 text-gray-600 hover:bg-gray-200 hover:text-gray-900 focus:outline-none focus:ring-2 focus:ring-gray-300"
                  >
                    <Icon name="close" className="h-3.5 w-3.5" />
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {!readOnly && (
        <>
          <input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder={placeholder}
            aria-label={placeholder}
            className={INPUT}
          />
          <div role="group" aria-label="Daftar wilayah" className="max-h-56 overflow-y-auto rounded-lg border border-gray-200">
            {shown.map((o) => {
              const code = String(o.code);
              const checked = codes.includes(code);
              const prov = kind === 'kabkota' ? provName.get(String(o.province_code)) : null;
              return (
                <label key={code} className="flex cursor-pointer items-center gap-2 border-b border-gray-100 px-3 py-1.5 text-sm text-gray-800 last:border-b-0 hover:bg-gray-50">
                  <input
                    type="checkbox"
                    className="h-4 w-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400"
                    checked={checked}
                    disabled={!checked && full}
                    onChange={(e) => toggle(code, e.target.checked)}
                  />
                  <span className="min-w-0 truncate">{o.name}</span>
                  {prov && <span className="shrink-0 text-2xs text-gray-500">{prov}</span>}
                </label>
              );
            })}
            {filtered.length === 0 && <p className="px-3 py-2 text-xs text-gray-600">Tidak ada wilayah yang cocok.</p>}
            {filtered.length > shown.length && (
              <p className="px-3 py-2 text-2xs text-gray-500">
                Ketik untuk mempersempit ({filtered.length - shown.length} wilayah lain).
              </p>
            )}
          </div>
          {full && <p className={HINT}>{COPY.coverMap.maxReached}</p>}
        </>
      )}
    </div>
  );
}
