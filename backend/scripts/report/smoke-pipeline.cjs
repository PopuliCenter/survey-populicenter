#!/usr/bin/env node
/**
 * smoke-pipeline.cjs — uji asap UJUNG-KE-UJUNG laporan v2 (PLAN §5 WP8 langkah 3)
 * di proses Node sungguhan (pptxgenjs tidak bisa jalan di VM Jest). Dipanggil
 * tests/unit/report/pipelineSmoke.test.js.
 *
 *   node scripts/report/smoke-pipeline.cjs [--out laporan.pptx] [--json]
 *
 * Alur (semua modul ASLI kecuali akses DB, yang diganti data sintetis WP1):
 *    1. syntheticDatabase / syntheticReportData({waves: 7, crosstabs: true})  (WP1, jalur murni)
 *    2. survei sintetis + pipeline-config.json (v2) → normalizeReportConfig strict (WP2) → tanpa galat
 *    3. ReportStats dari ReportData (cabang reportData collectReportStats; hitungan DB sintetis)
 *    4–9. createPipeline().buildDeckForSurvey: upgrade/normalisasi → narrateAll → resolveCoverMap →
 *       resolveReportConfig → composeMethodologyColumns → buildReportModel → layoutDeck + validateDeckSpec
 *   10. renderReport (WP3) dengan loadUpload tiruan
 *   11. validatePptxBuffer (WP3) + pemeriksaan WP8 di bawah
 * Diulang dengan pipeline-config-v1.json (lewat upgradeReportConfig).
 *
 * Pemeriksaan WP8 (deck v2): semua jenis slide ada; peta provinsi (custGeom) di sampul;
 * MAP_CREDIT di XML slide metodologi; tidak ada IPW/raking/DEFF di bagian XML mana pun;
 * BASELINE tabel silang berisi FF9900; grafik batang 7 seri: gelombang ini FF9300 (terakhir),
 * gelombang tertua D9D9D9 (pertama); ukuran < 3 MB; semua bagian XML well-formed (saxes).
 * Deck v1: config ter-upgrade, narasi & catatan metodologi lama ada, pembatas bagian lama ada.
 *
 * --out: tulis PPTX v2 ke berkas itu dan v1 ke "<nama>-v1.pptx" (periksa manual: render-png.ps1).
 * Keluaran: JSON ringkasan di stdout (baris terakhir); kode keluar 0 bila semua lolos, 1 bila tidak.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const BACKEND = path.join(__dirname, '..', '..');
const SRC = path.join(BACKEND, 'src', 'utils', 'report');
const FIX = path.join(BACKEND, 'tests', 'fixtures', 'report');

const JSZip = require(path.join(BACKEND, 'node_modules', 'jszip'));
const { syntheticDatabase, syntheticReportData } = require(path.join(FIX, 'reportDataSynthetic.js'));
const { createPipeline } = require(path.join(SRC, 'pipeline.js'));
const configMod = require(path.join(SRC, 'config'));
const { scheduleOf, designFromSettings } = require(path.join(SRC, 'config', 'stats.js'));
const layout = require(path.join(SRC, 'layout'));
const render = require(path.join(SRC, 'render'));
const { MAP_CREDIT, SLIDE_KINDS } = require(path.join(SRC, 'contracts.js'));
const {
  validatePptxBuffer, partText, chartPart, MAX_BYTES, WEIGHTING_RE,
} = require('./lib/validatePptx.cjs');

const NOW = new Date('2026-11-21T03:20:00.000Z');
const ADMIN = Object.freeze({ id: 'f1c2a3b4-0000-4000-8000-0000000000aa', role: 'admin', email: 'analis@example.org' });
/** PNG 1×1 (loadUpload tiruan; deck ini memakai peta geo, jadi tidak dipanggil). */
const PNG_1X1 = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64');

function parseArgs(argv) {
  const out = { json: false, out: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--json') out.json = true;
    else if (a === '--out') {
      out.out = argv[++i];
      if (!out.out) throw new Error('--out butuh nama berkas .pptx');
    } else throw new Error(`argumen tidak dikenal: ${a}`);
  }
  return out;
}

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(FIX, name), 'utf8'));
const clone = (x) => JSON.parse(JSON.stringify(x));

function variantOut(out, name) {
  if (!out) return null;
  const ext = path.extname(out);
  return `${out.slice(0, out.length - ext.length)}-${name}${ext || '.pptx'}`;
}

/** Survei sintetis (baris "DB") dengan report_config tertentu. */
function surveyRow(db, reportConfig) {
  const s = clone(db.surveys.find((x) => x.id === db.surveyId));
  return {
    ...s,
    start_date: '2026-11-15T17:00:00.000Z',
    end_date: '2026-11-19T16:59:59.000Z',
    report_config: reportConfig,
    region_targets: [{ province: 'JAWA BARAT', target: 600 }, { province: 'BANTEN', target: 300 }],
    field_tools_settings: {
      rt_selection: 'enabled', rt_selection_count: 2, gender_parity_lock: 'locked', audio_mode: 'required', gps_mode: 'required',
    },
  };
}

/** ReportStats dari ReportData — sama dengan cabang `reportData` collectReportStats (tanpa DB). */
function statsFrom(db, survey, reportData, questions) {
  const own = db.responses.filter((r) => r.survey_id === db.surveyId);
  const committedQn = (r) => r.questionnaire_number !== 'PENDING' && !r.questionnaire_number.startsWith('PENDING-');
  const fw = reportData.fieldwork && typeof reportData.fieldwork === 'object' ? { ...reportData.fieldwork } : null;
  if (fw) delete fw.labels;
  const target = (survey.region_targets || []).reduce((s, r) => s + (Number(r.target) || 0), 0);
  return {
    n_valid: Number.isInteger(reportData.n_valid) ? reportData.n_valid : 0,
    excluded_count: own.filter((r) => committedQn(r) && r.excluded).length,
    reviewed_count: 0,
    fieldwork: fw,
    schedule: scheduleOf(survey),
    province: reportData.province || null,
    target: target > 0 ? { total: target, source: 'region_targets' } : null,
    design: designFromSettings(survey.field_tools_settings, questions),
  };
}

/** Pipeline produksi dengan akses DB diganti data sintetis (semua modul lain asli). */
function pipelineFor(db, survey) {
  const questions = db.questions.filter((q) => q.survey_id === db.surveyId);
  const models = {
    Survey: { findByPk: async (id) => (id === survey.id ? clone(survey) : null) },
    Question: { findAll: async () => clone(questions) },
  };
  const data = {
    buildReportData: async (id, { config, include }) => {
      // Config efektif pipeline dipasang ke survei ini, lalu jalur murni WP1 (sama dengan buildReportData).
      const dbc = { ...db, surveys: db.surveys.map((s) => (s.id === id ? { ...s, report_config: config } : s)) };
      return syntheticReportData({ db: dbc, include });
    },
  };
  const config = {
    ...configMod,
    collectReportStats: async (sv, { reportData }) => statsFrom(db, sv, reportData, questions),
  };
  const mediaStorage = { getStream: async () => ({ stream: Readable.from([PNG_1X1]), size: PNG_1X1.length }) };
  const roleAllowed = (role, roles) => roles.includes(role) || (role === 'asisten_supervisor' && roles.includes('supervisor'));
  return createPipeline({
    models, data, config, layout, render, mediaStorage, roleAllowed, now: () => NOW,
  });
}

async function xmlParts(buffer) {
  const zip = await JSZip.loadAsync(buffer);
  const names = Object.keys(zip.files).filter((f) => !zip.files[f].dir && /\.(xml|rels)$/.test(f));
  const parts = {};
  for (const n of names) parts[n] = await zip.file(n).async('string');
  return parts;
}

const slideXml = (parts, i) => parts[`ppt/slides/slide${i + 1}.xml`] || '';
const slideRels = (parts, i) => parts[`ppt/slides/_rels/slide${i + 1}.xml.rels`] || '';

/** Warna isian setiap <c:ser> (spPr pertama di dalam seri) pada bagian grafik. */
function seriesFills(chartXml) {
  const out = [];
  const re = /<c:ser>([\s\S]*?)<\/c:ser>/g;
  let m;
  while ((m = re.exec(chartXml)) !== null) {
    const sp = /<c:spPr>[\s\S]*?<a:srgbClr val="([0-9A-Fa-f]{6})"/.exec(m[1]);
    out.push(sp ? sp[1].toUpperCase() : null);
  }
  return out;
}

/** Pemeriksaan WP8 khusus deck v2. */
function checkV2(deck, parts, buffer) {
  const checks = {};
  const errors = [];
  const ok = (name, cond, msg) => {
    checks[name] = !!cond;
    if (!cond) errors.push(`${name}: ${msg}`);
  };
  const slides = deck.slides;
  const kinds = [...new Set(slides.map((s) => s.kind))];
  const missing = SLIDE_KINDS.filter((k) => !kinds.includes(k));
  ok('allSlideKinds', missing.length === 0, `missing kinds ${missing.join(', ')}`);

  const coverIdx = slides.findIndex((s) => s.kind === 'cover');
  const mapEl = coverIdx >= 0 ? (slides[coverIdx].elements || []).find((e) => e.type === 'map') : null;
  ok('coverProvinceMap', !!mapEl && /<a:custGeom>/.test(slideXml(parts, coverIdx)),
    'cover has no map element / custGeom shape');

  const methIdx = slides.findIndex((s) => s.kind === 'methodology');
  ok('mapCreditInMethodology', methIdx >= 0 && partText(slideXml(parts, methIdx)).includes(MAP_CREDIT),
    'MAP_CREDIT not in methodology slide XML');
  ok('mapCreditNotOnCover', coverIdx >= 0 && !partText(slideXml(parts, coverIdx)).includes(MAP_CREDIT),
    'MAP_CREDIT drawn on the cover although the methodology slide exists');

  const weighted = Object.entries(parts).filter(([, x]) => WEIGHTING_RE.test(x)).map(([n]) => n);
  ok('noWeightingTerms', weighted.length === 0, `weighting terms in ${weighted.join(', ')}`);

  const xtIdx = slides.map((s, i) => (s.kind === 'crosstab' ? i : -1)).filter((i) => i >= 0);
  const baselineRows = xtIdx.flatMap((i) => (slideXml(parts, i).match(/<a:tr\b[\s\S]*?<\/a:tr>/g) || [])
    .filter((tr) => partText(tr).includes('BASELINE')));
  ok('crosstabBaselineFF9900', xtIdx.length > 0 && baselineRows.length >= xtIdx.length
    && baselineRows.every((tr) => /<a:srgbClr val="FF9900"\/>/.test(tr)), 'BASELINE row without FF9900 fill');

  // Grafik batang gelombang dengan 7 seri: tertua D9D9D9 (pertama) … gelombang ini FF9300 (terakhir).
  let bar7 = null;
  slides.forEach((s, i) => {
    for (const el of s.elements || []) {
      if (!bar7 && el.type === 'chart' && el.chart && el.chart.kind === 'bar' && Array.isArray(el.chart.series) && el.chart.series.length === 7) {
        bar7 = { i, el };
      }
    }
  });
  let fills = [];
  if (bar7) {
    const part = chartPart(slideXml(parts, bar7.i), slideRels(parts, bar7.i), bar7.el.name);
    fills = part ? seriesFills(parts[part] || '') : [];
  }
  ok('waveColors7', !!bar7 && fills.length === 7 && fills[0] === 'D9D9D9' && fills[6] === 'FF9300',
    `7-series bar chart fills ${JSON.stringify(fills)} (want D9D9D9 … FF9300)`);

  ok('customNarratives', slides.some((s) => s.narrative && s.narrative.key === 'q-arah' && s.narrative.is_custom)
    && slides.some((s) => s.narrative && s.narrative.key === 'xt:q-puas:bd_gender' && s.narrative.is_custom),
  'custom narratives (q-arah, xt:q-puas:bd_gender) not used');
  ok('size', buffer.length < MAX_BYTES, `${buffer.length} bytes >= 3 MB`);
  return { checks, errors, bar7: bar7 ? { slide: bar7.i + 1, fills } : null };
}

/** Pemeriksaan deck v1 (config lama di-upgrade). */
function checkV1(deck, parts, v1Config) {
  const checks = {};
  const errors = [];
  const ok = (name, cond, msg) => {
    checks[name] = !!cond;
    if (!cond) errors.push(`${name}: ${msg}`);
  };
  const allText = deck.slides.map((s, i) => partText(slideXml(parts, i))).join('\n');
  const narr = Object.values(v1Config.narratives);
  ok('v1Narratives', narr.every((t) => allText.includes(t)), 'old narratives missing from slides');
  ok('v1MethodologyNotes', v1Config.methodology.split('\n').every((l) => allText.includes(l)), 'old methodology notes missing');
  const sections = deck.slides.filter((s) => s.kind === 'section').map((s) => String(s.title || '').toUpperCase());
  const wanted = [...new Set(Object.values(v1Config.sections))].map((t) => t.toUpperCase());
  ok('v1Sections', wanted.every((t) => sections.some((s) => s.includes(t))), `section dividers ${JSON.stringify(sections)}`);
  const weighted = Object.entries(parts).filter(([, x]) => WEIGHTING_RE.test(x)).map(([n]) => n);
  ok('noWeightingTerms', weighted.length === 0, `weighting terms in ${weighted.join(', ')}`);
  return { checks, errors };
}

async function runVariant({ name, reportConfig, out, extraChecks }) {
  const db = syntheticDatabase({ waves: 7, crosstabs: true });
  const survey = surveyRow(db, reportConfig);
  const questions = db.questions.filter((q) => q.survey_id === db.surveyId);
  const ctx = { questions, surveyId: survey.id, now: NOW };

  // Langkah 2: config (v2 → strict tanpa galat; v1 → upgrade).
  const up = configMod.upgradeReportConfig(clone(reportConfig), ctx);
  const strict = reportConfig.version === 2 ? configMod.normalizeReportConfig(clone(reportConfig), ctx, { strict: true }) : null;

  // Langkah 4–9 (pipeline produksi).
  const t0 = Date.now();
  const pipeline = pipelineFor(db, survey);
  const built = await pipeline.buildDeckForSurvey(survey.id, { user: ADMIN });
  // Langkah 10: render dengan loadUpload tiruan.
  const loadUpload = async () => PNG_1X1;
  const { buffer, warnings: renderWarnings } = await render.renderReport(built.deck, { loadUpload });
  const ms = Date.now() - t0;
  if (out) fs.writeFileSync(out, buffer);

  // Langkah 11.
  const v = await validatePptxBuffer(buffer, built.deck);
  const parts = await xmlParts(buffer);
  const extra = extraChecks(built.deck, parts, buffer);
  const checks = { ...v.checks, ...extra.checks };
  const errors = [...v.errors, ...extra.errors];
  if (strict && strict.errors.length) {
    checks.configStrict = false;
    errors.push(`configStrict: ${strict.errors.map((e) => `${e.path} ${e.code}`).join('; ')}`);
  } else if (strict) checks.configStrict = true;
  if (reportConfig.version !== 2) {
    checks.v1Upgraded = up.upgraded === true && up.stored_version === 1;
    if (!checks.v1Upgraded) errors.push('v1Upgraded: config was not upgraded from v1');
  }
  const allWarnings = [...built.warnings, ...(renderWarnings || [])];
  checks.noErrorIssues = !allWarnings.some((w) => w && w.level === 'error');
  if (!checks.noErrorIssues) errors.push('noErrorIssues: deck warnings contain level "error"');

  return {
    name,
    ok: errors.length === 0,
    slides: built.deck.slides.length,
    estimated_count: built.resolved.slides.estimated_count,
    kinds: [...new Set(built.deck.slides.map((s) => s.kind))],
    charts: v.summary.charts,
    tables: v.summary.tables,
    media: v.summary.media,
    bytes: buffer.length,
    ms,
    cover_map: (built.model.slides.find((s) => s.kind === 'cover') || {}).map || null,
    warnings: allWarnings.map((w) => `${w.level}:${w.code}`),
    ...(extra.bar7 ? { bar7: extra.bar7 } : {}),
    checks,
    errors,
    ...(out ? { out } : {}),
  };
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const v2 = readJson('pipeline-config.json');
  const v1 = readJson('pipeline-config-v1.json');
  const results = [];
  results.push(await runVariant({
    name: 'v2', reportConfig: v2, out: args.out, extraChecks: (deck, parts, buffer) => checkV2(deck, parts, buffer),
  }));
  results.push(await runVariant({
    name: 'v1', reportConfig: v1, out: variantOut(args.out, 'v1'), extraChecks: (deck, parts) => checkV1(deck, parts, v1),
  }));
  const summary = {
    ok: results.every((r) => r.ok),
    runs: results,
  };
  process.stdout.write(`${args.json ? JSON.stringify(summary) : JSON.stringify(summary, null, 2)}\n`);
  process.exitCode = summary.ok ? 0 : 1;
}

main().catch((err) => {
  process.stdout.write(`${JSON.stringify({ ok: false, error: String(err && err.stack ? err.stack : err) })}\n`);
  process.exitCode = 1;
});
