/**
 * report/model/coverMap.js — peta sampul (PLAN §3.10): resolveCoverMap,
 * pratinjau SVG, daftar pilihan wilayah, dan aturan kredit peta.
 *
 * Membungkus utils/reportGeo.js (tidak dirancang ulang). Murni (reportGeo membaca
 * JSON-nya dengan fs, aman di Jest).
 */
'use strict';

const reportGeo = require('../../reportGeo');
const { joinId } = require('../format');
const {
  issue, fillMessage, MESSAGES, MAP_CREDIT, COVER_MAP_MODES, COVER_MAP_MAX_CODES, isCoverImageKey,
} = require('../contracts');

/** Kotak peta sampul (inci) dan ukuran SVG pratinjau = kotak × 72 (630 × 255,6). */
const COVER_MAP_BOX = Object.freeze({ x: 1.0, y: 1.3, w: 8.75, h: 3.55 });
const PREVIEW_SIZE = Object.freeze({ w: 630, h: 255.6 });

const fmt1 = (n) => String(Math.round(n * 10) / 10);

function mapWarning(code, params, context) {
  return issue(code, 'warning', fillMessage(MESSAGES[code], params), { path: 'cover.map', slideKey: 'cover', context });
}

/** Mode efektif dari CoverMapConfig mentah (absen/tidak dikenal → 'auto'). */
function mapMode(map) {
  const m = map && typeof map === 'object' ? map.mode : undefined;
  return COVER_MAP_MODES.includes(m) ? m : 'auto';
}

function geoResult(scope, unknown, warnings) {
  return {
    kind: 'geo',
    level: scope.level,
    codes: scope.codes.slice(),
    label: scope.label,
    unknown,
    warnings,
  };
}

/**
 * Tentukan peta sampul.
 * @param {{ map?: CoverMapConfig, survey: {id, type, region_targets} }} p
 * @returns {{kind:'geo', level, codes, label, unknown, warnings}
 *          | {kind:'image', key, w, h, warnings}
 *          | {kind:'none', warnings}}
 *   warnings (Issue[]): MAP_SCOPE_UNKNOWN, MAP_FAILED, COVER_IMAGE_MISSING.
 */
function resolveCoverMap({ map, survey } = {}) {
  const sv = survey && typeof survey === 'object' ? survey : {};
  const mode = mapMode(map);
  if (mode === 'none') return { kind: 'none', warnings: [] };
  if (mode === 'custom') {
    const img = map && map.image && typeof map.image === 'object' ? map.image : null;
    if (img && isCoverImageKey(img.key, String(sv.id || '')) && img.w > 0 && img.h > 0) {
      return { kind: 'image', key: img.key, w: img.w, h: img.h, warnings: [] };
    }
    return { kind: 'none', warnings: [mapWarning('COVER_IMAGE_MISSING', {}, { reason: img ? 'invalid' : 'missing' })] };
  }
  try {
    const provinces = (Array.isArray(sv.region_targets) ? sv.region_targets : [])
      .map((r) => (r && typeof r === 'object' ? r.province : r))
      .filter((p) => typeof p === 'string' && p.trim());
    const auto = { provinces, regencies: [], surveyType: sv.type };
    let scope;
    let unknown = [];
    if (mode === 'nasional') {
      scope = reportGeo.resolveMapScope({ override: { level: 'nasional' } });
    } else if (mode === 'provinsi' || mode === 'kabkota') {
      const level = mode;
      const finder = level === 'kabkota' ? reportGeo.findRegencyCode : reportGeo.findProvinceCode;
      const codes = (Array.isArray(map.codes) ? map.codes : [])
        .filter((c) => (typeof c === 'string' || typeof c === 'number') && String(c).trim())
        .map((c) => String(c).trim())
        .slice(0, COVER_MAP_MAX_CODES);
      unknown = codes.filter((c) => !finder(c));
      scope = reportGeo.resolveMapScope({ override: { level, codes }, ...auto });
      // Tak satu pun kode dikenali → reportGeo jatuh ke cakupan otomatis; nama
      // region_targets yang tak dikenali ikut dilaporkan.
      if (!codes.some((c) => finder(c))) unknown = unknown.concat(scope.unknown || []);
    } else {
      scope = reportGeo.resolveMapScope(auto);
      unknown = (scope.unknown || []).slice();
    }
    unknown = [...new Set(unknown)];
    const warnings = unknown.length
      ? [mapWarning('MAP_SCOPE_UNKNOWN', { names: joinId(unknown), label: scope.label }, { names: unknown, label: scope.label })]
      : [];
    // Validasi dini: cincin harus bisa dibentuk (data rusak → MAP_FAILED, bukan peta salah).
    const rings = reportGeo.scopeRings(scope);
    if (!Array.isArray(rings) || rings.length === 0) throw new Error('cakupan peta kosong');
    return geoResult(scope, unknown, warnings);
  } catch (err) {
    return { kind: 'none', warnings: [mapWarning('MAP_FAILED', {}, { error: String(err && err.message ? err.message : err) })] };
  }
}

/**
 * Path SVG pratinjau untuk peta geo (null untuk image/none).
 * Kotak SVG = kotak sampul × 72, sehingga bentuknya sama dengan PPTX (custGeom).
 */
function coverMapPreview(resolved, { w = PREVIEW_SIZE.w, h = PREVIEW_SIZE.h } = {}) {
  if (!resolved || resolved.kind !== 'geo') return null;
  const rings = reportGeo.scopeRings({ level: resolved.level, codes: resolved.codes });
  return { viewBox: `0 0 ${fmt1(w)} ${fmt1(h)}`, path: reportGeo.svgPath(rings, { w, h }) };
}

/** Bentuk respons GET /cover-map (#10) / bundle.cover_map — tanpa warnings. */
function coverMapPayload(resolved, size) {
  if (!resolved || resolved.kind === 'none') return { kind: 'none' };
  if (resolved.kind === 'image') return { kind: 'image', key: resolved.key, w: resolved.w, h: resolved.h };
  const preview = coverMapPreview(resolved, size) || { viewBox: null, path: '' };
  return {
    kind: 'geo',
    level: resolved.level,
    label: resolved.label,
    codes: resolved.codes.slice(),
    unknown: (resolved.unknown || []).slice(),
    viewBox: preview.viewBox,
    path: preview.path,
  };
}

/** CoverMapModel (§3.6) dari hasil resolveCoverMap; null bila tanpa peta. */
function toCoverMapModel(resolved) {
  if (!resolved || resolved.kind === 'none') return null;
  if (resolved.kind === 'image') return { kind: 'image', uploadKey: resolved.key, w: resolved.w, h: resolved.h };
  return { kind: 'geo', level: resolved.level, codes: resolved.codes.slice(), label: resolved.label };
}

/**
 * Aturan kredit peta (§3.10), hanya untuk peta HASIL OLAHAN (kind 'geo') di sampul:
 *   - catatan pembicara sampul selalu memuat MAP_CREDIT + baris reportGeo.attribution();
 *   - bila slide metodologi ada di deck → MAP_CREDIT di catatan kaki metodologi;
 *   - bila tidak → kredit digambar di sampul (mapCredit = true).
 */
function mapCreditPlan({ coverMap, coverInDeck = true, methodologyInDeck = false } = {}) {
  const geo = !!coverInDeck && !!coverMap && coverMap.kind === 'geo';
  if (!geo) return { geo: false, coverCredit: false, methodologyFootnote: false, coverNotes: null };
  return {
    geo: true,
    coverCredit: !methodologyInDeck,
    methodologyFootnote: !!methodologyInDeck,
    coverNotes: [MAP_CREDIT, ...reportGeo.attribution()].join('\n'),
  };
}

let optionsCache = null;

/**
 * Daftar pilihan wilayah dari indonesia-geo.json (#11):
 *   { provinces: [{code, name}], regencies: [{code, name, province_code}] }, urut kode.
 * Nama memakai label reportGeo (mis. "DKI Jakarta", "Kab. Bogor"). Dicache per proses.
 */
function coverMapOptions() {
  if (optionsCache) return optionsCache;
  const g = reportGeo.loadGeo();
  const nameOf = (level, code) => reportGeo.resolveMapScope({ override: { level, codes: [code] } }).label;
  const provinces = Object.keys(g.provinces).sort()
    .map((code) => ({ code, name: nameOf('provinsi', code) }));
  const regencies = Object.keys(g.regencies).sort()
    .map((code) => ({ code, name: nameOf('kabkota', code), province_code: code.slice(0, 2) }));
  optionsCache = Object.freeze({ provinces, regencies });
  return optionsCache;
}

module.exports = {
  COVER_MAP_BOX,
  PREVIEW_SIZE,
  mapMode,
  resolveCoverMap,
  coverMapPreview,
  coverMapPayload,
  toCoverMapModel,
  mapCreditPlan,
  coverMapOptions,
};
