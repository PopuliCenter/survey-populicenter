/**
 * report/data/waveHistory.js — baris tabel "Tren Data Survei" di slide
 * metodologi (data §3.9, PLAN §3.3: + title). Murni.
 */
'use strict';

const { formatPeriod } = require('../format');
const { METHOD_LABELS, DEFAULT_METHOD_LABEL, SURVEY_MODES, resolveMode } = require('../contracts');

/** 'online' → 'Survei Online', 'tatap_muka' → 'Survei Tatap Muka', lainnya → 'Survei'. */
function methodLabel(mode) {
  return METHOD_LABELS[mode] || DEFAULT_METHOD_LABEL;
}

function validMode(m) {
  return SURVEY_MODES.includes(m) ? m : null;
}

function periodOf(fw) {
  if (!fw || !fw.start_date) return null;
  return formatPeriod({ start: fw.start_date, end: fw.end_date }, 'history');
}

/**
 * @param {{ current: { survey_id: string, code: string, mode: string|null, title?: string|null,
 *                      fieldwork: object, n_valid: number },
 *           items: Array<object>,          // waves.items ternormalisasi
 *           linkedById: Map<string, { id, title, status, start_date, end_date, report_config }>,
 *           fieldworkBySurvey: Map<string, object>,
 *           historyMax: number,
 *           codeFor?: (item) => string|null }} p  codeFor menyelesaikan kode null (saran otomatis)
 * @returns {Array<{code, survey_id, title, is_current, period, start_date, end_date, mode, method_label, n, source}>}
 *          TERBARU dulu: survei ini, lalu item in_history urut order menurun; ≤ historyMax baris
 */
function buildWaveHistory(p) {
  const { current } = p;
  const items = Array.isArray(p.items) ? p.items : [];
  const linkedById = p.linkedById instanceof Map ? p.linkedById : new Map();
  const fwBy = p.fieldworkBySurvey instanceof Map ? p.fieldworkBySurvey : new Map();
  const max = Number.isInteger(p.historyMax) && p.historyMax > 0 ? p.historyMax : 12;
  const codeFor = typeof p.codeFor === 'function' ? p.codeFor : (it) => it.code || null;

  const fwCur = current.fieldwork || null;
  const curMode = validMode(current.mode);
  const rows = [{
    code: current.code,
    survey_id: current.survey_id,
    title: current.title != null ? current.title : null,
    is_current: true,
    period: periodOf(fwCur) || '–',
    start_date: fwCur ? fwCur.start_date || null : null,
    end_date: fwCur ? fwCur.end_date || null : null,
    mode: curMode,
    method_label: methodLabel(curMode),
    n: Number.isInteger(current.n_valid) ? current.n_valid : (fwCur ? fwCur.n : null),
    source: fwCur ? fwCur.source : 'none',
  }];

  const history = items
    .filter((it) => it && it.in_history !== false)
    .sort((a, b) => (b.order - a.order));
  for (const it of history) {
    if (rows.length >= max) break;
    const override = typeof it.period_override === 'string' && it.period_override.trim() ? it.period_override.trim() : null;
    const modeOverride = validMode(it.mode_override);
    if (!it.survey_id) {
      rows.push({
        code: codeFor(it),
        survey_id: null,
        title: null,
        is_current: false,
        period: override || '–',
        start_date: null,
        end_date: null,
        mode: modeOverride,
        method_label: methodLabel(modeOverride),
        n: null,
        source: 'manual',
      });
      continue;
    }
    const linked = linkedById.get(it.survey_id);
    if (!linked) {
      rows.push({
        code: codeFor(it),
        survey_id: it.survey_id,
        title: null,
        is_current: false,
        period: override || '–',
        start_date: null,
        end_date: null,
        mode: modeOverride,
        method_label: methodLabel(modeOverride),
        n: null,
        source: 'missing',
      });
      continue;
    }
    const fw = fwBy.get(it.survey_id) || null;
    const mode = modeOverride || resolveMode(linked.report_config);
    rows.push({
      code: codeFor(it),
      survey_id: it.survey_id,
      title: linked.title != null ? String(linked.title) : null,
      is_current: false,
      period: override || periodOf(fw) || '–',
      start_date: fw ? fw.start_date || null : null,
      end_date: fw ? fw.end_date || null : null,
      mode,
      method_label: methodLabel(mode),
      n: fw ? fw.n : null,
      source: fw ? fw.source : 'none',
    });
  }
  return rows;
}

module.exports = { buildWaveHistory, methodLabel };
