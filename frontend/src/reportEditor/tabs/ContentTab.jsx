import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import ProfileCard from '../content/ProfileCard';
import QuestionRow, { MakeDemographicButton, questionNo } from '../content/QuestionRow';
import QuestionSettings from '../content/QuestionSettings';
import SectionCard from '../content/SectionCard';
import SlideBlocksPanel from '../content/SlideBlocksPanel';
import { COPY } from '../copy';
import { sameText } from '../format';
import {
  addGroup,
  autoQuestionTitle,
  buildOutline,
  canMoveQuestion,
  locateQuestion,
  moveGroup,
  moveQuestion,
  moveQuestionTo,
  newGroupId,
  outlineToConfig,
  removeGroup,
  updateGroup,
} from '../state/editorReducer';
import { BTN_LINK, BTN_SECONDARY, CARD, CARD_TITLE, HINT, INPUT } from '../styles';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const hasOwn = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/**
 * Status narasi satu kunci: teks otomatis terbaru (pratinjau/tabel silang lebih
 * baru dari bundel), hash-nya, nilai manual, dan apakah "data berubah".
 *
 * @returns {{ autoText: string, autoHash: string|null, value: string|null, isCustom: boolean,
 *             stale: boolean, legacy: boolean, basisHash: string|null }}
 */
export function narrativeInfo(key, draft, autoTexts, bundleAuto) {
  const narratives = isPlainObject(draft && draft.narratives) ? draft.narratives : {};
  const metas = isPlainObject(draft && draft.narrative_meta) ? draft.narrative_meta : {};
  const fresh = autoTexts && autoTexts[key];
  const b = bundleAuto || {};
  const autoText = fresh && typeof fresh.text === 'string' ? fresh.text : (typeof b.narrative === 'string' ? b.narrative : '');
  let autoHash = typeof b.narrative_hash === 'string' ? b.narrative_hash : null;
  if (fresh && typeof fresh.text === 'string') {
    autoHash = fresh.hash || (sameText(fresh.text, b.narrative) ? autoHash : null);
  }
  const value = hasOwn(narratives, key) && typeof narratives[key] === 'string' ? narratives[key] : null;
  const meta = isPlainObject(metas[key]) ? metas[key] : null;
  const basisHash = meta && typeof meta.basis_hash === 'string' ? meta.basis_hash : null;
  return {
    autoText,
    autoHash,
    value,
    isCustom: value !== null,
    stale: value !== null && !!basisHash && !!autoHash && basisHash !== autoHash,
    legacy: value !== null && !basisHash,
    basisHash,
  };
}

/**
 * Tab "Isi Laporan": blok slide, Profil Responden, bagian-bagian, "Belum masuk
 * bagian", dan pengaturan per pertanyaan (judul, grafik, urutan, tren, narasi).
 *
 * @param {{ surveyId: string, canEdit: boolean, bundle: object, draft: object, resolved?: object,
 *           autoTexts?: object, errors?: Record<string,string>, focusQuestion?: string|null,
 *           actions: { setKey, setQuestion, setNarrative, setOutline } }} props
 */
export default function ContentTab({ surveyId, canEdit, bundle, draft, resolved, autoTexts = {}, errors = {}, focusQuestion = null, actions }) {
  const readOnly = !canEdit;
  const questions = useMemo(
    () => [...(Array.isArray(bundle.questions) ? bundle.questions : [])].sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0)),
    [bundle.questions],
  );
  const qById = useMemo(() => new Map(questions.map((q) => [q.id, q])), [questions]);
  const outline = useMemo(() => buildOutline(draft, questions), [draft, questions]);
  const settingsMap = isPlainObject(draft.questions) ? draft.questions : {};
  const targets = useMemo(() => new Set(
    (isPlainObject(draft.crosstabs) && Array.isArray(draft.crosstabs.targets) ? draft.crosstabs.targets : [])
      .map((t) => t && t.question_id)
      .filter(Boolean),
  ), [draft.crosstabs]);

  const [expanded, setExpanded] = useState(() => new Set(focusQuestion ? [focusQuestion] : []));
  const [query, setQuery] = useState('');
  const [live, setLive] = useState('');
  const pendingFocus = useRef(null);
  const needle = query.trim().toLowerCase();
  const searching = needle.length > 0;

  // Tautan dalam ?q= : buka pengaturannya, gulir ke tengah, fokus ke judul slide.
  useEffect(() => {
    if (!focusQuestion || !qById.has(focusQuestion)) return undefined;
    setExpanded((s) => (s.has(focusQuestion) ? s : new Set([...s, focusQuestion])));
    const t = setTimeout(() => {
      const row = document.getElementById(`q-row-${focusQuestion}`);
      if (row && typeof row.scrollIntoView === 'function') row.scrollIntoView({ block: 'center' });
      const input = document.getElementById(`field-q-${focusQuestion}-title`);
      if (input && !input.disabled) input.focus();
    }, 0);
    return () => clearTimeout(t);
  }, [focusQuestion, qById]);

  // Fokus tetap pada tombol yang sama setelah baris/bagian berpindah.
  useLayoutEffect(() => {
    const p = pendingFocus.current;
    if (!p) return;
    pendingFocus.current = null;
    if (p.selector) {
      const el = document.querySelector(p.selector);
      if (el) {
        el.focus();
        if (p.select && typeof el.select === 'function') el.select();
      }
      return;
    }
    const pick = (dir) => document.querySelector(`[data-move-id="${p.qid}:${dir}"]`);
    let el = pick(p.dir);
    if (!el || el.disabled) el = pick(p.dir === 'up' ? 'down' : 'up');
    if (el && !el.disabled) el.focus();
  });

  const effHidden = (qid) => {
    const s = settingsMap[qid];
    if (s && typeof s.hidden === 'boolean') return s.hidden;
    const q = qById.get(qid);
    return !!(q && q.auto && q.auto.hidden);
  };
  const autoHiddenOf = (qid) => {
    const q = qById.get(qid);
    return !!(q && q.auto && q.auto.hidden);
  };
  const matches = (qid) => {
    if (!searching) return true;
    const q = qById.get(qid);
    if (!q) return false;
    const s = settingsMap[qid] || {};
    return [q.text, s.title, questionNo(q)].some((t) => typeof t === 'string' && t.toLowerCase().includes(needle));
  };

  const applyOutline = (next) => actions.setOutline(outlineToConfig(next));
  const listLabel = (o, listId) => {
    if (listId === 'profile') return COPY.content.profile;
    if (listId === 'rest') return COPY.content.rest;
    const g = o.groups.find((x) => x.id === listId);
    return (g && g.title) || 'tanpa nama';
  };

  function doMove(qid, delta) {
    const next = moveQuestion(outline, qid, delta);
    if (next === outline) return;
    applyOutline(next);
    const loc = locateQuestion(next, qid);
    const q = qById.get(qid);
    if (loc && q) {
      setLive(`'${questionNo(q)}' dipindah ke posisi ${loc.index + 1} dari ${loc.size} di bagian '${listLabel(next, loc.list)}'.`);
    }
    pendingFocus.current = { qid, dir: delta < 0 ? 'up' : 'down' };
  }

  function doMoveTo(qid, target) {
    const next = moveQuestionTo(outline, qid, target);
    if (next === outline) return;
    applyOutline(next);
    const q = qById.get(qid);
    if (q) setLive(`'${questionNo(q)}' dipindah ke bagian '${listLabel(next, target)}'.`);
  }

  function addSection(withAll = false) {
    const id = newGroupId();
    const title = withAll ? 'Hasil Survei' : COPY.content.newSectionTitle;
    applyOutline(addGroup(outline, { id, title, question_ids: withAll ? [...outline.rest] : [] }));
    pendingFocus.current = { selector: `#section-${id}-title`, select: true };
  }

  const moveOptions = [
    { id: 'profile', label: COPY.content.profile },
    ...outline.groups.map((g) => ({ id: g.id, label: g.title || 'Bagian tanpa nama' })),
    { id: 'rest', label: COPY.content.rest },
  ];

  function renderRow(qid, listId) {
    const q = qById.get(qid);
    if (!q || !matches(qid)) return null;
    const s = settingsMap[qid] || {};
    const hidden = effHidden(qid);
    const nar = narrativeInfo(qid, draft, autoTexts, q.auto);
    const isOpen = expanded.has(qid);
    const movable = listId !== 'rest';
    return (
      <QuestionRow
        key={qid}
        question={q}
        settings={s}
        hidden={hidden}
        hiddenIsAuto={typeof s.hidden !== 'boolean'}
        crosstabTarget={targets.has(qid)}
        narrative={nar}
        expanded={isOpen}
        onToggleExpand={() => setExpanded((cur) => {
          const next = new Set(cur);
          if (next.has(qid)) next.delete(qid);
          else next.add(qid);
          return next;
        })}
        readOnly={readOnly}
        move={movable ? {
          canUp: canMoveQuestion(outline, qid, -1),
          canDown: canMoveQuestion(outline, qid, 1),
          onUp: () => doMove(qid, -1),
          onDown: () => doMove(qid, 1),
          disabledReason: searching ? COPY.content.searchMoveHint : undefined,
        } : null}
        onToggleHidden={() => {
          const next = !hidden;
          actions.setQuestion(qid, { hidden: next === autoHiddenOf(qid) ? undefined : next });
        }}
        moveTo={{ value: listId, options: moveOptions, onChange: (target) => doMoveTo(qid, target) }}
        extra={!readOnly && listId === 'rest' && q.suggest_demographic
          ? <MakeDemographicButton onClick={() => doMoveTo(qid, 'profile')} />
          : null}
      >
        <fieldset disabled={readOnly} className="contents">
          <QuestionSettings
            question={q}
            settings={s}
            autoTitle={autoQuestionTitle(outline, qid)}
            narrative={nar}
            errors={errors}
            readOnly={readOnly}
            onSet={(patch) => actions.setQuestion(qid, patch)}
            onNarrative={(text) => {
              if (text === null || text === undefined) actions.setNarrative(qid, null, null);
              else actions.setNarrative(qid, text, nar.basisHash || nar.autoHash);
            }}
            onKeepMine={() => actions.setNarrative(qid, nar.value, nar.autoHash)}
          />
        </fieldset>
      </QuestionRow>
    );
  }

  if (!questions.length) {
    return (
      <div className="flex max-w-3xl flex-col gap-4">
        <section className={CARD}>
          <p className="text-sm text-gray-700">{COPY.content.empty}</p>
          {canEdit && (
            <Link to={`/surveys/${encodeURIComponent(surveyId)}/builder`} className={`${BTN_LINK} self-start`}>
              {COPY.content.openBuilder}
            </Link>
          )}
        </section>
      </div>
    );
  }

  const total = questions.length;
  const hiddenTotal = questions.filter((q) => effHidden(q.id)).length;
  const visibleIds = [...outline.profile, ...outline.groups.flatMap((g) => g.question_ids), ...outline.rest].filter(matches);
  const restRows = outline.rest.map((id) => renderRow(id, 'rest')).filter(Boolean);
  const profileRows = outline.profile.map((id) => renderRow(id, 'profile')).filter(Boolean);

  return (
    <div className="flex max-w-4xl flex-col gap-4">
      <p className="text-sm text-gray-700">{COPY.content.intro}</p>
      <fieldset disabled={readOnly} className="contents">
        <SlideBlocksPanel
          draft={draft}
          questions={questions}
          resolved={resolved}
          readOnly={readOnly}
          onChange={(slides) => actions.setKey('slides', slides)}
        />
      </fieldset>

      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={COPY.content.search}
          aria-label={COPY.content.search}
          className={`${INPUT} sm:max-w-xs`}
        />
        <span className="text-xs text-gray-700">
          {total} pertanyaan · {hiddenTotal} disembunyikan
        </span>
      </div>
      {searching && visibleIds.length === 0 && <p className="text-sm text-gray-600">Tidak ada pertanyaan yang cocok.</p>}

      {(!searching || profileRows.length > 0) && (
        <ProfileCard count={outline.profile.length} searching={searching}>{profileRows}</ProfileCard>
      )}

      {outline.groups.map((g, i) => {
        const rows = g.question_ids.map((id) => renderRow(id, g.id)).filter(Boolean);
        if (searching && rows.length === 0) return null;
        return (
          <SectionCard
            key={g.id}
            group={g}
            index={i}
            count={outline.groups.length}
            hiddenCount={g.question_ids.filter(effHidden).length}
            error={errors[`section_groups.${g.id}`]}
            readOnly={readOnly}
            searching={searching}
            onUpdate={(patch) => applyOutline(updateGroup(outline, g.id, patch))}
            onMove={(delta) => {
              applyOutline(moveGroup(outline, g.id, delta));
              pendingFocus.current = { selector: `#section-${g.id}-title` };
            }}
            onDelete={() => applyOutline(removeGroup(outline, g.id))}
          >
            {rows}
          </SectionCard>
        );
      })}

      {(outline.rest.length > 0 || outline.groups.length === 0) && (!searching || restRows.length > 0) && (
        <section className={CARD} aria-labelledby="isi-rest-title">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 id="isi-rest-title" className={CARD_TITLE}>{COPY.content.rest} ({outline.rest.length})</h2>
          </div>
          <p className={HINT}>{outline.groups.length ? COPY.content.restNote : COPY.content.restNoGroups}</p>
          <ul className="flex flex-col gap-2">{restRows}</ul>
        </section>
      )}

      {!readOnly && (
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" className={BTN_SECONDARY} onClick={() => addSection(false)}>+ {COPY.content.addSection}</button>
          {outline.groups.length === 0 && outline.rest.length > 0 && (
            <button type="button" className={BTN_SECONDARY} onClick={() => addSection(true)}>{COPY.content.oneSection}</button>
          )}
        </div>
      )}
      <p aria-live="polite" className="sr-only">{live}</p>
    </div>
  );
}
