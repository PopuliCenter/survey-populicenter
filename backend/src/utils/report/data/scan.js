/**
 * report/data/scan.js — pemindaian respons berhalaman (keyset di responses.id)
 * dengan memori terbatas (data §3.1). Satu lintasan per survei untuk semua
 * akumulator.
 */
'use strict';

const { Op } = require('sequelize');
/** Model dimuat saat dipakai: require index data tidak membuka koneksi DB/Redis. */
function models() {
  return require('../../../models');
}
const { COMMITTED_FILTER } = require('../../aggregateResults');

/** Maks. baris jawaban yang ditahan sekaligus. */
const PAGE_ANSWER_BUDGET = 200000;

/** 100..2000 respons per halaman, tergantung jumlah pertanyaan yang diambil. */
function pageSizeFor(nQuestions) {
  return Math.min(2000, Math.max(100, Math.floor(PAGE_ANSWER_BUDGET / Math.max(1, nQuestions))));
}

/**
 * Telusuri respons committed & tidak dikecualikan milik satu survei beserta
 * jawabannya untuk `questionIds`. onResponse dipanggil untuk SETIAP respons,
 * termasuk yang tidak punya jawaban yang cocok.
 * @param {string} surveyId
 * @param {string[]} questionIds unik; [] → jawaban tidak diambil
 * @param {(r: { id, start_time: Date, end_time: Date|null,
 *               answers: Map<string, {answer_value, answer_json}> }) => void} onResponse
 * @param {{ pageSize?: number }} [opts]
 * @returns {Promise<{ responses: number, answerRows: number, pages: number }>}
 */
async function scanSurveyResponses(surveyId, questionIds, onResponse, opts = {}) {
  const { Response, Answer } = models();
  const qids = [...new Set((Array.isArray(questionIds) ? questionIds : []).map(String))];
  const pageSize = Number.isInteger(opts.pageSize) && opts.pageSize > 0 ? opts.pageSize : pageSizeFor(qids.length);
  let lastId = null;
  let responses = 0;
  let answerRows = 0;
  let pages = 0;
  for (;;) {
    const where = { survey_id: surveyId, ...COMMITTED_FILTER };
    if (lastId !== null) where.id = { [Op.gt]: lastId };
    const page = await Response.findAll({
      where,
      attributes: ['id', 'start_time', 'end_time'],
      order: [['id', 'ASC']],
      limit: pageSize,
      raw: true,
    });
    pages += 1;
    if (!page.length) break;
    const byResponse = new Map(page.map((r) => [String(r.id), new Map()]));
    if (qids.length) {
      const rows = await Answer.findAll({
        where: { response_id: { [Op.in]: page.map((r) => r.id) }, question_id: { [Op.in]: qids } },
        attributes: ['response_id', 'question_id', 'answer_value', 'answer_json'],
        raw: true,
      });
      answerRows += rows.length;
      for (const a of rows) {
        const m = byResponse.get(String(a.response_id));
        if (m) m.set(String(a.question_id), { answer_value: a.answer_value, answer_json: a.answer_json }); // duplikat: yang terakhir menang
      }
    }
    for (const r of page) {
      responses += 1;
      onResponse({ id: r.id, start_time: r.start_time, end_time: r.end_time, answers: byResponse.get(String(r.id)) });
    }
    if (page.length < pageSize) break;
    lastId = page[page.length - 1].id;
  }
  return { responses, answerRows, pages };
}

module.exports = { scanSurveyResponses, pageSizeFor, PAGE_ANSWER_BUDGET };
