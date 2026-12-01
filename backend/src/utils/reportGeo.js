/**
 * reportGeo — peta siluet untuk sampul laporan (nasional / provinsi / kab-kota).
 *
 * Data: src/assets/report/geo/indonesia-geo.json, dibangun oleh
 * scripts/report/build-geo.cjs dari geoBoundaries (atribusi ada di berkas data
 * dan wajib ikut ditampilkan bila peta dipublikasikan).
 *
 * Format data (ringkas):
 *   origin [lon0, lat0], unit (derajat/satuan grid kab-kota), nationalUnit
 *   national: [[ring, ...], ...]          — poligon negara (ring: delta-encoded)
 *   regencies: { "3201": { n, g } }       — g sama formatnya dengan national
 *   extras: { "33": [[ring...]] }         — daratan tanpa kode kab/kota (ikut siluet provinsi)
 *   provinces: { "32": "JAWA BARAT" }
 * Ring: [x0, y0, dx1, dy1, ...] dalam satuan grid relatif `origin`. Cincin luar
 * berlawanan jarum jam, lubang searah jarum jam, sehingga lubang tetap kosong
 * baik dengan aturan isi nonzero maupun even-odd.
 *
 * Bentuk keluaran untuk PPTX dipakai sebagai custGeom pptxgenjs — vektor asli
 * yang tetap bisa diwarnai ulang/diubah ukurannya di PowerPoint.
 */
'use strict';

const path = require('path');
const fs = require('fs');

const DATA_PATH = path.join(__dirname, '..', 'assets', 'report', 'geo', 'indonesia-geo.json');

let cache = null;

function loadGeo() {
  if (!cache) {
    const raw = JSON.parse(fs.readFileSync(DATA_PATH, 'utf8'));
    cache = { raw, decoded: new Map() };
  }
  return cache.raw;
}

function decodeRing(flat, origin, unit) {
  const pts = new Array(flat.length / 2);
  let x = flat[0];
  let y = flat[1];
  pts[0] = [origin[0] + x * unit, origin[1] + y * unit];
  for (let i = 2, k = 1; i < flat.length; i += 2, k++) {
    x += flat[i];
    y += flat[i + 1];
    pts[k] = [origin[0] + x * unit, origin[1] + y * unit];
  }
  return pts;
}

// polys (encoded) → daftar cincin [[lon, lat], ...] (datar; orientasi menandai lubang).
function decodePolys(polys, origin, unit) {
  const rings = [];
  for (const p of polys || []) for (const r of p) rings.push(decodeRing(r, origin, unit));
  return rings;
}

function decodedOnce(key, fn) {
  loadGeo();
  if (!cache.decoded.has(key)) cache.decoded.set(key, fn());
  return cache.decoded.get(key);
}

function nationalRings() {
  const g = loadGeo();
  return decodedOnce('national', () => decodePolys(g.national, g.origin, g.nationalUnit));
}

function regencyRings(code) {
  const g = loadGeo();
  const reg = g.regencies[code];
  if (!reg) return [];
  return decodedOnce(`r:${code}`, () => decodePolys(reg.g, g.origin, g.unit));
}

// Kab/kota yang tidak ikut siluet PROVINSI karena letaknya jauh dan membuat
// daratan utama mengecil (Kepulauan Seribu ±80 km di utara Jakarta). Tetap bisa
// dipetakan sendiri lewat cakupan kab/kota.
const PROVINCE_SILHOUETTE_EXCLUDE = { 31: ['3101'] };

function provinceRings(code) {
  const g = loadGeo();
  return decodedOnce(`p:${code}`, () => {
    const rings = [];
    const skip = PROVINCE_SILHOUETTE_EXCLUDE[code] || [];
    for (const rc of Object.keys(g.regencies)) {
      if (rc.slice(0, 2) === code && !skip.includes(rc)) rings.push(...regencyRings(rc));
    }
    rings.push(...decodePolys(g.extras && g.extras[code], g.origin, g.unit));
    return rings;
  });
}

function norm(s) {
  return String(s == null ? '' : s)
    .toUpperCase()
    .replace(/\bADM\./g, ' ')
    .replace(/\bKEP\./g, 'KEPULAUAN ')
    .replace(/^PROVINSI\s+/, '')
    .replace(/[^A-Z0-9]/g, '');
}

function stripType(n) {
  return n.replace(/^(KABUPATEN|KAB|KOTA)/, '');
}

/** Kode provinsi BPS dari kode ("32") atau nama ("JAWA BARAT", "Prov. Jawa Barat"). */
function findProvinceCode(value) {
  const g = loadGeo();
  const v = String(value == null ? '' : value).trim();
  if (/^\d{2}$/.test(v) && g.provinces[v]) return v;
  const key = norm(v.replace(/^PROV(\.|INSI)?\s+/i, ''));
  if (!key) return null;
  for (const [code, name] of Object.entries(g.provinces)) if (norm(name) === key) return code;
  // Ejaan umum yang tidak sama persis dengan data wilayah aplikasi.
  const ALT = { DIYOGYAKARTA: '34', YOGYAKARTA: '34', DIY: '34', JAKARTA: '31', BABEL: '19', BANGKABELITUNG: '19', KEPRI: '21' };
  return ALT[key] && g.provinces[ALT[key]] ? ALT[key] : null;
}

/**
 * Kode kab/kota BPS dari kode ("3201") atau nama ("KAB. BOGOR", "Kota Bogor").
 * Nama tanpa "Kab."/"Kota" hanya diterima bila tidak ambigu (dalam `provinceCode`
 * bila diberikan).
 */
function findRegencyCode(value, provinceCode) {
  const g = loadGeo();
  const v = String(value == null ? '' : value).trim();
  if (/^\d{4}$/.test(v) && g.regencies[v]) return v;
  const key = norm(v.replace(/^KABUPATEN\s+/i, 'KAB. '));
  if (!key) return null;
  const inProv = Object.entries(g.regencies).filter(([c]) => !provinceCode || c.slice(0, 2) === provinceCode);
  const exact = inProv.filter(([, r]) => norm(r.n) === key);
  if (exact.length === 1) return exact[0][0];
  const base = stripType(key);
  const loose = inProv.filter(([, r]) => stripType(norm(r.n)) === base);
  return loose.length === 1 ? loose[0][0] : null;
}

/**
 * Tentukan cakupan peta sampul.
 *   override: { level: 'nasional'|'provinsi'|'kabkota', codes: [...] } — pilihan editor, menang.
 *   regencies / provinces: daftar kode atau nama (mis. dari region_targets survei).
 *   surveyType: 'nasional' | 'daerah' | 'lainnya'.
 * Aturan: override → kab/kota (bila ada) → provinsi (bila ada) → nasional.
 * Nilai yang tak dikenali dilewati dan dilaporkan di `unknown`.
 */
function resolveMapScope({ override, regencies, provinces, surveyType } = {}) {
  const unknown = [];
  if (override && override.level) {
    if (override.level === 'nasional') return { level: 'nasional', codes: [], label: 'Indonesia', unknown };
    const finder = override.level === 'kabkota' ? findRegencyCode : findProvinceCode;
    const codes = [...new Set((override.codes || []).map((c) => finder(c)).filter(Boolean))];
    if (codes.length) return withLabel({ level: override.level, codes, unknown });
  }
  if (surveyType !== 'nasional') {
    const provCodes = [];
    for (const p of provinces || []) {
      const code = findProvinceCode(p);
      if (code) provCodes.push(code); else unknown.push(String(p));
    }
    const regCodes = [];
    for (const r of regencies || []) {
      const code = findRegencyCode(r, provCodes.length === 1 ? provCodes[0] : undefined);
      if (code) regCodes.push(code); else unknown.push(String(r));
    }
    if (regCodes.length) return withLabel({ level: 'kabkota', codes: [...new Set(regCodes)], unknown });
    if (provCodes.length) return withLabel({ level: 'provinsi', codes: [...new Set(provCodes)], unknown });
  }
  return { level: 'nasional', codes: [], label: 'Indonesia', unknown };
}

function titleCase(s) {
  return String(s).toLowerCase().replace(/(^|[\s(./-])([a-z])/g, (m, a, b) => a + b.toUpperCase())
    .replace(/\bDki\b/, 'DKI').replace(/\bKab\b/, 'Kab');
}

function withLabel(scope) {
  const g = loadGeo();
  const names = scope.codes.map((c) => (scope.level === 'kabkota' ? g.regencies[c].n : g.provinces[c]));
  return { ...scope, label: names.map(titleCase).join(', ') };
}

/** Cincin [lon, lat] untuk cakupan hasil resolveMapScope. */
function scopeRings(scope) {
  if (!scope || scope.level === 'nasional') return nationalRings();
  if (scope.level === 'kabkota') return scope.codes.flatMap(regencyRings);
  return scope.codes.flatMap(provinceRings);
}

function ringsBbox(rings) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const r of rings) for (const [x, y] of r) {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  return b;
}

/**
 * Proyeksikan cincin ke kotak (equirectangular; Indonesia dekat khatulistiwa
 * sehingga distorsinya kecil). Rasio dijaga, hasil di tengah kotak.
 *   bbox: batas yang dipakai untuk skala (default bbox cincin itu sendiri) — dipakai
 *   bila beberapa lapisan (konteks + sorotan) harus berbagi skala yang sama.
 * Kembali: { x, y, w, h, rings: [[[px, py], ...]] } dalam satuan kotak.
 */
function project(rings, box, bbox) {
  const b = bbox || ringsBbox(rings);
  const bw = Math.max(b[2] - b[0], 1e-9);
  const bh = Math.max(b[3] - b[1], 1e-9);
  const s = Math.min(box.w / bw, box.h / bh);
  const w = bw * s;
  const h = bh * s;
  const x = box.x + (box.w - w) / 2;
  const y = box.y + (box.h - h) / 2;
  const out = rings.map((r) => r.map(([lon, lat]) => [(lon - b[0]) * s, (b[3] - lat) * s]));
  return { x, y, w, h, scale: s, rings: out };
}

const r4 = (n) => Math.round(n * 10000) / 10000;

/**
 * Opsi shape pptxgenjs (custGeom) untuk cincin dalam kotak inci.
 *   slide.addShape(pptx.ShapeType.custGeom, { ...pptxShape(rings, box), fill: { color }, line: { type: 'none' } })
 * Batas antar-kab/kota sudah disederhanakan bersama (lihat build-geo.cjs), jadi
 * siluet provinsi tidak bercelah dan tidak perlu garis tepi penutup.
 */
function pptxShape(rings, box, bbox) {
  const pr = project(rings, box, bbox);
  const points = [];
  for (const r of pr.rings) {
    if (r.length < 3) continue;
    points.push({ x: r4(r[0][0]), y: r4(r[0][1]), moveTo: true });
    for (let i = 1; i < r.length; i++) points.push({ x: r4(r[i][0]), y: r4(r[i][1]) });
    points.push({ close: true });
  }
  return { x: r4(pr.x), y: r4(pr.y), w: r4(pr.w), h: r4(pr.h), points };
}

/** Path SVG (fill-rule nonzero aman) untuk pratinjau di editor. */
function svgPath(rings, box, bbox) {
  const pr = project(rings, { x: 0, y: 0, w: box.w, h: box.h }, bbox);
  const f = (n) => (Math.round(n * 10) / 10).toString();
  let d = '';
  for (const r of pr.rings) {
    if (r.length < 3) continue;
    d += `M${f(r[0][0] + pr.x)} ${f(r[0][1] + pr.y)}`;
    for (let i = 1; i < r.length; i++) d += `L${f(r[i][0] + pr.x)} ${f(r[i][1] + pr.y)}`;
    d += 'Z';
  }
  return d;
}

function attribution() {
  return loadGeo().attribution.slice();
}

module.exports = {
  loadGeo,
  findProvinceCode,
  findRegencyCode,
  resolveMapScope,
  scopeRings,
  nationalRings,
  provinceRings,
  regencyRings,
  ringsBbox,
  project,
  pptxShape,
  svgPath,
  attribution,
};
