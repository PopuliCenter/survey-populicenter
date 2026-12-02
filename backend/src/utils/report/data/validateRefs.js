/**
 * report/data/validateRefs.js — validasi rujukan lintas-survei di report_config
 * (PLAN §5 WP1 delta 7; data §1.1). Asinkron (DB).
 *
 * Dengan newOnly:true (bawaan, dipakai PUT) yang GAGAL KERAS hanya:
 *   - survei yang BARU ditautkan: tidak ada (WAVE_NOT_FOUND) atau draf (WAVE_DRAFT);
 *   - id pertanyaan rujukan question_map yang BARU ditambahkan dan tidak ada.
 * Rujukan lama yang sudah tersimpan lalu menjadi basi TIDAK memblokir simpan:
 * survei tertaut → peringatan; prev qid question_map → peringatan + DIPANGKAS dari
 * `config.question_map` (objek config diubah di tempat; bentuk lain tidak disentuh).
 * Pada saat build masalah yang sama hanya peringatan (buildReportData).
 */
'use strict';

/** Model dimuat saat dipakai: require index data tidak membuka koneksi DB/Redis. */
function models() {
  return require('../../../models');
}
const { issue, fillMessage, UUID_RE } = require('../contracts');
const { expandMapEntry } = require('./waveMatch');

const MESSAGES = Object.freeze({
  WAVE_NOT_FOUND: 'Survei gelombang tidak ditemukan',
  WAVE_DRAFT: 'Survei draf tidak bisa ditautkan',
  wave_survey_missing: 'Survei gelombang {code} tidak ditemukan (mungkin terhapus). Gelombang ini dilewati.',
  wave_draft: 'Survei gelombang {code} masih draf; tidak dipakai.',
  QUESTION_MAP_PREV_NOT_FOUND: 'Pertanyaan rujukan di gelombang {code} tidak ditemukan',
  question_map_pruned: 'Pencocokan manual ke pertanyaan gelombang {code} yang sudah dihapus dilepas.',
});

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

function waveItems(cfg) {
  return isObj(cfg) && isObj(cfg.waves) && Array.isArray(cfg.waves.items) ? cfg.waves.items : [];
}

function storedPrevId(prior, cur, sid) {
  const qm = isObj(prior) && isObj(prior.question_map) ? prior.question_map : null;
  if (!qm || !isObj(qm[cur]) || !Object.prototype.hasOwnProperty.call(qm[cur], sid)) return undefined;
  const e = expandMapEntry(qm[cur][sid]);
  return e ? e.question_id : undefined;
}

/**
 * @param {object} config report_config (bagian data sudah dinormalisasi)
 * @param {string} surveyId survei ini
 * @param {{ newOnly?: boolean, stored?: object }} [opts] stored = report_config tersimpan
 *        (bila tidak diberikan dan newOnly, dibaca dari DB)
 * @returns {Promise<Issue[]>} level 'error' → 422; level 'warning' → informasi
 */
async function validateReportConfigRefs(config, surveyId, { newOnly = true, stored } = {}) {
  const issues = [];
  const cfg = isObj(config) ? config : {};
  let prior = stored;
  if (newOnly && prior === undefined) {
    const s = await models().Survey.findByPk(surveyId, { attributes: ['id', 'report_config'] });
    prior = s && isObj(s.report_config) ? s.report_config : {};
  }
  const priorLinked = new Set(waveItems(prior).map((it) => it && it.survey_id).filter(Boolean).map((x) => String(x).toLowerCase()));
  const items = waveItems(cfg);
  const codeOf = new Map();
  items.forEach((it, i) => {
    if (it && it.survey_id) codeOf.set(String(it.survey_id).toLowerCase(), it.code || `#${i + 1}`);
  });

  // 1. Survei tertaut.
  const linkedIds = [...new Set(items.filter((it) => it && typeof it.survey_id === 'string' && UUID_RE.test(it.survey_id)).map((it) => it.survey_id))];
  const surveys = linkedIds.length
    ? await models().Survey.findAll({ where: { id: linkedIds }, attributes: ['id', 'status'], raw: true })
    : [];
  const statusOf = new Map((surveys || []).map((s) => [String(s.id).toLowerCase(), s.status]));
  items.forEach((it, i) => {
    if (!it || !it.survey_id) return;
    const sid = String(it.survey_id).toLowerCase();
    const isNew = !newOnly || !priorLinked.has(sid);
    const path = `waves.items[${i}].survey_id`;
    const code = it.code || `#${i + 1}`;
    if (!statusOf.has(sid)) {
      if (isNew) issues.push(issue('WAVE_NOT_FOUND', 'error', MESSAGES.WAVE_NOT_FOUND, { path, context: { survey_id: it.survey_id } }));
      else issues.push(issue('wave_survey_missing', 'warning', fillMessage(MESSAGES.wave_survey_missing, { code }), { path, context: { survey_id: it.survey_id } }));
    } else if (statusOf.get(sid) === 'draft') {
      if (isNew) issues.push(issue('WAVE_DRAFT', 'error', MESSAGES.WAVE_DRAFT, { path, context: { survey_id: it.survey_id } }));
      else issues.push(issue('wave_draft', 'warning', fillMessage(MESSAGES.wave_draft, { code }), { path, context: { survey_id: it.survey_id } }));
    }
  });

  // 2. Pertanyaan rujukan question_map.
  const qm = isObj(cfg.question_map) ? cfg.question_map : {};
  const refs = [];
  for (const [cur, bySurvey] of Object.entries(qm)) {
    if (!isObj(bySurvey)) continue;
    for (const [sid, entry] of Object.entries(bySurvey)) {
      const e = expandMapEntry(entry);
      if (e && e.question_id) refs.push({ cur, sid, qid: e.question_id });
    }
  }
  if (refs.length) {
    const ids = [...new Set(refs.map((r) => r.qid).filter((q) => UUID_RE.test(q)))];
    const found = ids.length
      ? await models().Question.findAll({ where: { id: ids }, attributes: ['id', 'survey_id'], raw: true })
      : [];
    const surveyOfQ = new Map((found || []).map((q) => [String(q.id), String(q.survey_id).toLowerCase()]));
    const prune = [];
    for (const r of refs) {
      if (surveyOfQ.get(r.qid) === String(r.sid).toLowerCase()) continue;
      const path = `question_map.${r.cur}.${r.sid}`;
      const code = codeOf.get(String(r.sid).toLowerCase()) || String(r.sid).slice(0, 8);
      const wasStored = newOnly && storedPrevId(prior, r.cur, r.sid) === r.qid;
      if (wasStored) {
        issues.push(issue('question_map_pruned', 'warning', fillMessage(MESSAGES.question_map_pruned, { code }), {
          path, context: { question_id: r.cur, survey_id: r.sid, prev_question_id: r.qid },
        }));
        prune.push(r);
      } else {
        issues.push(issue('QUESTION_MAP_PREV_NOT_FOUND', 'error', fillMessage(MESSAGES.QUESTION_MAP_PREV_NOT_FOUND, { code }), {
          path, context: { question_id: r.cur, survey_id: r.sid, prev_question_id: r.qid },
        }));
      }
    }
    if (prune.length && isObj(config) && isObj(config.question_map)) {
      const next = {};
      for (const [cur, bySurvey] of Object.entries(config.question_map)) {
        const kept = {};
        for (const [sid, entry] of Object.entries(bySurvey || {})) {
          if (prune.some((r) => r.cur === cur && r.sid === sid)) continue;
          kept[sid] = entry;
        }
        if (Object.keys(kept).length) next[cur] = kept;
      }
      config.question_map = next;
    }
  }
  return issues;
}

module.exports = { validateReportConfigRefs, MESSAGES };
