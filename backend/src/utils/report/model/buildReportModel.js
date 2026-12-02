/**
 * report/model/buildReportModel.js — ReportData + ResolvedConfig → ReportModel
 * (PLAN §3.6, §5 WP4.5). Lem antara lapisan data/konfigurasi dan tata letak.
 *
 * Murni: tanpa DB, tanpa pptxgenjs. Semua string di model melewati sanitizeText
 * (WP3 menyanitasi lagi; idempoten).
 */
'use strict';

const { displaySum, fmtCount, sanitizeText, toUpperId, splitTitleLines } = require('../format');
const {
  SLIDE_BLOCKS, SURVEY_MODES, MAP_CREDIT, slideKey, narrativeKey, issue, fillMessage, MESSAGES, resolveMode,
} = require('../contracts');
const {
  categoryRole, seriesRole, currentSeries, currentN, indexOfKey, wavesLimits, isNum,
} = require('./roles');
const {
  resolveSlideKind, shownSeries, autoHidden, computeBrackets, RATING_MIN, RATING_MAX,
} = require('./slideKinds');
const { narrateAll, narrateCrosstab, narrativeHash } = require('./narrative');
const { toCoverMapModel, mapCreditPlan } = require('./coverMap');

const PROFILE_TITLE = 'PROFIL RESPONDEN';
const PROFILE_PANELS_PER_SLIDE = 4;
const PERIOD_HEADING = 'PERIODE SURVEI';
const DEFAULT_CONFIDENTIAL_TEXT = 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI';
const XT_DIVIDER_SUBTITLE = 'Tabulasi silang (indikatif)';
const REGION_TOP = 14;
const RATING_GROUPS = Object.freeze([
  Object.freeze({ label: '(1-5)', from: 1, to: 5, tone: 'low' }),
  Object.freeze({ label: '(6-10)', from: 6, to: 10, tone: 'high' }),
]);

/** Pesan model tambahan (di luar registri §3.8; tidak memblokir). */
const MODEL_MESSAGES = Object.freeze({
  QUESTION_NO_DATA: 'Pertanyaan "{q}" belum punya kategori jawaban; slide dilewati.',
  CROSSTAB_EMPTY: 'Tabel silang "{q}" × {bd} belum punya baris; slide dilewati.',
  CROSSTAB_DUPLICATE: 'Tabel silang "{q}" × {bd} muncul lebih dari sekali; hanya yang pertama dibuat.',
});

const numOrNull = (x) => (isNum(x) ? x : null);
/** Buang tanda baca di akhir ("…berikut?" → "…berikut") sebelum ": <baris matriks>". */
const withoutEndPunct = (t) => String(t).replace(/[\s?!.:;,]+$/u, '');
const str = (x) => (x === null || x === undefined ? '' : String(x));
const labelOf = (c) => str(c && c.label != null ? c.label : c && c.key);
const has = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

/** Ganti setiap string (dalam-dalam) dengan sanitizeText — kunci objek tidak disentuh. */
function sanitizeDeep(x) {
  if (typeof x === 'string') return sanitizeText(x);
  if (Array.isArray(x)) return x.map(sanitizeDeep);
  if (x && typeof x === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(x)) out[k] = sanitizeDeep(v);
    return out;
  }
  return x;
}

/** Nomor pertanyaan P{n}: posisi di kuesioner (semua tipe, urut order_index); fallback posisi di trends. */
function orderNumbers(questions, trends) {
  const map = new Map();
  if (Array.isArray(questions) && questions.length) {
    questions
      .map((q, i) => ({ q, i }))
      .sort((a, b) => ((a.q.order_index ?? a.i) - (b.q.order_index ?? b.i)) || (a.i - b.i))
      .forEach(({ q }, i) => map.set(String(q.id), i + 1));
  }
  trends.forEach((mw, i) => {
    const id = String(mw.question_id);
    if (!map.has(id)) map.set(id, i + 1);
  });
  return map;
}

// ── Grafik ───────────────────────────────────────────────────────────────────

/**
 * ChartModel batang (urutan tampilan, atas → bawah). Wilayah: 14 teratas menurut
 * nilai + "Provinsi lainnya ({k})" (peran other, jumlah tampilan sisanya).
 */
function barChart(mw, series) {
  let categories = mw.categories.map((c) => ({ label: labelOf(c), role: categoryRole(c) }));
  let list = series.map((s) => ({
    name: str(s.wave_code),
    role: seriesRole(s),
    values: categories.map((_, i) => numOrNull(Array.isArray(s.values) ? s.values[i] : null)),
  }));
  if (mw.type === 'indonesia_region' && categories.length > REGION_TOP + 1 && list.length === 1) {
    const vals = list[0].values;
    const ranked = vals.map((v, i) => ({ v: isNum(v) ? v : -1, i })).sort((a, b) => (b.v - a.v) || (a.i - b.i));
    const keep = new Set(ranked.slice(0, REGION_TOP).map((x) => x.i));
    const rest = ranked.slice(REGION_TOP).map((x) => x.i).sort((a, b) => a - b);
    const idx = vals.map((_, i) => i).filter((i) => keep.has(i));
    const restSum = displaySum(vals, rest);
    categories = [...idx.map((i) => categories[i]), { label: `Provinsi lainnya (${rest.length})`, role: 'other' }];
    list = [{ ...list[0], values: [...idx.map((i) => vals[i]), isNum(restSum) ? restSum : 0] }];
  }
  return { type: 'bar', categories, series: list, axisMax: null };
}

function positiveIdx(mw) {
  const keys = mw.likert && Array.isArray(mw.likert.positive_keys) ? mw.likert.positive_keys : [];
  return keys.map((k) => indexOfKey(mw.categories, k)).filter((i) => i >= 0);
}

function trendFields(mw, shown) {
  const waves = shown.map((s) => str(s.wave_code));
  const series = mw.categories.map((c, i) => ({
    name: labelOf(c),
    role: categoryRole(c),
    values: shown.map((s) => numOrNull(Array.isArray(s.values) ? s.values[i] : null)),
  }));
  let summary = null;
  const pos = positiveIdx(mw);
  if (mw.likert && pos.length) {
    summary = {
      label: 'Tren gabungan',
      sublabel: `(${pos.map((i) => labelOf(mw.categories[i])).join(' + ')})`,
      values: shown.map((s) => displaySum(s.values, pos)),
    };
  }
  return { waves, series, summary };
}

function ratingFields(mw, shown) {
  const scale = [];
  for (let v = RATING_MIN; v <= RATING_MAX; v++) scale.push(v);
  const idx = new Map(scale.map((v) => [v, indexOfKey(mw.categories, String(v))]));
  const groupIdx = RATING_GROUPS.map((g) => scale.filter((v) => v >= g.from && v <= g.to).map((v) => idx.get(v)).filter((i) => i >= 0));
  const subtotals = (s) => groupIdx.map((ix) => displaySum(s.values, ix));
  const rows = [...shown].reverse().map((s) => ({
    wave: str(s.wave_code),
    values: Object.fromEntries(scale.map((v) => {
      const i = idx.get(v);
      return [String(v), i >= 0 && Array.isArray(s.values) ? numOrNull(s.values[i]) : null];
    })),
    subtotals: subtotals(s),
    n: isNum(s.n) ? s.n : null,
  }));
  const table = { scale, groups: RATING_GROUPS.map((g) => ({ ...g })), rows, showN: false };
  let trend = null;
  if (shown.length >= 2) {
    const subs = shown.map(subtotals);
    trend = {
      waves: shown.map((s) => str(s.wave_code)),
      series: [
        { name: 'Tidak Baik', values: subs.map((x) => x[0]) },
        { name: 'Baik', values: subs.map((x) => x[1]) },
      ],
      chipLabels: ['BURUK', 'BAIK'],
    };
  }
  return { table, trend };
}

/** Kolom matriks dalam urutan opsi (options.columns), lalu kunci tambahan dari data. */
function matrixColumns(mw, question) {
  const rows = mw.rows;
  const seen = new Map();
  const add = (key, lbl, tag) => {
    const k = str(key);
    if (!k || seen.has(k)) return;
    seen.set(k, { key: k, label: str(lbl == null ? k : lbl), tag: tag === undefined ? null : tag });
  };
  const tagOf = (k) => {
    for (const r of rows) {
      const c = (r.categories || []).find((x) => str(x.key) === k);
      if (c) return c.tag === undefined ? null : c.tag;
    }
    return null;
  };
  const optCols = question && question.options && Array.isArray(question.options.columns) ? question.options.columns : null;
  if (optCols) {
    for (const c of optCols) {
      const key = typeof c === 'object' && c !== null ? (c.value ?? c.label) : c;
      const lbl = typeof c === 'object' && c !== null ? (c.label ?? c.value) : c;
      if (key === null || key === undefined) continue;
      const k = str(key);
      if (rows.some((r) => indexOfKey(r.categories, k) >= 0)) add(k, lbl, tagOf(k));
    }
  }
  for (const r of rows) for (const c of (r.categories || [])) add(c.key, c.label, c.tag);
  return [...seen.values()];
}

function matrixChart(mw, question) {
  const rows = (Array.isArray(mw.rows) ? mw.rows : []).filter((r) => r && Array.isArray(r.categories));
  if (!rows.length) return null;
  const cols = matrixColumns({ ...mw, rows }, question);
  if (!cols.length) return null;
  return {
    type: 'matrix',
    categories: rows.map((r) => ({ label: str(r.row), role: 'substantive' })),
    series: cols.map((col) => ({
      name: col.label,
      role: categoryRole(col),
      values: rows.map((r) => {
        const cur = currentSeries(r.series);
        const i = indexOfKey(r.categories, col.key);
        return cur && i >= 0 && Array.isArray(cur.values) ? numOrNull(cur.values[i]) : null;
      }),
    })),
    axisMax: null,
  };
}

// ── Narasi ───────────────────────────────────────────────────────────────────

/**
 * NarrativeInfo dari config (narratives + narrative_meta). Dipakai untuk kunci
 * xt: dan sebagai cadangan bila ResolvedQuestion tidak membawa field narasi.
 * Basi hanya bila ada meta (narasi v1 tanpa meta tidak pernah basi).
 */
function narrativeInfo(key, autoText, autoHash, cfg) {
  const narr = cfg.narratives && typeof cfg.narratives === 'object' ? cfg.narratives : {};
  const meta = cfg.narrative_meta && typeof cfg.narrative_meta === 'object' ? cfg.narrative_meta : {};
  const own = has(narr, key) && typeof narr[key] === 'string' && narr[key].trim() ? narr[key] : null;
  const m = has(meta, key) ? meta[key] : null;
  const hash = autoHash || narrativeHash(autoText);
  const stale = own !== null && !!m && typeof m.basis_hash === 'string' && m.basis_hash !== hash;
  return { key, text: own !== null ? own : autoText, auto: autoText, is_custom: own !== null, stale };
}

/**
 * NarrativeInfo slide pertanyaan: dari ResolvedQuestion (PLAN §5 WP4.5 —
 * narrative, narrative_is_auto, narrative_stale), agar deck = editor. Teks
 * otomatis = narrateAll (masukan yang sama dengan bundle, G7).
 */
function questionNarrativeInfo(qid, rq, autoTexts, autoHashes, cfg) {
  const key = narrativeKey.question(qid);
  const autoText = has(autoTexts, key) ? str(autoTexts[key]) : str(rq && rq.auto_narrative);
  if (!rq || typeof rq.narrative_is_auto !== 'boolean') return narrativeInfo(key, autoText, autoHashes[key], cfg);
  const own = !rq.narrative_is_auto && typeof rq.narrative === 'string' && rq.narrative.trim() ? rq.narrative : null;
  return {
    key,
    text: own !== null ? own : autoText,
    auto: autoText,
    is_custom: own !== null,
    stale: own !== null && rq.narrative_stale === true,
  };
}

// ── Pembangun ────────────────────────────────────────────────────────────────

/**
 * @param {object} p
 * @param {object} p.survey       {id, title, ...}
 * @param {object} p.config       report_config v2 (sudah termasuk override sekali-pakai)
 * @param {object} p.resolved     ResolvedConfig (§3.4)
 * @param {object} p.reportData   ReportData (§3.3)
 * @param {object} [p.stats]      ReportStats (tidak wajib untuk model)
 * @param {object|null} p.methodology  {columns: Block[4][], footnotes} dari composeMethodologyColumns
 * @param {object|null} p.coverMap     hasil resolveCoverMap
 * @param {object} [p.narratives]      hasil narrateAll (dihitung bila tidak diberikan)
 * @param {Array}  [p.questions]       [{id, type, text, order_index, options}] — nomor P & urutan kolom matriks
 * @returns {{ model: object, warnings: Issue[] }}
 */
function buildReportModel(p) {
  const {
    survey, config, resolved, reportData, methodology, coverMap, questions,
  } = p || {};
  if (!resolved || typeof resolved !== 'object') throw new TypeError('buildReportModel: resolved wajib');
  const sv = survey && typeof survey === 'object' ? survey : {};
  const cfg = config && typeof config === 'object' ? config : {};
  const rd = reportData && typeof reportData === 'object' ? reportData : {};
  const trends = Array.isArray(rd.trends) ? rd.trends.filter((t) => t && t.question_id != null) : [];
  const trendsById = new Map(trends.map((mw) => [String(mw.question_id), mw]));
  const qById = new Map((Array.isArray(questions) ? questions : []).map((q) => [String(q.id), q]));
  const orderNo = orderNumbers(questions, trends);
  const wavesCfg = wavesLimits(rd.waves_config, cfg.waves);
  const narr = p.narratives && p.narratives.texts ? p.narratives : narrateAll(rd, cfg);
  const autoTexts = narr.texts || {};
  const autoHashes = narr.hashes || {};
  const rqs = resolved.questions && typeof resolved.questions === 'object' ? resolved.questions : {};
  const warnings = [];

  const slidesCfg = resolved.slides && typeof resolved.slides === 'object' ? resolved.slides : {};
  const enabled = slidesCfg.enabled && typeof slidesCfg.enabled === 'object' ? slidesCfg.enabled : {};
  const rawOrder = Array.isArray(slidesCfg.order) && slidesCfg.order.length ? slidesCfg.order : SLIDE_BLOCKS;
  const order = [...new Set(rawOrder.filter((b) => SLIDE_BLOCKS.includes(b)))];
  const isOn = (b) => order.includes(b) && enabled[b] !== false;
  const coverInDeck = isOn('cover');
  const methodologyInDeck = isOn('methodology') && !!methodology && Array.isArray(methodology.columns);
  const credit = mapCreditPlan({ coverMap, coverInDeck, methodologyInDeck });

  const qText = (qid, rq, mw) => str((rq && rq.question_text) || (qById.get(qid) && qById.get(qid).text) || (mw && mw.text));
  const noData = (qid, rq, mw) => warnings.push(issue('QUESTION_NO_DATA', 'warning',
    fillMessage(MODEL_MESSAGES.QUESTION_NO_DATA, { q: qText(qid, rq, mw) }),
    { path: `questions.${qid}`, slideKey: slideKey.question(qid), context: { question_id: qid } }));
  /** Pertanyaan tersembunyi: NUMERIC_SKIPPED bila disembunyikan OTOMATIS karena terlalu banyak nilai. */
  const hiddenNotice = (qid, rq, mw) => {
    const question = qById.get(qid) || { id: qid, type: mw.type };
    if (rq.hidden_is_auto === false || !autoHidden(question, mw)) return;
    warnings.push(issue('NUMERIC_SKIPPED', 'warning', fillMessage(MESSAGES.NUMERIC_SKIPPED, {
      q: qText(qid, rq, mw),
      k: Array.isArray(mw.categories) ? mw.categories.length : 0,
    }), { path: `questions.${qid}.hidden`, context: { question_id: qid } }));
  };

  // ── Sampul ──
  function coverSlide() {
    const c = resolved.cover && typeof resolved.cover === 'object' ? resolved.cover : {};
    let titleLines = Array.isArray(c.title_lines) ? c.title_lines.map(str).filter((s) => s.trim()) : [];
    if (!titleLines.length) titleLines = splitTitleLines(sv.title);
    if (!titleLines.length) titleLines = ['LAPORAN SURVEI'];
    if (coverMap && Array.isArray(coverMap.warnings)) warnings.push(...coverMap.warnings);
    return {
      key: slideKey.cover,
      kind: 'cover',
      source: { kind: 'fixed', block: 'cover' },
      notes: credit.coverNotes,
      modeLabel: str(c.mode_label).trim() ? str(c.mode_label) : null,
      titleLines: titleLines.slice(0, 2),
      client: str(c.client).trim() ? str(c.client) : null,
      periodHeading: str(c.period_heading).trim() ? str(c.period_heading) : PERIOD_HEADING,
      periodText: str(c.period_text).trim() ? str(c.period_text) : null,
      map: toCoverMapModel(coverMap),
      mapCredit: credit.coverCredit,
    };
  }

  function methodologySlide() {
    const title = resolved.methodology && str(resolved.methodology.title).trim() ? str(resolved.methodology.title) : 'METODE SURVEI';
    const footnotes = (Array.isArray(methodology.footnotes) ? methodology.footnotes : [])
      .map(str).filter((f) => f && f !== MAP_CREDIT);
    if (credit.methodologyFootnote) footnotes.push(MAP_CREDIT);
    return {
      key: slideKey.methodology,
      kind: 'methodology',
      source: { kind: 'fixed', block: 'methodology' },
      notes: null,
      title,
      columns: methodology.columns.slice(0, 4).map((col) => (Array.isArray(col) ? col : [])),
      footnotes,
    };
  }

  function profileSlides() {
    const ids = resolved.outline && Array.isArray(resolved.outline.profile) ? resolved.outline.profile : [];
    const panels = [];
    for (const raw of ids) {
      const qid = String(raw);
      const rq = rqs[qid];
      const mw = trendsById.get(qid);
      if (!rq || !mw) continue;
      if (mw.type === 'matrix' || rq.type === 'matrix') {
        // Tidak ada panel profil untuk matriks: peringatkan (sama persis dengan resolveReportConfig).
        warnings.push(issue('W_PROFILE_MATRIX', 'warning', fillMessage(MESSAGES.W_PROFILE_MATRIX, { q: qText(qid, rq, mw) }), {
          path: 'demographics', context: { question_id: qid },
        }));
        continue;
      }
      if (rq.hidden === true) {
        hiddenNotice(qid, rq, mw);
        continue;
      }
      const cur = currentSeries(mw.series);
      if (!Array.isArray(mw.categories) || !mw.categories.length || !cur) { noData(qid, rq, mw); continue; }
      panels.push({ question: qText(qid, rq, mw), chart: barChart(mw, [cur]) });
    }
    const out = [];
    for (let i = 0; i < panels.length; i += PROFILE_PANELS_PER_SLIDE) {
      out.push({
        key: slideKey.profile(out.length + 1),
        kind: 'profile',
        source: { kind: 'fixed', block: 'profile' },
        notes: null,
        title: PROFILE_TITLE,
        panels: panels.slice(i, i + PROFILE_PANELS_PER_SLIDE),
      });
    }
    return out;
  }

  function questionNotes(qid, mw, shown) {
    const codes = shown.map((s) => str(s.wave_code)).filter(Boolean);
    return `P${orderNo.get(qid)}. n = ${fmtCount(currentN(mw))}. Gelombang: ${codes.join(', ')}.`;
  }

  function questionSlide(qid, rq, mw) {
    const question = qById.get(qid) || { id: qid, type: mw.type, text: mw.text };
    const { kind, warnings: kw } = resolveSlideKind(question, mw, rq, wavesCfg);
    const base = {
      key: slideKey.question(qid),
      kind,
      source: { kind: 'question', question_id: qid },
      notes: null,
      narrative: questionNarrativeInfo(qid, rq, autoTexts, autoHashes, cfg),
      title: str(rq.title),
      question: qText(qid, rq, mw),
    };
    if (kind === 'matrix') {
      const chart = matrixChart(mw, question);
      if (!chart) { noData(qid, rq, mw); return null; }
      const cur = Array.isArray(mw.rows) && mw.rows[0] ? currentSeries(mw.rows[0].series) : null;
      warnings.push(...kw);
      return { ...base, notes: questionNotes(qid, mw, cur ? [cur] : []), chart };
    }
    if (!Array.isArray(mw.categories) || !mw.categories.length || !Array.isArray(mw.series) || !mw.series.length) {
      noData(qid, rq, mw);
      return null;
    }
    warnings.push(...kw);
    const shown = shownSeries(kind, mw, rq, wavesCfg);
    const notes = questionNotes(qid, mw, shown);
    if (kind === 'trend') return { ...base, notes, ...trendFields(mw, shown) };
    if (kind === 'rating') return { ...base, notes, ...ratingFields(mw, shown) };
    const chart = barChart(mw, shown);
    const brackets = chart.categories.length === mw.categories.length ? computeBrackets(question, mw, rq) : [];
    return { ...base, notes, chart, brackets };
  }

  function resultSlides() {
    const groups = resolved.outline && Array.isArray(resolved.outline.groups) ? resolved.outline.groups : [];
    const out = [];
    for (const g of groups) {
      if (!g || g.hidden === true) continue;
      const items = [];
      for (const raw of (Array.isArray(g.question_ids) ? g.question_ids : [])) {
        const qid = String(raw);
        const rq = rqs[qid];
        const mw = trendsById.get(qid);
        if (!rq || !mw) continue;
        if (rq.hidden === true) {
          hiddenNotice(qid, rq, mw);
          continue;
        }
        const slide = questionSlide(qid, rq, mw);
        if (slide) items.push(slide);
      }
      if (!items.length) continue;
      if (g.show_divider !== false) {
        out.push({
          key: slideKey.section(g.id),
          kind: 'section',
          source: { kind: 'section', group_id: str(g.id) },
          notes: null,
          title: str(g.title) || 'Hasil Survei',
          subtitle: str(g.subtitle).trim() ? str(g.subtitle) : null,
          size: 36,
        });
      }
      out.push(...items);
    }
    return out;
  }

  function crosstabSlide(t, xcfg) {
    const qid = str(t.target.question_id);
    const bd = str(t.breakdown.id);
    const nCols = t.columns.length;
    const markLowN = t.mark_low_n !== undefined ? t.mark_low_n !== false : xcfg.mark_low_n !== false;
    const withTotal = (values, total) => {
      const v = [];
      for (let i = 0; i < nCols; i++) v.push(Array.isArray(values) ? numOrNull(values[i]) : null);
      if (t.has_total) v.push(numOrNull(total));
      return v;
    };
    const base = t.baseline || {};
    const key = narrativeKey.crosstab(qid, bd);
    const autoText = has(autoTexts, key) ? str(autoTexts[key]) : narrateCrosstab(t);
    const order = orderNo.get(qid);
    const rowTag = t.target.matrix_row ? ` [${str(t.target.matrix_row)}]` : '';
    return {
      key: slideKey.crosstab(qid, bd),
      kind: 'crosstab',
      source: { kind: 'crosstab', question_id: qid, breakdown_id: bd },
      notes: `P${order === undefined ? '?' : order}${rowTag} × ${str(t.breakdown.label)}. n = ${fmtCount(isNum(base.n) ? base.n : 0)}.`,
      narrative: narrativeInfo(key, autoText, autoHashes[key], cfg),
      title: str(t.title),
      columns: [...t.columns.map((c) => toUpperId(labelOf(c))), ...(t.has_total ? ['TOTAL'] : [])],
      baseline: { label: 'BASELINE', values: withTotal(base.values, base.total) },
      rows: t.rows.map((r) => ({
        label: `${str(r.label)}${r.low_n && markLowN ? '*' : ''}`,
        sublabel: str(r.note).trim() ? `(${toUpperId(r.note)})` : null,
        values: withTotal(r.values, r.total),
        lowN: !!r.low_n,
      })),
      footnote: Array.isArray(t.notes) && t.notes.length && str(t.notes[0]).trim() ? str(t.notes[0]) : null,
    };
  }

  function crosstabSlides() {
    const xcfg = cfg.crosstabs && typeof cfg.crosstabs === 'object' ? cfg.crosstabs : {};
    const showDividers = xcfg.show_dividers !== false;
    const tables = (Array.isArray(rd.crosstabs) ? rd.crosstabs : [])
      .filter((t) => t && t.target && t.breakdown && t.target.question_id != null && t.breakdown.id != null && Array.isArray(t.columns));
    // Kelompokkan tabel berurutan per target (pertanyaan + baris matriks).
    const blocks = [];
    for (const t of tables) {
      const id = `${t.target.question_id}|${t.target.matrix_row == null ? '' : t.target.matrix_row}`;
      const last = blocks[blocks.length - 1];
      if (last && last.id === id) last.tables.push(t);
      else blocks.push({ id, target: t.target, tables: [t] });
    }
    const out = [];
    const usedKeys = new Set();
    for (const b of blocks) {
      const qid = str(b.target.question_id);
      const items = [];
      for (const t of b.tables) {
        const xtQ = str(t.target.title || t.target.text);
        const ctx = { question_id: qid, breakdown_id: str(t.breakdown.id) };
        const sk = slideKey.crosstab(qid, str(t.breakdown.id));
        if (usedKeys.has(sk)) {
          warnings.push(issue('CROSSTAB_DUPLICATE', 'warning', fillMessage(MODEL_MESSAGES.CROSSTAB_DUPLICATE, { q: xtQ, bd: str(t.breakdown.label) }), { slideKey: sk, context: ctx }));
          continue;
        }
        if (!Array.isArray(t.rows) || !t.rows.length) {
          warnings.push(issue('CROSSTAB_EMPTY', 'info', fillMessage(MODEL_MESSAGES.CROSSTAB_EMPTY, { q: xtQ, bd: str(t.breakdown.label) }), { slideKey: sk, context: ctx }));
          continue;
        }
        usedKeys.add(sk);
        items.push(crosstabSlide(t, xcfg));
      }
      if (!items.length) continue;
      const divKey = slideKey.xtDivider(qid);
      if (showDividers && !usedKeys.has(divKey)) {
        usedKeys.add(divKey);
        const text = str(b.target.text) || qText(qid, rqs[qid], trendsById.get(qid));
        const title = str(b.target.title).trim()
          ? str(b.target.title)
          : (b.target.matrix_row ? `${withoutEndPunct(text)}: ${str(b.target.matrix_row)}` : text);
        out.push({
          key: divKey,
          kind: 'section',
          source: { kind: 'crosstab', question_id: qid },
          notes: null,
          title,
          subtitle: XT_DIVIDER_SUBTITLE,
          size: 32,
        });
      }
      out.push(...items);
    }
    return out;
  }

  const slides = [];
  for (const block of order) {
    if (!isOn(block)) continue;
    if (block === 'cover') slides.push(coverSlide());
    else if (block === 'methodology') { if (methodologyInDeck) slides.push(methodologySlide()); }
    else if (block === 'profile') slides.push(...profileSlides());
    else if (block === 'results') slides.push(...resultSlides());
    else if (block === 'crosstabs') slides.push(...crosstabSlides());
    else if (block === 'closing') slides.push({ key: slideKey.closing, kind: 'closing', source: { kind: 'fixed', block: 'closing' }, notes: null });
  }

  const modeVal = resolved.mode && SURVEY_MODES.includes(resolved.mode.value) ? resolved.mode.value : resolveMode(cfg);
  const conf = resolved.confidential && typeof resolved.confidential === 'object' ? resolved.confidential : {};
  const title = str(sv.title);
  const waveCode = resolved.wave_code != null ? str(resolved.wave_code)
    : (rd.current_wave && rd.current_wave.code != null ? str(rd.current_wave.code) : null);
  const model = {
    version: 2,
    survey: { id: str(sv.id), title, mode: modeVal, waveCode },
    chrome: {
      footerText: resolved.footer_text != null && str(resolved.footer_text).trim() ? str(resolved.footer_text) : null,
      confidential: conf.enabled !== false,
      confidentialText: str(conf.text).trim() ? str(conf.text) : DEFAULT_CONFIDENTIAL_TEXT,
    },
    meta: { title: `Laporan — ${title || 'Survei'}`, subject: 'Laporan Survei' },
    slides,
  };
  return { model: sanitizeDeep(model), warnings };
}

module.exports = {
  buildReportModel,
  barChart,
  matrixChart,
  orderNumbers,
  sanitizeDeep,
  MODEL_MESSAGES,
  REGION_TOP,
  PROFILE_PANELS_PER_SLIDE,
};
