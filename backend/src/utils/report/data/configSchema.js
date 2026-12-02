/**
 * report/data/configSchema.js — normalisasi bagian konfigurasi milik lapisan
 * data: `waves`, `question_map`, `crosstabs` (data §1.1, PLAN §3.1 & WP1 delta 5–7).
 * Murni. WP2 memanggil normalizeDataSection dari normaliser report_config.
 *
 * Mode:
 *   strict  → masalah isian menjadi `errors` (level 'error'; rute PUT → 422)
 *   tolerant→ masalah yang sama menjadi `warnings`; bagian yang salah dibuang/diganti bawaan
 * Rujukan ke pertanyaan survei ini yang sudah DIHAPUS selalu dipangkas dengan
 * peringatan (bukan 422) — hanya bila daftar pertanyaan diketahui (tidak kosong),
 * agar satu pertanyaan terhapus tidak memblokir semua penyimpanan.
 *
 * Bentuk keluaran = bentuk tersimpan:
 *   waves.items[].code boleh null (= saran otomatis, PLAN C30); baris manual wajib berkode.
 *   question_map: entri tanpa rincian opsi/baris disimpan ringkas sebagai string
 *     prevQid (atau null = "tanpa padanan"); selain itu {question_id, options, rows}.
 *   crosstabs.show_dividers hanya disimpan bila false.
 */
'use strict';

const { cleanText } = require('../format');
const { issue, fillMessage, isSafeKey, UUID_RE, BREAKDOWN_ID_RE, SURVEY_MODES } = require('../contracts');
const { normalizeProvince } = require('../../province');
const { PROVINCES_38 } = require('./regions');
const { BREAKDOWN_TYPES, TARGET_TYPES } = require('./crosstab');
const { matrixRows } = require('./categories');
const { AGGREGATABLE_TYPES } = require('../../aggregateResults');

const PROVINCE_SET = new Set(PROVINCES_38);

const LIMITS = Object.freeze({
  waveItems: 24,
  codeLength: 20,
  periodLength: 60,
  questionMapKeys: 500,
  breakdowns: 10,
  targets: 30,
  groups: 20,
  bands: 10,
  labelLength: 60,
  titleLength: 120,
  valueLength: 200,
});

const WAVE_RANGES = Object.freeze({
  chart_max: [1, 8, 7],
  line_max: [2, 24, 12],
  history_max: [1, 24, 12],
});

const DEFAULT_AGE_BANDS = Object.freeze([
  Object.freeze({ label: '17-25 tahun', min: 17, max: 25 }),
  Object.freeze({ label: '26-35 tahun', min: 26, max: 35 }),
  Object.freeze({ label: '36-45 tahun', min: 36, max: 45 }),
  Object.freeze({ label: '46-55 tahun', min: 46, max: 55 }),
  Object.freeze({ label: '56 tahun ke atas', min: 56, max: null }),
]);

const MESSAGES = Object.freeze({
  WAVE_CODE_TOO_LONG: 'Kode gelombang maksimal 20 karakter',
  WAVE_CODE_REQUIRED: 'Kode gelombang wajib diisi untuk baris manual',
  WAVE_CODE_DUPLICATE: "Kode gelombang '{code}' dipakai dua kali",
  WAVES_TOO_MANY: 'Maksimal 24 gelombang',
  WAVE_ITEM_INVALID: 'Baris gelombang tidak valid',
  WAVE_ID_INVALID: 'ID gelombang tidak valid',
  WAVE_SURVEY_INVALID: 'ID survei gelombang tidak valid',
  WAVE_SELF_LINK: 'Survei ini tidak bisa ditautkan ke dirinya sendiri',
  WAVE_DUPLICATE_SURVEY: 'Survei {id} ditautkan dua kali',
  WAVE_PERIOD_TOO_LONG: 'Periode maksimal 60 karakter',
  QUESTION_MAP_TOO_LARGE: 'Peta pertanyaan terlalu besar',
  QUESTION_MAP_ENTRY_INVALID: 'Pencocokan pertanyaan tidak valid',
  QUESTION_MAP_OPTION_DUPLICATE: "Opsi '{k}' gelombang {code} dipetakan ke dua opsi",
  BREAKDOWNS_TOO_MANY: 'Maksimal 10 kategori pembanding',
  BREAKDOWN_ID_INVALID: 'ID kategori tidak valid',
  BREAKDOWN_ID_DUPLICATE: 'ID kategori duplikat',
  BREAKDOWN_LABEL_REQUIRED: 'Nama kategori wajib diisi',
  LABEL_TOO_LONG: 'Nama maksimal 60 karakter',
  BREAKDOWN_SOURCE_KIND: 'Jenis sumber tidak dikenal',
  QUESTION_ROLE_INVALID: "Pertanyaan '{text}' tidak bisa dipakai sebagai {role}",
  QUESTION_REQUIRED: 'Pilih pertanyaan sumber',
  GROUPS_TOO_MANY: 'Maksimal 20 kelompok',
  GROUP_LABEL_REQUIRED: 'Nama kelompok wajib diisi',
  GROUP_VALUE_DUPLICATE: "Opsi '{v}' ada di dua kelompok",
  REGION_SCHEME_INVALID: 'Skema wilayah tidak dikenal',
  REGION_GROUPS_REQUIRED: 'Isi minimal satu wilayah kustom',
  REGION_PROVINCE_UNKNOWN: 'Provinsi tidak dikenal: {p}',
  REGION_PROVINCE_DUPLICATE: 'Provinsi {p} ada di dua wilayah',
  AGE_BANDS_TOO_MANY: 'Maksimal 10 kelompok usia',
  AGE_BAND_INVALID: 'Rentang usia tidak valid: {label}',
  AGE_BANDS_OVERLAP: 'Rentang usia tumpang tindih: {a} dan {b}',
  TARGETS_TOO_MANY: 'Maksimal 30 pertanyaan yang dirinci',
  TARGET_DUPLICATE: "Pertanyaan '{t}' dipilih dua kali",
  MATRIX_ROW_NOT_FOUND: 'Baris matriks tidak ditemukan',
  TARGET_TITLE_TOO_LONG: 'Judul maksimal 120 karakter',
  BREAKDOWN_UNKNOWN: 'Kategori pembanding "{id}" tidak ada; dilepas dari pertanyaan ini',
  config_question_missing: 'Pertanyaan yang dirujuk konfigurasi ({role}) sudah tidak ada; diabaikan.',
});

const ROLE_LABEL = Object.freeze({
  breakdown: 'kategori pembanding',
  target: 'pertanyaan yang dirinci',
  question_map: 'pencocokan gelombang',
});

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

function shortText(s, max = 60) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function makeState(strict) {
  const errors = [];
  const warnings = [];
  return {
    errors,
    warnings,
    /** Masalah isian: error (strict) atau peringatan (tolerant). */
    problem(code, path, params) {
      const message = fillMessage(MESSAGES[code] || code, params);
      if (strict) errors.push(issue(code, 'error', message, { path }));
      else warnings.push(issue(code, 'warning', message, { path }));
    },
    /** Pemangkasan yang selalu peringatan. */
    warn(code, path, params, context) {
      warnings.push(issue(code, 'warning', fillMessage(MESSAGES[code] || code, params), { path, context }));
    },
  };
}

function clampInt(v, min, max, dflt) {
  const n = typeof v === 'number' ? Math.trunc(v) : parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

/** Isian satu baris: dibersihkan (cleanText) dan spasi beruntun dirapatkan. */
function oneLine(v) {
  return typeof v === 'string' || typeof v === 'number' ? cleanText(String(v), { multiline: false }).replace(/\s+/g, ' ') : '';
}

function codeKey(code) {
  return String(code).toLowerCase().replace(/\s+/g, ' ').trim();
}

function questionCtx(ctx) {
  const list = ctx && Array.isArray(ctx.questions) ? ctx.questions : [];
  return { known: list.length > 0, byId: new Map(list.map((q) => [String(q.id), q])) };
}

// ── waves ───────────────────────────────────────────────────────────────────

function defaultWaves() {
  return { current_code: null, chart_max: 7, line_max: 12, history_max: 12, items: [] };
}

function normalizeWaves(v, ctx, st) {
  const out = defaultWaves();
  if (!isObj(v)) return out;

  if (v.current_code !== undefined && v.current_code !== null) {
    let code = oneLine(v.current_code);
    if (code.length > LIMITS.codeLength) {
      st.problem('WAVE_CODE_TOO_LONG', 'waves.current_code');
      code = code.slice(0, LIMITS.codeLength).trim();
    }
    out.current_code = code || null;
  }
  for (const [k, [min, max, dflt]] of Object.entries(WAVE_RANGES)) out[k] = clampInt(v[k], min, max, dflt);

  let raw = Array.isArray(v.items) ? v.items.map((it, i) => ({ it, i })) : [];
  if (raw.length > LIMITS.waveItems) {
    st.problem('WAVES_TOO_MANY', 'waves.items');
    // Pertahankan yang terbaru (order terbesar).
    raw = raw
      .map((x) => ({ ...x, o: isObj(x.it) && Number.isFinite(Number(x.it.order)) ? Number(x.it.order) : x.i }))
      .sort((a, b) => (a.o - b.o) || (a.i - b.i))
      .slice(-LIMITS.waveItems)
      .sort((a, b) => a.i - b.i);
  }

  const ids = new Set();
  const surveys = new Set();
  const items = [];
  let autoSeq = 0;
  const nextId = () => {
    let id;
    do { autoSeq += 1; id = `w_auto${autoSeq}`; } while (ids.has(id));
    return id;
  };
  for (const { it, i } of raw) {
    const path = `waves.items[${i}]`;
    if (!isObj(it)) { st.problem('WAVE_ITEM_INVALID', path); continue; }

    let surveyId = it.survey_id === undefined || it.survey_id === null || it.survey_id === '' ? null : it.survey_id;
    if (surveyId !== null) {
      if (typeof surveyId !== 'string' || !UUID_RE.test(surveyId)) { st.problem('WAVE_SURVEY_INVALID', `${path}.survey_id`); continue; }
      surveyId = surveyId.toLowerCase();
      if (ctx && ctx.surveyId && surveyId === String(ctx.surveyId).toLowerCase()) { st.problem('WAVE_SELF_LINK', `${path}.survey_id`); continue; }
      if (surveys.has(surveyId)) { st.problem('WAVE_DUPLICATE_SURVEY', `${path}.survey_id`, { id: surveyId }); continue; }
    }

    let code = it.code === undefined || it.code === null ? '' : oneLine(it.code);
    if (code.length > LIMITS.codeLength) {
      st.problem('WAVE_CODE_TOO_LONG', `${path}.code`);
      code = code.slice(0, LIMITS.codeLength).trim();
    }
    if (!code && surveyId === null) { st.problem('WAVE_CODE_REQUIRED', `${path}.code`); continue; }

    let id = typeof it.id === 'string' ? it.id : '';
    if (!id) id = nextId();
    else if (!BREAKDOWN_ID_RE.test(id) || ids.has(id)) {
      st.problem('WAVE_ID_INVALID', `${path}.id`);
      id = nextId();
    }

    let period = it.period_override === undefined || it.period_override === null ? '' : oneLine(it.period_override);
    if (period.length > LIMITS.periodLength) {
      st.problem('WAVE_PERIOD_TOO_LONG', `${path}.period_override`);
      period = period.slice(0, LIMITS.periodLength).trim();
    }

    ids.add(id);
    if (surveyId) surveys.add(surveyId);
    const order = Number(it.order);
    items.push({
      _i: i,
      _o: Number.isFinite(order) ? order : i,
      id,
      survey_id: surveyId,
      code: code || null,
      order: 0,
      in_charts: surveyId !== null && it.in_charts !== false,
      in_history: it.in_history !== false,
      period_override: period || null,
      mode_override: SURVEY_MODES.includes(it.mode_override) ? it.mode_override : null,
    });
  }

  // Kode unik (tanpa beda huruf/spasi), termasuk current_code; null = otomatis, tidak dicek.
  const codes = new Map();
  if (out.current_code) codes.set(codeKey(out.current_code), 'current');
  for (const item of items) {
    if (!item.code) continue;
    const k = codeKey(item.code);
    if (codes.has(k)) st.problem('WAVE_CODE_DUPLICATE', `waves.items[${item._i}].code`, { code: item.code });
    else codes.set(k, item.id);
  }

  items.sort((a, b) => (a._o - b._o) || (a._i - b._i));
  out.items = items.map(({ _i, _o, ...rest }, idx) => ({ ...rest, order: idx }));
  return out;
}

// ── question_map ────────────────────────────────────────────────────────────

function cleanKey(k) {
  const s = typeof k === 'string' || typeof k === 'number' ? String(k) : '';
  return s && s.length <= LIMITS.valueLength && !['__proto__', 'constructor', 'prototype'].includes(s) ? s : null;
}

function normalizeMapEntry(e, path, waveCode, st) {
  if (e === null) return { ok: true, value: null };
  if (typeof e === 'string') {
    if (!isSafeKey(e)) { st.problem('QUESTION_MAP_ENTRY_INVALID', path); return { ok: false }; }
    return { ok: true, value: e };
  }
  if (!isObj(e)) { st.problem('QUESTION_MAP_ENTRY_INVALID', path); return { ok: false }; }
  const qid = e.question_id === undefined || e.question_id === null ? null : e.question_id;
  if (qid !== null && (typeof qid !== 'string' || !isSafeKey(qid))) { st.problem('QUESTION_MAP_ENTRY_INVALID', `${path}.question_id`); return { ok: false }; }
  if (qid === null) return { ok: true, value: null };

  const options = {};
  const seenPrev = new Set();
  if (isObj(e.options)) {
    for (const [ck, list] of Object.entries(e.options)) {
      const cur = cleanKey(ck);
      if (cur === null) continue;
      const prevKeys = [];
      for (const raw of Array.isArray(list) ? list : []) {
        const pk = cleanKey(raw);
        if (pk === null || prevKeys.includes(pk)) continue;
        if (seenPrev.has(pk)) {
          st.problem('QUESTION_MAP_OPTION_DUPLICATE', `${path}.options.${cur}`, { k: pk, code: waveCode });
          continue;
        }
        seenPrev.add(pk);
        prevKeys.push(pk);
      }
      options[cur] = prevKeys;
    }
  }
  const rows = {};
  if (isObj(e.rows)) {
    for (const [cr, pr] of Object.entries(e.rows)) {
      const cur = cleanKey(cr);
      if (cur === null) continue;
      const prev = pr === null ? null : cleanKey(pr);
      if (pr !== null && prev === null) continue;
      rows[cur] = prev;
    }
  }
  if (!Object.keys(options).length && !Object.keys(rows).length) return { ok: true, value: qid };
  return { ok: true, value: { question_id: qid, options, rows } };
}

function normalizeQuestionMap(v, ctx, st) {
  const out = {};
  if (!isObj(v)) return out;
  const qs = questionCtx(ctx);
  const waves = ctx && isObj(ctx.waves) && Array.isArray(ctx.waves.items) ? ctx.waves.items : null;
  const linked = waves ? new Map(waves.filter((w) => w && w.survey_id).map((w) => [String(w.survey_id).toLowerCase(), w])) : null;
  let count = 0;
  let tooLarge = false;
  for (const [cur, bySurvey] of Object.entries(v)) {
    const path = `question_map.${cur}`;
    if (!isSafeKey(cur) || !isObj(bySurvey)) continue;
    if (qs.known) {
      const q = qs.byId.get(cur);
      if (!q || !AGGREGATABLE_TYPES.has(q.type)) {
        st.warn('config_question_missing', path, { role: ROLE_LABEL.question_map }, { question_id: cur, role: 'question_map' });
        continue;
      }
    }
    const entry = {};
    for (const [sidRaw, e] of Object.entries(bySurvey)) {
      if (typeof sidRaw !== 'string' || !UUID_RE.test(sidRaw)) continue;
      const sid = sidRaw.toLowerCase();
      if (linked && !linked.has(sid)) continue; // survei tidak lagi ditautkan → dipangkas
      const waveCode = linked && linked.get(sid).code ? linked.get(sid).code : sid.slice(0, 8);
      const r = normalizeMapEntry(e, `${path}.${sid}`, waveCode, st);
      if (r.ok) entry[sid] = r.value;
    }
    if (!Object.keys(entry).length) continue;
    if (count >= LIMITS.questionMapKeys) { tooLarge = true; continue; }
    out[cur] = entry;
    count += 1;
  }
  if (tooLarge) st.problem('QUESTION_MAP_TOO_LARGE', 'question_map');
  return out;
}

// ── crosstabs ───────────────────────────────────────────────────────────────

function defaultCrosstabs() {
  return { low_n_threshold: 30, min_n_display: 0, mark_low_n: true, breakdowns: [], targets: [] };
}

function cleanLabel(raw, path, st, { required = true, requiredCode = 'GROUP_LABEL_REQUIRED', max = LIMITS.labelLength, tooLongCode = 'LABEL_TOO_LONG' } = {}) {
  let s = oneLine(raw);
  if (!s) {
    if (required) st.problem(requiredCode, path);
    return null;
  }
  if (s.length > max) {
    st.problem(tooLongCode, path);
    s = s.slice(0, max).trim();
  }
  return s;
}

function normalizeValueGroups(groups, path, st) {
  if (!Array.isArray(groups) || groups.length === 0) return null;
  let list = groups;
  if (list.length > LIMITS.groups) {
    st.problem('GROUPS_TOO_MANY', path);
    list = list.slice(0, LIMITS.groups);
  }
  const seen = new Set();
  const out = [];
  list.forEach((g, i) => {
    const gp = `${path}[${i}]`;
    if (!isObj(g)) return;
    const label = cleanLabel(g.label, `${gp}.label`, st);
    if (!label) return;
    const values = [];
    for (const raw of Array.isArray(g.values) ? g.values : []) {
      const val = cleanKey(raw);
      if (val === null || values.includes(val)) continue;
      if (seen.has(val)) {
        st.problem('GROUP_VALUE_DUPLICATE', `${gp}.values`, { v: val });
        continue;
      }
      seen.add(val);
      values.push(val);
    }
    out.push({ label, values });
  });
  return out.length ? out : null;
}

function normalizeRegionGroups(groups, path, st) {
  const list = Array.isArray(groups) ? groups.slice(0, LIMITS.groups) : [];
  if (Array.isArray(groups) && groups.length > LIMITS.groups) st.problem('GROUPS_TOO_MANY', path);
  const seen = new Set();
  const out = [];
  list.forEach((g, i) => {
    const gp = `${path}[${i}]`;
    if (!isObj(g)) return;
    const label = cleanLabel(g.label, `${gp}.label`, st);
    if (!label) return;
    const note = g.note === undefined || g.note === null ? null : cleanLabel(g.note, `${gp}.note`, st, { required: false });
    const provinces = [];
    for (const raw of Array.isArray(g.provinces) ? g.provinces : []) {
      const p = normalizeProvince(raw);
      if (!p || !PROVINCE_SET.has(p)) {
        st.problem('REGION_PROVINCE_UNKNOWN', `${gp}.provinces`, { p: String(raw) });
        continue;
      }
      if (provinces.includes(p)) continue;
      if (seen.has(p)) {
        st.problem('REGION_PROVINCE_DUPLICATE', `${gp}.provinces`, { p });
        continue;
      }
      seen.add(p);
      provinces.push(p);
    }
    out.push({ label, note: note || null, provinces });
  });
  return out;
}

function normalizeBands(bands, path, st) {
  if (!Array.isArray(bands) || bands.length === 0) return DEFAULT_AGE_BANDS.map((b) => ({ ...b }));
  let list = bands;
  if (list.length > LIMITS.bands) {
    st.problem('AGE_BANDS_TOO_MANY', path);
    list = list.slice(0, LIMITS.bands);
  }
  const out = [];
  list.forEach((b, i) => {
    const bp = `${path}[${i}]`;
    if (!isObj(b)) { st.problem('AGE_BAND_INVALID', bp, { label: `#${i + 1}` }); return; }
    const label = cleanLabel(b.label, `${bp}.label`, st);
    if (!label) return;
    const min = typeof b.min === 'number' ? b.min : parseInt(b.min, 10);
    const max = b.max === null || b.max === undefined || b.max === '' ? null : (typeof b.max === 'number' ? b.max : parseInt(b.max, 10));
    const okMin = Number.isInteger(min) && min >= 0 && min <= 120;
    const okMax = max === null || (Number.isInteger(max) && max >= min && max <= 120);
    if (!okMin || !okMax) { st.problem('AGE_BAND_INVALID', bp, { label }); return; }
    const clash = out.find((o) => o.min <= (max === null ? Infinity : max) && min <= (o.max === null ? Infinity : o.max));
    if (clash) { st.problem('AGE_BANDS_OVERLAP', bp, { a: clash.label, b: label }); return; }
    out.push({ label, min, max });
  });
  return out.length ? out : DEFAULT_AGE_BANDS.map((b) => ({ ...b }));
}

function normalizeBreakdown(bd, i, qs, st, ids) {
  const path = `crosstabs.breakdowns[${i}]`;
  if (!isObj(bd)) { st.problem('BREAKDOWN_ID_INVALID', path); return null; }
  const id = typeof bd.id === 'string' ? bd.id : '';
  if (!BREAKDOWN_ID_RE.test(id)) { st.problem('BREAKDOWN_ID_INVALID', `${path}.id`); return null; }
  if (ids.has(id)) { st.problem('BREAKDOWN_ID_DUPLICATE', `${path}.id`); return null; }
  let label = cleanLabel(bd.label, `${path}.label`, st, { requiredCode: 'BREAKDOWN_LABEL_REQUIRED' });
  const src = isObj(bd.source) ? bd.source : null;
  if (!src || !BREAKDOWN_TYPES[src.kind]) { st.problem('BREAKDOWN_SOURCE_KIND', `${path}.source.kind`); return null; }
  const qid = typeof src.question_id === 'string' && isSafeKey(src.question_id) ? src.question_id : null;
  if (!qid) { st.problem('QUESTION_REQUIRED', `${path}.source.question_id`); return null; }
  const q = qs.byId.get(qid);
  if (qs.known) {
    if (!q) {
      st.warn('config_question_missing', `${path}.source.question_id`, { role: ROLE_LABEL.breakdown }, { breakdown_id: id, question_id: qid, role: 'breakdown' });
      return null;
    }
    if (!BREAKDOWN_TYPES[src.kind].includes(q.type)) {
      st.problem('QUESTION_ROLE_INVALID', `${path}.source.question_id`, { text: shortText(q.text), role: ROLE_LABEL.breakdown });
      return null;
    }
  }
  if (!label) label = id; // tolerant: tetap punya nama
  const sp = `${path}.source`;
  let source;
  if (src.kind === 'question') {
    const groups = normalizeValueGroups(src.groups, `${sp}.groups`, st);
    const rest = groups ? cleanLabel(src.rest_label, `${sp}.rest_label`, st, { required: false }) : null;
    source = { kind: 'question', question_id: qid, groups, rest_label: rest || null };
  } else if (src.kind === 'province_region') {
    let scheme = src.scheme;
    if (!['populi4', 'pulau7', 'custom'].includes(scheme)) {
      if (scheme !== undefined && scheme !== null) st.problem('REGION_SCHEME_INVALID', `${sp}.scheme`);
      scheme = 'populi4';
    }
    let groups = null;
    if (scheme === 'custom') {
      groups = normalizeRegionGroups(src.groups, `${sp}.groups`, st);
      if (!groups.length) {
        st.problem('REGION_GROUPS_REQUIRED', `${sp}.groups`);
        scheme = 'populi4';
        groups = null;
      }
    }
    source = { kind: 'province_region', question_id: qid, scheme, groups };
  } else {
    source = { kind: 'age_bands', question_id: qid, bands: normalizeBands(src.bands, `${sp}.bands`, st) };
  }
  ids.add(id);
  return { id, label, source };
}

function normalizeTarget(t, i, qs, st, seen, bdIds) {
  const path = `crosstabs.targets[${i}]`;
  if (!isObj(t)) return null;
  const qid = typeof t.question_id === 'string' && isSafeKey(t.question_id) ? t.question_id : null;
  if (!qid) { st.problem('QUESTION_REQUIRED', `${path}.question_id`); return null; }
  const q = qs.byId.get(qid);
  if (qs.known) {
    if (!q) {
      st.warn('config_question_missing', `${path}.question_id`, { role: ROLE_LABEL.target }, { question_id: qid, role: 'target' });
      return null;
    }
    if (!TARGET_TYPES.includes(q.type)) {
      st.problem('QUESTION_ROLE_INVALID', `${path}.question_id`, { text: shortText(q.text), role: ROLE_LABEL.target });
      return null;
    }
  }
  if (seen.has(qid)) {
    st.problem('TARGET_DUPLICATE', `${path}.question_id`, { t: q ? shortText(q.text) : qid });
    return null;
  }
  let matrixRow = typeof t.matrix_row === 'string' && t.matrix_row ? t.matrix_row : null;
  if (q) {
    if (q.type === 'matrix') {
      if (!matrixRow || !matrixRows(q.options).includes(matrixRow)) {
        st.problem('MATRIX_ROW_NOT_FOUND', `${path}.matrix_row`);
        return null;
      }
    } else {
      matrixRow = null;
    }
  }
  let breakdownIds = null;
  if (Array.isArray(t.breakdown_ids)) {
    breakdownIds = [];
    for (const raw of t.breakdown_ids) {
      const id = typeof raw === 'string' ? raw : '';
      if (breakdownIds.includes(id)) continue;
      if (!bdIds.has(id)) {
        st.warn('BREAKDOWN_UNKNOWN', `${path}.breakdown_ids`, { id: shortText(id, 40) }, { question_id: qid, breakdown_id: id });
        continue;
      }
      breakdownIds.push(id);
    }
  }
  const columnGroups = normalizeValueGroups(t.column_groups, `${path}.column_groups`, st);
  const title = t.title === undefined || t.title === null ? null
    : cleanLabel(t.title, `${path}.title`, st, { required: false, max: LIMITS.titleLength, tooLongCode: 'TARGET_TITLE_TOO_LONG' });
  seen.add(qid);
  return { question_id: qid, matrix_row: matrixRow, breakdown_ids: breakdownIds, column_groups: columnGroups, title: title || null };
}

function normalizeCrosstabs(v, ctx, st) {
  const out = defaultCrosstabs();
  if (!isObj(v)) return out;
  out.low_n_threshold = clampInt(v.low_n_threshold, 0, 1000, 30);
  out.min_n_display = clampInt(v.min_n_display, 0, 1000, 0);
  out.mark_low_n = v.mark_low_n !== false;
  if (v.show_dividers === false) out.show_dividers = false;
  const qs = questionCtx(ctx);

  let bds = Array.isArray(v.breakdowns) ? v.breakdowns : [];
  if (bds.length > LIMITS.breakdowns) {
    st.problem('BREAKDOWNS_TOO_MANY', 'crosstabs.breakdowns');
    bds = bds.slice(0, LIMITS.breakdowns);
  }
  const ids = new Set();
  bds.forEach((bd, i) => {
    const n = normalizeBreakdown(bd, i, qs, st, ids);
    if (n) out.breakdowns.push(n);
  });

  let targets = Array.isArray(v.targets) ? v.targets : [];
  if (targets.length > LIMITS.targets) {
    st.problem('TARGETS_TOO_MANY', 'crosstabs.targets');
    targets = targets.slice(0, LIMITS.targets);
  }
  const seen = new Set();
  targets.forEach((t, i) => {
    const n = normalizeTarget(t, i, qs, st, seen, ids);
    if (n) out.targets.push(n);
  });
  return out;
}

// ── API ─────────────────────────────────────────────────────────────────────

const SECTIONS = Object.freeze({ waves: normalizeWaves, question_map: normalizeQuestionMap, crosstabs: normalizeCrosstabs });
const DATA_KEYS = Object.freeze(Object.keys(SECTIONS));

/**
 * Normalisasi satu bagian data report_config.
 * @param {'waves'|'question_map'|'crosstabs'} key
 * @param {any} value nilai mentah (undefined/null → bawaan)
 * @param {{ surveyId?: string, questions?: Array<{id,type,order_index,options,text}>, waves?: object }} [ctx]
 *        questions: pertanyaan survei ini (pemangkasan rujukan hanya bila tidak kosong);
 *        waves: waves TERNORMALISASI (question_map memangkas survei yang tidak ditautkan)
 * @param {{ strict?: boolean }} [opts]
 * @returns {{ value: any, errors: Issue[], warnings: Issue[] }} path Issue berawalan key
 */
function normalizeDataSection(key, value, ctx = {}, { strict = false } = {}) {
  const fn = SECTIONS[key];
  if (!fn) throw new TypeError(`normalizeDataSection: bagian tidak dikenal "${key}"`);
  const st = makeState(!!strict);
  const out = fn(value, ctx || {}, st);
  return { value: out, errors: st.errors, warnings: st.warnings };
}

/**
 * Normalisasi ketiga bagian sekaligus (waves dulu, lalu question_map memakai
 * waves hasilnya). Dipakai buildReportData (tolerant) dan rute data.
 * @returns {{ value: {waves, question_map, crosstabs}, errors: Issue[], warnings: Issue[] }}
 */
function normalizeDataConfig(cfg, ctx = {}, opts = {}) {
  const src = isObj(cfg) ? cfg : {};
  const waves = normalizeDataSection('waves', src.waves, ctx, opts);
  const qmap = normalizeDataSection('question_map', src.question_map, { ...ctx, waves: waves.value }, opts);
  const xt = normalizeDataSection('crosstabs', src.crosstabs, ctx, opts);
  return {
    value: { waves: waves.value, question_map: qmap.value, crosstabs: xt.value },
    errors: [...waves.errors, ...qmap.errors, ...xt.errors],
    warnings: [...waves.warnings, ...qmap.warnings, ...xt.warnings],
  };
}

module.exports = {
  DATA_KEYS,
  LIMITS,
  WAVE_RANGES,
  DEFAULT_AGE_BANDS,
  MESSAGES,
  defaultWaves,
  defaultCrosstabs,
  normalizeDataSection,
  normalizeDataConfig,
  own,
};
