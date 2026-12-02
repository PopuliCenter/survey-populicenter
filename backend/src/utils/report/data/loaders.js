/**
 * report/data/loaders.js — kueri DB ringan untuk lapisan data laporan v2
 * (data §3.8, PLAN §3.9 WP1 delta 9). Tidak ada kueri per pertanyaan.
 */
'use strict';

const { QueryTypes } = require('sequelize');
/** Model dimuat saat dipakai: require index data tidak membuka koneksi DB/Redis. */
function models() {
  return require('../../../models');
}
const { toBucketKey, buildLabelMap, OTHER_BUCKET } = require('../../aggregateResults');
const { normalizeProvince } = require('../../province');
const { toJakartaYmd, suggestWaveCodes } = require('../format');
const { SURVEY_MODES } = require('../contracts');
const { PROVINCES_38, provinceDisplay } = require('./regions');
const { summarizeFieldwork } = require('./fieldwork');

const PROVINCE_SET = new Set(PROVINCES_38);
const MAX_UNKNOWN_PROVINCES = 20;

// Filter identik dengan COMMITTED_FILTER (aggregateResults).
const FIELDWORK_SQL = `
SELECT r.survey_id,
       to_char(r.start_time AT TIME ZONE 'Asia/Jakarta', 'YYYY-MM-DD') AS day,
       COUNT(*)::int                               AS n,
       MIN(r.start_time)                           AS first_at,
       MAX(COALESCE(r.end_time, r.start_time))     AS last_at
FROM responses r
WHERE r.survey_id IN (:surveyIds)
  AND r.excluded = false
  AND r.questionnaire_number <> 'PENDING'
  AND r.questionnaire_number NOT LIKE 'PENDING-%'
GROUP BY r.survey_id, day
ORDER BY r.survey_id, day`;

const PROVINCE_SQL = `
SELECT a.answer_value AS value,
       CASE WHEN jsonb_typeof(a.answer_json) IN ('string', 'number', 'boolean') THEN a.answer_json #>> '{}' END AS json_scalar,
       a.answer_json->>'province_name' AS province_name,
       COUNT(*)::int AS n
FROM answers a
JOIN responses r ON r.id = a.response_id
WHERE r.survey_id = :surveyId
  AND a.question_id = :questionId
  AND r.excluded = false
  AND r.questionnaire_number <> 'PENDING'
  AND r.questionnaire_number NOT LIKE 'PENDING-%'
GROUP BY 1, 2, 3`;

function uniqueIds(ids) {
  return [...new Set((Array.isArray(ids) ? ids : []).filter((x) => typeof x === 'string' && x))];
}

/**
 * Hitungan per hari WIB untuk beberapa survei sekaligus (satu kueri).
 * @param {string[]} surveyIds
 * @returns {Promise<Map<string, Array<{date: string, n: number, first_at: Date, last_at: Date}>>>}
 *          setiap id yang diminta selalu ada (array kosong bila tanpa respons)
 */
async function loadFieldworkDays(surveyIds) {
  const ids = uniqueIds(surveyIds);
  const out = new Map(ids.map((id) => [id, []]));
  if (!ids.length) return out;
  const rows = await models().sequelize.query(FIELDWORK_SQL, {
    replacements: { surveyIds: ids },
    type: QueryTypes.SELECT,
  });
  for (const r of rows || []) {
    const list = out.get(String(r.survey_id));
    if (!list) continue;
    list.push({ date: r.day, n: Number(r.n) || 0, first_at: r.first_at, last_at: r.last_at });
  }
  return out;
}

/** Survei tertaut (atribut ringkas) sebagai Map id → survei. */
async function loadSurveysForWaves(ids) {
  const list = uniqueIds(ids);
  if (!list.length) return new Map();
  const rows = await models().Survey.findAll({
    where: { id: list },
    attributes: ['id', 'title', 'type', 'status', 'start_date', 'end_date', 'report_config'],
    raw: true,
  });
  return new Map((rows || []).map((s) => [String(s.id), s]));
}

/** Pertanyaan beberapa survei (urut order_index), atribut yang dibutuhkan lapisan data. */
async function loadQuestions(surveyIds) {
  const list = uniqueIds(surveyIds);
  if (!list.length) return [];
  const rows = await models().Question.findAll({
    where: { survey_id: list.length === 1 ? list[0] : list },
    attributes: ['id', 'survey_id', 'text', 'type', 'order_index', 'options', 'allow_other'],
    order: [['order_index', 'ASC']],
    raw: true,
  });
  return rows || [];
}

/**
 * Penghitung provinsi bersama (pemindaian & kueri SQL) agar keduanya identik.
 * indonesia_region: answer_json.province_name; single_choice: LABEL opsi.
 */
function createProvinceCounter(question) {
  const isRegion = question && question.type === 'indonesia_region';
  const labelMap = isRegion ? null : buildLabelMap(question || {});
  const known = new Map();
  const unknown = new Map();

  function nameOf(answer) {
    const a = answer || {};
    if (isRegion) {
      const obj = a.answer_json && typeof a.answer_json === 'object' ? a.answer_json : null;
      const v = obj ? obj.province_name : null;
      return v === null || v === undefined || v === '' ? null : String(v);
    }
    const k = toBucketKey(a.answer_value != null ? a.answer_value : a.answer_json);
    if (k == null) return null;
    if (k === OTHER_BUCKET) return 'Lainnya';
    return labelMap[k] != null ? labelMap[k] : k;
  }

  function addName(name, n = 1) {
    if (name === null || name === undefined) return;
    const raw = String(name);
    if (!raw.trim()) return;
    const key = normalizeProvince(raw);
    if (PROVINCE_SET.has(key)) known.set(key, (known.get(key) || 0) + n);
    else unknown.set(raw, (unknown.get(raw) || 0) + n);
  }

  return {
    add(answer) { addName(nameOf(answer)); },
    addName,
    nameOf,
    result() {
      const provinces = [...known.entries()]
        .map(([key, n]) => ({ key, label: provinceDisplay(key), n }))
        .sort((a, b) => (b.n - a.n) || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
      const unk = [...unknown.entries()]
        .map(([raw, n]) => ({ raw, n }))
        .sort((a, b) => (b.n - a.n) || (a.raw < b.raw ? -1 : a.raw > b.raw ? 1 : 0))
        .slice(0, MAX_UNKNOWN_PROVINCES);
      return { count: provinces.length, provinces, unknown: unk };
    },
  };
}

/**
 * Sebaran provinsi satu pertanyaan lewat satu kueri GROUP BY (tanpa memindai
 * semua respons). Hasilnya identik dengan `province` dari pemindaian.
 * @returns {Promise<{ count: number, provinces: Array<{key,label,n}>, unknown: Array<{raw,n}> }>}
 */
async function loadProvinceCounts(surveyId, questionId) {
  const q = await models().Question.findOne({
    where: { id: questionId, survey_id: surveyId },
    attributes: ['id', 'type', 'options'],
    raw: true,
  });
  const counter = createProvinceCounter(q || { type: 'indonesia_region' });
  if (!q) return counter.result();
  const rows = await models().sequelize.query(PROVINCE_SQL, {
    replacements: { surveyId, questionId },
    type: QueryTypes.SELECT,
  });
  for (const r of rows || []) {
    const answer = q.type === 'indonesia_region'
      ? { answer_value: null, answer_json: r.province_name == null ? null : { province_name: r.province_name } }
      : { answer_value: r.value, answer_json: r.json_scalar };
    counter.addName(counter.nameOf(answer), Number(r.n) || 0);
  }
  return counter.result();
}

function modeOf(reportConfig) {
  const m = reportConfig && typeof reportConfig === 'object' ? reportConfig.mode : null;
  return SURVEY_MODES.includes(m) ? m : null;
}

/**
 * Konteks gelombang tertaut untuk bundel editor (waves_context): satu kueri
 * survei + satu kueri lapangan. Baris manual (tanpa survey_id) dilewati.
 * @returns {Promise<Array<{ survey_id, exists, title, status, start_date, end_date, n, mode, suggested_code }>>}
 */
async function describeLinkedWaves(items, currentSurveyId) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && typeof it.survey_id === 'string' && it.survey_id);
  if (!list.length) return [];
  const ids = uniqueIds(list.map((it) => it.survey_id));
  const allIds = uniqueIds([currentSurveyId, ...ids]);
  const surveys = await models().Survey.findAll({
    where: { id: allIds },
    attributes: ['id', 'title', 'status', 'start_date', 'end_date', 'report_config'],
    raw: true,
  });
  const byId = new Map((surveys || []).map((s) => [String(s.id), s]));
  const days = await loadFieldworkDays(allIds.filter((id) => byId.has(id)));
  const fw = new Map();
  for (const id of allIds) {
    const s = byId.get(id);
    if (!s) continue;
    fw.set(id, summarizeFieldwork(days.get(id) || [], { fallbackStart: s.start_date, fallbackEnd: s.end_date }));
  }
  const codes = suggestWaveCodes(allIds.filter((id) => fw.has(id)).map((id) => ({ key: id, start_date: fw.get(id).start_date })));
  return list.map((it) => {
    const s = byId.get(it.survey_id);
    if (!s) {
      return { survey_id: it.survey_id, exists: false, title: null, status: null, start_date: null, end_date: null, n: null, mode: null, suggested_code: null };
    }
    const f = fw.get(it.survey_id);
    return {
      survey_id: it.survey_id,
      exists: true,
      title: s.title,
      status: s.status,
      start_date: f.start_date,
      end_date: f.end_date,
      n: f.n,
      mode: modeOf(s.report_config),
      suggested_code: codes.get(it.survey_id) || null,
    };
  });
}

module.exports = {
  FIELDWORK_SQL,
  PROVINCE_SQL,
  loadFieldworkDays,
  loadSurveysForWaves,
  loadQuestions,
  loadProvinceCounts,
  createProvinceCounter,
  describeLinkedWaves,
  modeOf,
  toJakartaYmd,
};
