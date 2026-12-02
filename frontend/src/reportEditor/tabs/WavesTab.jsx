import { useMemo, useState } from 'react';
import ConfirmDialog from '../../components/ConfirmDialog';
import Banner from '../components/Banner';
import StatusDot from '../components/StatusDot';
import LinkedWavesTable from '../waves/LinkedWavesTable';
import WavePickerDialog from '../waves/WavePickerDialog';
import MatchReviewTable from '../waves/MatchReviewTable';
import MatchDrawer from '../waves/MatchDrawer';
import useMatchReport from '../hooks/useMatchReport';
import { MODE_LABELS } from '../contracts';
import { COPY } from '../copy';
import { toJakartaYmd } from '../format';
import { errorsForTab } from '../state/validate';
import {
  MAX_WAVE_ITEMS, UI, WAVES_COPY, WAVE_CODE_MAX, WAVE_LIMITS, addLinkedItems, addManualItem, autoCodeMap,
  candidateToContext, clearOverride, codeInput, codeKey, comparableWaves, countOverridesForSurvey,
  duplicateCodes, effectiveCode, parseLimit, pruneSurvey, readDeepLink, readOverride, readWaves, removeItem,
  resetDuplicateCodes, settleValue, wavesIsDefault, writeOverride,
} from '../waves/waveUtils';

/**
 * Tab Gelombang (PLAN §5 WP6; data §6.1 + editor §6.4).
 *
 * Props dibekukan (PLAN §5 WP0): { surveyId, canEdit, bundle, draft, setKey, onNavigate },
 * plus `errors` opsional ({ fieldId: pesan } milik editor; galat `waves*` /
 * `question_map*` — mis. 422 WAVE_DRAFT — didaftar di atas tab). Tab ini hanya
 * menulis lewat `setKey('waves' | 'question_map', nilai)`; `null` menghapus kunci
 * dari draf (= bawaan). Peran baca melihat gelombang tertaut & pencocokan dari
 * konfigurasi tersimpan, tanpa tombol ubah.
 */

const isEmptyMap = (m) => !m || typeof m !== 'object' || Object.keys(m).length === 0;

/** Pertanyaan survei ini untuk laci: dari bundel (ada opsi), cadangan dari MatchReport. */
function findQuestion(bundle, row, qid) {
  const q = bundle && Array.isArray(bundle.questions) ? bundle.questions.find((x) => x.id === qid) : null;
  if (q) return q;
  return row ? { id: qid, text: row.text, type: row.type, options: [] } : null;
}

function LimitInput({ name, value, canEdit, onCommit }) {
  const spec = WAVE_LIMITS[name];
  const [text, setText] = useState(null);
  const id = `wave-limit-${name}`;
  if (!canEdit) {
    return (
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-gray-700">{spec.label}</span>
        <span className="font-medium tabular-nums text-gray-900">{value}</span>
      </div>
    );
  }
  const shown = text === null ? String(value) : text;
  const commit = () => {
    const n = parseLimit(name, shown);
    setText(null);
    if (n !== null && n !== value) onCommit(n);
  };
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="text-xs font-medium text-gray-700">{spec.label}</label>
      <input
        id={id}
        type="number"
        inputMode="numeric"
        min={spec.min}
        max={spec.max}
        value={shown}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit();
        }}
        className={`${UI.inputSm} w-24`}
      />
      <span className={UI.tiny}>{`${spec.min}–${spec.max}`}</span>
    </div>
  );
}

export default function WavesTab({ surveyId, canEdit, bundle, draft, setKey, onNavigate, errors }) {
  const rawWaves = draft && draft.waves && typeof draft.waves === 'object' ? draft.waves : undefined;
  const waves = readWaves(rawWaves);
  const questionMap = (draft && draft.question_map) || {};
  const savedWaves = bundle && bundle.config ? bundle.config.waves : undefined;
  const savedMap = bundle && bundle.config ? bundle.config.question_map : undefined;

  const [extraCtx, setExtraCtx] = useState(() => new Map());
  const [pickerOpen, setPickerOpen] = useState(false);
  const [pendingRemove, setPendingRemove] = useState(null);
  const [drawer, setDrawer] = useState(null);
  const [focusQid] = useState(() => readDeepLink('q'));

  const contextById = useMemo(() => {
    const m = new Map();
    for (const c of (bundle && Array.isArray(bundle.waves_context) ? bundle.waves_context : [])) {
      if (c && c.survey_id) m.set(c.survey_id, c);
    }
    for (const [k, v] of extraCtx) if (!m.has(k)) m.set(k, v);
    return m;
  }, [bundle, extraCtx]);

  const stats = (bundle && bundle.stats) || {};
  const currentStart = (stats.fieldwork && stats.fieldwork.start_date)
    || (stats.schedule && stats.schedule.start)
    || toJakartaYmd(bundle && bundle.survey && bundle.survey.start_date);
  const cw = (bundle && bundle.current_wave) || {};
  const currentFallback = cw.code_suggested ? cw.code : null;
  const autos = useMemo(
    () => autoCodeMap({ items: waves.items, contextById, currentStart, currentFallback }),
    [waves.items, contextById, currentStart, currentFallback],
  );
  const dups = duplicateCodes({ waves, autos });
  const fixable = dups.explicit.some((c) => (waves.current_code && codeKey(waves.current_code) === codeKey(c))
    || waves.items.some((it) => it.survey_id && it.code && codeKey(it.code) === codeKey(c)));

  const linkedIds = new Set(waves.items.map((it) => it.survey_id).filter(Boolean));
  const hasLinked = linkedIds.size > 0;
  const { report, status: matchStatus, error: matchError, refresh: refreshMatch } = useMatchReport({
    surveyId,
    canEdit,
    waves: rawWaves,
    questionMap: draft && draft.question_map,
  });

  const writeWaves = (next) => setKey('waves', settleValue(next, savedWaves, { read: comparableWaves, isEmpty: wavesIsDefault }));
  const writeMap = (next) => setKey('question_map', settleValue(next, savedMap, { read: (m) => m || {}, isEmpty: isEmptyMap }));
  const base = rawWaves || {};
  const setItems = (items) => writeWaves({ ...base, items });

  // Kode survei ini.
  const curManual = !!waves.current_code;
  const setCurrentCode = (value) => writeWaves({ ...base, current_code: value });

  const waveLabels = {};
  for (const it of waves.items) {
    if (!it.survey_id) continue;
    const eff = effectiveCode(it, autos.byId[it.id]);
    if (eff.code) waveLabels[it.survey_id] = eff.code;
  }
  const orderById = {};
  const hiddenIds = new Set();
  for (const q of (bundle && Array.isArray(bundle.questions) ? bundle.questions : [])) {
    if (typeof q.order_index === 'number') orderById[q.id] = q.order_index + 1;
  }
  const rq = (bundle && bundle.resolved && bundle.resolved.questions) || {};
  for (const [qid, r] of Object.entries(rq)) if (r && r.hidden) hiddenIds.add(qid);

  function confirmLink(cands) {
    setPickerOpen(false);
    setExtraCtx((prev) => {
      const next = new Map(prev);
      for (const c of cands) next.set(c.survey_id, candidateToContext(c));
      return next;
    });
    setItems(addLinkedItems(waves.items, cands));
  }

  function doRemove(item) {
    setPendingRemove(null);
    setItems(removeItem(waves.items, item.id));
    if (item.survey_id && countOverridesForSurvey(questionMap, item.survey_id) > 0) {
      writeMap(pruneSurvey(questionMap, item.survey_id));
    }
  }

  function askRemove(item) {
    if (item.survey_id && countOverridesForSurvey(questionMap, item.survey_id) > 0) setPendingRemove(item);
    else doRemove(item);
  }

  const mode = (draft && draft.mode) || 'tatap_muka';
  const modeLabel = MODE_LABELS[mode] || MODE_LABELS.tatap_muka;
  const removeName = pendingRemove ? (effectiveCode(pendingRemove, autos.byId[pendingRemove.id]).code
    || (contextById.get(pendingRemove.survey_id) || {}).title || 'gelombang') : '';

  const drawerRow = drawer && report ? (report.questions || []).find((q) => q.question_id === drawer.qid) || null : null;
  const drawerQuestion = drawer ? findQuestion(bundle, drawerRow, drawer.qid) : null;
  const drawerWave = drawer && report ? (report.waves || []).find((w) => w.survey_id === drawer.sid) || null : null;
  const drawerCell = drawerRow && drawerRow.cells ? drawerRow.cells[drawer.sid] : null;
  const tabErrors = canEdit ? errorsForTab(errors, 'gelombang') : [];

  return (
    <div className="flex flex-col gap-4">
      {tabErrors.length > 0 && (
        <Banner tone="error" title={COPY.tabErrors(tabErrors.length)}>
          <ul className="flex flex-col gap-1 pt-1">
            {tabErrors.map((e) => <li key={e.id} className="break-words">{e.message}</li>)}
          </ul>
        </Banner>
      )}
      <section className={UI.card} aria-labelledby="waves-current-title">
        <h2 id="waves-current-title" className={UI.h2}>{WAVES_COPY.currentTitle}</h2>
        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label htmlFor="wave-current-code" className={UI.label}>{WAVES_COPY.codeLabel}</label>
            <StatusDot tone="neutral">{curManual ? WAVES_COPY.manual : WAVES_COPY.auto}</StatusDot>
          </div>
          {canEdit ? (
            <input
              id="wave-current-code"
              type="text"
              maxLength={WAVE_CODE_MAX}
              value={waves.current_code ?? ''}
              placeholder={autos.current || ''}
              aria-describedby="wave-current-help"
              onChange={(e) => setCurrentCode(e.target.value === '' ? null : e.target.value.slice(0, WAVE_CODE_MAX))}
              onBlur={(e) => {
                let next = codeInput(e.target.value);
                if (next && autos.current && codeKey(next) === codeKey(autos.current)) next = null;
                if (next !== (waves.current_code ?? null)) setCurrentCode(next);
              }}
              className={`${UI.input} max-w-xs`}
            />
          ) : (
            <p className="text-sm font-medium text-gray-900">{waves.current_code || autos.current || '–'}</p>
          )}
          <div id="wave-current-help" className="flex flex-col gap-1">
            {curManual ? (
              canEdit && (
                <button type="button" className={`${UI.link} self-start`} onClick={() => setCurrentCode(null)}>
                  {WAVES_COPY.resetAuto(autos.current)}
                </button>
              )
            ) : (
              <span className={UI.small}>{autos.current ? WAVES_COPY.autoFrom(autos.current) : WAVES_COPY.noAuto}</span>
            )}
            <span className={UI.tiny}>{WAVES_COPY.codeHelp}</span>
          </div>
        </div>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-gray-700">
          <span>{WAVES_COPY.mode(modeLabel)}</span>
          {onNavigate && (
            <button type="button" className={UI.link} onClick={() => onNavigate({ tab: 'sampul' })}>
              {`(${WAVES_COPY.modeLink})`}
            </button>
          )}
        </p>
      </section>

      <section className={UI.card} aria-labelledby="waves-linked-title">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 id="waves-linked-title" className={UI.h2}>{WAVES_COPY.linkedTitle(waves.items.length)}</h2>
          {canEdit && (
            <button
              type="button"
              className={UI.btn}
              onClick={() => setPickerOpen(true)}
              disabled={waves.items.length >= MAX_WAVE_ITEMS}
            >
              {`+ ${WAVES_COPY.add}`}
            </button>
          )}
        </div>

        {waves.items.length === 0 ? (
          <p className={UI.muted}>{canEdit ? WAVES_COPY.empty : WAVES_COPY.emptyViewer}</p>
        ) : (
          <LinkedWavesTable
            items={waves.items}
            contextById={contextById}
            autos={autos}
            canEdit={canEdit}
            onChangeItems={setItems}
            onRemove={askRemove}
          />
        )}

        {canEdit && (
          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              className={UI.link}
              onClick={() => setItems(addManualItem(waves.items))}
              disabled={waves.items.length >= MAX_WAVE_ITEMS}
            >
              {`+ ${WAVES_COPY.addManual}`}
            </button>
            {waves.items.length >= MAX_WAVE_ITEMS && <span className={UI.small}>{WAVES_COPY.maxItems(MAX_WAVE_ITEMS)}</span>}
          </div>
        )}

        {dups.explicit.length > 0 && (
          <Banner
            tone="error"
            action={canEdit && fixable ? (
              <button type="button" className={UI.btn} onClick={() => writeWaves(resetDuplicateCodes(base, dups.explicit))}>
                {WAVES_COPY.dupFix}
              </button>
            ) : null}
          >
            {WAVES_COPY.dupError(dups.explicit)}
          </Banner>
        )}
        {dups.withAuto.length > 0 && <Banner tone="warning">{WAVES_COPY.dupAuto(dups.withAuto)}</Banner>}

        <div className="flex flex-col gap-2 border-t border-gray-100 pt-3">
          <h3 className={UI.h3}>{WAVES_COPY.limitsTitle}</h3>
          <div className={canEdit ? 'flex flex-wrap gap-4' : 'flex max-w-sm flex-col gap-1'}>
            {Object.keys(WAVE_LIMITS).map((k) => (
              <LimitInput key={k} name={k} value={waves[k]} canEdit={canEdit} onCommit={(n) => writeWaves({ ...base, [k]: n })} />
            ))}
          </div>
        </div>
      </section>

      <section className={UI.card} aria-labelledby="waves-match-title">
        <h2 id="waves-match-title" className={UI.h2}>{WAVES_COPY.matchTitle}</h2>
        {!hasLinked && <p className={UI.muted}>{WAVES_COPY.noMatchWaves}</p>}
        {hasLinked && matchStatus === 'loading' && (
          <p role="status" className={UI.small}>{WAVES_COPY.matching}</p>
        )}
        {hasLinked && matchStatus === 'error' && (
          <Banner tone="error" action={<button type="button" className={UI.btn} onClick={refreshMatch}>{WAVES_COPY.retry}</button>}>
            {WAVES_COPY.matchFail(matchError)}
          </Banner>
        )}
        {hasLinked && report && (
          <div className={matchStatus === 'loading' ? 'opacity-60' : undefined} aria-busy={matchStatus === 'loading' || undefined}>
            <MatchReviewTable
              report={report}
              waveLabels={waveLabels}
              orderById={orderById}
              hiddenIds={hiddenIds}
              canEdit={canEdit}
              onOpen={(qid, sid) => setDrawer({ qid, sid })}
              focusQid={focusQid}
            />
          </div>
        )}
      </section>

      {canEdit && (
        <WavePickerDialog
          open={pickerOpen}
          surveyId={surveyId}
          linkedIds={linkedIds}
          slotsLeft={MAX_WAVE_ITEMS - waves.items.length}
          onClose={() => setPickerOpen(false)}
          onConfirm={confirmLink}
        />
      )}

      <ConfirmDialog
        open={!!pendingRemove}
        tone="primary"
        title={WAVES_COPY.removeTitle(removeName)}
        description={pendingRemove ? WAVES_COPY.removeBody(countOverridesForSurvey(questionMap, pendingRemove.survey_id)) : null}
        confirmLabel={WAVES_COPY.remove}
        onConfirm={() => pendingRemove && doRemove(pendingRemove)}
        onCancel={() => setPendingRemove(null)}
      />

      {canEdit && drawer && drawerQuestion && drawerWave && (
        <MatchDrawer
          key={`${drawer.qid}|${drawer.sid}`}
          question={drawerQuestion}
          wave={drawerWave}
          code={waveLabels[drawer.sid] || drawerWave.code || 'gelombang lalu'}
          cell={drawerCell}
          override={readOverride(questionMap, drawer.qid, drawer.sid)}
          onClose={() => setDrawer(null)}
          onReset={() => {
            writeMap(clearOverride(questionMap, drawer.qid, drawer.sid));
            setDrawer(null);
          }}
          onSave={(value) => {
            writeMap(writeOverride(questionMap, drawer.qid, drawer.sid, value));
            setDrawer(null);
          }}
        />
      )}
    </div>
  );
}
