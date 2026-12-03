'use strict';

/**
 * resend.js — mengenali KIRIMAN ULANG wawancara yang sebenarnya sudah tersimpan.
 *
 * Terjadi saat data sudah masuk tetapi balasan server tak sampai ke HP (sinyal
 * putus / batas waktu habis): HP menaruhnya di antrean lalu mengirim lagi. Tanpa
 * ini kiriman kedua ditolak "nomor sudah digunakan" dan TPD mengira datanya gagal.
 */

const { Response, Answer, Sequelize } = require('../models');

const { Op } = Sequelize;
const committed = () => ({ [Op.notLike]: 'PENDING-%' });

// JSONB tidak menjaga urutan kunci → samakan dulu sebelum dibandingkan.
function canonical(v) {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === 'object') return Object.keys(v).sort().map((k) => [k, canonical(v[k])]);
  return v;
}

// photo_path sengaja diabaikan: foto diunggah ulang dengan nama baru.
const fingerprint = (answers) => answers
  .map((a) => JSON.stringify([a.question_id, a.answer_value ? String(a.answer_value) : null, canonical(a.answer_json || null)]))
  .sort()
  .join('\n');

/** Respons tersimpan dari sesi ini (token sesi = identitas wawancara). */
function findCommittedSession({ response_id, survey_id, surveyor_id }) {
  return Response.findOne({ where: { id: response_id, survey_id, surveyor_id, questionnaire_number: committed() } });
}

/**
 * Respons tersimpan milik TPD yang sama dengan nomor DAN seluruh jawaban yang
 * sama. Satu jawaban saja berbeda → null (wawancara lain, jangan digabung).
 */
async function findSameSubmission({ survey_id, surveyor_id, uniqueId, answers }) {
  if (!uniqueId) return null;
  const row = await Response.findOne({
    where: { survey_id, surveyor_id, unique_identifier: String(uniqueId), questionnaire_number: committed() },
  });
  if (!row) return null;
  const stored = await Answer.findAll({
    where: { response_id: row.id },
    attributes: ['question_id', 'answer_value', 'answer_json'],
    raw: true,
  });
  return fingerprint(stored) === fingerprint(answers) ? row : null;
}

module.exports = { findCommittedSession, findSameSubmission };
