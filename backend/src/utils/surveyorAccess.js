'use strict';

const { SurveyorQuota } = require('../models');

/**
 * TPD hanya boleh melihat kuesioner survei yang DITUGASKAN kepadanya (punya baris
 * kuota) — isi kuesioner survei lain bersifat rahasia. Peran lain tak disaring.
 */
async function canReadSurvey(user, surveyId) {
  if (user.role !== 'surveyor') return true;
  const quota = await SurveyorQuota.findOne({
    where: { survey_id: surveyId, surveyor_id: user.id },
    attributes: ['survey_id'],
  });
  return !!quota;
}

/** ID semua survei yang ditugaskan kepada seorang TPD. */
async function assignedSurveyIds(surveyorId) {
  const rows = await SurveyorQuota.findAll({ where: { surveyor_id: surveyorId }, attributes: ['survey_id'], raw: true });
  return rows.map((r) => r.survey_id);
}

module.exports = { canReadSurvey, assignedSurveyIds };
