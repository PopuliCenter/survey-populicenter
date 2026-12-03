/**
 * questionMove.js — memindah pertanyaan di Builder (seret, panah, ketik nomor,
 * sisip). Murni, tanpa React/DOM.
 */
import { analyzeQuestionSkipLogic } from './skipLogicHints';

/**
 * @param {Array} questions  daftar TERURUT (order_index naik)
 * @param {string} id        pertanyaan yang dipindah
 * @param {number} toIndex   posisi tujuan (0-based) pada daftar hasil
 * @returns {{ questions: Array, changed: Array<{ id: string, order_index: number }> } | null}
 *          null bila tak ada yang berubah
 */
export function moveQuestion(questions, id, toIndex) {
  const from = questions.findIndex((q) => q.id === id);
  if (from === -1) return null;
  const to = Math.max(0, Math.min(questions.length - 1, toIndex));
  if (to === from) return null;

  const next = [...questions];
  next.splice(to, 0, ...next.splice(from, 1));

  // Nomor urut dirapatkan dari 0: sisa lubang bekas penghapusan ikut hilang.
  const renumbered = next.map((q, i) => (q.order_index === i ? q : { ...q, order_index: i }));
  const changed = renumbered
    .filter((q, i) => q !== next[i])
    .map(({ id: qid, order_index }) => ({ id: qid, order_index }));
  return { questions: renumbered, changed };
}

/**
 * Nomor (1-based, urutan baru) pertanyaan yang lompatannya JADI bermasalah
 * akibat perpindahan, misalnya karena tujuannya kini berada di atasnya.
 */
export function newlyBrokenJumps(before, after) {
  const count = (list) => new Map(
    list.map((q) => [q.id, analyzeQuestionSkipLogic(q, list).rules.filter((r) => r.warning).length]),
  );
  const old = count(before);
  const now = count(after);
  return after.flatMap((q, i) => (now.get(q.id) > (old.get(q.id) ?? 0) ? [i + 1] : []));
}
