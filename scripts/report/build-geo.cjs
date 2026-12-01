/**
 * build-geo.cjs — siapkan aset peta sampul laporan dari geoBoundaries.
 *
 * Masukan (TIDAK di-commit; cadangan lokal di /report-assets, di-ignore git):
 *   report-assets/geo/raw/geoBoundaries-IDN-ADM0_simplified.geojson  (OSM, ODbL)
 *   report-assets/geo/raw/geoBoundaries-IDN-ADM1_simplified.geojson  (OSM, ODbL)
 *   report-assets/geo/raw/geoBoundaries-IDN-ADM2_simplified.geojson  (BPS/OCHA, CC BY 3.0 IGO)
 *   frontend/public/wilayahIndonesia.json  (kode & nama wilayah BPS yang dipakai aplikasi)
 *
 * Keluaran (di-commit, ikut image backend):
 *   backend/src/assets/report/geo/indonesia-geo.json
 *
 * Cara kerja:
 *   1. Setiap kab/kota ADM2 dicari provinsinya lewat titik interior → poligon ADM1
 *      (ADM2 geoBoundaries tidak membawa atribut provinsi).
 *   2. Nama ADM2 dicocokkan ke kode kab/kota BPS di provinsi itu. ADM1 2017 hanya
 *      34 provinsi; "Papua" dicocokkan ke 91/93/94/95 dan "West Papua" ke 92/96,
 *      sehingga provinsi pemekaran ikut kode BPS aplikasi, bukan batas 2017.
 *   3. Cincin disederhanakan (Douglas–Peucker, toleransi relatif ukuran wilayah),
 *      dikuantisasi ke grid, dan di-delta-encode agar ringkas.
 *
 * Format keluaran — lihat backend/src/utils/reportGeo.js (decoder).
 *
 * Pakai: node scripts/report/build-geo.cjs [dirRaw]
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const RAW = path.resolve(process.argv[2] || path.join(ROOT, 'report-assets', 'geo', 'raw'));
const WILAYAH = path.join(ROOT, 'frontend', 'public', 'wilayahIndonesia.json');
const OUT = path.join(ROOT, 'backend', 'src', 'assets', 'report', 'geo', 'indonesia-geo.json');

// Grid kuantisasi (derajat). Kab/kota: ~55 m. Nasional: ~550 m.
const UNIT = 0.0005;
const NATIONAL_UNIT = 0.005;
const ORIGIN = [94, -12];
// Toleransi penyederhanaan = ukuran terbesar wilayah / RES (minimum MIN_TOL).
const RES = 260;
const MIN_TOL = 0.0008;
const NATIONAL_TOL = 0.02;

const ADM1_TO_BPS = {
  'Aceh': ['11'],
  'North Sumatra': ['12'],
  'West Sumatra': ['13'],
  'Riau': ['14'],
  'Jambi': ['15'],
  'South Sumatra': ['16'],
  'Bengkulu': ['17'],
  'Lampung': ['18'],
  'Bangka-Belitung Islands': ['19'],
  'Riau Islands': ['21'],
  'Jakarta Special Capital Region': ['31'],
  'West Java': ['32'],
  'Central Java': ['33'],
  'Special Region of Yogyakarta': ['34'],
  'East Java': ['35'],
  'Banten': ['36'],
  'Bali': ['51'],
  'West Nusa Tenggara': ['52'],
  'East Nusa Tenggara': ['53'],
  'West Kalimantan': ['61'],
  'Central Kalimantan': ['62'],
  'South Kalimantan': ['63'],
  'East Kalimantan': ['64'],
  'North Kalimantan': ['65'],
  'North Sulawesi': ['71'],
  'Central Sulawesi': ['72'],
  'South Sulawesi': ['73'],
  'Southeast Sulawesi': ['74'],
  'Gorontalo': ['75'],
  'West Sulawesi': ['76'],
  'Maluku': ['81'],
  'North Maluku': ['82'],
  'Papua': ['91', '93', '94', '95'],
  'West Papua': ['92', '96'],
};

// Ejaan geoBoundaries → ejaan BPS (setelah normalisasi). Diisi dari laporan
// "belum cocok" saat skrip dijalankan; tambahkan bila data sumber berubah.
const ALIASES = {
  // geoBoundaries 'Kota Baru' adalah Kab. Kotabaru (Kalimantan Selatan).
  'KOTA BARU': 'KAB:KOTABARU',
  // Ganti nama setelah 2020 (sumber ADM2 masih memakai nama lama).
  'TOBA SAMOSIR': 'KAB:TOBA',
  'MAMUJU UTARA': 'KAB:PASANGKAYU',
  'MALUKU TENGGARA BARAT': 'KAB:KEPULAUAN TANIMBAR',
  'SIAU TAGULANDANG BIARO': 'KAB:KEPULAUAN SIAU TAGULANDANG BIARO',
};

// Fitur ADM2 berupa danau alam — dibiarkan jadi lubang di siluet provinsi (mis.
// Danau Toba), sesuai geografi. Waduk buatan (Cirata, Kedungombo) justru diisi
// sebagai daratan: lubang kecil di tengah provinsi terlihat seperti cacat.
const WATER = /^DANAU(\s|$)/i;

function readJson(p) {
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

function polygonsOf(geom) {
  if (!geom) return [];
  if (geom.type === 'Polygon') return [geom.coordinates];
  if (geom.type === 'MultiPolygon') return geom.coordinates;
  throw new Error(`Geometri tak didukung: ${geom.type}`);
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    a += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  }
  return a / 2;
}

function bboxOf(polys) {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const p of polys) for (const r of p) for (const [x, y] of r) {
    if (x < b[0]) b[0] = x;
    if (y < b[1]) b[1] = y;
    if (x > b[2]) b[2] = x;
    if (y > b[3]) b[3] = y;
  }
  return b;
}

function pointInRing(x, y, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInPolygons(x, y, polys) {
  for (const p of polys) {
    if (!pointInRing(x, y, p[0])) continue;
    let inHole = false;
    for (let h = 1; h < p.length; h++) if (pointInRing(x, y, p[h])) { inHole = true; break; }
    if (!inHole) return true;
  }
  return false;
}

// Titik interior: garis horizontal lewat tengah poligon terbesar, ambil titik
// tengah interval terpanjang di dalam poligon (selalu di dalam, beda dengan centroid).
function interiorPoint(polys) {
  let best = polys[0];
  let bestA = -1;
  for (const p of polys) {
    const a = Math.abs(ringArea(p[0]));
    if (a > bestA) { bestA = a; best = p; }
  }
  const b = bboxOf([best]);
  for (const frac of [0.5, 0.4, 0.6, 0.3, 0.7, 0.2, 0.8]) {
    const y = b[1] + (b[3] - b[1]) * frac;
    const xs = [];
    for (const ring of best) {
      for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
        const [xi, yi] = ring[i];
        const [xj, yj] = ring[j];
        if ((yi > y) !== (yj > y)) xs.push(((xj - xi) * (y - yi)) / (yj - yi) + xi);
      }
    }
    xs.sort((a, c) => a - c);
    let w = 0;
    let mid = null;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] > w) { w = xs[k + 1] - xs[k]; mid = (xs[k] + xs[k + 1]) / 2; }
    }
    if (mid !== null) return [mid, y];
  }
  return [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
}

function norm(s) {
  return String(s)
    .toUpperCase()
    .replace(/\bADM\./g, ' ')
    .replace(/\bKEP\./g, 'KEPULAUAN ')
    .replace(/[^A-Z]/g, '');
}

function splitBps(name) {
  const m = /^(KAB\.?|KOTA)\s+(.*)$/.exec(name);
  if (!m) return { type: 'KAB', base: norm(name) };
  return { type: m[1] === 'KOTA' ? 'KOTA' : 'KAB', base: norm(m[2]) };
}

function splitGb(name) {
  const up = String(name).toUpperCase().trim();
  if (ALIASES[up]) {
    const [type, base] = ALIASES[up].split(':');
    return { type, base: norm(base) };
  }
  const m = /^KOTA\s+(.*)$/.exec(up);
  if (m) return { type: 'KOTA', base: norm(m[1]) };
  return { type: 'KAB', base: norm(up) };
}

// Kode provinsi BPS untuk daratan tanpa kode kab/kota: hanya bila provinsi ADM1
// itu tidak dipecah (satu kode); bila dipecah (Papua) tak bisa ditentukan.
function provCodeAt(_x, _y, cands) {
  const codes = new Set(cands.map((c) => c.id.slice(0, 2)));
  return codes.size === 1 ? [...codes][0] : null;
}

function levenshtein(a, b) {
  const dp = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let prev = dp[0];
    dp[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const tmp = dp[j];
      dp[j] = Math.min(dp[j] + 1, dp[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = tmp;
    }
  }
  return dp[b.length];
}

// Douglas–Peucker iteratif untuk satu cincin tertutup.
function simplifyRing(ring, tol) {
  const pts = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1]
    ? ring.slice(0, -1) : ring.slice();
  if (pts.length <= 4) return pts;
  // Pecah di titik terjauh dari titik 0 agar DP bekerja pada dua rantai terbuka.
  let far = 0;
  let farD = -1;
  for (let i = 1; i < pts.length; i++) {
    const d = (pts[i][0] - pts[0][0]) ** 2 + (pts[i][1] - pts[0][1]) ** 2;
    if (d > farD) { farD = d; far = i; }
  }
  const keep = new Uint8Array(pts.length + 1);
  const chain = pts.concat([pts[0]]);
  keep[0] = 1; keep[far] = 1; keep[chain.length - 1] = 1;
  const tol2 = tol * tol;
  const stack = [[0, far], [far, chain.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = chain[s];
    const [bx, by] = chain[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = chain[i];
      let d;
      if (len2 === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx !== -1 && maxD > tol2) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  const out = [];
  for (let i = 0; i < pts.length; i++) if (keep[i]) out.push(pts[i]);
  return out;
}

// Kuantisasi + delta: [x0, y0, dx1, dy1, ...] dalam satuan `unit` dari ORIGIN.
// Orientasi dinormalkan: cincin luar berlawanan jarum jam, lubang searah — supaya
// lubang (mis. Kota Bogor di dalam Kab. Bogor) tetap kosong baik dengan aturan
// isi nonzero maupun even-odd.
function encodeRing(pts, unit, wantCcw) {
  const q = [];
  for (const [x, y] of pts) {
    const qx = Math.round((x - ORIGIN[0]) / unit);
    const qy = Math.round((y - ORIGIN[1]) / unit);
    const last = q[q.length - 1];
    if (last && last[0] === qx && last[1] === qy) continue;
    q.push([qx, qy]);
  }
  if (q.length > 1 && q[0][0] === q[q.length - 1][0] && q[0][1] === q[q.length - 1][1]) q.pop();
  if (q.length < 3) return null;
  const a = ringArea(q);
  if (a === 0) return null;
  if ((a > 0) !== wantCcw) q.reverse();
  const flat = [q[0][0], q[0][1]];
  for (let i = 1; i < q.length; i++) flat.push(q[i][0] - q[i - 1][0], q[i][1] - q[i - 1][1]);
  return flat;
}

function encodePolys(polys, tol, unit) {
  const out = [];
  for (const p of polys) {
    const outer = encodeRing(simplifyRing(p[0], tol), unit, true);
    if (!outer) continue; // pulau terlalu kecil untuk skala ini
    const rings = [outer];
    for (let h = 1; h < p.length; h++) {
      const hole = encodeRing(simplifyRing(p[h], tol), unit, false);
      if (hole) rings.push(hole);
    }
    out.push(rings);
  }
  return out;
}

// ── Penyederhanaan sadar-topologi ────────────────────────────────────────────
// Kab/kota bertetangga di sumber berbagi titik batas yang identik. Bila tiap
// kab/kota disederhanakan sendiri-sendiri, batas bersamanya bergeser berbeda dan
// muncul celah tipis (tampak sebagai garis di siluet provinsi, apalagi dengan
// bayangan). Di sini cincin dipecah menjadi "busur" antar-titik simpul (titik
// tempat tetangga berganti); tiap busur disederhanakan SEKALI dan dipakai bersama.

function dpOpen(pts, tol) {
  if (pts.length <= 2) return pts.slice();
  const keep = new Uint8Array(pts.length);
  keep[0] = 1;
  keep[pts.length - 1] = 1;
  const tol2 = tol * tol;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [s, e] = stack.pop();
    const [ax, ay] = pts[s];
    const [bx, by] = pts[e];
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    let maxD = -1;
    let idx = -1;
    for (let i = s + 1; i < e; i++) {
      const [px, py] = pts[i];
      let d;
      if (len2 === 0) d = (px - ax) ** 2 + (py - ay) ** 2;
      else {
        const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
        d = (px - ax - t * dx) ** 2 + (py - ay - t * dy) ** 2;
      }
      if (d > maxD) { maxD = d; idx = i; }
    }
    if (idx !== -1 && maxD > tol2) {
      keep[idx] = 1;
      stack.push([s, idx], [idx, e]);
    }
  }
  return pts.filter((_, i) => keep[i]);
}

const vkey = (p) => `${p[0]},${p[1]}`;

/**
 * entries: [{ polys, tol }] → [{ polys }] dengan cincin tersederhanakan (tanpa
 * titik penutup). Busur yang dipakai beberapa cincin memakai toleransi terkecil.
 */
function simplifyTopology(entries) {
  const rings = [];
  for (let e = 0; e < entries.length; e++) {
    entries[e].polys.forEach((p, pi) => p.forEach((r, ri) => {
      const pts = r.length > 1 && vkey(r[0]) === vkey(r[r.length - 1]) ? r.slice(0, -1) : r.slice();
      rings.push({ e, pi, ri, pts, keys: pts.map(vkey) });
    }));
  }

  // Titik simpul: muncul lebih dari sekali dengan pasangan tetangga berbeda.
  const info = new Map();
  for (const ring of rings) {
    const { keys } = ring;
    const n = keys.length;
    for (let i = 0; i < n; i++) {
      const a = keys[(i - 1 + n) % n];
      const b = keys[(i + 1) % n];
      const pair = a < b ? `${a}#${b}` : `${b}#${a}`;
      const v = info.get(keys[i]);
      if (!v) info.set(keys[i], { pair, junction: false });
      else if (v.pair !== pair) v.junction = true;
    }
  }

  const arcs = new Map(); // kunci kanonik → { pts, closed, tol, out }
  const register = (keySeq, ptsSeq, closed, tol) => {
    const fwd = keySeq.join(';');
    const rev = keySeq.slice().reverse().join(';');
    const reversed = rev < fwd;
    const key = (closed ? 'C:' : 'O:') + (reversed ? rev : fwd);
    const arc = arcs.get(key);
    if (arc) arc.tol = Math.min(arc.tol, tol);
    else arcs.set(key, { pts: reversed ? ptsSeq.slice().reverse() : ptsSeq, closed, tol });
    return { key, reversed };
  };

  for (const ring of rings) {
    const { keys, pts } = ring;
    const n = keys.length;
    const tol = entries[ring.e].tol;
    const junctions = [];
    for (let i = 0; i < n; i++) if (info.get(keys[i]).junction) junctions.push(i);
    if (!junctions.length) {
      // Cincin tanpa simpul (pulau, atau kota yang seluruhnya dikelilingi satu
      // kab): mulai dari titik terkecil agar kedua pemakai melihat urutan sama.
      let m = 0;
      for (let i = 1; i < n; i++) if (keys[i] < keys[m]) m = i;
      const rk = keys.slice(m).concat(keys.slice(0, m));
      const rp = pts.slice(m).concat(pts.slice(0, m));
      // Arah kanonik untuk cincin tertutup: bandingkan urutan maju vs mundur dari titik yang sama.
      const backK = [rk[0]].concat(rk.slice(1).reverse());
      const backP = [rp[0]].concat(rp.slice(1).reverse());
      const useBack = backK.join(';') < rk.join(';');
      const seqK = useBack ? backK : rk;
      const seqP = useBack ? backP : rp;
      const key = `C:${seqK.join(';')}`;
      const arc = arcs.get(key);
      if (arc) arc.tol = Math.min(arc.tol, tol);
      else arcs.set(key, { pts: seqP, closed: true, tol });
      ring.recipe = [{ key, reversed: useBack }];
      continue;
    }
    ring.recipe = [];
    for (let j = 0; j < junctions.length; j++) {
      const s = junctions[j];
      const e = junctions[(j + 1) % junctions.length];
      const len = ((e - s + n) % n) || n; // satu simpul saja → busur keliling penuh
      const seqK = [];
      const seqP = [];
      for (let k = 0; k <= len; k++) {
        seqK.push(keys[(s + k) % n]);
        seqP.push(pts[(s + k) % n]);
      }
      ring.recipe.push(register(seqK, seqP, false, tol));
    }
  }

  for (const arc of arcs.values()) arc.out = arc.closed ? simplifyRing(arc.pts, arc.tol) : dpOpen(arc.pts, arc.tol);

  const result = entries.map((en) => ({ polys: en.polys.map((p) => p.map(() => null)) }));
  for (const ring of rings) {
    const out = [];
    for (const { key, reversed } of ring.recipe) {
      const arc = arcs.get(key);
      const seq = reversed ? arc.out.slice().reverse() : arc.out;
      for (const p of seq) {
        const last = out[out.length - 1];
        if (last && last[0] === p[0] && last[1] === p[1]) continue;
        out.push(p);
      }
    }
    if (out.length > 1 && vkey(out[0]) === vkey(out[out.length - 1])) out.pop();
    result[ring.e].polys[ring.pi][ring.ri] = out;
  }
  return result;
}

// Kuantisasi cincin yang SUDAH disederhanakan (simplifyTopology).
function encodeSimplified(polys, unit) {
  const out = [];
  for (const p of polys) {
    const outer = encodeRing(p[0], unit, true);
    if (!outer) continue;
    const rings = [outer];
    for (let h = 1; h < p.length; h++) {
      const hole = encodeRing(p[h], unit, false);
      if (hole) rings.push(hole);
    }
    out.push(rings);
  }
  return out;
}

function countPoints(encoded) {
  let n = 0;
  for (const p of encoded) for (const r of p) n += r.length / 2;
  return n;
}

function main() {
  const adm0 = readJson(path.join(RAW, 'geoBoundaries-IDN-ADM0_simplified.geojson'));
  const adm1 = readJson(path.join(RAW, 'geoBoundaries-IDN-ADM1_simplified.geojson'));
  const adm2 = readJson(path.join(RAW, 'geoBoundaries-IDN-ADM2_simplified.geojson'));
  const wilayah = readJson(WILAYAH);

  const provinces = adm1.features.map((f) => {
    const name = f.properties.shapeName;
    const codes = ADM1_TO_BPS[name];
    if (!codes) throw new Error(`Provinsi ADM1 tanpa pemetaan BPS: ${name}`);
    const polys = polygonsOf(f.geometry);
    return { name, codes, polys, bbox: bboxOf(polys) };
  });

  // Kandidat kab/kota BPS per kode provinsi.
  const bpsByProv = {};
  for (const [prov, list] of Object.entries(wilayah.regenciesByProvince)) {
    bpsByProv[prov] = list.map((r) => ({ id: r.id, name: r.name, ...splitBps(r.name) }));
  }

  const regencies = {};
  const extras = {};
  const extraLog = [];
  const water = [];
  const unmatched = [];
  const fuzzy = [];
  const taken = new Map();
  const entries = [];
  const tolFor = (polys) => {
    const b = bboxOf(polys);
    return Math.max(MIN_TOL, Math.max(b[2] - b[0], b[3] - b[1]) / RES);
  };

  for (const f of adm2.features) {
    const gbName = f.properties.shapeName;
    const polys = polygonsOf(f.geometry);
    const [ix, iy] = interiorPoint(polys);
    let prov = provinces.find((p) => ix >= p.bbox[0] && ix <= p.bbox[2] && iy >= p.bbox[1] && iy <= p.bbox[3] && pointInPolygons(ix, iy, p.polys));
    if (!prov) {
      // Titik jatuh di celah batas (simplifikasi sumber) → provinsi terdekat dari tengah bbox.
      const b = bboxOf(polys);
      const cx = (b[0] + b[2]) / 2;
      const cy = (b[1] + b[3]) / 2;
      prov = provinces.slice().sort((p, q) => {
        const dp = ((p.bbox[0] + p.bbox[2]) / 2 - cx) ** 2 + ((p.bbox[1] + p.bbox[3]) / 2 - cy) ** 2;
        const dq = ((q.bbox[0] + q.bbox[2]) / 2 - cx) ** 2 + ((q.bbox[1] + q.bbox[3]) / 2 - cy) ** 2;
        return dp - dq;
      })[0];
    }
    const cands = prov.codes.flatMap((c) => bpsByProv[c] || []);
    const gb = splitGb(gbName);
    let hit = cands.find((c) => c.type === gb.type && c.base === gb.base)
      || cands.find((c) => c.base === gb.base && cands.filter((d) => d.base === gb.base).length === 1);
    if (!hit) {
      // Ejaan beda tipis (mis. "Pakpak Barat" vs "PAKPAK BHARAT"): Levenshtein ≤ 2
      // pada kandidat bertipe sama yang belum terpakai.
      const scored = cands
        .filter((c) => c.type === gb.type && !taken.has(c.id))
        .map((c) => ({ c, d: levenshtein(c.base, gb.base) }))
        .sort((a, b) => a.d - b.d);
      if (scored[0] && scored[0].d <= Math.max(2, Math.floor(gb.base.length / 6))
        && (!scored[1] || scored[1].d > scored[0].d)) {
        hit = scored[0].c;
        fuzzy.push(`${gbName} → ${hit.name} (jarak ${scored[0].d})`);
      }
    }
    if (!hit) {
      if (WATER.test(gbName)) { water.push(gbName); continue; }
      // Daratan tanpa kode kab/kota (mis. kawasan hutan) — ikut siluet provinsi
      // saja agar tidak tampak sebagai lubang.
      const provCode = provCodeAt(ix, iy, cands);
      if (provCode) {
        entries.push({ kind: 'extra', id: provCode, polys, tol: tolFor(polys) });
        extraLog.push(`${gbName} → siluet provinsi ${provCode}`);
      } else {
        unmatched.push(`${gbName} [${prov.name}]`);
      }
      continue;
    }
    if (taken.has(hit.id)) {
      throw new Error(`Kode ${hit.id} ${hit.name} dipetakan dua kali: ${taken.get(hit.id)} & ${gbName}`);
    }
    taken.set(hit.id, gbName);
    entries.push({ kind: 'regency', id: hit.id, name: hit.name, gbName, polys, tol: tolFor(polys) });
  }

  const simplified = simplifyTopology(entries);
  entries.forEach((en, i) => {
    const enc = encodeSimplified(simplified[i].polys, UNIT);
    if (en.kind === 'regency') {
      if (!enc.length) throw new Error(`${en.gbName}: semua cincin hilang setelah penyederhanaan`);
      regencies[en.id] = { n: en.name, g: enc };
    } else {
      (extras[en.id] = extras[en.id] || []).push(...enc);
    }
  });

  const missing = [];
  for (const [prov, list] of Object.entries(bpsByProv)) {
    for (const r of list) if (!regencies[r.id]) missing.push(`${r.id} ${r.name} (prov ${prov})`);
  }

  const nationalPolys = adm0.features.flatMap((f) => polygonsOf(f.geometry));
  const national = encodePolys(nationalPolys, NATIONAL_TOL, NATIONAL_UNIT);

  const provinceNames = {};
  for (const p of wilayah.provinces) provinceNames[p.id] = p.name;

  const out = {
    version: 1,
    origin: ORIGIN,
    unit: UNIT,
    nationalUnit: NATIONAL_UNIT,
    attribution: [
      'Batas negara & provinsi: geoBoundaries (Runfola dkk. 2020) dari OpenStreetMap, lisensi ODbL 1.0 — © kontributor OpenStreetMap.',
      'Batas kab/kota: geoBoundaries dari BPS/WFP/OCHA (2020), lisensi CC BY 3.0 IGO.',
      'Diolah (disederhanakan & dikuantisasi) oleh Populi Center; kode wilayah mengikuti data wilayah aplikasi.',
    ],
    provinces: provinceNames,
    national,
    regencies,
    extras,
  };

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));

  const regPts = Object.values(regencies).reduce((n, r) => n + countPoints(r.g), 0);
  console.log(`ADM2 fitur          : ${adm2.features.length}`);
  console.log(`Kab/kota tercocok   : ${Object.keys(regencies).length} / ${Object.values(bpsByProv).reduce((n, l) => n + l.length, 0)}`);
  console.log(`Titik kab/kota      : ${regPts}`);
  console.log(`Titik nasional      : ${countPoints(national)} (${national.length} poligon)`);
  console.log(`Ukuran keluaran     : ${(fs.statSync(OUT).size / 1024).toFixed(0)} KB → ${path.relative(ROOT, OUT)}`);
  if (fuzzy.length) console.log(`\nCocok lewat ejaan mirip (${fuzzy.length}):\n  ${fuzzy.join('\n  ')}`);
  if (water.length) console.log(`\nPerairan (jadi lubang): ${water.join(', ')}`);
  if (extraLog.length) console.log(`\nDaratan tanpa kode:\n  ${extraLog.join('\n  ')}`);
  if (unmatched.length) console.log(`\nADM2 tak tercocok (${unmatched.length}):\n  ${unmatched.join('\n  ')}`);
  if (missing.length) console.log(`\nKab/kota BPS tanpa peta (${missing.length}):\n  ${missing.join('\n  ')}`);
}

main();
