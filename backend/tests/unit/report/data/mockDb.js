/**
 * Pembantu tes WP1: model Sequelize tiruan (jest.fn) yang menjawab dari "DB"
 * sintetis dalam memori (tests/fixtures/report/reportDataSynthetic.js).
 *
 * Pemakaian:
 *   jest.mock('../../../../src/models', () => require('./mockDb').mockModels());
 *   const models = require('../../../../src/models');
 *   installDb(models, syntheticDatabase({...}));
 *
 * Hanya bentuk kueri yang dipakai lapisan data yang ditiru (keyset responses.id,
 * Op.in, Op.gt, Op.ne, GROUP BY hari WIB & provinsi).
 */
'use strict';

const { Op } = require('sequelize');
const { committedResponses, fieldworkDays } = require('../../../fixtures/report/reportDataSynthetic');

function mockModels() {
  return {
    Survey: { findByPk: jest.fn(), findAll: jest.fn() },
    Question: { findAll: jest.fn(), findOne: jest.fn() },
    Response: { findAll: jest.fn(), count: jest.fn() },
    Answer: { findAll: jest.fn() },
    sequelize: { query: jest.fn() },
  };
}

function idList(cond) {
  if (cond === undefined) return null;
  if (Array.isArray(cond)) return cond.map(String);
  if (cond && typeof cond === 'object' && cond[Op.in]) return cond[Op.in].map(String);
  return [String(cond)];
}

/** Nilai jalur JSON 'kolom.kunci.…' (seperti Sequelize.json → "kolom"#>>'{kunci}'): teks atau null. */
function jsonPath(row, path) {
  let v = row;
  for (const k of String(path).split('.')) v = v !== null && v !== undefined && typeof v === 'object' ? v[k] : undefined;
  if (v === undefined || v === null) return null;
  return typeof v === 'object' ? JSON.stringify(v) : String(v);
}

/** Atribut: 'kolom' atau [Sequelize.json('kolom.kunci'), 'alias'] (ekstraksi JSON). */
function pick(row, attributes) {
  if (!Array.isArray(attributes)) return { ...row };
  const out = {};
  for (const a of attributes) {
    if (Array.isArray(a)) {
      const [expr, alias] = a;
      if (!expr || typeof expr.path !== 'string') throw new Error(`mockDb: atribut tidak didukung ${JSON.stringify(a)}`);
      out[alias] = jsonPath(row, expr.path);
    } else {
      out[a] = row[a];
    }
  }
  return out;
}

/** Pasang implementasi jest.fn yang membaca `db`. Mengembalikan pencatat panggilan berguna. */
function installDb(models, db) {
  const surveyById = new Map(db.surveys.map((s) => [s.id, s]));
  models.Survey.findByPk.mockImplementation(async (id, opts = {}) => {
    const s = surveyById.get(String(id));
    return s ? pick(s, opts.attributes) : null;
  });
  models.Survey.findAll.mockImplementation(async ({ where = {}, attributes, order, limit } = {}) => {
    const ne = where.id && typeof where.id === 'object' && !Array.isArray(where.id) ? where.id[Op.ne] : undefined;
    const ids = ne === undefined ? idList(where.id) : null;
    const like = where.title && where.title[Op.iLike];
    const re = like ? new RegExp(`^${like.replace(/\\(.)|([%_])|([^\\%_])/g, (m, esc, wild, ch) => {
      if (esc) return esc.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (wild) return wild === '%' ? '.*' : '.';
      return ch.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })}$`, 'i') : null;
    let list = db.surveys.filter((s) => (!ids || ids.includes(s.id)) && (ne === undefined || s.id !== ne) && (!re || re.test(s.title)));
    if (order && order[0] && order[0][0] === 'created_at') {
      list = list.slice().sort((a, b) => new Date(b.created_at || 0) - new Date(a.created_at || 0));
    }
    return list.slice(0, limit || list.length).map((s) => pick(s, attributes));
  });
  models.Question.findAll.mockImplementation(async ({ where = {}, attributes } = {}) => {
    const sids = idList(where.survey_id);
    const ids = idList(where.id);
    return db.questions
      .filter((q) => (!sids || sids.includes(q.survey_id)) && (!ids || ids.includes(q.id)))
      .sort((a, b) => a.order_index - b.order_index)
      .map((q) => pick(q, attributes));
  });
  models.Question.findOne.mockImplementation(async ({ where = {}, attributes } = {}) => {
    const q = db.questions.find((x) => x.id === where.id && (!where.survey_id || x.survey_id === where.survey_id));
    return q ? pick(q, attributes) : null;
  });
  models.Response.findAll.mockImplementation(async ({ where = {}, limit } = {}) => {
    let list = where.excluded === false
      ? committedResponses(db, where.survey_id)
      : db.responses.filter((r) => r.survey_id === where.survey_id);
    const gt = where.id && where.id[Op.gt];
    if (gt !== undefined) list = list.filter((r) => r.id > gt);
    return list.slice(0, limit || list.length).map((r) => ({ id: r.id, start_time: r.start_time, end_time: r.end_time }));
  });
  models.Answer.findAll.mockImplementation(async ({ where = {} } = {}) => {
    const rids = new Set(idList(where.response_id));
    const qids = new Set(idList(where.question_id));
    return db.answers
      .filter((a) => rids.has(a.response_id) && qids.has(a.question_id))
      .map((a) => ({ response_id: a.response_id, question_id: a.question_id, answer_value: a.answer_value, answer_json: a.answer_json }));
  });
  models.sequelize.query.mockImplementation(async (sql, { replacements = {} } = {}) => {
    if (/GROUP BY r\.survey_id, day/.test(sql)) {
      const out = [];
      for (const [sid, days] of fieldworkDays(db, replacements.surveyIds)) {
        for (const d of days) out.push({ survey_id: sid, day: d.date, n: d.n, first_at: d.first_at, last_at: d.last_at });
      }
      return out;
    }
    if (/province_name/.test(sql)) {
      const committed = new Set(committedResponses(db, replacements.surveyId).map((r) => r.id));
      const groups = new Map();
      for (const a of db.answers) {
        if (!committed.has(a.response_id) || a.question_id !== replacements.questionId) continue;
        const j = a.answer_json;
        const scalar = ['string', 'number', 'boolean'].includes(typeof j) ? String(j) : null;
        const prov = j && typeof j === 'object' && !Array.isArray(j) && j.province_name != null ? String(j.province_name) : null;
        const key = JSON.stringify([a.answer_value, scalar, prov]);
        const g = groups.get(key) || { value: a.answer_value, json_scalar: scalar, province_name: prov, n: 0 };
        g.n += 1;
        groups.set(key, g);
      }
      return [...groups.values()];
    }
    throw new Error(`mockDb: kueri tak dikenal ${sql.slice(0, 60)}`);
  });
}

module.exports = { mockModels, installDb };
