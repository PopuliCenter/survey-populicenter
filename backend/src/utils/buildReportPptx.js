'use strict';

/**
 * buildReportPptx — pintu masuk lama ekspor PPTX, kini diteruskan ke pipeline
 * laporan v2 (utils/report/pipeline.js): ReportData → ReportModel → DeckSpec →
 * PPTX bergaya template Populi (PLAN §5 WP4).
 *
 *   buildReportPptx(surveyId, { user, questionIds, overrides: { narratives, methodology } })
 *     → Promise<{ buffer, warnings, filename }>
 */

const pipeline = require('./report/pipeline');

module.exports = {
  buildReportPptx: (surveyId, opts) => pipeline.renderSurveyReport(surveyId, opts),
};
