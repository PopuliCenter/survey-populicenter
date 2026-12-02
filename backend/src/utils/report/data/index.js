/**
 * report/data — permukaan beku WP1 (PLAN §3.9) + pembantu internal yang dipakai
 * rute data dan fixture sintetis.
 *
 * Memuat modul ini TIDAK membuka koneksi DB/Redis: model dimuat malas di
 * loaders.js, scan.js, validateRefs.js, buildReportData.js. Tidak ada pptxgenjs.
 */
'use strict';

const {
  buildReportData, loadMatchReport, prepareReportInputs, planWaves, createReportPlan, createWarningBag,
  DEFAULT_INCLUDE, INCLUDE_KEYS, MESSAGES: DATA_MESSAGES,
} = require('./buildReportData');
const {
  loadFieldworkDays, loadSurveysForWaves, loadQuestions, loadProvinceCounts, createProvinceCounter,
  describeLinkedWaves, modeOf,
} = require('./loaders');
const { summarizeFieldwork } = require('./fieldwork');
const {
  buildMatchReport, matchSurveyQuestions, matchOptions, scoreQuestionPair, buildOptionMapping,
  questionMapFor, expandMapEntry, THRESHOLDS, FAMILY,
} = require('./waveMatch');
const {
  normalizeDataSection, normalizeDataConfig, DEFAULT_AGE_BANDS, DATA_KEYS, LIMITS, WAVE_RANGES,
  defaultWaves, defaultCrosstabs, MESSAGES: CONFIG_MESSAGES,
} = require('./configSchema');
const { validateReportConfigRefs } = require('./validateRefs');
const {
  toLineChartData, toTopBoxTrend, scaleWaveTable, buildMultiWave, createMappedAccumulator,
} = require('./multiWave');
const {
  REGION_SCHEMES, PROVINCES_38, PROVINCE_DISPLAY, provinceDisplay, isKnownProvince, groupForProvince,
} = require('./regions');
const { suggestBreakdowns, suggestEducationGroups, isProvinceList } = require('./suggestBreakdowns');
const {
  compileBreakdown, compileTarget, createCrosstabAccumulator, parseAge, BREAKDOWN_TYPES, TARGET_TYPES,
} = require('./crosstab');
const { questionCategories, orderCategories, orderColumns, detectLikert, polarity, BOTTOM_TAGS } = require('./categories');
const { buildWaveHistory, methodLabel } = require('./waveHistory');
const { scanSurveyResponses, pageSizeFor } = require('./scan');

module.exports = {
  // ── Beku (PLAN §3.9) ──
  buildReportData,
  loadFieldworkDays,
  summarizeFieldwork,
  loadProvinceCounts,
  describeLinkedWaves,
  buildMatchReport,
  loadMatchReport,
  normalizeDataSection,
  validateReportConfigRefs,
  toLineChartData,
  toTopBoxTrend,
  scaleWaveTable,
  REGION_SCHEMES,
  PROVINCES_38,
  provinceDisplay,
  DEFAULT_AGE_BANDS,
  suggestBreakdowns,
  // ── Tambahan (internal WP1; rute data, fixture sintetis, tes) ──
  normalizeDataConfig,
  DATA_KEYS,
  LIMITS,
  WAVE_RANGES,
  defaultWaves,
  defaultCrosstabs,
  CONFIG_MESSAGES,
  DATA_MESSAGES,
  DEFAULT_INCLUDE,
  INCLUDE_KEYS,
  prepareReportInputs,
  planWaves,
  createReportPlan,
  createWarningBag,
  loadSurveysForWaves,
  loadQuestions,
  createProvinceCounter,
  modeOf,
  matchSurveyQuestions,
  matchOptions,
  scoreQuestionPair,
  buildOptionMapping,
  questionMapFor,
  expandMapEntry,
  THRESHOLDS,
  FAMILY,
  buildMultiWave,
  createMappedAccumulator,
  PROVINCE_DISPLAY,
  isKnownProvince,
  groupForProvince,
  suggestEducationGroups,
  isProvinceList,
  compileBreakdown,
  compileTarget,
  createCrosstabAccumulator,
  parseAge,
  BREAKDOWN_TYPES,
  TARGET_TYPES,
  questionCategories,
  orderCategories,
  orderColumns,
  detectLikert,
  polarity,
  BOTTOM_TAGS,
  buildWaveHistory,
  methodLabel,
  scanSurveyResponses,
  pageSizeFor,
};
