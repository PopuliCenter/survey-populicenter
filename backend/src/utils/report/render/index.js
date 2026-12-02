/**
 * report/render/index.js — DeckSpec → PPTX Buffer (PLAN §3.9, WP3).
 *
 *   renderReport(deck, { loadUpload }) → Promise<{ buffer, warnings }>
 *
 * Alur: validateDeckSpec → renderDeck (pptxgenjs) → buildPatchPlan →
 * postProcessPptx (JSZip). Deck yang tidak valid → Error (rute membalas 500
 * "Gagal menyusun laporan"). Peringatan berbentuk Issue (PLAN §3.8).
 *
 * pptxgenjs tidak bisa jalan di VM Jest; tes rute memalsukan modul ini, dan
 * renderer asli diuji lewat proses anak (tests/unit/report/renderSmoke.test.js).
 */
'use strict';

const { validateDeckSpec, layoutIssue } = require('../layout');
const { renderDeck } = require('./renderPptx');
const { buildPatchPlan } = require('./patchPlan');
const { postProcessPptx } = require('./postProcess');

/**
 * @param {object} deck DeckSpec (PLAN §3.7)
 * @param {{loadUpload?: (key: string) => Promise<Buffer>, assetsDir?: string}} [opts]
 * @returns {Promise<{buffer: Buffer, warnings: object[]}>}
 */
async function renderReport(deck, opts = {}) {
  const errs = validateDeckSpec(deck);
  if (errs.length) {
    const err = new Error(`DeckSpec tidak valid: ${errs.slice(0, 5).join('; ')}`);
    err.code = 'DECK_INVALID';
    err.details = errs;
    throw err;
  }
  const rendered = await renderDeck(deck, { loadUpload: opts.loadUpload || null, ...(opts.assetsDir ? { assetsDir: opts.assetsDir } : {}) });
  const plan = buildPatchPlan(deck, rendered.masterIndex);
  const post = await postProcessPptx(rendered.buffer, plan, { issue: (code, params) => layoutIssue(code, params) });
  return { buffer: post.buffer, warnings: [...rendered.warnings, ...post.warnings], stats: post.stats };
}

module.exports = { renderReport };
