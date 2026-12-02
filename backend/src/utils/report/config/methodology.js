/**
 * report/config/methodology.js — resolusi isian (otomatis vs manual) untuk
 * sampul & metodologi, lalu resolver tingkat atas `resolveReportConfig` yang
 * menghasilkan ResolvedConfig (PLAN §3.4). Blok slide metodologi TIDAK dibuat
 * di sini (lihat methodologyBlocks.js, dipanggil WP4).
 *
 * Murni: tanpa DB. Semua nilai otomatis berasal dari `stats` (ReportStats),
 * `survey`, daftar pertanyaan, dan config.
 */
'use strict';

const {
  fmtCount, fmtMoe, formatPeriod, toJakartaYmd, daysBetween, splitTitleLines, toUpperId, waveCodeFor,
} = require('../format');
const {
  resolveMode, issue, fillMessage, MESSAGES,
} = require('../contracts');
const {
  COVER_FIELD_SPECS, METHOD_FIELD_SPECS, autoKindFor, groupPath, isAggregatableType,
} = require('./fieldSpecs');
const {
  DEFAULT_TEXTS, Z_TEXT, computeMoe, autoModeLabel, populationDefault, populationKey, samplingDefault,
  samplingSourceDetail, qualityControlDefault, coverageText, CONFIG_MESSAGES, fmtTargetPct,
} = require('./defaultTexts');
const {
  resolveOutline, resolveQuestionSettings, resolveSlides, estimateSlideCount, hasCrosstabConfig,
} = require('./reportConfig');

function msg(code, params) {
  return fillMessage(CONFIG_MESSAGES[code] || code, params);
}

function warnIssue(code, level, path, params) {
  return issue(code, level, msg(code, params), { path });
}

const isNonEmpty = (d) => (Array.isArray(d) ? d.length > 0 : typeof d === 'string' ? d.length > 0 : d !== null && d !== undefined);

/** Format tampilan nilai sesuai jenis isian. */
function displayFor(spec, value, { manual = false } = {}) {
  if (value === null || value === undefined) return null;
  switch (spec.kind) {
    case 'int': return typeof value === 'number' ? fmtCount(value) : null;
    case 'pct': {
      const s = typeof value === 'number' ? fmtMoe(value, { manual }) : '';
      return s || null;
    }
    case 'select': return typeof value === 'number' ? `${value}%` : null;
    case 'daterange': return value && value.start ? formatPeriod(value, 'method') : null;
    case 'list':
    case 'lines': return Array.isArray(value) && value.length ? value.slice() : null;
    case 'toggle': return null;
    default: return typeof value === 'string' ? value : String(value);
  }
}

/**
 * ResolvedField (methodology §3.6).
 * @param {object} spec   FIELD_SPECS entry
 * @param {{value?, hidden?}|undefined} entry  entri config
 * @param {{value, source}} auto   nilai otomatis + keterangan sumber
 * @param {string} mode   'online' | 'tatap_muka'
 * @param {Issue[]} [warnings]
 */
function resolveFieldEntry(spec, entry, auto, mode, warnings = []) {
  const applicable = spec.modes.includes(mode);
  const isAuto = !entry || entry.value === undefined;
  const autoValue = auto && auto.value !== undefined ? auto.value : null;
  const value = isAuto ? autoValue : entry.value;
  const display = displayFor(spec, value, { manual: !isAuto });
  const hidden = !!(entry && entry.hidden === true);
  const visible = spec.kind === 'toggle'
    ? applicable && !hidden && value === true
    : applicable && !hidden && isNonEmpty(display);
  return {
    key: spec.key,
    group: spec.group,
    applicable,
    value: value === undefined ? null : value,
    display,
    is_auto: isAuto,
    auto_kind: autoKindFor(spec, mode),
    auto_value: autoValue,
    auto_display: displayFor(spec, autoValue, { manual: false }),
    source: auto && auto.source !== undefined ? auto.source : null,
    hidden,
    visible,
    warnings: applicable ? warnings : [],
  };
}

const entryOf = (cfg, group, key) => {
  const g = cfg && cfg[groupPath(group)];
  return g && g[key] ? g[key] : undefined;
};

/** Pertanyaan demografi yang layak tabel profil: pilihan tunggal / skala dengan ≤ 8 kategori. */
function profileCategoryCount(q) {
  if (!q) return null;
  if (q.type === 'single_choice') return Array.isArray(q.options) ? q.options.length + (q.allow_other ? 1 : 0) : null;
  if (q.type === 'rating_scale') {
    const o = q.options || {};
    const min = Number.isFinite(Number(o.min)) ? Number(o.min) : 1;
    const max = Number.isFinite(Number(o.max)) ? Number(o.max) : 5;
    return max >= min ? max - min + 1 : null;
  }
  return null;
}

function eligibleProfileIds(profileIds, questions) {
  const byId = new Map((questions || []).map((q) => [q.id, q]));
  return profileIds.filter((id) => {
    const k = profileCategoryCount(byId.get(id));
    return k !== null && k >= 1 && k <= 8;
  });
}

/** Jumlah baris tabel riwayat gelombang (survei ini + item in_history), dibatasi history_max. */
function waveHistoryRowCount(config) {
  const w = config && config.waves;
  const items = w && Array.isArray(w.items) ? w.items.filter((it) => it && it.in_history !== false) : [];
  const max = w && Number.isInteger(w.history_max) ? w.history_max : 12;
  return Math.min(1 + items.length, max);
}

/**
 * Periode otomatis: hari pertama–terakhir wawancara (WIB), atau jadwal survei bila
 * belum ada respons.
 */
function autoPeriod(stats) {
  const fw = stats && stats.fieldwork;
  if (fw && fw.n > 0 && fw.start_date) {
    return { value: { start: fw.start_date, end: fw.end_date || fw.start_date }, source: 'Tanggal wawancara pertama–terakhir' };
  }
  const sch = stats && stats.schedule;
  if (sch && (sch.start || sch.end)) {
    const start = sch.start || sch.end;
    const end = sch.end || sch.start;
    return { value: { start, end: end >= start ? end : start }, source: 'Jadwal survei (belum ada respons)' };
  }
  if (fw && fw.start_date) {
    return { value: { start: fw.start_date, end: fw.end_date || fw.start_date }, source: 'Tanggal survei' };
  }
  return { value: null, source: null };
}

function periodWarnings({ period, isAuto, stats, now }) {
  const out = [];
  const path = 'methodology_fields.fieldwork_period';
  if (!period) {
    out.push(warnIssue('W_PERIOD_MISSING', 'warning', path));
    return out;
  }
  const fw = stats && stats.fieldwork;
  const sch = stats && stats.schedule;
  const hasData = fw && fw.n > 0 && fw.start_date;
  if (isAuto && hasData && sch) {
    if (sch.start && daysBetween(sch.start, fw.start_date) < -1) {
      out.push(issue('W_DATA_OUTSIDE_SCHEDULE', 'warning', msg('W_DATA_BEFORE_SCHEDULE', {
        d1: formatPeriod({ start: fw.start_date }, 'method'), d2: formatPeriod({ start: sch.start }, 'method'),
      }), { path }));
    }
    if (sch.end && daysBetween(sch.end, fw.end_date || fw.start_date) > 1) {
      out.push(issue('W_DATA_OUTSIDE_SCHEDULE', 'warning', msg('W_DATA_AFTER_SCHEDULE', {
        d1: formatPeriod({ start: fw.end_date || fw.start_date }, 'method'), d2: formatPeriod({ start: sch.end }, 'method'),
      }), { path }));
    }
  }
  if (!isAuto && hasData) {
    const last = fw.end_date || fw.start_date;
    if (fw.start_date < period.start || last > period.end) {
      out.push(warnIssue('W_PERIOD_DATA_OUTSIDE', 'warning', path, {
        first: formatPeriod({ start: fw.start_date }, 'method'), last: formatPeriod({ start: last }, 'method'),
      }));
    }
  }
  if (daysBetween(period.start, period.end) > 45) out.push(warnIssue('W_PERIOD_LONG', 'warning', path));
  const today = toJakartaYmd(now);
  if (today && period.end > today) out.push(warnIssue('W_PERIOD_FUTURE', 'warning', path));
  return out;
}

/**
 * Resolusi isian metodologi (urutan dependensi: n → kepercayaan → MoE → periode →
 * provinsi → cakupan → ringkasan).
 * @returns {{title: string, fields: Object<string, ResolvedField>, period: object|null, warnings: Issue[]}}
 */
function resolveMethodology({ config, survey, stats, mode, questions, outline, now = new Date() }) {
  const cfg = config || {};
  const st = stats || {};
  const sv = survey || {};
  const design = st.design || {};
  const fields = {};
  const fieldWarnings = {};
  const resolved = {};
  const add = (key, auto, warnings) => {
    const spec = METHOD_FIELD_SPECS.find((s) => s.key === key);
    const f = resolveFieldEntry(spec, entryOf(cfg, 'methodology', key), auto, mode, warnings || []);
    resolved[key] = f;
    fieldWarnings[key] = f.warnings;
    return f;
  };

  // Judul
  add('title', { value: DEFAULT_TEXTS.methodology_title, source: 'Teks baku' });

  // Jumlah sampel
  const nAuto = Number.isInteger(st.n_valid) ? st.n_valid : null;
  const nEntry = entryOf(cfg, 'methodology', 'sample_size');
  const nManual = nEntry && nEntry.value !== undefined ? nEntry.value : undefined;
  const nWarn = [];
  const nPath = 'methodology_fields.sample_size';
  if (nAuto === 0) nWarn.push(warnIssue('W_NO_RESPONSES', 'warning', nPath));
  if (nManual !== undefined && nAuto !== null && nManual !== nAuto) {
    nWarn.push(warnIssue('W_SAMPLE_DIFF', 'warning', nPath, { n: fmtCount(nAuto) }));
  }
  if (st.target && st.target.total > 0 && nAuto !== null) {
    nWarn.push(warnIssue('I_TARGET', 'info', nPath, {
      n: fmtCount(nAuto), t: fmtCount(st.target.total), pct: fmtTargetPct(nAuto, st.target.total),
    }));
  }
  const nSource = nAuto === null ? null
    : `${fmtCount(nAuto)} respons valid${st.excluded_count > 0 ? ` (tidak termasuk ${fmtCount(st.excluded_count)} yang dikecualikan)` : ''}`;
  const nResolved = nManual !== undefined ? nManual : nAuto;
  if (mode === 'tatap_muka' && Number.isInteger(nResolved) && nResolved > 0 && nResolved < 30) {
    nWarn.push(warnIssue('W_SAMPLE_SMALL', 'warning', nPath));
  }
  add('sample_size', { value: nAuto, source: nSource }, nWarn);

  // Tingkat kepercayaan & MoE
  const conf = add('confidence_level', { value: 95, source: 'Bawaan' }).value;
  const moeAuto = computeMoe(nResolved, conf);
  const moeEntry = entryOf(cfg, 'methodology', 'moe');
  const moeWarn = [];
  if (moeEntry && moeEntry.value !== undefined && moeAuto !== null && Math.abs(moeEntry.value - moeAuto) > 0.5) {
    moeWarn.push(warnIssue('W_MOE_FAR', 'warning', 'methodology_fields.moe', { auto: fmtMoe(moeAuto, { manual: false }) }));
  }
  add('moe', {
    value: moeAuto,
    source: moeAuto === null ? 'Belum bisa dihitung (belum ada sampel)'
      : `Rumus ${Z_TEXT[conf] || '1,96'} × √(0,25/n), n = ${fmtCount(nResolved)}; asumsi simple random sampling`,
  }, moeWarn);

  // Periode
  const pAuto = autoPeriod(st);
  const pEntry = entryOf(cfg, 'methodology', 'fieldwork_period');
  const pIsAuto = !pEntry || pEntry.value === undefined;
  const pValue = pIsAuto ? pAuto.value : pEntry.value;
  const period = pValue && pValue.start ? {
    start: pValue.start,
    end: pValue.end || pValue.start,
    text_method: formatPeriod(pValue, 'method'),
    text_cover: formatPeriod(pValue, 'cover'),
    text_footer: formatPeriod(pValue, 'footer'),
  } : null;
  add('fieldwork_period', pAuto, periodWarnings({ period, isAuto: pIsAuto, stats: st, now }));

  // Provinsi & cakupan
  const prov = st.province || null;
  const pcAuto = prov && Number.isInteger(prov.count) && prov.count > 0 ? prov.count : null;
  const pcEntry = entryOf(cfg, 'methodology', 'province_count');
  const pcWarn = [];
  if (pcEntry && pcEntry.value !== undefined && pcAuto !== null && pcEntry.value !== pcAuto) {
    pcWarn.push(warnIssue('W_PROVINCE_DIFF', 'warning', 'methodology_fields.province_count', { k: pcAuto }));
  }
  const pc = add('province_count', {
    value: pcAuto, source: pcAuto !== null ? 'Provinsi tercatat di pertanyaan wilayah' : 'Tidak ada pertanyaan wilayah',
  }, pcWarn);
  const provNames = prov && Array.isArray(prov.provinces) ? prov.provinces.map((p) => p.key) : [];
  const pcResolved = Number.isInteger(pc.value) ? pc.value : null;
  add('coverage', {
    value: coverageText(provNames, pcResolved),
    source: pcResolved !== null ? 'Dari pertanyaan wilayah' : 'Tidak ada pertanyaan wilayah',
  });

  // Ringkasan data (online)
  let summary = null;
  if (Number.isInteger(nResolved)) {
    summary = `Survei online (WA blast): ${fmtCount(nResolved)} responden`;
    if (pcResolved !== null) summary += ` di ${pcResolved} provinsi`;
    if (period) summary += `, pada ${period.text_method}`;
    summary += '.';
  }
  add('data_summary', { value: summary, source: 'Dari jumlah sampel, provinsi, dan periode' });

  add('design_notes', { value: DEFAULT_TEXTS.design_notes_online.slice(), source: 'Teks baku survei online' });
  add('population_sources', { value: null, source: null });
  add('population', {
    value: populationDefault(sv.type),
    source: sv.type ? `Teks baku (survei ${populationKey(sv.type)})` : 'Teks baku',
  });
  add('sampling_method', {
    value: samplingDefault(design), source: `Teks baku + pengaturan alat lapangan${samplingSourceDetail(design)}`,
  });
  add('interview_method', { value: DEFAULT_TEXTS.interview_method, source: 'Teks baku' });
  add('quality_control', mode === 'online'
    ? { value: null, source: null }
    : { value: qualityControlDefault(design), source: 'Teks baku + pengaturan alat lapangan' });

  const wnEntry = entryOf(cfg, 'methodology', 'weighting_note');
  add('weighting_note', { value: null, source: null }, wnEntry && wnEntry.value
    ? [warnIssue('I_WEIGHTING_NOTE', 'info', 'methodology_fields.weighting_note')] : []);
  add('extra_notes', { value: null, source: null });

  // Tabel di slide metodologi (toggle)
  const rows = waveHistoryRowCount(cfg);
  add('wave_history', { value: rows >= 2, source: `${rows} baris riwayat gelombang` });
  const eligible = eligibleProfileIds((outline && outline.profile) || [], questions);
  add('sample_profile', {
    value: eligible.length > 0,
    source: eligible.length ? `${eligible.length} pertanyaan profil` : 'Belum ada pertanyaan demografi yang sesuai',
  });
  const hasProv = !!(prov && prov.question_id);
  add('province_table', { value: hasProv, source: hasProv ? 'Pertanyaan wilayah tersedia' : 'Tidak ada pertanyaan wilayah' });

  // Urutan field = urutan registri.
  for (const spec of METHOD_FIELD_SPECS) fields[spec.key] = resolved[spec.key];

  const warnings = [];
  for (const spec of METHOD_FIELD_SPECS) warnings.push(...fields[spec.key].warnings);
  const otherMode = METHOD_FIELD_SPECS.filter((s) => !s.modes.includes(mode) && entryOf(cfg, 'methodology', s.key)).length;
  if (otherMode) warnings.push(warnIssue('I_OTHER_MODE_FIELDS', 'info', 'methodology_fields', { k: otherMode }));

  return { title: fields.title.display || DEFAULT_TEXTS.methodology_title, fields, period, warnings };
}

/**
 * Resolusi sampul + teks footer.
 * @returns {{fields, mode_label, title_lines, client, period_heading, period_text, footer_text, map, warnings}}
 */
function resolveCover({ config, survey, mode, period }) {
  const cfg = config || {};
  const sv = survey || {};
  const fields = {};
  const warnings = [];
  const spec = (k) => COVER_FIELD_SPECS.find((s) => s.key === k);

  fields.mode_label = resolveFieldEntry(spec('mode_label'), entryOf(cfg, 'cover', 'mode_label'),
    { value: autoModeLabel(mode, sv.type), source: 'Dari mode survei' }, mode);

  let autoTitle = splitTitleLines(sv.title || '');
  if (!autoTitle.length) autoTitle = [DEFAULT_TEXTS.fallback_title];
  const tlEntry = entryOf(cfg, 'cover', 'title_lines');
  const titleLines = (tlEntry && Array.isArray(tlEntry.value) && tlEntry.value.length ? tlEntry.value : autoTitle)
    .map((l) => toUpperId(l)).slice(0, 2);
  const tlWarn = titleLines.filter((l) => l.length > 28)
    .map((l) => warnIssue('W_TITLE_LONG', 'warning', 'cover.title_lines', { len: l.length }));
  fields.title_lines = resolveFieldEntry(spec('title_lines'), tlEntry, { value: autoTitle, source: 'Dari judul survei' }, mode, tlWarn);

  fields.client = resolveFieldEntry(spec('client'), entryOf(cfg, 'cover', 'client'), { value: null, source: null }, mode);

  const ptEntry = entryOf(cfg, 'cover', 'period_text');
  const ptManual = ptEntry && typeof ptEntry.value === 'string' && ptEntry.value ? ptEntry.value : null;
  const ptWarn = [];
  if (ptManual && period && period.end && !ptManual.includes(period.end.slice(0, 4))) {
    ptWarn.push(warnIssue('W_PERIOD_TEXT_YEAR', 'warning', 'cover.period_text', { y: period.end.slice(0, 4) }));
  }
  fields.period_text = resolveFieldEntry(spec('period_text'), ptEntry,
    { value: period ? period.text_cover : null, source: 'Dari periode di Metodologi' }, mode, ptWarn);

  for (const k of Object.keys(fields)) warnings.push(...fields[k].warnings);

  const periodText = ptManual ? toUpperId(ptManual) : (period ? period.text_cover : null);
  const footerText = ptManual
    ? `${DEFAULT_TEXTS.period_heading}: ${toUpperId(ptManual)}`
    : (period ? `${DEFAULT_TEXTS.period_heading}: ${period.text_footer}` : null);
  const m = cfg.cover && cfg.cover.map;
  return {
    fields,
    mode_label: fields.mode_label.visible ? fields.mode_label.display : null,
    title_lines: titleLines,
    client: fields.client.visible ? fields.client.display : null,
    period_heading: DEFAULT_TEXTS.period_heading,
    period_text: periodText,
    footer_text: footerText,
    map: m ? { mode: m.mode, codes: (m.codes || []).slice(), image: m.image ? { ...m.image } : null } : { mode: 'auto', codes: [], image: null },
    warnings,
  };
}

/**
 * Pertanyaan matriks yang dipilih sebagai demografi tidak punya panel profil
 * (dan tidak punya slide hasil) → peringatan, bukan hilang diam-diam. Pesan sama
 * persis dengan yang dibuat buildReportModel (dedupe di pipeline).
 */
function profileMatrixWarnings(outline, questions) {
  return outline.profile
    .filter((id) => questions[id] && questions[id].type === 'matrix')
    .map((id) => issue('W_PROFILE_MATRIX', 'warning', fillMessage(MESSAGES.W_PROFILE_MATRIX, { q: questions[id].question_text }), {
      path: 'demographics', context: { question_id: id },
    }));
}

function outlineWarnings(outline, questions, slides) {
  const out = [];
  const visible = (id) => questions[id] && !questions[id].hidden;
  for (const g of outline.groups) {
    if (g.implicit || g.hidden) continue;
    if (!g.question_ids.some(visible)) out.push(warnIssue('W_GROUP_EMPTY', 'info', 'section_groups', { title: g.title }));
  }
  const rest = outline.groups.find((g) => g.id === '_rest');
  if (rest) out.push(warnIssue('I_UNGROUPED', 'info', 'section_groups', { k: rest.question_ids.length }));
  const resultIds = outline.groups.flatMap((g) => (g.hidden ? [] : g.question_ids));
  const anyResult = Object.values(questions).some((q) => q.role === 'result');
  if (slides.enabled.results && anyResult && !resultIds.some(visible)) out.push(warnIssue('W_ALL_HIDDEN', 'warning', 'questions'));
  return out;
}

/**
 * ResolvedConfig (PLAN §3.4).
 * @param {{config, survey, stats, questions, autoNarratives?, autoHashes?, autoHidden?,
 *          suggestedWaveCode?, now?}} args
 *   config: config v2 ternormalisasi; stats: ReportStats; questions: semua pertanyaan
 *   survei [{id, type, order_index, text, options}]; autoHidden: {qid: bool} (WP4).
 */
function resolveReportConfig({
  config, survey, stats, questions, autoNarratives = {}, autoHashes = {}, autoHidden = {}, suggestedWaveCode = null, now = new Date(),
}) {
  const cfg = config || {};
  const qs = Array.isArray(questions) ? questions : [];
  const mode = resolveMode(cfg);
  const modeIsAuto = cfg.mode === undefined || cfg.mode === null;
  const warnings = [];
  if (modeIsAuto) warnings.push(warnIssue('W_MODE_DEFAULT', 'info', 'mode'));

  const outline = resolveOutline(cfg, qs);
  const meth = resolveMethodology({ config: cfg, survey, stats, mode, questions: qs, outline, now });
  const cover = resolveCover({ config: cfg, survey, mode, period: meth.period });
  const rq = resolveQuestionSettings(cfg, qs, outline, { autoNarratives, autoHashes, autoHidden });
  const sl = resolveSlides(cfg, {
    hasDemographics: outline.profile.length > 0,
    hasCrosstab: hasCrosstabConfig(cfg),
  });
  const slides = { order: sl.order, enabled: sl.enabled };
  slides.estimated_count = estimateSlideCount({ slides, outline, questions: rq.questions, config: cfg });

  warnings.push(
    ...cover.warnings, ...meth.warnings, ...outlineWarnings(outline, rq.questions, slides),
    ...profileMatrixWarnings(outline, rq.questions), ...rq.warnings, ...sl.warnings,
  );

  const waveCode = (cfg.waves && typeof cfg.waves.current_code === 'string' && cfg.waves.current_code)
    || suggestedWaveCode || (meth.period ? waveCodeFor(meth.period.start) : null);

  const { footer_text: footerText, warnings: _w, ...coverOut } = cover;
  const conf = cfg.confidential || {};
  return {
    mode: { value: mode, is_auto: modeIsAuto },
    period: meth.period,
    wave_code: waveCode || null,
    cover: coverOut,
    footer_text: footerText,
    confidential: { enabled: conf.enabled !== false, text: conf.text || DEFAULT_TEXTS.confidential },
    methodology: { title: meth.title, fields: meth.fields },
    outline,
    questions: rq.questions,
    slides,
    warnings,
  };
}

/** Kategori (≤ 8) pertanyaan profil yang layak tabel — dipakai composer & tes. */
function isProfileEligible(q) {
  const k = profileCategoryCount(q);
  return isAggregatableType(q && q.type) && k !== null && k >= 1 && k <= 8;
}

module.exports = {
  displayFor,
  resolveFieldEntry,
  resolveMethodology,
  resolveCover,
  resolveReportConfig,
  waveHistoryRowCount,
  eligibleProfileIds,
  isProfileEligible,
  autoPeriod,
};
