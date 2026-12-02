/**
 * report/config — permukaan beku WP2 (PLAN §3.9): model config v2, metodologi,
 * statistik, dan bundel editor.
 *
 * Aman di-require dari kode murni (layout/pipeline/skrip smoke): modul yang
 * memakai DB (stats.js, bundle.js) baru memuat model saat fungsinya dipanggil.
 */
'use strict';

const reportConfig = require('./reportConfig');
const methodology = require('./methodology');
const blocks = require('./methodologyBlocks');
const fieldSpecs = require('./fieldSpecs');
const defaultTexts = require('./defaultTexts');
const stats = require('./stats');
const bundle = require('./bundle');

module.exports = {
  // Beku (§3.9)
  emptyConfig: reportConfig.emptyConfig,
  upgradeReportConfig: reportConfig.upgradeReportConfig,
  normalizeReportConfig: reportConfig.normalizeReportConfig,
  applyReportConfigPatch: reportConfig.applyReportConfigPatch,
  toStored: reportConfig.toStored,
  legacyMirror: reportConfig.legacyMirror,
  computeChangeSummary: reportConfig.computeChangeSummary,
  resolveReportConfig: methodology.resolveReportConfig,
  composeMethodologyColumns: blocks.composeMethodologyColumns,
  collectReportStats: stats.collectReportStats,
  buildEditorBundle: bundle.buildEditorBundle,
  cloneReportConfig: reportConfig.cloneReportConfig,
  FIELD_SPECS: fieldSpecs.FIELD_SPECS,
  computeMoe: defaultTexts.computeMoe,
  CHARTS_BY_TYPE: fieldSpecs.CHARTS_BY_TYPE,
  SORTS_BY_TYPE: fieldSpecs.SORTS_BY_TYPE,

  // Tambahan untuk rute & paket lain
  stripServerKeys: reportConfig.stripServerKeys,
  resolveOutline: reportConfig.resolveOutline,
  resolveSlides: reportConfig.resolveSlides,
  groupsFromV1Sections: reportConfig.groupsFromV1Sections,
  coverImageKeyOf: reportConfig.coverImageKeyOf,
  deepEqual: reportConfig.deepEqual,
  isPlainObject: reportConfig.isPlainObject,
  resolveFieldEntry: methodology.resolveFieldEntry,
  resolveMethodology: methodology.resolveMethodology,
  resolveCover: methodology.resolveCover,
  serializeFieldSpecs: fieldSpecs.serializeFieldSpecs,
  validateFieldValue: fieldSpecs.validateFieldValue,
  specFor: fieldSpecs.specFor,
  chartOptionsFor: fieldSpecs.chartOptionsFor,
  sortOptionsFor: fieldSpecs.sortOptionsFor,
  AGGREGATABLE_TYPES: fieldSpecs.AGGREGATABLE_TYPES,
  DEFAULT_TEXTS: defaultTexts.DEFAULT_TEXTS,
  CONFIG_MESSAGES: defaultTexts.CONFIG_MESSAGES,
  loadStatsCached: stats.loadStatsCached,
  statsCacheKey: stats.statsCacheKey,
  loadQuestions: bundle.loadQuestions,
  metaOf: bundle.metaOf,
  effectiveConfig: bundle.effectiveConfig,
  resolveCtxKey: bundle.resolveCtxKey,
  canEditRole: bundle.canEditRole,
  loadResolveContext: bundle.loadResolveContext,
  resolveContextFrom: bundle.resolveContextFrom,
  forReader: bundle.forReader,
  SURVEY_ATTRS: bundle.SURVEY_ATTRS,
};
