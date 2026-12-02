/**
 * report/data/waveMatch.js — pencocokan opsi & pertanyaan antar-gelombang
 * (data §3.4–§3.5). Murni dan deterministik.
 *
 * Hanya keputusan MANUAL yang disimpan (question_map); kecocokan otomatis
 * dihitung ulang setiap kali (PLAN C20) sehingga tidak pernah basi.
 */
'use strict';

const { normalizeQuestionText, contentTokens, softJaccard, labelSimilarity } = require('./textMatch');
const { questionCategories, matrixRows, OTHER_KEY } = require('./categories');

const THRESHOLDS = Object.freeze({ autoText: 0.80, autoScore: 0.85, review: 0.60, candidate: 0.40, optionFuzzy: 0.80, waveLowN: 100 });
/** Teks minimum yang masih bisa mencapai "review": 0,75·0,46 + 0,25 ≥ 0,60. */
const OPTION_TEXT_MIN = 0.46;

/** Keluarga tipe. Otomatis: keluarga sama saja. Manual: juga single ↔ scale. */
const FAMILY = Object.freeze({
  single_choice: 'single',
  rating_scale: 'scale',
  numeric_scale: 'scale',
  multiple_choice: 'multi',
  matrix: 'matrix',
  indonesia_region: 'region',
});
const MANUAL_COMPATIBLE = new Set(['single', 'scale']);

const round3 = (x) => Math.round(x * 1000) / 1000;
const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

// ── Opsi ────────────────────────────────────────────────────────────────────

/**
 * Pencocokan opsi (kategori) gelombang lalu → gelombang ini. Satu kunci lama
 * paling banyak ke SATU kunci kini; satu kunci kini boleh menerima beberapa
 * kunci lama (banyak-ke-satu, mis. DK + RF → DKRF).
 * Langkah: override → label sama → angka sama (skala) → tag sama → fuzzy ≥ 0,80.
 * @param {Array<{key,label,norm,tag}>} cur
 * @param {Array<{key,label,norm,tag}>} prev
 * @param {{ override?: Record<string,string[]>, numeric?: boolean }} [opts]
 * @returns {{ toCur: Map<string,string>, byCur: Record<string,string[]>, unmatchedPrev: string[],
 *             unmatchedCur: string[], fuzzy: Array<{cur,prev,score}>, warnings: Array<{code,keys}> }}
 */
function matchOptions(cur, prev, opts = {}) {
  const curList = Array.isArray(cur) ? cur : [];
  const prevList = Array.isArray(prev) ? prev : [];
  const prevKeys = new Set(prevList.map((p) => p.key));
  const assigned = new Map(curList.map((c) => [c.key, []]));
  const locked = new Set();
  const usedPrev = new Set();
  const warnings = [];
  const fuzzy = [];
  const assign = (ck, pk) => {
    assigned.get(ck).push(pk);
    usedPrev.add(pk);
  };
  const isFree = (c) => !locked.has(c.key) && assigned.get(c.key).length === 0;
  const unused = (p) => !usedPrev.has(p.key);

  // 1. Override manual.
  const override = isObj(opts.override) ? opts.override : null;
  if (override) {
    const missing = [];
    for (const c of curList) {
      if (!Object.prototype.hasOwnProperty.call(override, c.key)) continue;
      locked.add(c.key);
      const list = Array.isArray(override[c.key]) ? override[c.key] : [];
      for (const raw of list) {
        const pk = String(raw);
        if (!prevKeys.has(pk)) { missing.push(pk); continue; }
        if (usedPrev.has(pk)) continue;
        assign(c.key, pk);
      }
    }
    if (missing.length) warnings.push({ code: 'override_key_missing', keys: missing });
  }

  // 2. Label ternormalisasi sama (satu-satu, urutan kuesioner).
  for (const c of curList) {
    if (!isFree(c) || !c.norm) continue;
    const p = prevList.find((x) => unused(x) && x.norm === c.norm);
    if (p) assign(c.key, p.key);
  }

  // 3. Angka sama (skala/numerik).
  if (opts.numeric) {
    for (const c of curList) {
      if (!isFree(c)) continue;
      const n = Number(c.key);
      if (c.key === '' || !Number.isFinite(n)) continue;
      const p = prevList.find((x) => unused(x) && x.key !== '' && Number(x.key) === n);
      if (p) assign(c.key, p.key);
    }
  }

  // 4. Tag non-substantif sama; DKRF kini menyerap DK + RF lama.
  for (const c of curList) {
    if (!isFree(c) || !c.tag) continue;
    const p = prevList.find((x) => unused(x) && x.tag === c.tag);
    if (p) assign(c.key, p.key);
  }
  for (const c of curList) {
    if (!isFree(c) || c.tag !== 'DKRF') continue;
    for (const p of prevList) if (unused(p) && (p.tag === 'DK' || p.tag === 'RF')) assign(c.key, p.key);
  }
  const curTags = new Set(curList.map((c) => c.tag));
  const splitPrev = prevList.filter((p) => unused(p) && p.tag === 'DKRF');
  if (splitPrev.length && curTags.has('DK') && curTags.has('RF')) {
    warnings.push({ code: 'dkrf_split', keys: splitPrev.map((p) => p.key) });
  }

  // 5. Fuzzy (tag sama, umumnya sama-sama substantif), rakus satu-satu.
  const pairs = [];
  curList.forEach((c, ci) => {
    if (!isFree(c) || !c.norm) return;
    prevList.forEach((p, pi) => {
      if (!unused(p) || !p.norm || (c.tag || null) !== (p.tag || null)) return;
      const score = labelSimilarity(c.norm, p.norm);
      if (score >= THRESHOLDS.optionFuzzy) pairs.push({ c, p, score, ci, pi });
    });
  });
  pairs.sort((a, b) => (b.score - a.score) || (a.ci - b.ci) || (a.pi - b.pi));
  for (const x of pairs) {
    if (!isFree(x.c) || !unused(x.p)) continue;
    assign(x.c.key, x.p.key);
    fuzzy.push({ cur: x.c.key, prev: x.p.key, score: x.score });
  }

  const toCur = new Map();
  const byCur = {};
  for (const c of curList) {
    const list = assigned.get(c.key);
    byCur[c.key] = [...list];
    for (const pk of list) toCur.set(pk, c.key);
  }
  return {
    toCur,
    byCur,
    unmatchedPrev: prevList.filter((p) => !usedPrev.has(p.key)).map((p) => p.key),
    unmatchedCur: curList.filter((c) => assigned.get(c.key).length === 0).map((c) => c.key),
    fuzzy,
    warnings,
  };
}

/** 2·cocok / (substantif kini + substantif lama); keduanya 0 → 1. */
function optionScore(match, cur, prev) {
  const curSub = (cur || []).filter((c) => c.tag == null);
  const prevSub = (prev || []).filter((p) => p.tag == null).length;
  if (curSub.length + prevSub === 0) return 1;
  const matched = curSub.filter((c) => (match.byCur[c.key] || []).length > 0).length;
  return (2 * matched) / (curSub.length + prevSub);
}

// ── Pertanyaan ──────────────────────────────────────────────────────────────

const PREPARED = Symbol('preparedQuestion');

function rowsAsCategories(q) {
  const rows = matrixRows(q.options);
  return questionCategories({ type: 'single_choice', options: rows.map((r) => ({ value: r, label: r })) }).categories;
}

/** Siapkan sekali per pertanyaan: teks ternormalisasi, token, kategori definisi. */
function prepareQuestion(q) {
  if (q && q[PREPARED]) return q;
  const norm = normalizeQuestionText(q.text);
  const prepared = {
    [PREPARED]: true,
    q,
    id: String(q.id),
    family: FAMILY[q.type] || null,
    norm,
    tokens: contentTokens(norm),
    cats: questionCategories(q).categories,
    rowCats: q.type === 'matrix' ? rowsAsCategories(q) : null,
  };
  return prepared;
}

function ratingRange(q) {
  const o = q && q.options;
  const min = o && Number(o.min);
  const max = o && Number(o.max);
  return Number.isInteger(min) && Number.isInteger(max) && max >= min ? [min, max] : null;
}

function scaleOptionScore(a, b) {
  if (a.q.type !== 'rating_scale' || b.q.type !== 'rating_scale') return 1;
  const ra = ratingRange(a.q);
  const rb = ratingRange(b.q);
  if (!ra || !rb) return 1;
  if (ra[0] === rb[0] && ra[1] === rb[1]) return 1;
  const inter = Math.max(0, Math.min(ra[1], rb[1]) - Math.max(ra[0], rb[0]) + 1);
  const union = Math.max(ra[1], rb[1]) - Math.min(ra[0], rb[0]) + 1;
  return union > 0 ? inter / union : 0;
}

/**
 * Skor pasangan pertanyaan.
 * @returns {{ compatible: boolean, text: number, option: number, score: number, optionMatch: object|null }}
 *   score = keluarga beropsi ? 0,75·teks + 0,25·opsi : teks (3 desimal)
 */
function scoreQuestionPair(curQ, prevQ) {
  const a = prepareQuestion(curQ);
  const b = prepareQuestion(prevQ);
  const compatible = !!a.family && a.family === b.family;
  const text = a.norm && a.norm === b.norm ? 1 : round3(softJaccard(a.tokens, b.tokens));
  let option = 0;
  let optionMatch = null;
  const bothManual = MANUAL_COMPATIBLE.has(a.family) && MANUAL_COMPATIBLE.has(b.family);
  if (a.family === 'region' && b.family === 'region') option = 1;
  else if (a.family === 'scale' && b.family === 'scale') option = scaleOptionScore(a, b);
  else if (text >= OPTION_TEXT_MIN) {
    if (a.family === 'matrix' && b.family === 'matrix') {
      optionMatch = matchOptions(a.cats, b.cats);
      const rowMatch = matchOptions(a.rowCats, b.rowCats);
      option = (optionScore(optionMatch, a.cats, b.cats) + optionScore(rowMatch, a.rowCats, b.rowCats)) / 2;
    } else if (compatible || bothManual) {
      optionMatch = matchOptions(a.cats, b.cats, { numeric: a.family === 'scale' && b.family === 'scale' });
      option = optionScore(optionMatch, a.cats, b.cats);
    }
  }
  const family = a.family;
  const score = family && family !== 'region' ? round3(0.75 * text + 0.25 * option) : text;
  return { compatible, text, option: round3(option), score, optionMatch };
}

/** Entri question_map (string | null | objek) → {question_id, options, rows}. */
function expandMapEntry(entry) {
  if (entry === null) return { question_id: null, options: {}, rows: {} };
  if (typeof entry === 'string') return { question_id: entry, options: {}, rows: {} };
  if (isObj(entry)) {
    return {
      question_id: typeof entry.question_id === 'string' ? entry.question_id : null,
      options: isObj(entry.options) ? entry.options : {},
      rows: isObj(entry.rows) ? entry.rows : {},
    };
  }
  return null;
}

/** Override untuk SATU survei tertaut: { curQid: {question_id, options, rows} }. */
function questionMapFor(questionMap, surveyId) {
  const out = {};
  if (!isObj(questionMap)) return out;
  for (const [cur, bySurvey] of Object.entries(questionMap)) {
    if (!isObj(bySurvey) || !Object.prototype.hasOwnProperty.call(bySurvey, surveyId)) continue;
    const e = expandMapEntry(bySurvey[surveyId]);
    if (e) out[cur] = e;
  }
  return out;
}

function sortQuestions(qs) {
  return [...(Array.isArray(qs) ? qs : [])].sort((a, b) => {
    const oa = Number.isFinite(Number(a.order_index)) ? Number(a.order_index) : 0;
    const ob = Number.isFinite(Number(b.order_index)) ? Number(b.order_index) : 0;
    if (oa !== ob) return oa - ob;
    const ia = String(a.id);
    const ib = String(b.id);
    return ia < ib ? -1 : ia > ib ? 1 : 0;
  });
}

function emptyCell(status, extra = {}) {
  return {
    status,
    applied: status === 'auto' || status === 'manual',
    question_id: null,
    score: null,
    text_score: null,
    option_score: null,
    candidates: [],
    ...extra,
  };
}

/**
 * Pencocokan satu-satu pertanyaan kini ↔ pertanyaan SATU survei tertaut.
 * Override dulu (excluded/invalid/manual), lalu otomatis (teks ≥ 0,80 & skor ≥ 0,85),
 * lalu saran "review" (skor ≥ 0,60; TIDAK dipakai), sisanya "none".
 * @param {Array} curQs pertanyaan teragregasi survei ini
 * @param {Array} prevQs pertanyaan teragregasi survei tertaut
 * @param {Record<string,{question_id:string|null, options:object, rows:object}>} overrides
 * @returns {Record<string, {status, applied, question_id, score, text_score, option_score,
 *           candidates: Array<{question_id,text,score}>, reason?}>}
 */
function matchSurveyQuestions(curQs, prevQs, overrides = {}) {
  const cur = sortQuestions(curQs).map(prepareQuestion);
  const prev = sortQuestions(prevQs).map(prepareQuestion);
  const prevById = new Map(prev.map((p) => [p.id, p]));
  const rel = (list) => new Map(list.map((x, i) => [x.id, list.length > 1 ? i / (list.length - 1) : 0]));
  const relCur = rel(cur);
  const relPrev = rel(prev);
  const prevIdx = new Map(prev.map((p, i) => [p.id, i]));
  const curIdx = new Map(cur.map((c, i) => [c.id, i]));
  const result = {};
  const used = new Set();
  const ov = isObj(overrides) ? overrides : {};

  // 1. Override manual.
  for (const c of cur) {
    if (!Object.prototype.hasOwnProperty.call(ov, c.id)) continue;
    const entry = expandMapEntry(ov[c.id]);
    if (!entry) continue;
    if (entry.question_id === null) {
      result[c.id] = emptyCell('excluded');
      continue;
    }
    const p = prevById.get(entry.question_id);
    if (!p) {
      result[c.id] = emptyCell('invalid', { question_id: entry.question_id, reason: 'question_not_found' });
      continue;
    }
    const ok = c.family && (c.family === p.family || (MANUAL_COMPATIBLE.has(c.family) && MANUAL_COMPATIBLE.has(p.family)));
    if (!ok) {
      result[c.id] = emptyCell('invalid', { question_id: p.id, reason: 'type_incompatible' });
      continue;
    }
    const s = scoreQuestionPair(c, p);
    result[c.id] = emptyCell('manual', { question_id: p.id, score: s.score, text_score: s.text, option_score: s.option });
    used.add(p.id);
  }

  // 2. Skor semua pasangan sekeluarga; kandidat ≥ 0,40.
  const candidates = new Map(cur.map((c) => [c.id, []]));
  const pairs = [];
  for (const c of cur) {
    if (!c.family) continue;
    for (const p of prev) {
      if (p.family !== c.family) continue;
      const s = scoreQuestionPair(c, p);
      if (s.score < THRESHOLDS.candidate) continue;
      candidates.get(c.id).push({ question_id: p.id, text: String(p.q.text == null ? '' : p.q.text), score: s.score, _i: prevIdx.get(p.id) });
      if (!result[c.id] && !used.has(p.id)) pairs.push({ c, p, s });
    }
  }
  const order = (x, y) => (y.s.score - x.s.score)
    || (y.s.text - x.s.text)
    || (Math.abs(relCur.get(x.c.id) - relPrev.get(x.p.id)) - Math.abs(relCur.get(y.c.id) - relPrev.get(y.p.id)))
    || (curIdx.get(x.c.id) - curIdx.get(y.c.id))
    || (prevIdx.get(x.p.id) - prevIdx.get(y.p.id));

  // 3. Otomatis.
  const autoPairs = pairs.filter((x) => x.s.text >= THRESHOLDS.autoText && x.s.score >= THRESHOLDS.autoScore).sort(order);
  for (const x of autoPairs) {
    if (result[x.c.id] || used.has(x.p.id)) continue;
    result[x.c.id] = emptyCell('auto', { question_id: x.p.id, score: x.s.score, text_score: x.s.text, option_score: x.s.option });
    used.add(x.p.id);
  }

  // 4. Saran review (tidak dipakai, tidak memblokir otomatis).
  const reviewUsed = new Set();
  const reviewPairs = pairs.filter((x) => x.s.score >= THRESHOLDS.review).sort(order);
  for (const x of reviewPairs) {
    if (result[x.c.id] || used.has(x.p.id) || reviewUsed.has(x.p.id)) continue;
    result[x.c.id] = emptyCell('review', { question_id: x.p.id, score: x.s.score, text_score: x.s.text, option_score: x.s.option });
    reviewUsed.add(x.p.id);
  }

  // 5. Sisanya none; kandidat 3 teratas.
  for (const c of cur) {
    if (!result[c.id]) result[c.id] = emptyCell('none');
    result[c.id].candidates = candidates.get(c.id)
      .sort((x, y) => (y.score - x.score) || (x._i - y._i))
      .slice(0, 3)
      .map(({ _i, ...rest }) => rest);
  }
  return result;
}

function labelOf(cats, key) {
  const c = (cats || []).find((x) => x.key === key);
  if (c) return c.label;
  return key === OTHER_KEY ? 'Lainnya' : key;
}

/**
 * Pemetaan untuk createMappedAccumulator + rincian opsi untuk UI.
 * @returns {{ mapping: object, mappedKeys: Set<string>|null, optionDetail: object|null,
 *             rowDetail: object|null, warnings: Array<{code,keys}>, prevLabel: (key) => string }}
 *   mappedKeys null = semua kategori kini dianggap ada di gelombang itu (wilayah, angka).
 */
function buildOptionMapping(curQ, prevQ, entry) {
  const a = prepareQuestion(curQ);
  const b = prepareQuestion(prevQ);
  const e = entry || { options: {}, rows: {} };
  const prevLabel = (k) => labelOf(b.cats, k);
  if (a.q.type === 'indonesia_region' && b.q.type === 'indonesia_region') {
    return { mapping: { identity: true }, mappedKeys: null, optionDetail: null, rowDetail: null, warnings: [], prevLabel };
  }
  if (a.family === 'scale' && b.family === 'scale' && (a.q.type === 'numeric_scale' || b.q.type === 'numeric_scale')) {
    return { mapping: { identity: true }, mappedKeys: null, optionDetail: null, rowDetail: null, warnings: [], prevLabel };
  }
  if (a.family === 'matrix' && b.family === 'matrix') {
    const cols = matchOptions(a.cats, b.cats, { override: e.options });
    const rowOverride = {};
    for (const [cr, pr] of Object.entries(isObj(e.rows) ? e.rows : {})) rowOverride[cr] = pr ? [pr] : [];
    const rowMatch = matchOptions(a.rowCats, b.rowCats, { override: rowOverride });
    const rows = new Map();
    for (const rc of a.rowCats) {
      const prevRow = (rowMatch.byCur[rc.key] || [])[0];
      if (prevRow) rows.set(rc.key, { prevRow, toCur: cols.toCur });
    }
    return {
      mapping: { rows },
      mappedKeys: new Set(cols.toCur.values()),
      optionDetail: detail(cols, b.cats),
      rowDetail: detail(rowMatch, b.rowCats),
      warnings: cols.warnings,
      prevLabel,
    };
  }
  const m = matchOptions(a.cats, b.cats, { override: e.options, numeric: a.family === 'scale' && b.family === 'scale' });
  return {
    mapping: { toCur: m.toCur },
    mappedKeys: new Set(m.toCur.values()),
    optionDetail: detail(m, b.cats),
    rowDetail: null,
    warnings: m.warnings,
    prevLabel,
  };
}

function detail(m, prevCats) {
  return {
    byCur: m.byCur,
    unmatchedPrev: m.unmatchedPrev.map((k) => ({ key: k, label: labelOf(prevCats, k) })),
    unmatchedCur: [...m.unmatchedCur],
  };
}

/**
 * Laporan pencocokan untuk tabel "Pencocokan pertanyaan" (data §4.5). Murni.
 * @param {{ curQs: Array, waves: Array<{survey_id, code, title, questions}>, questionMap: object }} p
 */
function buildMatchReport({ curQs, waves, questionMap }) {
  const cur = sortQuestions(curQs);
  const waveList = Array.isArray(waves) ? waves : [];
  const curById = new Map(cur.map((q) => [String(q.id), q]));
  const questions = cur.map((q) => ({ question_id: q.id, text: q.text, type: q.type, cells: {} }));
  const byQid = new Map(questions.map((x) => [String(x.question_id), x]));
  const summary = {};
  for (const w of waveList) {
    const prevQs = sortQuestions(w.questions);
    const prevById = new Map(prevQs.map((q) => [String(q.id), q]));
    const overrides = questionMapFor(questionMap, w.survey_id);
    const cells = matchSurveyQuestions(cur, prevQs, overrides);
    const counts = { auto: 0, review: 0, none: 0, manual: 0, excluded: 0, invalid: 0 };
    for (const [qid, cell] of Object.entries(cells)) {
      counts[cell.status] += 1;
      const out = { ...cell, options: null };
      const p = cell.question_id ? prevById.get(cell.question_id) : null;
      if (p && (cell.status === 'auto' || cell.status === 'manual' || cell.status === 'review')) {
        const om = buildOptionMapping(curById.get(qid), p, overrides[qid]);
        out.options = om.optionDetail;
        if (om.rowDetail) out.rows = om.rowDetail;
      }
      byQid.get(qid).cells[w.survey_id] = out;
    }
    summary[w.survey_id] = counts;
  }
  return {
    waves: waveList.map((w) => ({
      survey_id: w.survey_id,
      code: w.code,
      title: w.title != null ? w.title : null,
      questions: sortQuestions(w.questions).map((q) => ({
        id: q.id, text: q.text, type: q.type, order_index: q.order_index, options: q.options == null ? null : q.options,
      })),
    })),
    questions,
    summary,
  };
}

module.exports = {
  THRESHOLDS,
  FAMILY,
  MANUAL_COMPATIBLE,
  matchOptions,
  optionScore,
  prepareQuestion,
  scoreQuestionPair,
  matchSurveyQuestions,
  expandMapEntry,
  questionMapFor,
  buildOptionMapping,
  buildMatchReport,
  sortQuestions,
};
