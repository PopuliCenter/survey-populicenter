/**
 * Model Sequelize tiruan berbasis memori untuk tes rute unggah/ekspor TPD.
 *
 * Meniru semantik Postgres yang relevan:
 * - perbandingan `email = ...` / `IN (...)` PEKA huruf besar/kecil;
 * - `lower(email)` & `regexp_replace(lower(email), pola, ganti, 'g')` (Sequelize.where(fn(...)))
 *   dievaluasi;
 * - unique index email peka huruf; validasi isEmail model saat bulkCreate;
 * - transaksi: rollback memulihkan isi tabel bila callback melempar;
 * - Response.findAll dengan `group` satu atau beberapa kolom (COUNT per grup).
 *
 * Dipakai lewat: jest.mock('../../src/models', () => require('../helpers/memoryModels').createMemoryModels())
 */
const { Op, Validator } = require('sequelize');

function likeToRegex(pattern) {
  const escaped = String(pattern).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`^${escaped.replace(/%/g, '.*').replace(/_/g, '.')}$`);
}

function attrValue(rec, attr) {
  if (attr && attr.fn === 'lower') {
    const v = attrValue(rec, attr.args[0]);
    return v === undefined || v === null ? v : String(v).toLowerCase();
  }
  if (attr && attr.fn === 'regexp_replace') {
    const [inner, pattern, replacement, flags] = attr.args;
    const v = attrValue(rec, inner);
    if (v === undefined || v === null) return v;
    return String(v).replace(new RegExp(pattern, String(flags || '').includes('g') ? 'g' : ''), replacement);
  }
  if (attr && typeof attr.col === 'string') return rec[attr.col];
  throw new Error(`memoryModels: atribut tak didukung ${JSON.stringify(attr)}`);
}

function matchCond(value, cond) {
  if (Array.isArray(cond)) return cond.includes(value);
  if (cond && typeof cond === 'object' && !(cond instanceof Date)) {
    if (cond[Op.in]) return cond[Op.in].includes(value);
    if (Object.prototype.hasOwnProperty.call(cond, Op.ne)) return value !== cond[Op.ne];
    if (cond[Op.notLike] !== undefined) return !likeToRegex(cond[Op.notLike]).test(String(value));
    if (cond[Op.like] !== undefined) return likeToRegex(cond[Op.like]).test(String(value));
    throw new Error('memoryModels: operator tak didukung');
  }
  return value === cond;
}

function isWhereFn(w) {
  return w && typeof w === 'object' && w.attribute && Object.prototype.hasOwnProperty.call(w, 'logic');
}

function matchWhere(rec, where) {
  if (!where) return true;
  if (isWhereFn(where)) return matchCond(attrValue(rec, where.attribute), where.logic);
  if (where[Op.and] && !where[Op.and].every((w) => matchWhere(rec, w))) return false;
  for (const [k, cond] of Object.entries(where)) {
    if (!matchCond(rec[k], cond)) return false;
  }
  return true;
}

function pick(rec, attributes) {
  if (!Array.isArray(attributes)) return { ...rec };
  const out = {};
  for (const a of attributes) if (typeof a === 'string') out[a] = rec[a];
  return out;
}

function createMemoryModels() {
  const state = {
    users: [],
    surveys: [],
    quotas: [],
    responses: [],
    audit: [],
    transactions: 0,
    hooks: { onTransactionStart: null },
  };
  let seq = 1;
  const newId = (prefix) => {
    const n = String(seq++).padStart(12, '0');
    return `${prefix || '00000000'}-0000-4000-8000-${n}`;
  };

  const fnStub = (name, colName) => ({ fn: name, col: colName });
  const colStub = (c) => c;

  const sequelize = {
    fn: fnStub,
    col: colStub,
    async transaction(cb) {
      state.transactions += 1;
      if (state.hooks.onTransactionStart) state.hooks.onTransactionStart();
      const snapshot = {
        users: state.users.map((u) => ({ ...u })),
        quotas: state.quotas.map((q) => ({ ...q })),
        audit: state.audit.slice(),
      };
      try {
        return await cb({ LOCK: { UPDATE: 'UPDATE', NO_KEY_UPDATE: 'NO KEY UPDATE' } });
      } catch (err) {
        state.users = snapshot.users;
        state.quotas = snapshot.quotas;
        state.audit = snapshot.audit;
        throw err;
      }
    },
  };

  function insertUser(data) {
    if (!Validator.isEmail(String(data.email))) {
      const e = new Error('Validation isEmail on email failed');
      e.name = 'SequelizeValidationError';
      throw e;
    }
    if (state.users.some((u) => u.email === data.email)) {
      const e = new Error('users_email_key');
      e.name = 'SequelizeUniqueConstraintError';
      throw e;
    }
    const u = {
      id: newId('aaaaaaaa'),
      created_at: new Date(Date.now() + seq),
      device_id: null,
      ...data,
    };
    state.users.push(u);
    return u;
  }

  const User = {
    async findAll({ where, attributes } = {}) {
      return state.users.filter((u) => matchWhere(u, where)).map((u) => pick(u, attributes));
    },
    async findOne({ where, order } = {}) {
      let list = state.users.filter((u) => matchWhere(u, where));
      if (order) list = list.slice().sort((a, b) => a.created_at - b.created_at);
      return list[0] || null;
    },
    async findByPk(id) {
      return state.users.find((u) => u.id === id) || null;
    },
    async create(data) {
      return insertUser(data);
    },
    async bulkCreate(records) {
      return records.map((r) => insertUser(r));
    },
    sequelize,
  };

  const Survey = {
    async findOne({ where } = {}) {
      return state.surveys.find((s) => matchWhere(s, where)) || null;
    },
    async findAll({ where } = {}) {
      return state.surveys.filter((s) => matchWhere(s, where));
    },
    async findByPk(id) {
      return state.surveys.find((s) => s.id === id) || null;
    },
  };

  const SurveyorQuota = {
    async findAll({ where, attributes } = {}) {
      return state.quotas.filter((q) => matchWhere(q, where)).map((q) => pick(q, attributes));
    },
    async bulkCreate(records) {
      for (const r of records) {
        if (state.quotas.some((q) => q.survey_id === r.survey_id && q.surveyor_id === r.surveyor_id)) {
          const e = new Error('surveyor_quotas_survey_id_surveyor_id');
          e.name = 'SequelizeUniqueConstraintError';
          throw e;
        }
        if (!Number.isInteger(r.quota) || r.quota < 1) {
          const e = new Error('Validation min on quota failed');
          e.name = 'SequelizeValidationError';
          throw e;
        }
      }
      return records.map((r) => {
        const q = { id: newId('bbbbbbbb'), assigned_numbers: null, ...r };
        state.quotas.push(q);
        return q;
      });
    },
    async update(changes, { where }) {
      let n = 0;
      for (const q of state.quotas) {
        if (matchWhere(q, where)) {
          Object.assign(q, changes);
          n += 1;
        }
      }
      state.updateCalls = (state.updateCalls || 0) + 1;
      return [n];
    },
    async findOrCreate({ where, defaults }) {
      const found = state.quotas.find((q) => matchWhere(q, where));
      if (found) return [Object.assign(found, { save: async () => found }), false];
      const q = { id: newId('bbbbbbbb'), assigned_numbers: null, ...defaults };
      state.quotas.push(q);
      return [q, true];
    },
  };

  const Response = {
    async findAll({ where, group } = {}) {
      const rows = state.responses.filter((r) => matchWhere(r, where));
      if (!group) return rows.map((r) => ({ ...r }));
      const counts = new Map();
      for (const r of rows) {
        const k = JSON.stringify(group.map((g) => r[g]));
        if (!counts.has(k)) counts.set(k, { values: group.map((g) => r[g]), count: 0 });
        counts.get(k).count += 1;
      }
      return [...counts.values()].map(({ values, count }) => ({
        ...Object.fromEntries(group.map((g, i) => [g, values[i]])),
        count: String(count),
      }));
    },
    async count({ where } = {}) {
      return state.responses.filter((r) => matchWhere(r, where)).length;
    },
    sequelize,
  };

  const AuditLog = {
    async create(entry) {
      state.audit.push(entry);
      return entry;
    },
  };

  function reset() {
    state.users = [];
    state.surveys = [];
    state.quotas = [];
    state.responses = [];
    state.audit = [];
    state.transactions = 0;
    state.updateCalls = 0;
    state.hooks.onTransactionStart = null;
  }

  return {
    sequelize,
    User,
    Survey,
    SurveyorQuota,
    Response,
    AuditLog,
    Sequelize: { Op },
    __memory: { state, reset, newId },
  };
}

module.exports = { createMemoryModels, matchWhere };
