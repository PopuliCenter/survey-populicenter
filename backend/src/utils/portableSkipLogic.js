'use strict';

/**
 * portableSkipLogic — skip logic yang bisa dipindah antar survei.
 *
 * Di DB, aturan lompat merujuk ID pertanyaan. Di berkas ekspor/impor rujukannya
 * urutan pertanyaan DI BERKAS ITU, mulai 1:
 *   { conditions: [{ question_no, operator, value }], action: 'jump_to', target_no }
 */

const OPERATORS = ['equals', 'not_equals', 'contains', 'greater_than', 'less_than', 'is_answered', 'is_empty'];
const VALUELESS = ['is_answered', 'is_empty'];

const conditionsOf = (rule) => {
  if (Array.isArray(rule.conditions) && rule.conditions.length) return rule.conditions;
  return rule.condition ? [rule.condition] : [];
};

const isComplete = (c) => !!c.question_no && (VALUELESS.includes(c.operator) || c.value !== '');

/**
 * DB → berkas. Aturan yang memang tak pernah berlaku ditinggalkan (merujuk
 * pertanyaan terhapus, belum lengkap, atau lompat mundur), agar hasil ekspor
 * selalu bisa diimpor lagi.
 * @param {number} ownNumber urutan pertanyaan pemilik aturan (mulai 1)
 */
function toPortable(skipLogic, numberById, ownNumber) {
  if (!Array.isArray(skipLogic)) return null;
  const rules = [];
  for (const rule of skipLogic) {
    const target = numberById.get(rule.target_question_id);
    const conditions = conditionsOf(rule).map((c) => ({
      question_no: numberById.get(c.question_id), operator: c.operator, value: c.value ?? '',
    }));
    if (!target || target <= ownNumber || !conditions.length || !conditions.every(isComplete)) continue;
    rules.push({ conditions, action: 'jump_to', target_no: target });
  }
  return rules.length ? rules : null;
}

/**
 * Berkas → DB.
 * @param {*} rules    skip_logic portabel pertanyaan ke-`index` (0-based)
 * @param {string[]} ids  ID baru, sejajar dengan urutan di berkas
 * @returns {{ error: string } | { skipLogic: Array|null }}
 */
function fromPortable(rules, index, ids) {
  if (rules === undefined || rules === null) return { skipLogic: null };
  if (!Array.isArray(rules)) return { error: 'aturan lompat tidak valid' };
  const isPosition = (n) => Number.isInteger(n) && n >= 1 && n <= ids.length;
  const out = [];
  for (const rule of rules) {
    if (!rule || !isPosition(rule.target_no)) return { error: 'tujuan lompat tidak ditemukan' };
    if (rule.target_no - 1 <= index) return { error: 'tujuan lompat harus setelah pertanyaan ini' };
    if (!Array.isArray(rule.conditions) || !rule.conditions.length) return { error: 'aturan lompat tidak punya syarat' };
    const conditions = [];
    for (const c of rule.conditions) {
      if (!c || !isPosition(c.question_no)) return { error: 'syarat lompat merujuk pertanyaan yang tidak ada' };
      if (!OPERATORS.includes(c.operator)) return { error: 'tanda di syarat lompat tidak dikenal' };
      const value = c.value === undefined || c.value === null ? '' : String(c.value);
      if (!VALUELESS.includes(c.operator) && value === '') return { error: 'syarat lompat belum punya nilai' };
      conditions.push({ question_id: ids[c.question_no - 1], operator: c.operator, value });
    }
    // `condition` (format lama) ikut diisi, sama dengan yang disimpan SkipLogicEditor.
    out.push({ conditions, condition: conditions[0], action: 'jump_to', target_question_id: ids[rule.target_no - 1] });
  }
  return { skipLogic: out.length ? out : null };
}

module.exports = { toPortable, fromPortable };
