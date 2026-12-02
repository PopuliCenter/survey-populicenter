#!/usr/bin/env node
/**
 * smoke-render.cjs — uji asap renderer laporan v2 di proses Node sungguhan
 * (pptxgenjs tidak bisa jalan di VM Jest). Dipanggil renderSmoke.test.js.
 *
 *   node scripts/report/smoke-render.cjs --fixture tests/fixtures/report/model-online.json [--out deck.pptx] [--json]
 *   node scripts/report/smoke-render.cjs --deck tests/fixtures/report/deck.min.json [--out deck.pptx] [--json]
 *
 * --fixture: ReportModel → layoutDeck → validateDeckSpec → renderReport → validatePptxBuffer.
 *   Kunci tambahan (diabaikan validateReportModel):
 *     "uploads":  { "<uploadKey>": "<base64>" }   — sumber loadUpload (gambar sampul kustom)
 *     "variants": [ { "name", "slides": [SlideModel…], "chrome"? } ] — deck tambahan
 *                 dengan slide pengganti (mis. variasi peta sampul; satu sampul per deck).
 * --deck: DeckSpec siap render (tanpa tata letak).
 * --out: tulis PPTX (varian: <out>-<name>.pptx) untuk diperiksa manual (render-png.ps1).
 * Keluaran: JSON ringkasan di stdout; kode keluar 0 bila semua pemeriksaan lolos, 1 bila tidak.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const BACKEND = path.join(__dirname, '..', '..');
const { layoutDeck, validateDeckSpec } = require(path.join(BACKEND, 'src', 'utils', 'report', 'layout'));
const { renderReport } = require(path.join(BACKEND, 'src', 'utils', 'report', 'render'));
const { validatePptxBuffer } = require('./lib/validatePptx.cjs');

function parseArgs(argv) {
  const out = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--fixture' || a === '--deck' || a === '--out') out[a.slice(2)] = argv[++i];
    else throw new Error(`argumen tidak dikenal: ${a}`);
  }
  if (!out.fixture === !out.deck) throw new Error('pakai tepat satu dari --fixture <model.json> atau --deck <deck.json>');
  return out;
}

function variantOut(out, name) {
  if (!out) return null;
  const ext = path.extname(out) || '.pptx';
  return `${out.slice(0, out.length - path.extname(out).length)}-${name}${ext}`;
}

async function runOne({ name, deck, loadUpload, out }) {
  const errs = validateDeckSpec(deck);
  if (errs.length) return { name, ok: false, errors: errs.map((e) => `validateDeckSpec: ${e}`), checks: { deckSpec: false } };
  const t0 = Date.now();
  const { buffer, warnings, stats } = await renderReport(deck, { loadUpload });
  const ms = Date.now() - t0;
  if (out) fs.writeFileSync(out, buffer);
  const v = await validatePptxBuffer(buffer, deck);
  return {
    name,
    ok: v.ok,
    slides: v.summary.slides,
    charts: v.summary.charts,
    tables: v.summary.tables,
    media: v.summary.media,
    bytes: buffer.length,
    ms,
    warnings: warnings.map((w) => w.code),
    layoutWarnings: (deck.warnings || []).map((w) => w.code),
    stats,
    checks: { deckSpec: true, ...v.checks },
    errors: v.errors,
    ...(out ? { out } : {}),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const results = [];
  if (args.deck) {
    const deck = JSON.parse(fs.readFileSync(args.deck, 'utf8'));
    results.push(await runOne({ name: 'deck', deck, loadUpload: null, out: args.out || null }));
  } else {
    const model = JSON.parse(fs.readFileSync(args.fixture, 'utf8'));
    const uploads = model.uploads && typeof model.uploads === 'object' ? model.uploads : {};
    const loadUpload = async (key) => {
      if (!Object.prototype.hasOwnProperty.call(uploads, key)) throw new Error(`upload tidak ada: ${key}`);
      return Buffer.from(uploads[key], 'base64');
    };
    const decks = [{ name: 'main', model }];
    for (const v of Array.isArray(model.variants) ? model.variants : []) {
      decks.push({ name: v.name, model: { ...model, chrome: v.chrome || model.chrome, slides: v.slides } });
    }
    for (const d of decks) {
      const { deck } = layoutDeck(d.model);
      const out = d.name === 'main' ? (args.out || null) : variantOut(args.out, d.name);
      results.push(await runOne({ name: d.name, deck, loadUpload, out }));
    }
  }
  const main0 = results[0];
  const summary = {
    ok: results.every((r) => r.ok),
    slides: main0.slides,
    charts: main0.charts,
    tables: main0.tables,
    bytes: main0.bytes,
    warnings: main0.warnings,
    checks: main0.checks,
    decks: results,
  };
  if (args.json) process.stdout.write(`${JSON.stringify(summary)}\n`);
  else process.stdout.write(`${JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((err) => {
  process.stdout.write(`${JSON.stringify({ ok: false, error: String(err && err.stack ? err.stack : err) })}\n`);
  process.exitCode = 1;
});
