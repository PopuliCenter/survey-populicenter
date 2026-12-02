/**
 * report/data/suggestBreakdowns.js — saran kategori pembanding tabel silang dari
 * teks & opsi pertanyaan (data §5.3). Murni.
 */
'use strict';

const { normalizeQuestionText, normalizeLabel, nonsubstantiveTag } = require('./textMatch');
const { normalizeProvince } = require('../../province');
const { PROVINCES_38 } = require('./regions');
const { DEFAULT_AGE_BANDS } = require('./configSchema');

const PROVINCE_SET = new Set(PROVINCES_38);

const EDUCATION_GROUPS = Object.freeze([
  { label: 'SD ke bawah', re: /tidak sekolah|belum sekolah|tidak tamat|\bsd\b|sederajat sd|\bmi\b|paket a/ },
  { label: 'SMP', re: /smp|sltp|\bmts\b|paket b/ },
  { label: 'SMA', re: /sma|slta|smk|\bma\b|paket c/ },
  { label: 'Akademi/Diploma/Perguruan Tinggi', re: /\bd[1-4]\b|diploma|akademi|\bs[1-3]\b|sarjana|perguruan tinggi|universitas|magister|doktor|pascasarjana/ },
]);

function options(q) {
  return Array.isArray(q.options)
    ? q.options.filter((o) => o && typeof o === 'object' && 'value' in o).map((o) => ({ value: String(o.value), label: String(o.label != null ? o.label : o.value) }))
    : [];
}

/**
 * Kelompok pendidikan dari opsi: tiap opsi masuk kelompok pertama yang cocok;
 * opsi DK/RF atau yang tidak cocok dilewati. null bila < 2 kelompok terisi.
 * @returns {Array<{label: string, values: string[]}>|null}
 */
function suggestEducationGroups(opts) {
  const list = Array.isArray(opts) ? opts : [];
  const groups = EDUCATION_GROUPS.map((g) => ({ label: g.label, values: [] }));
  for (const o of list) {
    if (!o || typeof o !== 'object') continue;
    const norm = normalizeLabel(o.label != null ? o.label : o.value);
    if (nonsubstantiveTag(norm, String(o.value))) continue;
    const i = EDUCATION_GROUPS.findIndex((g) => g.re.test(norm));
    if (i >= 0) groups[i].values.push(String(o.value));
  }
  const filled = groups.filter((g) => g.values.length > 0);
  return filled.length >= 2 ? filled : null;
}

function isProvinceList(q) {
  const opts = options(q);
  if (opts.length < 2) return false;
  const hits = opts.filter((o) => PROVINCE_SET.has(normalizeProvince(o.label))).length;
  return hits / opts.length >= 0.8;
}

function hasGenderOptions(q) {
  const norms = new Set(options(q).map((o) => normalizeLabel(o.label)));
  return norms.has('laki laki') && norms.has('perempuan');
}

/** Aturan dalam urutan tabel data §5.3. Satu saran per pertanyaan; satu pertanyaan per id. */
const RULES = [
  {
    id: 'bd_gender',
    label: 'Jenis Kelamin',
    test: (q, text) => q.type === 'single_choice' && (/jenis kelamin|gender|kelamin/.test(text) || hasGenderOptions(q)),
    source: (q) => ({ kind: 'question', question_id: q.id, groups: null, rest_label: null }),
  },
  {
    id: 'bd_region',
    label: 'Wilayah',
    test: (q, text) => q.type === 'indonesia_region' || (q.type === 'single_choice' && /provinsi/.test(text) && isProvinceList(q)),
    source: (q) => ({ kind: 'province_region', question_id: q.id, scheme: 'populi4', groups: null }),
  },
  {
    id: 'bd_age',
    label: 'Kelompok Usia',
    test: (q, text) => /usia|umur|tanggal lahir|tgl lahir/.test(text) && ['numeric_scale', 'short_text', 'date', 'single_choice'].includes(q.type),
    source: (q) => (q.type === 'single_choice'
      ? { kind: 'question', question_id: q.id, groups: null, rest_label: null }
      : { kind: 'age_bands', question_id: q.id, bands: DEFAULT_AGE_BANDS.map((b) => ({ ...b })) }),
  },
  {
    id: 'bd_edu',
    label: 'Pendidikan',
    test: (q, text) => q.type === 'single_choice' && /pendidikan/.test(text),
    source: (q) => ({ kind: 'question', question_id: q.id, groups: suggestEducationGroups(q.options), rest_label: null }),
  },
  {
    id: 'bd_religion',
    label: 'Agama',
    test: (q, text) => q.type === 'single_choice' && /agama/.test(text),
    source: (q) => ({ kind: 'question', question_id: q.id, groups: null, rest_label: null }),
  },
  {
    id: 'bd_party',
    label: 'Pilihan Partai',
    test: (q, text) => q.type === 'single_choice' && /partai/.test(text),
    source: (q) => ({ kind: 'question', question_id: q.id, groups: null, rest_label: null }),
  },
  {
    id: 'bd_urban',
    label: 'Perkotaan/Perdesaan',
    test: (q, text) => q.type === 'single_choice' && /perkotaan|perdesaan|desa|kota/.test(text),
    source: (q) => ({ kind: 'question', question_id: q.id, groups: null, rest_label: null }),
  },
];

/**
 * Saran kategori pembanding. Pertanyaan di `demographics` diperiksa lebih dulu,
 * lalu sisanya urut order_index. Hanya kecocokan pertama per id yang dipakai.
 * @param {Array<{id,text,type,order_index,options}>} questions
 * @param {{ demographics?: string[] }} [opts]
 * @returns {Array<{ id: string, label: string, question_id: string, source: object }>}
 */
function suggestBreakdowns(questions, { demographics = [] } = {}) {
  const list = (Array.isArray(questions) ? questions : []).filter(Boolean);
  const demo = Array.isArray(demographics) ? demographics.map(String) : [];
  const rank = (q) => {
    const i = demo.indexOf(String(q.id));
    return i >= 0 ? i : Infinity;
  };
  const ordered = list
    .map((q, i) => ({ q, i }))
    .sort((a, b) => {
      const ra = rank(a.q);
      const rb = rank(b.q);
      if (ra !== rb) return ra - rb;
      const oa = Number(a.q.order_index) || 0;
      const ob = Number(b.q.order_index) || 0;
      return (oa - ob) || (a.i - b.i);
    })
    .map((x) => x.q);
  const used = new Set();
  const out = [];
  for (const q of ordered) {
    const text = normalizeQuestionText(q.text);
    const rule = RULES.find((r) => !used.has(r.id) && r.test(q, text));
    if (!rule) continue;
    used.add(rule.id);
    out.push({ id: rule.id, label: rule.label, question_id: q.id, source: rule.source(q) });
  }
  const order = RULES.map((r) => r.id);
  return out.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
}

module.exports = { suggestBreakdowns, suggestEducationGroups, isProvinceList };
