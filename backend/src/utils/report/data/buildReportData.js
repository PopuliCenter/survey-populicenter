/**
 * report/data/buildReportData.js — orkestrator lapisan data laporan v2
 * (data §3.10 dengan delta PLAN §3.3 & §5 WP1).
 *
 * Alur dipisah menjadi langkah MURNI (sinkron) dan pengemudi DB (asinkron) agar
 * fixture sintetis (tests/fixtures/report/reportDataSynthetic.js) memakai jalur
 * yang sama persis tanpa DB:
 *
 *   prepareReportInputs   (murni)  survei + pertanyaan + konfigurasi → bagian data ternormalisasi
 *   ── muat survei tertaut + hari lapangan (DB)
 *   planWaves             (murni)  periode lapangan, kode gelombang, gelombang grafik, peringatan gelombang
 *   ── muat pertanyaan gelombang grafik (DB; hanya bila trends/matching)
 *   createReportPlan      (murni)  pencocokan, akumulator, rencana pemindaian
 *   ── pindai respons survei ini + tiap gelombang (DB; satu lintasan per survei)
 *   plan.finish()         (murni)  → ReportData (PLAN §3.3)
 *
 * Tidak ada impor pptxgenjs. Model DB dimuat malas (lihat loaders.js / scan.js).
 */
'use strict';

const {
  AGGREGATABLE_TYPES, createQuestionAccumulator,
} = require('../../aggregateResults');
const { formatPeriod, joinId, suggestWaveCodes } = require('../format');
const {
  issue, fillMessage, resolveMode, SORT_CHOICES, MESSAGES: CONTRACT_MESSAGES,
} = require('../contracts');
const { summarizeFieldwork } = require('./fieldwork');
const { normalizeDataConfig } = require('./configSchema');
const {
  matchSurveyQuestions, questionMapFor, buildOptionMapping, buildMatchReport, sortQuestions,
} = require('./waveMatch');
const { createMappedAccumulator, buildMultiWave } = require('./multiWave');
const { compileBreakdown, compileTarget, createCrosstabAccumulator, BREAKDOWN_TYPES } = require('./crosstab');
const { buildWaveHistory } = require('./waveHistory');
const {
  loadFieldworkDays, loadSurveysForWaves, loadQuestions, createProvinceCounter,
} = require('./loaders');
const { scanSurveyResponses } = require('./scan');

const REPORT_DATA_VERSION = 2;
const DEFAULT_INCLUDE = Object.freeze(['trends', 'crosstabs', 'history']);
const INCLUDE_KEYS = Object.freeze(['trends', 'crosstabs', 'history', 'matching']);
const SURVEY_ATTRS = Object.freeze(['id', 'title', 'type', 'status', 'start_date', 'end_date', 'report_config']);
const CURRENT_WAVE_FALLBACK = 'Gelombang ini';

/** Pesan id-ID kode peringatan data §4.7 yang dibuat di modul ini. */
const MESSAGES = Object.freeze({
  wave_survey_missing: 'Survei gelombang {code} tidak ditemukan (mungkin terhapus). Gelombang ini dilewati.',
  wave_draft: 'Survei gelombang {code} masih draf; tidak dipakai.',
  wave_no_data: 'Gelombang {code} belum punya respons valid; tidak tampil di grafik.',
  wave_order: 'Urutan gelombang tidak sesuai tanggal: {a} dimulai setelah {b}.',
  wave_newer_than_current: 'Gelombang {code} dimulai setelah survei ini.',
  match_review: '{k} pertanyaan perlu konfirmasi pencocokan untuk gelombang {code}.',
  match_invalid: 'Pencocokan manual "{q}" ↔ gelombang {code} tidak valid ({reason}); diabaikan.',
  dkrf_split: 'Gelombang {code} menggabungkan "Tidak tahu/Menolak menjawab", gelombang ini memisahkannya. Petakan manual bila perlu.',
  fieldwork_outlier: 'Ada {n} respons pada {dates}, di luar rentang utama {range}. Bila itu data uji, kecualikan responsnya atau isi periode manual.',
  fieldwork_none: 'Belum ada respons valid; periode diambil dari tanggal survei.',
  province_unknown: '{k} nama provinsi tidak dikenali: {names}.',
});

const MATCH_INVALID_REASONS = Object.freeze({
  question_not_found: 'pertanyaan rujukan tidak ditemukan',
  type_incompatible: 'tipe pertanyaan tidak cocok',
});

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const plain = (row) => (row && typeof row.get === 'function' ? row.get({ plain: true }) : row);

function shortText(s, max = 80) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function notFound() {
  const err = new Error(CONTRACT_MESSAGES.SURVEY_NOT_FOUND);
  err.status = 404;
  err.code = 'SURVEY_NOT_FOUND';
  return err;
}

/** Kumpulan Issue, dedup per kode + path + konteks (data §3.10 langkah 9). */
function createWarningBag() {
  const list = [];
  const seen = new Set();
  const add = (w) => {
    if (!w || typeof w !== 'object') return;
    const level = w.level === 'warn' ? 'warning' : w.level; // nama lama data §4.7
    const item = level === w.level ? w : { ...w, level };
    const key = `${item.code}|${item.path || ''}|${item.slideKey || ''}|${JSON.stringify(item.context || {})}`;
    if (seen.has(key)) return;
    seen.add(key);
    list.push(item);
  };
  return {
    add,
    addAll(items) { for (const w of Array.isArray(items) ? items : []) add(w); },
    list: () => list.slice(),
  };
}

function includeSet(include) {
  const raw = Array.isArray(include) ? include : DEFAULT_INCLUDE;
  return new Set(raw.filter((k) => INCLUDE_KEYS.includes(k)));
}

/** questions[qid].sort tersimpan (v2); v1 tidak punya → 'auto'. */
function sortPref(cfg, qid) {
  const q = isObj(cfg.questions) && isObj(cfg.questions[qid]) ? cfg.questions[qid] : null;
  return q && SORT_CHOICES.includes(q.sort) ? q.sort : 'auto';
}

function byOrderIndex(a, b) {
  const oa = Number.isFinite(Number(a.order_index)) ? Number(a.order_index) : 0;
  const ob = Number.isFinite(Number(b.order_index)) ? Number(b.order_index) : 0;
  return oa - ob;
}

// ── Langkah 1: masukan ──────────────────────────────────────────────────────

/**
 * Normalisasi masukan (murni).
 * @param {{ surveyId: string, survey: object, config?: object, questions: object[],
 *           include?: string[], questionIds?: string[]|null }} p
 *   config: report_config yang SUDAH dinormalisasi WP2 (dipakai apa adanya); bila
 *   tidak ada, report_config tersimpan (v1/v2 — kunci data identik). Bagian data
 *   (waves/question_map/crosstabs) selalu dinormalisasi ulang secara toleran
 *   (idempoten) agar rujukan basi dipangkas dengan peringatan.
 */
function prepareReportInputs(p) {
  const surveyId = String(p.surveyId);
  const survey = plain(p.survey) || {};
  const cfg = isObj(p.config) ? p.config : (isObj(survey.report_config) ? survey.report_config : {});
  const questions = (Array.isArray(p.questions) ? p.questions : []).map(plain).filter(Boolean).slice().sort(byOrderIndex);
  const warnings = createWarningBag();
  const norm = normalizeDataConfig(cfg, { surveyId, questions });
  warnings.addAll(norm.errors.map((e) => ({ ...e, level: 'warning' })));
  warnings.addAll(norm.warnings);
  const filter = Array.isArray(p.questionIds) && p.questionIds.length ? new Set(p.questionIds.map(String)) : null;
  const aggregatable = questions.filter((q) => AGGREGATABLE_TYPES.has(q.type));
  const data = norm.value;
  return {
    surveyId,
    survey,
    cfg,
    mode: resolveMode(cfg),
    include: includeSet(p.include),
    questions,
    questionsById: new Map(questions.map((q) => [String(q.id), q])),
    aggregatable,
    trendQuestions: aggregatable.filter((q) => !filter || filter.has(String(q.id))),
    waves: data.waves,
    questionMap: data.question_map,
    crosstabs: data.crosstabs,
    linkedIds: [...new Set(data.waves.items.filter((it) => it.survey_id).map((it) => it.survey_id))],
    warnings,
  };
}

// ── Langkah 2: gelombang ────────────────────────────────────────────────────

/** Kode gelombang: isian > saran (suggestWaveCodes) > cadangan; tabrakan saran diberi akhiran. */
function resolveCodes(base, fwBy, linkedById) {
  const { surveyId, waves } = base;
  const curFw = fwBy.get(surveyId);
  const pool = [{ key: surveyId, start_date: curFw ? curFw.start_date : null }];
  for (const it of waves.items) {
    if (it.survey_id && linkedById.has(it.survey_id) && fwBy.has(it.survey_id)) {
      pool.push({ key: it.survey_id, start_date: fwBy.get(it.survey_id).start_date });
    }
  }
  const suggested = suggestWaveCodes(pool);
  const used = new Set();
  const norm = (c) => String(c).toLowerCase().replace(/\s+/g, ' ').trim();
  if (waves.current_code) used.add(norm(waves.current_code));
  for (const it of waves.items) if (it.code) used.add(norm(it.code));
  const unique = (code) => {
    let out = code;
    for (let k = 2; used.has(norm(out)); k += 1) out = `${code} (${k})`;
    used.add(norm(out));
    return out;
  };
  const current = waves.current_code || unique(suggested.get(surveyId) || CURRENT_WAVE_FALLBACK);
  const byItem = new Map();
  waves.items.forEach((it, idx) => {
    byItem.set(it.id, it.code || unique((it.survey_id && suggested.get(it.survey_id)) || `Gelombang ${idx + 1}`));
  });
  return {
    current,
    currentSuggested: !waves.current_code,
    suggested,
    codeFor: (it) => (it && byItem.has(it.id) ? byItem.get(it.id) : (it && it.code) || null),
  };
}

/**
 * Periode lapangan, kode, gelombang grafik, peringatan gelombang (murni).
 * @param {object} base hasil prepareReportInputs
 * @param {{ linkedById: Map<string,object>, daysBySurvey: Map<string,Array> }} loaded
 */
function planWaves(base, { linkedById, daysBySurvey }) {
  const linked = linkedById instanceof Map ? new Map([...linkedById].map(([k, v]) => [String(k), plain(v)])) : new Map();
  const days = daysBySurvey instanceof Map ? daysBySurvey : new Map();
  const { survey, surveyId, waves, warnings, include } = base;
  const fwBy = new Map();
  fwBy.set(surveyId, summarizeFieldwork(days.get(surveyId) || [], {
    fallbackStart: survey.start_date || null, fallbackEnd: survey.end_date || null,
  }));
  for (const [id, s] of linked) {
    fwBy.set(id, summarizeFieldwork(days.get(id) || [], { fallbackStart: s.start_date || null, fallbackEnd: s.end_date || null }));
  }
  const codes = resolveCodes(base, fwBy, linked);
  const currentFw = fwBy.get(surveyId);

  // Peringatan lapangan survei ini.
  if (currentFw.source !== 'responses') {
    warnings.add(issue('fieldwork_none', 'warning', MESSAGES.fieldwork_none, { context: { source: currentFw.source } }));
  } else if (currentFw.outliers.length) {
    const n = currentFw.outliers.reduce((s, d) => s + d.n, 0);
    const dates = joinId(currentFw.outliers.map((d) => formatPeriod({ start: d.date }, 'method')));
    const range = formatPeriod({ start: currentFw.main_range.start_date, end: currentFw.main_range.end_date }, 'method');
    warnings.add(issue('fieldwork_outlier', 'warning', fillMessage(MESSAGES.fieldwork_outlier, { n, dates, range }), {
      context: { outliers: currentFw.outliers, main_range: currentFw.main_range },
    }));
  }

  // Gelombang yang dipakai grafik: in_charts, survei ada & bukan draf, punya respons;
  // urut order (lama → baru), dibatasi line_max terbaru (konsumen terlebar).
  const waveWarnings = include.has('trends') || include.has('history') || include.has('matching');
  const linkedItems = waves.items.filter((it) => it.survey_id).slice().sort((a, b) => a.order - b.order);
  const chartCandidates = [];
  for (const it of linkedItems) {
    const code = codes.codeFor(it);
    const ctx = { survey_id: it.survey_id, code };
    const s = linked.get(it.survey_id);
    if (!s) {
      if (waveWarnings) warnings.add(issue('wave_survey_missing', 'warning', fillMessage(MESSAGES.wave_survey_missing, { code }), { context: ctx }));
      continue;
    }
    if (s.status === 'draft') {
      if (waveWarnings) warnings.add(issue('wave_draft', 'warning', fillMessage(MESSAGES.wave_draft, { code }), { context: ctx }));
      continue;
    }
    if (!it.in_charts) continue;
    const fw = fwBy.get(it.survey_id);
    if (!fw || fw.n <= 0) {
      if (waveWarnings) warnings.add(issue('wave_no_data', 'info', fillMessage(MESSAGES.wave_no_data, { code }), { context: ctx }));
      continue;
    }
    chartCandidates.push(it);
  }
  const chartWaves = chartCandidates.slice(-waves.line_max);

  if (waveWarnings) {
    const dated = linkedItems.filter((it) => linked.has(it.survey_id) && fwBy.get(it.survey_id) && fwBy.get(it.survey_id).start_date);
    for (let i = 1; i < dated.length; i += 1) {
      const a = dated[i - 1];
      const b = dated[i];
      if (fwBy.get(a.survey_id).start_date > fwBy.get(b.survey_id).start_date) {
        warnings.add(issue('wave_order', 'warning', fillMessage(MESSAGES.wave_order, { a: codes.codeFor(a), b: codes.codeFor(b) }), {
          context: { a: a.survey_id, b: b.survey_id },
        }));
      }
    }
    if (currentFw.start_date) {
      for (const it of dated) {
        if (fwBy.get(it.survey_id).start_date > currentFw.start_date) {
          warnings.add(issue('wave_newer_than_current', 'warning', fillMessage(MESSAGES.wave_newer_than_current, { code: codes.codeFor(it) }), {
            context: { survey_id: it.survey_id },
          }));
        }
      }
    }
  }

  const needsQuestions = (include.has('trends') || include.has('matching')) && base.aggregatable.length > 0;
  return {
    ...base,
    linkedById: linked,
    fwBy,
    currentFieldwork: currentFw,
    codes,
    chartWaves,
    prevQuestionSurveyIds: needsQuestions ? chartWaves.map((it) => it.survey_id) : [],
  };
}

// ── Langkah 3: rencana pemindaian ───────────────────────────────────────────

function pickProvinceQuestion(ctx) {
  for (const bd of ctx.crosstabs.breakdowns) {
    if (!bd.source || bd.source.kind !== 'province_region') continue;
    const q = ctx.questionsById.get(String(bd.source.question_id));
    if (q && BREAKDOWN_TYPES.province_region.includes(q.type)) return q;
  }
  return ctx.questions.filter((q) => q.type === 'indonesia_region').sort(byOrderIndex)[0] || null;
}

function waveModeOf(ctx, it) {
  if (it.mode_override) return it.mode_override;
  const s = ctx.linkedById.get(it.survey_id);
  return resolveMode(s && isObj(s.report_config) ? s.report_config : {});
}

/**
 * Pencocokan + akumulator (murni). Pemanggil memberi makan respons lewat
 * addCurrent / addPrevious lalu memanggil finish().
 * @param {object} ctx hasil planWaves
 * @param {{ prevQuestionsBySurvey?: Map<string, object[]> }} [loaded]
 */
function createReportPlan(ctx, { prevQuestionsBySurvey } = {}) {
  const { include, warnings, surveyId, codes } = ctx;
  const wantTrends = include.has('trends');
  const wantMatching = include.has('matching');
  const wantCrosstabs = include.has('crosstabs');
  const prevBy = prevQuestionsBySurvey instanceof Map ? prevQuestionsBySurvey : new Map();

  // Pencocokan per gelombang grafik (override manual dulu, lalu otomatis).
  const matchWaves = [];
  if ((wantTrends || wantMatching) && ctx.aggregatable.length) {
    for (const it of ctx.chartWaves) {
      const prevQs = (prevBy.get(it.survey_id) || []).map(plain).filter((q) => q && AGGREGATABLE_TYPES.has(q.type));
      const overrides = questionMapFor(ctx.questionMap, it.survey_id);
      const cells = matchSurveyQuestions(ctx.aggregatable, prevQs, overrides);
      const code = codes.codeFor(it);
      let review = 0;
      for (const [qid, cell] of Object.entries(cells)) {
        if (cell.status === 'review') review += 1;
        if (cell.status === 'invalid') {
          const q = ctx.questionsById.get(qid);
          warnings.add(issue('match_invalid', 'warning', fillMessage(MESSAGES.match_invalid, {
            q: shortText(q && q.text), code, reason: MATCH_INVALID_REASONS[cell.reason] || cell.reason || '-',
          }), { context: { question_id: qid, survey_id: it.survey_id, reason: cell.reason || null } }));
        }
      }
      if (review > 0) {
        warnings.add(issue('match_review', 'warning', fillMessage(MESSAGES.match_review, { k: review, code }), {
          context: { survey_id: it.survey_id, k: review },
        }));
      }
      matchWaves.push({ item: it, code, prevQs, prevById: new Map(prevQs.map((q) => [String(q.id), q])), overrides, cells });
    }
  }

  // Akumulator survei ini.
  const accs = new Map(ctx.trendQuestions.map((q) => [String(q.id), createQuestionAccumulator(q, { regionKey: 'normalized' })]));
  const provinceQ = pickProvinceQuestion(ctx);
  const provinceCounter = provinceQ ? createProvinceCounter(provinceQ) : null;
  const provinceQid = provinceQ ? String(provinceQ.id) : null;

  let xt = null;
  const xtQids = new Set();
  if (wantCrosstabs && ctx.crosstabs.breakdowns.length) {
    const compiledBds = [];
    for (const bd of ctx.crosstabs.breakdowns) {
      const c = compileBreakdown(bd, ctx.questionsById);
      if (c.ok) {
        compiledBds.push(c);
        xtQids.add(String(c.questionId));
      } else warnings.add(c.warning);
    }
    const okIds = compiledBds.map((b) => b.id);
    const compiledTargets = [];
    for (const t of ctx.crosstabs.targets) {
      const c = compileTarget(t, ctx.questionsById);
      if (!c.ok) {
        warnings.add(c.warning);
        continue;
      }
      const ids = Array.isArray(t.breakdown_ids) ? t.breakdown_ids.filter((id) => okIds.includes(id)) : okIds.slice();
      compiledTargets.push({ ...c, breakdownIds: ids });
      xtQids.add(String(c.questionId));
    }
    xt = createCrosstabAccumulator(compiledTargets, compiledBds, {
      lowN: ctx.crosstabs.low_n_threshold,
      minNDisplay: ctx.crosstabs.min_n_display,
      markLowN: ctx.crosstabs.mark_low_n,
    });
  }

  const currentQuestionIds = [...new Set([...accs.keys(), ...xtQids, ...(provinceQid ? [provinceQid] : [])])];
  let scanned = 0;

  function addCurrent(r) {
    const answers = r && r.answers instanceof Map ? r.answers : new Map();
    scanned += 1;
    for (const [qid, acc] of accs) {
      const a = answers.get(qid);
      if (a) acc.add(a);
    }
    if (xt) xt.addResponse(answers, { start_time: r ? r.start_time : null });
    if (provinceCounter) {
      const a = answers.get(provinceQid);
      if (a) provinceCounter.add(a);
    }
  }

  // Rencana gelombang lalu: hanya pertanyaan yang DIPAKAI (auto|manual) yang dipindai.
  // Seri lama tetap dihitung walau questions[q].trend === false — WP4 yang memotong
  // seri tampil (shownSeries), dan editor butuh jumlah gelombang yang cocok.
  const prevPlans = new Map();
  if (wantTrends) {
    for (const w of matchWaves) {
      const plans = [];
      for (const q of ctx.trendQuestions) {
        const cell = w.cells[q.id];
        if (!cell || !cell.applied || !cell.question_id) continue;
        const prevQ = w.prevById.get(String(cell.question_id));
        if (!prevQ) continue;
        const om = buildOptionMapping(q, prevQ, w.overrides[q.id]);
        for (const ow of om.warnings) {
          if (ow.code !== 'dkrf_split') continue;
          warnings.add(issue('dkrf_split', 'info', fillMessage(MESSAGES.dkrf_split, { code: w.code }), {
            context: { question_id: q.id, survey_id: w.item.survey_id, keys: ow.keys },
          }));
        }
        plans.push({ qid: String(q.id), prevQid: String(prevQ.id), acc: createMappedAccumulator(prevQ, om.mapping), om, cell });
      }
      if (!plans.length) continue;
      const byPrev = new Map();
      for (const pl of plans) {
        if (!byPrev.has(pl.prevQid)) byPrev.set(pl.prevQid, []);
        byPrev.get(pl.prevQid).push(pl);
      }
      prevPlans.set(w.item.survey_id, { wave: w, plans, byPrev });
    }
  }
  const previousScans = [...prevPlans.entries()].map(([sid, p]) => ({ surveyId: sid, questionIds: [...p.byPrev.keys()] }));

  function addPrevious(sid, r) {
    const p = prevPlans.get(String(sid));
    if (!p) return;
    const answers = r && r.answers instanceof Map ? r.answers : new Map();
    for (const [pq, list] of p.byPrev) {
      const a = answers.get(pq);
      if (!a) continue;
      for (const pl of list) pl.acc.add(a);
    }
  }

  function finish() {
    const fw = ctx.currentFieldwork;
    const currentWave = { code: codes.current, survey_id: surveyId, mode: ctx.mode };

    // Tren: satu MultiWave per pertanyaan teragregasi (urutan kuesioner).
    const trends = [];
    for (const q of ctx.trendQuestions) {
      const previous = [];
      for (const [sid, p] of prevPlans) {
        const pl = p.plans.find((x) => x.qid === String(q.id));
        if (!pl) continue;
        const agg = pl.acc.result();
        const hasData = agg.rows instanceof Map
          ? [...agg.rows.values()].some((row) => row.total > 0)
          : agg.total > 0;
        if (!hasData) continue;
        previous.push({
          code: p.wave.code,
          survey_id: sid,
          mode: waveModeOf(ctx, p.wave.item),
          match: { question_id: pl.cell.question_id, status: pl.cell.status, score: pl.cell.score },
          agg,
          mappedKeys: pl.om.mappedKeys,
          prevLabel: pl.om.prevLabel,
        });
      }
      const mw = buildMultiWave({
        question: q,
        current: accs.get(String(q.id)).raw(),
        previous,
        currentWave,
        prefs: { sort: sortPref(ctx.cfg, q.id) },
      });
      warnings.addAll(mw.warnings);
      if (Array.isArray(mw.rows)) for (const row of mw.rows) warnings.addAll(row.warnings);
      trends.push(mw);
    }

    let crosstabs = [];
    let breakdownCounts = [];
    if (xt) {
      crosstabs = xt.finalize();
      breakdownCounts = xt.breakdownCounts();
      warnings.addAll(xt.warnings());
    }

    let province = null;
    if (provinceCounter) {
      const pc = provinceCounter.result();
      province = { question_id: provinceQid, count: pc.count, provinces: pc.provinces, unknown: pc.unknown };
      if (pc.unknown.length) {
        const names = pc.unknown.map((u) => u.raw);
        warnings.add(issue('province_unknown', 'info', fillMessage(MESSAGES.province_unknown, { k: names.length, names: names.join(', ') }), {
          context: { k: names.length, names },
        }));
      }
    }

    const waveHistory = include.has('history')
      ? buildWaveHistory({
        current: {
          survey_id: surveyId,
          code: codes.current,
          mode: ctx.mode,
          title: ctx.survey.title != null ? String(ctx.survey.title) : null,
          fieldwork: fw,
          n_valid: scanned,
        },
        items: ctx.waves.items,
        linkedById: ctx.linkedById,
        fieldworkBySurvey: ctx.fwBy,
        historyMax: ctx.waves.history_max,
        codeFor: codes.codeFor,
      })
      : [];

    const matching = wantMatching
      ? buildMatchReport({
        curQs: ctx.aggregatable,
        waves: matchWaves.map((w) => ({
          survey_id: w.item.survey_id,
          code: w.code,
          title: (ctx.linkedById.get(w.item.survey_id) || {}).title || null,
          questions: w.prevQs,
        })),
        questionMap: ctx.questionMap,
      })
      : null;

    return {
      version: REPORT_DATA_VERSION,
      generated_at: new Date().toISOString(),
      survey: {
        id: surveyId,
        title: ctx.survey.title != null ? String(ctx.survey.title) : '',
        type: ctx.survey.type != null ? ctx.survey.type : null,
        mode: ctx.mode,
      },
      current_wave: { code: codes.current, code_suggested: codes.currentSuggested },
      waves_config: {
        chart_max: ctx.waves.chart_max,
        line_max: ctx.waves.line_max,
        history_max: ctx.waves.history_max,
      },
      n_valid: scanned,
      fieldwork: fw,
      province,
      trends,
      crosstabs,
      breakdown_counts: breakdownCounts,
      wave_history: waveHistory,
      matching,
      warnings: warnings.list(),
    };
  }

  return {
    currentQuestionIds,
    previousScans,
    addCurrent,
    addPrevious,
    finish,
  };
}

// ── Pengemudi DB ────────────────────────────────────────────────────────────

function models() {
  return require('../../../models');
}

async function loadSurvey(surveyId) {
  const s = await models().Survey.findByPk(surveyId, { attributes: SURVEY_ATTRS.slice() });
  if (!s) throw notFound();
  return plain(s);
}

function groupBySurvey(questions) {
  const out = new Map();
  for (const q of questions || []) {
    const p = plain(q);
    const sid = String(p.survey_id);
    if (!out.has(sid)) out.set(sid, []);
    out.get(sid).push(p);
  }
  return out;
}

/**
 * Semua angka untuk deck laporan v2 (PLAN §3.3).
 * @param {string} surveyId
 * @param {{ config?: object, include?: Array<'trends'|'crosstabs'|'history'|'matching'>,
 *           questionIds?: string[]|null, survey?: object }} [opts]
 *   config      report_config v2 ternormalisasi (WP2); tanpa → report_config tersimpan
 *   include     bawaan ['trends','crosstabs','history']; pemindaian survei ini selalu jalan
 *   questionIds hanya membatasi trends[] (body.question_ids ekspor lama)
 *   survey      baris survei yang sudah dimuat pemanggil (atribut SURVEY_ATTRS) — hemat satu kueri
 * @returns {Promise<object>} ReportData
 * @throws {Error & {status: 404}} survei tidak ada
 */
async function buildReportData(surveyId, opts = {}) {
  const o = isObj(opts) ? opts : {};
  const survey = o.survey ? plain(o.survey) : await loadSurvey(surveyId);
  const questions = await loadQuestions([surveyId]);
  const base = prepareReportInputs({
    surveyId, survey, config: o.config, questions, include: o.include, questionIds: o.questionIds,
  });
  const linkedById = base.linkedIds.length ? await loadSurveysForWaves(base.linkedIds) : new Map();
  const daysBySurvey = await loadFieldworkDays([base.surveyId, ...base.linkedIds.filter((id) => linkedById.has(id))]);
  const ctx = planWaves(base, { linkedById, daysBySurvey });
  const prevQuestionsBySurvey = ctx.prevQuestionSurveyIds.length
    ? groupBySurvey(await loadQuestions(ctx.prevQuestionSurveyIds))
    : new Map();
  const plan = createReportPlan(ctx, { prevQuestionsBySurvey });
  await scanSurveyResponses(base.surveyId, plan.currentQuestionIds, (r) => plan.addCurrent(r));
  for (const scan of plan.previousScans) {
    // Berurutan: membatasi koneksi DB & memori (satu lintasan per gelombang).
    await scanSurveyResponses(scan.surveyId, scan.questionIds, (r) => plan.addPrevious(scan.surveyId, r));
  }
  return plan.finish();
}

/**
 * Laporan pencocokan untuk tab Gelombang (PLAN §4 #6, data §4.5). Tidak memindai
 * jawaban. Gelombang = item tertaut in_charts yang surveinya ada & bukan draf,
 * urut order (lama → baru) — tanpa syarat punya respons, agar pencocokan bisa
 * disiapkan sebelum data masuk.
 * @param {string} surveyId
 * @param {{ config?: object, survey?: object }} [opts] config = draf/tersimpan (bagian data dinormalisasi toleran)
 * @returns {Promise<object>} MatchReport
 */
async function loadMatchReport(surveyId, opts = {}) {
  const o = isObj(opts) ? opts : {};
  const survey = o.survey ? plain(o.survey) : await loadSurvey(surveyId);
  const questions = await loadQuestions([surveyId]);
  const base = prepareReportInputs({ surveyId, survey, config: o.config, questions, include: ['matching'] });
  const linkedById = base.linkedIds.length ? await loadSurveysForWaves(base.linkedIds) : new Map();
  const existing = base.linkedIds.filter((id) => linkedById.has(id));
  const daysBySurvey = await loadFieldworkDays([base.surveyId, ...existing]);
  const ctx = planWaves(base, { linkedById, daysBySurvey });
  const waves = base.waves.items
    .filter((it) => it.survey_id && it.in_charts && ctx.linkedById.has(it.survey_id)
      && ctx.linkedById.get(it.survey_id).status !== 'draft')
    .sort((a, b) => a.order - b.order);
  const prevBy = waves.length && base.aggregatable.length
    ? groupBySurvey(await loadQuestions(waves.map((it) => it.survey_id)))
    : new Map();
  return buildMatchReport({
    curQs: sortQuestions(base.aggregatable),
    waves: waves.map((it) => ({
      survey_id: it.survey_id,
      code: ctx.codes.codeFor(it),
      title: ctx.linkedById.get(it.survey_id).title || null,
      questions: (prevBy.get(it.survey_id) || []).filter((q) => AGGREGATABLE_TYPES.has(q.type)),
    })),
    questionMap: base.questionMap,
  });
}

module.exports = {
  buildReportData,
  loadMatchReport,
  prepareReportInputs,
  planWaves,
  resolveCodes,
  createReportPlan,
  createWarningBag,
  DEFAULT_INCLUDE,
  INCLUDE_KEYS,
  SURVEY_ATTRS,
  MESSAGES,
};
