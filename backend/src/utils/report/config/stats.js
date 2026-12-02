/**
 * report/config/stats.js — ReportStats (PLAN §3.3): angka ringan untuk nilai
 * otomatis metodologi (n valid, dikecualikan, ditinjau, fieldwork, jadwal WIB,
 * provinsi, target, desain sampel dari pengaturan alat lapangan).
 *
 * Memakai DB (Response, Question, SurveyorQuota) dan lapisan data WP1; semuanya
 * dimuat saat fungsi dipanggil agar modul ini aman di-require oleh kode murni.
 */
'use strict';

const { Op } = require('sequelize');
const { toJakartaYmd } = require('../format');

const STATS_TTL_SECONDS = 120;
const statsCacheKey = (surveyId) => `rpt:stats:${surveyId}`;
const VERIFICATION_KEYS = Object.freeze(['audio', 'photo', 'gps', 'signature']);

function models() {
  return require('../../../models');
}

function dataLayer() {
  return require('../data');
}

/** Filter respons "bersih" — sama dengan aggregateResults.COMMITTED_FILTER. */
function committedFilter() {
  let f = null;
  try {
    f = require('../../aggregateResults').COMMITTED_FILTER;
  } catch {
    f = null;
  }
  return f || {
    questionnaire_number: { [Op.and]: [{ [Op.ne]: 'PENDING' }, { [Op.notLike]: 'PENDING-%' }] },
    excluded: false,
  };
}

const plain = (x) => (x && typeof x.get === 'function' ? x.get({ plain: true }) : x);

/** Pertanyaan sumber provinsi: breakdown province_region pertama, else indonesia_region pertama. */
function provinceQuestionId(config, questions) {
  const bds = config && config.crosstabs && Array.isArray(config.crosstabs.breakdowns) ? config.crosstabs.breakdowns : [];
  const bd = bds.find((b) => b && b.source && b.source.kind === 'province_region' && typeof b.source.question_id === 'string');
  const qs = Array.isArray(questions) ? questions : [];
  if (bd && (!qs.length || qs.some((q) => q.id === bd.source.question_id))) return bd.source.question_id;
  const region = qs
    .filter((q) => q && q.type === 'indonesia_region')
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))[0];
  return region ? region.id : null;
}

/** Desain sampel dari field_tools_settings + auto_fill paritas pertanyaan. */
function designFromSettings(settings, questions) {
  const s = settings && typeof settings === 'object' ? settings : {};
  const count = Number.isInteger(s.rt_selection_count) && s.rt_selection_count >= 1 && s.rt_selection_count <= 10
    ? s.rt_selection_count : 2;
  const parityQ = (questions || []).some((q) => q && q.auto_fill && q.auto_fill.source === 'questionnaire_number_parity');
  return {
    rt_selection: s.rt_selection === 'enabled',
    rt_selection_count: count,
    gender_parity: s.gender_parity_lock === 'locked' || parityQ,
    verifications: VERIFICATION_KEYS.filter((k) => typeof s[`${k}_mode`] === 'string' && s[`${k}_mode`] !== 'disabled'),
  };
}

function scheduleOf(survey) {
  const start = toJakartaYmd(survey && survey.start_date);
  const end = toJakartaYmd(survey && survey.end_date);
  if (!start && !end) return null;
  const a = start || end;
  const b = end || start;
  return { start: a <= b ? a : b, end: a <= b ? b : a };
}

async function targetOf(survey, surveyId) {
  const rt = survey && Array.isArray(survey.region_targets) ? survey.region_targets : [];
  const sum = rt.reduce((s, r) => s + (Number.isFinite(Number(r && r.target)) ? Number(r.target) : 0), 0);
  if (sum > 0) return { total: sum, source: 'region_targets' };
  const { SurveyorQuota } = models();
  if (!SurveyorQuota || typeof SurveyorQuota.sum !== 'function') return null;
  const q = Number(await SurveyorQuota.sum('quota', { where: { survey_id: surveyId } })) || 0;
  return q > 0 ? { total: q, source: 'quota' } : null;
}

function withoutLabels(fw) {
  if (!fw || typeof fw !== 'object') return null;
  const { labels: _labels, ...rest } = fw;
  return rest;
}

/**
 * ReportStats untuk satu survei.
 * @param {object} survey  instance/objek Survey (id, start_date, end_date, field_tools_settings, region_targets)
 * @param {{reportData?: object, questions?: Array, config?: object}} [opts]
 *   reportData → n_valid, fieldwork, province dipakai ulang (tanpa query tambahan);
 *   tanpa reportData → query ringan lewat WP1 (loadFieldworkDays, summarizeFieldwork, loadProvinceCounts).
 * @returns {Promise<ReportStats>}
 */
async function collectReportStats(survey, { reportData = null, questions = null, config = null } = {}) {
  const sv = plain(survey) || {};
  const surveyId = sv.id;
  const { Response, Question } = models();
  let qs = Array.isArray(questions) ? questions : null;
  if (!qs) {
    const rows = await Question.findAll({
      where: { survey_id: surveyId },
      attributes: ['id', 'type', 'order_index', 'auto_fill'],
      order: [['order_index', 'ASC']],
    });
    qs = (rows || []).map(plain);
  }

  let nValid;
  let fieldwork;
  let province;
  if (reportData) {
    nValid = Number.isInteger(reportData.n_valid) ? reportData.n_valid : 0;
    fieldwork = withoutLabels(reportData.fieldwork);
    province = reportData.province || null;
  } else {
    const data = dataLayer();
    const days = await data.loadFieldworkDays([surveyId]);
    const list = days && typeof days.get === 'function' ? days.get(surveyId) || [] : [];
    fieldwork = withoutLabels(data.summarizeFieldwork(list, { fallbackStart: sv.start_date || null, fallbackEnd: sv.end_date || null }));
    nValid = fieldwork && Number.isInteger(fieldwork.n) ? fieldwork.n : 0;
    const pq = provinceQuestionId(config, qs);
    if (pq) {
      const pc = await data.loadProvinceCounts(surveyId, pq);
      province = pc ? { question_id: pq, count: pc.count, provinces: pc.provinces || [], unknown: pc.unknown || [] } : null;
    } else province = null;
  }

  const committed = committedFilter();
  const pendingOnly = { questionnaire_number: committed.questionnaire_number };
  const [excluded, reviewed, target] = await Promise.all([
    Response.count({ where: { survey_id: surveyId, ...pendingOnly, excluded: true } }),
    Response.count({ where: { survey_id: surveyId, ...committed, review_status: { [Op.ne]: 'unreviewed' } } }),
    targetOf(sv, surveyId),
  ]);

  return {
    n_valid: nValid,
    excluded_count: Number(excluded) || 0,
    reviewed_count: Number(reviewed) || 0,
    fieldwork,
    schedule: scheduleOf(sv),
    province,
    target,
    design: designFromSettings(sv.field_tools_settings, qs),
  };
}

/** Ambil stats dari cache Redis (gagal-aman) atau hitung lalu simpan 120 detik. */
async function loadStatsCached(survey, opts = {}) {
  const { cacheGet, cacheSet } = require('../../cache');
  const sv = plain(survey) || {};
  const cached = await cacheGet(statsCacheKey(sv.id));
  if (cached && typeof cached === 'object' && Number.isInteger(cached.n_valid)) return cached;
  const stats = await collectReportStats(survey, opts);
  await cacheSet(statsCacheKey(sv.id), stats, STATS_TTL_SECONDS);
  return stats;
}

module.exports = {
  STATS_TTL_SECONDS,
  statsCacheKey,
  provinceQuestionId,
  designFromSettings,
  scheduleOf,
  collectReportStats,
  loadStatsCached,
};
