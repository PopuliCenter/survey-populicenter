/**
 * report/data/crosstab.js — tabulasi silang "KATEGORI X: INDIKATIF" dengan baris
 * BASELINE (data §3.7, §4.4; PLAN §3.3). Murni.
 *
 * BASELINE = distribusi semua yang menjawab target (penyebutnya sama dengan
 * grafik pertanyaan). positive_sum/negative_sum mengikuti aturan jumlah tampilan
 * (PLAN C8). breakdown_counts menghitung SETIAP respons yang dipindai, lepas dari
 * target mana pun (PLAN §3.3).
 */
'use strict';

const { pct1, displaySum, toUpperId, toJakartaYmd, joinId } = require('../format');
const { issue, fillMessage, slideKey } = require('../contracts');
const { toBucketKey, buildLabelMap, OTHER_BUCKET } = require('../../aggregateResults');
const { normalizeProvince } = require('../../province');
const { questionCategories, orderColumns, numericKey, OTHER_KEY, OTHER_LABEL, BOTTOM_TAGS } = require('./categories');
const { REGION_SCHEMES, groupForProvince } = require('./regions');

/** Tipe pertanyaan yang boleh dipakai per peran (data §3.7). */
const BREAKDOWN_TYPES = Object.freeze({
  question: Object.freeze(['single_choice', 'rating_scale']),
  province_region: Object.freeze(['indonesia_region', 'single_choice']),
  age_bands: Object.freeze(['numeric_scale', 'short_text', 'date']),
});
const TARGET_TYPES = Object.freeze(['single_choice', 'multiple_choice', 'rating_scale', 'matrix']);

const MESSAGES = Object.freeze({
  config_question_missing: 'Pertanyaan yang dirujuk konfigurasi ({role}) sudah tidak ada; diabaikan.',
  crosstab_source_invalid: 'Pertanyaan "{q}" tidak bisa dipakai sebagai {role}; diabaikan.',
  crosstab_matrix_row: 'Baris matriks "{row}" pada "{q}" tidak ditemukan; tabel silang dilewati.',
  crosstab_same_question: 'Kategori {bd} memakai pertanyaan yang sama dengan "{q}"; tabel silang dilewati.',
  crosstab_unclassified: '{n} responden "{q}" tidak masuk kategori {bd} (kosong/di luar kelompok).',
  crosstab_low_n: 'Kategori {cats} pada {bd} memiliki n < {t}.',
});

const ROLE_BREAKDOWN = 'kategori pembanding';
const ROLE_TARGET = 'pertanyaan yang dirinci';

function shortText(s, max = 80) {
  const t = String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

function bump(map, key, by = 1) {
  map.set(key, (map.get(key) || 0) + by);
}

function rawValue(row) {
  if (!row) return null;
  return row.answer_value != null ? row.answer_value : row.answer_json;
}

/**
 * Umur dari jawaban. numeric_scale/short_text: angka (koma desimal boleh) dibulatkan
 * ke bawah; date: tanggal lahir 'YYYY-MM-DD' → umur pada tanggal WIB start_time
 * (belum ulang tahun ⇒ −1). Di luar 0..120 atau tidak valid → null.
 */
function parseAge(answerRow, type, startTime) {
  const raw = rawValue(answerRow);
  if (raw === null || raw === undefined || raw === '') return null;
  let age = null;
  if (type === 'date') {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(raw).trim());
    const ref = toJakartaYmd(startTime);
    if (!m || !ref) return null;
    const birth = toJakartaYmd(`${m[1]}-${m[2]}-${m[3]}`);
    if (!birth) return null;
    const [by, bm, bd] = birth.split('-').map(Number);
    const [ry, rm, rd] = ref.split('-').map(Number);
    age = ry - by;
    if (rm < bm || (rm === bm && rd < bd)) age -= 1;
  } else {
    const n = Number(String(raw).trim().replace(',', '.'));
    if (!Number.isFinite(n)) return null;
    age = Math.floor(n);
  }
  return age >= 0 && age <= 120 ? age : null;
}

function questionLabel(q) {
  return shortText(q && q.text);
}

/**
 * Kompilasi kategori pembanding (baris tabel).
 * @returns {{ ok: true, id, label, questionId, questionText, kind,
 *             categories: Array<{key,label,note}>, classify(answerRow, resp): string|null }
 *          | { ok: false, warning }}
 */
function compileBreakdown(bd, questionsById) {
  const src = (bd && bd.source) || {};
  const q = questionsById instanceof Map ? questionsById.get(src.question_id) : null;
  const ctx = { breakdown_id: bd && bd.id, question_id: src.question_id };
  if (!q) {
    return { ok: false, warning: issue('config_question_missing', 'warning', fillMessage(MESSAGES.config_question_missing, { role: ROLE_BREAKDOWN }), { context: { ...ctx, role: 'breakdown' } }) };
  }
  const allowed = BREAKDOWN_TYPES[src.kind];
  if (!allowed || !allowed.includes(q.type)) {
    return { ok: false, warning: issue('crosstab_source_invalid', 'warning', fillMessage(MESSAGES.crosstab_source_invalid, { q: questionLabel(q), role: ROLE_BREAKDOWN }), { context: ctx }) };
  }
  const base = { ok: true, id: bd.id, label: String(bd.label || bd.id), questionId: q.id, questionText: q.text, kind: src.kind };

  if (src.kind === 'question') {
    const isScale = q.type === 'rating_scale';
    const keyOf = (row) => {
      const k = toBucketKey(rawValue(row));
      if (k == null) return null;
      return isScale ? numericKey(k) : k;
    };
    if (Array.isArray(src.groups) && src.groups.length) {
      const groupOf = new Map();
      src.groups.forEach((g, i) => (g.values || []).forEach((v) => {
        const k = isScale ? numericKey(String(v)) : String(v);
        if (!groupOf.has(k)) groupOf.set(k, `g${i}`);
      }));
      const categories = src.groups.map((g, i) => ({ key: `g${i}`, label: String(g.label), note: null }));
      const rest = typeof src.rest_label === 'string' && src.rest_label.trim() ? src.rest_label.trim() : null;
      if (rest) categories.push({ key: '__rest__', label: rest, note: null });
      return {
        ...base,
        categories,
        classify(row) {
          const k = keyOf(row);
          if (k == null) return null;
          if (groupOf.has(k)) return groupOf.get(k);
          return rest ? '__rest__' : null;
        },
      };
    }
    const cats = questionCategories(q).categories
      .filter((c) => !c.orphan && (c.key !== OTHER_KEY || q.allow_other));
    const keys = new Set(cats.map((c) => c.key));
    return {
      ...base,
      categories: cats.map((c) => ({ key: c.key, label: c.label, note: null })),
      classify(row) {
        const k = keyOf(row);
        return k != null && keys.has(k) ? k : null;
      },
    };
  }

  if (src.kind === 'province_region') {
    const scheme = src.scheme === 'custom' ? null : REGION_SCHEMES[src.scheme] || REGION_SCHEMES.populi4;
    const groups = scheme
      ? scheme.groups
      : (Array.isArray(src.groups) ? src.groups : []).map((g, i) => ({
        key: g.key || `r${i}`, label: String(g.label), note: g.note || null, provinces: (g.provinces || []).map((p) => normalizeProvince(p)),
      }));
    const labelMap = q.type === 'single_choice' ? buildLabelMap(q) : null;
    const provinceOf = (row) => {
      if (!row) return null;
      if (q.type === 'indonesia_region') {
        const obj = row.answer_json && typeof row.answer_json === 'object' ? row.answer_json : {};
        return obj.province_name ? normalizeProvince(obj.province_name) : null;
      }
      const k = toBucketKey(rawValue(row));
      if (k == null || k === OTHER_BUCKET) return null;
      return normalizeProvince(labelMap[k] != null ? labelMap[k] : k);
    };
    return {
      ...base,
      categories: groups.map((g) => ({ key: g.key, label: String(g.label), note: g.note || null })),
      classify(row) {
        return groupForProvince(groups, provinceOf(row));
      },
    };
  }

  // age_bands
  const bands = Array.isArray(src.bands) ? src.bands : [];
  return {
    ...base,
    categories: bands.map((b, i) => ({ key: `b${i}`, label: String(b.label), note: null })),
    classify(row, resp) {
      const age = parseAge(row, q.type, resp && resp.start_time);
      if (age === null) return null;
      const i = bands.findIndex((b) => age >= b.min && (b.max === null || b.max === undefined || age <= b.max));
      return i >= 0 ? `b${i}` : null;
    },
  };
}

/**
 * Kompilasi target (kolom tabel).
 * @returns {{ ok: true, questionId, matrixRow, kind, multi, text, type, title,
 *             columns: Array<{key,label,tag,polarity}>, subEnd: number, keysOf(answerRow): string[],
 *             likert: {positive_keys, negative_keys}|null } | { ok: false, warning }}
 */
function compileTarget(target, questionsById) {
  const t = target || {};
  const q = questionsById instanceof Map ? questionsById.get(t.question_id) : null;
  const ctx = { question_id: t.question_id };
  if (!q) {
    return { ok: false, warning: issue('config_question_missing', 'warning', fillMessage(MESSAGES.config_question_missing, { role: ROLE_TARGET }), { context: { ...ctx, role: 'target' } }) };
  }
  if (!TARGET_TYPES.includes(q.type)) {
    return { ok: false, warning: issue('crosstab_source_invalid', 'warning', fillMessage(MESSAGES.crosstab_source_invalid, { q: questionLabel(q), role: ROLE_TARGET }), { context: ctx }) };
  }
  const isMatrix = q.type === 'matrix';
  const qc = questionCategories(q);
  const matrixRow = isMatrix ? (typeof t.matrix_row === 'string' ? t.matrix_row : null) : null;
  if (isMatrix && (!matrixRow || !(qc.rows || []).includes(matrixRow))) {
    return { ok: false, warning: issue('crosstab_matrix_row', 'warning', fillMessage(MESSAGES.crosstab_matrix_row, { row: matrixRow || '', q: questionLabel(q) }), { context: { ...ctx, matrix_row: matrixRow } }) };
  }
  const kind = qc.kind;
  const cats = qc.categories.filter((c) => !c.orphan);
  const ordered = orderColumns(cats, kind);
  const isScale = q.type === 'rating_scale';
  const multi = q.type === 'multiple_choice';

  // Kelompok kolom: satu kolom per kelompok di posisi anggota pertamanya.
  const groups = Array.isArray(t.column_groups) && t.column_groups.length ? t.column_groups : null;
  const groupOf = new Map();
  if (groups) {
    groups.forEach((g, i) => (g.values || []).forEach((v) => {
      const k = isScale ? numericKey(String(v)) : String(v);
      if (!groupOf.has(k)) groupOf.set(k, `g${i}`);
    }));
  }
  const columns = [];
  const placed = new Set();
  let subEnd = 0;
  ordered.categories.forEach((c) => {
    const isSub = c.tag == null;
    const gk = groupOf.get(c.key);
    if (gk) {
      if (!placed.has(gk)) {
        placed.add(gk);
        const g = groups[Number(gk.slice(1))];
        columns.push({ key: gk, label: String(g.label), tag: null, polarity: null });
        if (isSub) subEnd = columns.length;
      }
      return;
    }
    columns.push({ key: c.key, label: c.label, tag: c.tag == null ? null : c.tag, polarity: c.polarity == null ? null : c.polarity });
    if (isSub) subEnd = columns.length;
  });
  // Kelompok yang semua anggotanya tidak dikenal tetap jadi kolom (di akhir bagian substantif).
  if (groups) {
    groups.forEach((g, i) => {
      const gk = `g${i}`;
      if (placed.has(gk)) return;
      placed.add(gk);
      columns.splice(subEnd, 0, { key: gk, label: String(g.label), tag: null, polarity: null });
      subEnd += 1;
    });
  }

  const toKey = (raw) => {
    const k = toBucketKey(raw);
    if (k == null) return null;
    const kk = isScale ? numericKey(k) : k;
    return groupOf.get(kk) || kk;
  };
  const keysOf = (row) => {
    if (!row) return [];
    if (isMatrix) {
      const obj = row.answer_json && typeof row.answer_json === 'object' ? row.answer_json : {};
      const k = toKey(obj[matrixRow]);
      return k == null ? [] : [k];
    }
    if (multi) {
      const vals = Array.isArray(row.answer_json) ? row.answer_json : [];
      const set = new Set();
      for (const v of vals) {
        const k = toKey(v);
        if (k != null) set.add(k);
      }
      return [...set];
    }
    const k = toKey(rawValue(row));
    return k == null ? [] : [k];
  };

  let likert = null;
  if (!groups && ordered.order_mode === 'likert') {
    const pos = columns.filter((c) => c.polarity > 0).map((c) => c.key);
    const neg = columns.filter((c) => c.polarity < 0).map((c) => c.key);
    if (pos.length && neg.length) likert = { positive_keys: pos, negative_keys: neg };
  }
  return {
    ok: true,
    questionId: q.id,
    matrixRow,
    kind,
    multi,
    text: q.text,
    type: q.type,
    title: typeof t.title === 'string' && t.title.trim() ? t.title.trim() : null,
    columns,
    subEnd,
    keysOf,
    likert,
  };
}

/**
 * Akumulator tabel silang sekali jalan.
 * @param {Array<CompiledTarget & { breakdownIds: string[] }>} targets
 * @param {Array<CompiledBreakdown>} breakdowns
 * @param {{ lowN: number, minNDisplay: number, markLowN: boolean }} settings
 * @returns {{ addResponse(answers: Map<string,object>, resp: {start_time}): void,
 *             finalize(): CrosstabTable[], breakdownCounts(): Array, warnings(): Issue[] }}
 */
function createCrosstabAccumulator(targets, breakdowns, settings = {}) {
  const lowN = Number.isInteger(settings.lowN) ? settings.lowN : 30;
  const minNDisplay = Number.isInteger(settings.minNDisplay) ? settings.minNDisplay : 0;
  const markLowN = settings.markLowN !== false;
  const bds = (Array.isArray(breakdowns) ? breakdowns : []).filter((b) => b && b.ok);
  const bdById = new Map(bds.map((b) => [b.id, b]));
  const bdState = bds.map((bd) => ({ bd, total: 0, unclassified: 0, n: new Map() }));
  const extraWarnings = [];

  const tState = (Array.isArray(targets) ? targets : []).filter((t) => t && t.ok).map((t) => {
    const ids = [];
    for (const id of Array.isArray(t.breakdownIds) ? t.breakdownIds : []) {
      const bd = bdById.get(id);
      if (!bd || ids.includes(id)) continue;
      if (bd.questionId === t.questionId) {
        extraWarnings.push(issue('crosstab_same_question', 'warning', fillMessage(MESSAGES.crosstab_same_question, { bd: bd.label, q: shortText(t.text) }), {
          context: { question_id: t.questionId, breakdown_id: id },
        }));
        continue;
      }
      ids.push(id);
    }
    return {
      t,
      ids,
      baseN: 0,
      base: new Map(),
      known: new Set(t.columns.map((c) => c.key)),
      orphans: [],
      cells: new Map(ids.map((id) => [id, { unclassified: 0, cats: new Map() }])),
    };
  });

  function addResponse(answers, resp) {
    const get = (qid) => (answers instanceof Map ? answers.get(qid) : undefined);
    const cat = new Map();
    for (const s of bdState) {
      const c = s.bd.classify(get(s.bd.questionId), resp || {});
      s.total += 1;
      if (c == null) s.unclassified += 1;
      else bump(s.n, c);
      cat.set(s.bd.id, c);
    }
    for (const ts of tState) {
      const keys = ts.t.keysOf(get(ts.t.questionId));
      if (!keys.length) continue;
      ts.baseN += 1;
      for (const k of keys) {
        bump(ts.base, k);
        if (!ts.known.has(k)) {
          ts.known.add(k);
          ts.orphans.push(k);
        }
      }
      for (const id of ts.ids) {
        const c = cat.get(id);
        const cell = ts.cells.get(id);
        if (c == null) {
          cell.unclassified += 1;
          continue;
        }
        let x = cell.cats.get(c);
        if (!x) {
          x = { n: 0, counts: new Map() };
          cell.cats.set(c, x);
        }
        x.n += 1;
        for (const k of keys) bump(x.counts, k);
      }
    }
  }

  function finalColumns(ts) {
    const cols = ts.t.columns.map((c) => ({ ...c }));
    let subEnd = ts.t.subEnd;
    // Kunci teramati di luar definisi: substantif di akhir bagian substantif,
    // "Lainnya" sebelum jawaban non-substantif.
    for (const k of ts.orphans) {
      if (k === OTHER_KEY) {
        const firstBottom = cols.findIndex((c) => BOTTOM_TAGS.includes(c.tag));
        const at = firstBottom >= 0 ? firstBottom : cols.length;
        cols.splice(at, 0, { key: k, label: OTHER_LABEL, tag: 'OTHER', polarity: null });
      } else {
        cols.splice(subEnd, 0, { key: k, label: k, tag: null, polarity: null });
        subEnd += 1;
      }
    }
    return cols;
  }

  function finalize() {
    const tables = [];
    for (const ts of tState) {
      const t = ts.t;
      const cols = finalColumns(ts);
      const posIdx = t.likert ? t.likert.positive_keys.map((k) => cols.findIndex((c) => c.key === k)) : null;
      const negIdx = t.likert ? t.likert.negative_keys.map((k) => cols.findIndex((c) => c.key === k)) : null;
      const valuesOf = (counts, n) => cols.map((c) => pct1(counts.get(c.key) || 0, n));
      const sums = (values) => (t.likert
        ? { positive_sum: displaySum(values, posIdx), negative_sum: displaySum(values, negIdx) }
        : { positive_sum: null, negative_sum: null });
      const baseValues = valuesOf(ts.base, ts.baseN);
      const baseline = {
        n: ts.baseN,
        values: baseValues,
        total: !t.multi && ts.baseN > 0 ? 100 : null,
        ...sums(baseValues),
      };
      for (const id of ts.ids) {
        const bd = bdById.get(id);
        const cell = ts.cells.get(id);
        const rows = [];
        const empty = [];
        for (const c of bd.categories) {
          const x = cell.cats.get(c.key);
          const n = x ? x.n : 0;
          if (n === 0) {
            empty.push(c.label);
            continue;
          }
          const suppressed = minNDisplay > 0 && n < minNDisplay;
          const values = suppressed ? cols.map(() => null) : valuesOf(x.counts, n);
          rows.push({
            key: c.key,
            label: c.label,
            note: c.note == null ? null : c.note,
            n,
            values,
            total: suppressed || t.multi ? null : 100,
            low_n: n < lowN,
            suppressed,
            ...(suppressed ? { positive_sum: null, negative_sum: null } : sums(values)),
          });
        }
        const lowPresent = rows.some((r) => r.low_n);
        tables.push({
          id: `${t.questionId}:${id}`,
          slide_key: slideKey.crosstab(t.questionId, id),
          target: { question_id: t.questionId, text: t.text, type: t.type, matrix_row: t.matrixRow, title: t.title },
          breakdown: { id, label: bd.label },
          title: `KATEGORI ${toUpperId(bd.label)}: INDIKATIF`,
          columns: cols.map((c) => ({ key: c.key, label: c.label, tag: c.tag == null ? null : c.tag })),
          has_total: !t.multi,
          baseline,
          rows,
          likert: t.likert ? { positive_keys: [...t.likert.positive_keys], negative_keys: [...t.likert.negative_keys] } : null,
          unclassified_n: cell.unclassified,
          empty_categories: empty,
          low_n_threshold: lowN,
          low_n_present: lowPresent,
          mark_low_n: markLowN,
          notes: lowPresent && markLowN ? [`* n < ${lowN}: sangat indikatif.`] : [],
        });
      }
    }
    return tables;
  }

  function breakdownCounts() {
    return bdState.map((s) => ({
      breakdown_id: s.bd.id,
      total: s.total,
      unclassified: s.unclassified,
      categories: s.bd.categories.map((c) => ({ key: c.key, label: c.label, note: c.note == null ? null : c.note, n: s.n.get(c.key) || 0 })),
    }));
  }

  function warnings() {
    const out = [...extraWarnings];
    for (const s of bdState) {
      if (s.unclassified > 0) {
        out.push(issue('crosstab_unclassified', 'info', fillMessage(MESSAGES.crosstab_unclassified, {
          n: s.unclassified, q: shortText(s.bd.questionText), bd: s.bd.label,
        }), { context: { breakdown_id: s.bd.id, n: s.unclassified } }));
      }
      const small = s.bd.categories.filter((c) => {
        const n = s.n.get(c.key) || 0;
        return n > 0 && n < lowN;
      });
      if (small.length) {
        out.push(issue('crosstab_low_n', 'info', fillMessage(MESSAGES.crosstab_low_n, {
          cats: joinId(small.map((c) => c.label)), bd: s.bd.label, t: lowN,
        }), { context: { breakdown_id: s.bd.id, keys: small.map((c) => c.key), threshold: lowN } }));
      }
    }
    return out;
  }

  return { addResponse, finalize, breakdownCounts, warnings };
}

module.exports = {
  BREAKDOWN_TYPES,
  TARGET_TYPES,
  parseAge,
  compileBreakdown,
  compileTarget,
  createCrosstabAccumulator,
};
