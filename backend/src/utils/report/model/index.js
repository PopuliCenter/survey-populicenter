/**
 * report/model — permukaan beku WP4 (PLAN §3.9):
 *   narrateAll, narrativeHash, autoHidden, resolveSlideKind, resolveCoverMap,
 *   coverMapPreview, buildReportModel
 * plus pembantu yang dipakai rute/paket lain (coverMapPayload, coverMapOptions,
 * mapCreditPlan, narrateQuestion, narrateCrosstab, shownSeries, computeBrackets).
 *
 * Murni: tanpa DB, tanpa pptxgenjs.
 */
'use strict';

const { narrateAll, narrativeHash, narrateQuestion, narrateCrosstab } = require('./narrative');
const {
  autoHidden, resolveSlideKind, shownSeries, computeBrackets, isRating10,
} = require('./slideKinds');
const {
  resolveCoverMap, coverMapPreview, coverMapPayload, coverMapOptions, mapCreditPlan, toCoverMapModel,
  COVER_MAP_BOX, PREVIEW_SIZE,
} = require('./coverMap');
const { buildReportModel, MODEL_MESSAGES } = require('./buildReportModel');

module.exports = {
  // Beku (§3.9)
  narrateAll,
  narrativeHash,
  autoHidden,
  resolveSlideKind,
  resolveCoverMap,
  coverMapPreview,
  buildReportModel,
  // Tambahan
  narrateQuestion,
  narrateCrosstab,
  shownSeries,
  computeBrackets,
  isRating10,
  coverMapPayload,
  coverMapOptions,
  mapCreditPlan,
  toCoverMapModel,
  COVER_MAP_BOX,
  PREVIEW_SIZE,
  MODEL_MESSAGES,
};
