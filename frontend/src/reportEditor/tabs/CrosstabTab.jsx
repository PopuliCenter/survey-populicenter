import { useEffect, useMemo, useState } from 'react';
import Banner from '../components/Banner';
import NarrativeEditor from '../components/NarrativeEditor';
import StatusDot from '../components/StatusDot';
import TargetPicker from '../crosstab/TargetPicker';
import BreakdownCard from '../crosstab/BreakdownCard';
import CrosstabTablePreview from '../crosstab/CrosstabTablePreview';
import useCrosstabPreview from '../hooks/useCrosstabPreview';
import { apiError, getCrosstabSources, isAbortError } from '../api';
import { narrativeKey, parseNarrativeKey } from '../contracts';
import { COPY } from '../copy';
import { errorsForTab } from '../state/validate';
import { UI, readDeepLink, settleValue } from '../waves/waveUtils';
import {
  CROSSTAB_COPY, CT_LIMITS, DEFAULT_AGE_BANDS, comparableCrosstabs, crosstabSlidesActive, crosstabsIsDefault,
  eligibleSources, eligibleTargets, moveIndex, newBreakdown, pairCount, pairKey, parseCt, readCrosstabs,
  suggestFromSources,
} from '../crosstab/crosstabUtils';

/**
 * Tab Tabel Silang (PLAN §5 WP6; data §6.2 + editor §6.5).
 *
 * Props dibekukan (PLAN §5 WP0): { surveyId, canEdit, bundle, draft, setKey, setNarrative, onNavigate },
 * plus `errors` opsional ({ fieldId: pesan } milik editor). Menulis hanya
 * `setKey('crosstabs', nilai)` dan `setNarrative('xt:<qid>:<bdId>', teks|null, basisHash|null)`.
 * Menyalakan/mematikan blok slide tabel silang dilakukan di Isi Laporan (WP5);
 * di sini hanya statusnya. Peran baca melihat kategori, n, dan pratinjau tabel
 * dari konfigurasi tersimpan.
 *
 * Galat tab ini (`crosstabs*`, `narratives.xt:*`) didaftar di atas: narasi pasangan
 * lain bisa langsung ditampilkan atau dikembalikan ke otomatis; narasi pasangan
 * terpilih juga ditandai di kotak narasinya.
 */

/** Daftar galat tab Tabel Silang dengan aksi per narasi pasangan. */
function CrosstabErrors({ items, tables, selectedKey, canEdit, onShow, onReset }) {
  if (!items.length) return null;
  return (
    <Banner tone="error" title={COPY.tabErrors(items.length)}>
      <ul className="flex flex-col gap-1.5 pt-1">
        {items.map(({ id, message }) => {
          const nk = id.startsWith('narratives.') ? id.slice('narratives.'.length) : null;
          const parsed = nk ? parseNarrativeKey(nk) : null;
          const pair = parsed && parsed.kind === 'crosstab' ? parsed : null;
          const table = pair
            ? tables.find((t) => t.target && t.breakdown && t.target.question_id === pair.questionId && t.breakdown.id === pair.breakdownId)
            : null;
          const label = pair
            ? (table ? `${table.target.text} × ${table.breakdown.label}` : `${pair.questionId} × ${pair.breakdownId}`)
            : null;
          return (
            <li key={id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 break-words">
              <span className="min-w-0">{label ? `${CROSSTAB_COPY.narrativeOf(label)}: ${message}` : message}</span>
              {pair && table && nk !== selectedKey && (
                <button type="button" className={UI.link} onClick={() => onShow(pair)}>{CROSSTAB_COPY.showPair}</button>
              )}
              {pair && canEdit && (
                <button type="button" className={UI.link} onClick={() => onReset(nk)}>{CROSSTAB_COPY.resetNarrative}</button>
              )}
            </li>
          );
        })}
      </ul>
    </Banner>
  );
}

function NumberSetting({ id, label, help, value, min, max, canEdit, onCommit }) {
  const [text, setText] = useState(null);
  const shown = text === null ? String(value) : text;
  const commit = () => {
    const n = Number.parseInt(String(shown).trim(), 10);
    setText(null);
    if (!Number.isFinite(n)) return;
    const v = Math.min(max, Math.max(min, n));
    if (v !== value) onCommit(v);
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-gray-700">{label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        value={shown}
        disabled={!canEdit}
        aria-describedby={`${id}-help`}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
        className={`${UI.inputSm} w-24`}
      />
      <span id={`${id}-help`} className={UI.tiny}>{help}</span>
    </div>
  );
}

function useCrosstabSources(surveyId) {
  const [state, setState] = useState({ status: 'loading', data: null, error: null });
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    if (!surveyId) return undefined;
    const ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    setState((s) => ({ ...s, status: 'loading', error: null }));
    getCrosstabSources(surveyId, ctrl ? { signal: ctrl.signal } : undefined)
      .then((data) => {
        if (ctrl && ctrl.signal.aborted) return;
        setState({ status: 'ready', data: data || null, error: null });
      })
      .catch((err) => {
        if ((ctrl && ctrl.signal.aborted) || isAbortError(err)) return;
        setState({ status: 'error', data: null, error: apiError(err, 'Daftar sumber kategori gagal dimuat.').message });
      });
    return () => {
      if (ctrl) ctrl.abort();
    };
  }, [surveyId, nonce]);
  return { ...state, retry: () => setNonce((n) => n + 1) };
}

export default function CrosstabTab({ surveyId, canEdit, bundle, draft, setKey, setNarrative, onNavigate, errors }) {
  const raw = draft && draft.crosstabs && typeof draft.crosstabs === 'object' ? draft.crosstabs : undefined;
  const ct = readCrosstabs(raw);
  const saved = bundle && bundle.config ? bundle.config.crosstabs : undefined;
  const base = raw || {};
  const write = (next) => setKey('crosstabs', settleValue(next, saved, { read: comparableCrosstabs, isEmpty: crosstabsIsDefault }));
  const setField = (patch) => {
    const next = { ...base, ...patch };
    if (next.show_dividers === true) delete next.show_dividers; // disimpan hanya bila false
    write(next);
  };

  const bundleQuestions = useMemo(() => (bundle && Array.isArray(bundle.questions) ? bundle.questions : []), [bundle]);
  const sourcesRes = useCrosstabSources(surveyId);
  const sources = useMemo(() => eligibleSources(sourcesRes.data, bundleQuestions), [sourcesRes.data, bundleQuestions]);
  const targetsEligible = useMemo(() => eligibleTargets(sourcesRes.data, bundleQuestions), [sourcesRes.data, bundleQuestions]);
  const schemes = (sourcesRes.data && sourcesRes.data.region_schemes) || {};
  const provinces = (sourcesRes.data && Array.isArray(sourcesRes.data.provinces)) ? sourcesRes.data.provinces : [];
  const defaultAgeBands = (sourcesRes.data && Array.isArray(sourcesRes.data.default_age_bands) && sourcesRes.data.default_age_bands.length)
    ? sourcesRes.data.default_age_bands
    : DEFAULT_AGE_BANDS;

  const preview = useCrosstabPreview({ surveyId, canEdit, crosstabs: raw });
  const countsById = new Map();
  for (const b of (preview.data && Array.isArray(preview.data.breakdowns) ? preview.data.breakdowns : [])) {
    if (b && b.breakdown_id) countsById.set(b.breakdown_id, b);
  }
  const tables = useMemo(() => (preview.data && Array.isArray(preview.data.tables) ? preview.data.tables : []), [preview.data]);

  const orderById = {};
  for (const q of bundleQuestions) if (typeof q.order_index === 'number') orderById[q.id] = q.order_index + 1;
  const targetIds = new Set(ct.targets.map((t) => t.question_id));
  const usedBdQ = new Set(ct.breakdowns.map((b) => b.source && b.source.question_id).filter(Boolean));
  const addable = sources.filter((s) => !usedBdQ.has(s.question_id) && !targetIds.has(s.question_id));

  const { pairs, dividers } = pairCount(raw);
  const slides = crosstabSlidesActive(draft);
  const empty = ct.breakdowns.length === 0 && ct.targets.length === 0;
  const [suggestNote, setSuggestNote] = useState('');

  // Pasangan pratinjau terpilih (tautan dalam ?ct=<qid>|<bdId>).
  const [pick, setPick] = useState(() => parseCt(readDeepLink('ct')));
  const selected = useMemo(() => {
    if (!tables.length) return null;
    if (pick) {
      const hit = tables.find((t) => t.target && t.breakdown && t.target.question_id === pick.qid && t.breakdown.id === pick.bd
        && (pick.row === undefined || (t.target.matrix_row || '') === pick.row));
      if (hit) return hit;
      const sameQ = tables.find((t) => t.target && t.target.question_id === pick.qid);
      if (sameQ) return sameQ;
    }
    return tables[0];
  }, [tables, pick]);
  const qOptions = [];
  const seenQ = new Set();
  for (const t of tables) {
    const k = `${t.target.question_id}|${t.target.matrix_row || ''}`;
    if (seenQ.has(k)) continue;
    seenQ.add(k);
    qOptions.push({ key: k, qid: t.target.question_id, row: t.target.matrix_row || '', text: t.target.text });
  }
  const selQKey = selected ? `${selected.target.question_id}|${selected.target.matrix_row || ''}` : '';
  const bdOptions = tables.filter((t) => `${t.target.question_id}|${t.target.matrix_row || ''}` === selQKey);

  // Narasi pasangan terpilih.
  const nKey = selected ? (selected.narrative_key || narrativeKey.crosstab(selected.target.question_id, selected.breakdown.id)) : null;
  const narratives = (draft && draft.narratives) || {};
  const metas = (draft && draft.narrative_meta) || {};
  const nValue = nKey && Object.prototype.hasOwnProperty.call(narratives, nKey) ? narratives[nKey] : null;
  const nMeta = nKey ? metas[nKey] : null;
  const nHash = selected ? selected.narrative_hash || null : null;
  const nStale = nValue !== null && !!(nMeta && nMeta.basis_hash && nHash && nMeta.basis_hash !== nHash);
  const tabErrors = canEdit ? errorsForTab(errors, 'silang') : [];
  const nError = nKey && errors ? errors[`narratives.${nKey}`] : undefined;

  const setBreakdowns = (list) => setField({ breakdowns: list });
  const setTargets = (list) => setField({ targets: list });

  function addBreakdown(qid) {
    const src = sources.find((s) => s.question_id === qid);
    if (!src || ct.breakdowns.length >= CT_LIMITS.breakdowns) return;
    const bd = newBreakdown(src, { takenIds: new Set(ct.breakdowns.map((b) => b.id)), defaultAgeBands });
    setBreakdowns([...(Array.isArray(base.breakdowns) ? base.breakdowns : []), bd]);
  }

  function suggest() {
    const { next, added } = suggestFromSources(base, sources);
    setSuggestNote(added.length ? CROSSTAB_COPY.suggestAdded(added.length) : CROSSTAB_COPY.suggestNone);
    if (added.length) write(next);
  }

  function removeBreakdown(id) {
    const breakdowns = ct.breakdowns.filter((b) => b.id !== id);
    const targets = ct.targets.map((t) => (Array.isArray(t.breakdown_ids) ? { ...t, breakdown_ids: t.breakdown_ids.filter((x) => x !== id) } : t));
    setField({ breakdowns, targets });
  }

  return (
    <div className="flex flex-col gap-4">
      <CrosstabErrors
        items={tabErrors}
        tables={tables}
        selectedKey={nKey}
        canEdit={canEdit}
        onShow={(pair) => setPick({ qid: pair.questionId, bd: pair.breakdownId })}
        onReset={(key) => setNarrative(key, null, null)}
      />
      <section className={UI.card} aria-labelledby="ct-title">
        <h2 id="ct-title" className={UI.h2}>{CROSSTAB_COPY.title}</h2>
        <p className={UI.muted}>{CROSSTAB_COPY.intro}</p>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <StatusDot tone={slides.active ? 'positive' : 'neutral'}>{CROSSTAB_COPY.status(slides.active)}</StatusDot>
          <span className="text-xs text-gray-600" aria-hidden="true">—</span>
          {onNavigate ? (
            <button type="button" className={UI.link} onClick={() => onNavigate({ tab: 'isi' })}>{CROSSTAB_COPY.statusLink}</button>
          ) : (
            <span className={UI.small}>{CROSSTAB_COPY.statusLink}</span>
          )}
        </div>
        <p className="text-sm text-gray-800" aria-live="polite">{CROSSTAB_COPY.count(pairs, dividers)}</p>
        {empty && <p className={UI.muted}>{CROSSTAB_COPY.empty}</p>}

        <fieldset className="flex flex-col gap-3 border-t border-gray-100 pt-3" disabled={!canEdit}>
          <legend className="sr-only">Pengaturan tabel silang</legend>
          <div className="flex flex-wrap gap-4">
            <NumberSetting
              id="ct-low-n"
              label="Batas n kecil"
              help="Kategori dengan n di bawah angka ini ditandai n kecil."
              value={ct.low_n_threshold}
              min={0}
              max={1000}
              canEdit={canEdit}
              onCommit={(v) => setField({ low_n_threshold: v })}
            />
            <NumberSetting
              id="ct-min-n"
              label="Kosongkan sel bila n kurang dari"
              help="0 = tidak pernah."
              value={ct.min_n_display}
              min={0}
              max={1000}
              canEdit={canEdit}
              onCommit={(v) => setField({ min_n_display: v })}
            />
          </div>
          <label className="flex items-start gap-2 text-sm text-gray-800">
            <input
              type="checkbox"
              checked={ct.mark_low_n}
              onChange={(e) => setField({ mark_low_n: e.target.checked })}
              className={`${UI.checkbox} mt-0.5`}
            />
            {`Tandai kategori n kecil dengan * dan catatan kaki di slide (n < ${ct.low_n_threshold})`}
          </label>
          <label className="flex items-start gap-2 text-sm text-gray-800">
            <input
              type="checkbox"
              checked={ct.show_dividers}
              onChange={(e) => setField({ show_dividers: e.target.checked })}
              className={`${UI.checkbox} mt-0.5`}
            />
            Slide pembatas per pertanyaan yang dirinci
          </label>
        </fieldset>
      </section>

      {sourcesRes.status === 'error' && (
        <Banner tone="warning" action={<button type="button" className={UI.btn} onClick={sourcesRes.retry}>Coba lagi</button>}>
          {`${sourcesRes.error} Daftar diambil dari pertanyaan survei.`}
        </Banner>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section className={UI.card} aria-labelledby="ct-targets-title">
          <h3 id="ct-targets-title" className={UI.h3}>{CROSSTAB_COPY.targetsTitle}</h3>
          <TargetPicker
            targets={ct.targets}
            eligible={targetsEligible}
            breakdowns={ct.breakdowns}
            showDividers={ct.show_dividers}
            orderById={orderById}
            canEdit={canEdit}
            onChange={setTargets}
          />
        </section>

        <section className={UI.card} aria-labelledby="ct-bd-title">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 id="ct-bd-title" className={UI.h3}>{CROSSTAB_COPY.breakdownsTitle}</h3>
            {canEdit && (
              <button
                type="button"
                className={UI.btn}
                onClick={suggest}
                disabled={!sources.some((s) => s.suggestion) || ct.breakdowns.length >= CT_LIMITS.breakdowns}
              >
                {CROSSTAB_COPY.suggest}
              </button>
            )}
          </div>
          {suggestNote && <p className={UI.small} role="status">{suggestNote}</p>}
          {sources.length === 0 && sourcesRes.status !== 'loading' && <p className={UI.muted}>{CROSSTAB_COPY.noSources}</p>}

          {ct.breakdowns.map((b, i) => (
            <BreakdownCard
              key={b.id}
              bd={b}
              index={i}
              count={ct.breakdowns.length}
              sources={sources}
              targetIds={targetIds}
              counts={countsById.get(b.id) || null}
              counting={preview.status === 'loading' || (preview.status === 'idle' && !preview.data)}
              threshold={ct.low_n_threshold}
              schemes={schemes}
              provinces={provinces}
              defaultAgeBands={defaultAgeBands}
              canEdit={canEdit}
              onChange={(next) => setBreakdowns(ct.breakdowns.map((x) => (x.id === b.id ? next : x)))}
              onRemove={() => removeBreakdown(b.id)}
              onMove={(dir) => setBreakdowns(moveIndex(ct.breakdowns, i, dir))}
            />
          ))}

          {canEdit && addable.length > 0 && ct.breakdowns.length < CT_LIMITS.breakdowns && (
            <div className="flex flex-col gap-1">
              <label htmlFor="ct-add-bd" className="text-xs font-medium text-gray-700">{CROSSTAB_COPY.addBreakdown}</label>
              <select id="ct-add-bd" value="" onChange={(e) => e.target.value && addBreakdown(e.target.value)} className={UI.input}>
                <option value="">— pilih pertanyaan sumber —</option>
                {addable.map((s) => <option key={s.question_id} value={s.question_id}>{s.text}</option>)}
              </select>
            </div>
          )}
          {ct.breakdowns.length >= CT_LIMITS.breakdowns && <p className={UI.small}>{`Maksimal ${CT_LIMITS.breakdowns} kategori pembanding.`}</p>}
        </section>
      </div>

      <section className={UI.card} aria-labelledby="ct-preview-title">
        <h3 id="ct-preview-title" className={UI.h3}>{CROSSTAB_COPY.previewTitle}</h3>
        {preview.status === 'error' && (
          <Banner tone="error" action={<button type="button" className={UI.btn} onClick={preview.refresh}>{CROSSTAB_COPY.retry}</button>}>
            {CROSSTAB_COPY.previewFail(preview.error)}
          </Banner>
        )}
        {preview.status === 'loading' && <p role="status" className={UI.small}>{CROSSTAB_COPY.previewLoading}</p>}
        {!selected && preview.status !== 'loading' && <p className={UI.muted}>{CROSSTAB_COPY.previewEmpty}</p>}
        {selected && (
          <div className={`flex flex-col gap-3 ${preview.status === 'loading' ? 'opacity-60' : ''}`} aria-busy={preview.status === 'loading' || undefined}>
            <div className="flex flex-wrap gap-3">
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor="ct-pick-q" className="text-xs font-medium text-gray-700">Pertanyaan</label>
                <select
                  id="ct-pick-q"
                  value={selQKey}
                  onChange={(e) => {
                    const o = qOptions.find((x) => x.key === e.target.value);
                    const first = tables.find((t) => `${t.target.question_id}|${t.target.matrix_row || ''}` === e.target.value);
                    if (o && first) setPick({ qid: o.qid, row: o.row, bd: first.breakdown.id });
                  }}
                  className={UI.input}
                >
                  {qOptions.map((o) => (
                    <option key={o.key} value={o.key}>{`${orderById[o.qid] ? `P${orderById[o.qid]}. ` : ''}${o.text}${o.row ? ` — ${o.row}` : ''}`}</option>
                  ))}
                </select>
              </div>
              <div className="flex min-w-0 flex-1 flex-col gap-1">
                <label htmlFor="ct-pick-bd" className="text-xs font-medium text-gray-700">Kategori</label>
                <select
                  id="ct-pick-bd"
                  value={selected.breakdown.id}
                  onChange={(e) => setPick({ qid: selected.target.question_id, row: selected.target.matrix_row || '', bd: e.target.value })}
                  className={UI.input}
                >
                  {bdOptions.map((t) => <option key={pairKey(t)} value={t.breakdown.id}>{t.breakdown.label}</option>)}
                </select>
              </div>
            </div>
            <CrosstabTablePreview table={selected} />
            <NarrativeEditor
              id={`ct-narr-${selected.target.question_id}-${selected.breakdown.id}`}
              label={CROSSTAB_COPY.narrativeLabel}
              autoText={selected.narrative_auto || ''}
              value={nValue}
              stale={nStale}
              legacy={nValue !== null && !nMeta}
              readOnly={!canEdit}
              softLimit={520}
              error={canEdit ? nError : undefined}
              onChange={(text) => {
                if (text === null) setNarrative(nKey, null, null);
                else setNarrative(nKey, text, (nMeta && nMeta.basis_hash) || nHash);
              }}
              onUseAuto={() => setNarrative(nKey, null, null)}
              onKeepMine={() => setNarrative(nKey, nValue, nHash)}
            />
          </div>
        )}
      </section>
    </div>
  );
}
