/**
 * Tiruan lapisan data WP1 (`src/utils/report/data`) untuk tes WP2.
 *
 * WP2 hanya boleh memakai permukaan beku WP1 (PLAN §3.9); di tes, permukaan itu
 * ditiru di sini agar tes config tidak bergantung pada paket lain yang sedang
 * dikerjakan. `normalizeDataSection` di sini sengaja minimal tetapi idempoten dan
 * tidak pernah melempar (dipakai juga oleh tes properti).
 *
 * Pakai:  jest.mock('<rel>/src/utils/report/data', () => require('<rel>/_fakeDataLayer').create(), { virtual: true });
 * (virtual: index.js WP1 mungkin belum ada saat tes ini ditulis.)
 */
'use strict';

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const AGG = new Set(['single_choice', 'multiple_choice', 'rating_scale', 'numeric_scale', 'matrix', 'indonesia_region']);
const SAFE = /^[A-Za-z0-9_-]{1,64}$/;

function clampInt(v, min, max, dflt) {
  const n = typeof v === 'number' ? Math.trunc(v) : parseInt(v, 10);
  if (!Number.isFinite(n)) return dflt;
  return Math.min(max, Math.max(min, n));
}

function normalizeDataSection(key, value, ctx = {}, { strict = false } = {}) {
  const errors = [];
  const warnings = [];
  const problem = (code, path, message) => {
    const it = { code, level: strict ? 'error' : 'warning', message, path };
    (strict ? errors : warnings).push(it);
  };
  const c = isObj(ctx) ? ctx : {};
  if (key === 'waves') {
    const v = isObj(value) ? value : {};
    const out = {
      current_code: typeof v.current_code === 'string' && v.current_code.trim() ? v.current_code.trim() : null,
      chart_max: clampInt(v.chart_max, 1, 8, 7),
      line_max: clampInt(v.line_max, 2, 24, 12),
      history_max: clampInt(v.history_max, 1, 24, 12),
      items: [],
    };
    const seen = new Set();
    (Array.isArray(v.items) ? v.items : []).forEach((it, i) => {
      const path = `waves.items[${i}]`;
      if (!isObj(it)) { problem('WAVE_ITEM_INVALID', path, 'Gelombang tidak valid.'); return; }
      const sid = typeof it.survey_id === 'string' && it.survey_id ? it.survey_id : null;
      if (sid && c.surveyId && sid === c.surveyId) {
        problem('WAVE_SELF_LINK', `${path}.survey_id`, 'Survei ini tidak bisa menjadi gelombangnya sendiri.');
        return;
      }
      if (sid && seen.has(sid)) return;
      const code = typeof it.code === 'string' && it.code.trim() ? it.code.trim() : null;
      if (!sid && !code) { problem('WAVE_CODE_REQUIRED', `${path}.code`, 'Kode gelombang wajib diisi untuk baris manual'); return; }
      if (sid) seen.add(sid);
      out.items.push({
        id: typeof it.id === 'string' && SAFE.test(it.id) ? it.id : `w_auto${i + 1}`,
        survey_id: sid,
        code,
        order: out.items.length,
        in_charts: sid !== null && it.in_charts !== false,
        in_history: it.in_history !== false,
        period_override: typeof it.period_override === 'string' && it.period_override ? it.period_override : null,
        mode_override: ['online', 'tatap_muka'].includes(it.mode_override) ? it.mode_override : null,
      });
    });
    return { value: out, errors, warnings };
  }
  if (key === 'question_map') {
    const out = {};
    if (!isObj(value)) return { value: out, errors, warnings };
    const qs = Array.isArray(c.questions) ? c.questions : [];
    const known = qs.length > 0;
    const typeOf = new Map(qs.map((q) => [q.id, q.type]));
    const linked = isObj(c.waves) && Array.isArray(c.waves.items)
      ? new Set(c.waves.items.map((w) => w && w.survey_id).filter(Boolean)) : null;
    for (const [cur, bySurvey] of Object.entries(value)) {
      if (!SAFE.test(cur) || ['__proto__', 'constructor', 'prototype'].includes(cur) || !isObj(bySurvey)) continue;
      if (known && !AGG.has(typeOf.get(cur))) {
        // Sama dengan lapisan data asli (configSchema.js): kode huruf kecil + context.
        warnings.push({
          code: 'config_question_missing',
          level: 'warning',
          message: 'Pertanyaan yang dirujuk konfigurasi (pencocokan gelombang) sudah tidak ada; diabaikan.',
          path: `question_map.${cur}`,
          context: { question_id: cur, role: 'question_map' },
        });
        continue;
      }
      const entry = {};
      for (const [sid, e] of Object.entries(bySurvey)) {
        if (linked && !linked.has(sid)) continue;
        if (e === null || (typeof e === 'string' && SAFE.test(e))) entry[sid] = e;
        else if (isObj(e) && typeof e.question_id === 'string') entry[sid] = e.question_id;
      }
      if (Object.keys(entry).length) out[cur] = entry;
    }
    return { value: out, errors, warnings };
  }
  if (key === 'crosstabs') {
    const v = isObj(value) ? value : {};
    const out = {
      low_n_threshold: clampInt(v.low_n_threshold, 0, 1000, 30),
      min_n_display: clampInt(v.min_n_display, 0, 1000, 0),
      mark_low_n: v.mark_low_n !== false,
      breakdowns: (Array.isArray(v.breakdowns) ? v.breakdowns : []).filter(isObj).map((b) => JSON.parse(JSON.stringify(b))),
      targets: (Array.isArray(v.targets) ? v.targets : []).filter(isObj).map((t) => JSON.parse(JSON.stringify(t))),
    };
    if (v.show_dividers === false) out.show_dividers = false;
    return { value: out, errors, warnings };
  }
  throw new TypeError(`normalizeDataSection: bagian tidak dikenal "${key}"`);
}

function create() {
  return {
    normalizeDataSection: jest.fn(normalizeDataSection),
    validateReportConfigRefs: jest.fn().mockResolvedValue([]),
    buildReportData: jest.fn(),
    loadFieldworkDays: jest.fn().mockResolvedValue(new Map()),
    summarizeFieldwork: jest.fn(),
    loadProvinceCounts: jest.fn(),
    describeLinkedWaves: jest.fn().mockResolvedValue([]),
  };
}

module.exports = { create, normalizeDataSection };
