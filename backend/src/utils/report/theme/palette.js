/**
 * report/theme/palette.js — warna seri dan label (theme §8.1, PLAN C6).
 *
 * Hanya modul ini yang menetapkan warna grafik laporan. Lapisan data tidak
 * mengekspor warna apa pun.
 *   - Batang gelombang: gelombang ini FF9300 dan selalu TERAKHIR; gelombang
 *     sebelumnya memakai rampa abu-abu dari terang (terlama) ke gelap.
 *   - Garis tren & matriks: warna semantik dari label (puas/tidak puas, partai),
 *     lalu peran kategori (non-substantif → abu-abu), lalu palet kategorikal.
 */
'use strict';

const CURRENT = 'FF9300';

/** Rampa abu-abu dari templat (jumlah gelombang SEBELUMNYA → warna, terlama dulu). */
const GREY_RAMPS = Object.freeze({
  1: Object.freeze(['404040']),
  2: Object.freeze(['595959', '404040']),
  3: Object.freeze(['A6A6A6', '595959', '404040']),
  4: Object.freeze(['BFBFBF', 'A6A6A6', '595959', '404040']),
  5: Object.freeze(['D9D9D9', 'B3B3B3', '8C8C8C', '666666', '404040']),
  6: Object.freeze(['D9D9D9', 'BABABA', '9C9C9C', '7D7D7D', '5F5F5F', '404040']),
  7: Object.freeze(['D9D9D9', 'C0C0C0', 'A6A6A6', '8C8C8C', '737373', '5A5A5A', '404040']),
});

/** Palet kategorikal (tidak pernah memuat FF9300 — warna itu milik gelombang ini). */
const CATEGORICAL = Object.freeze([
  '0070C0', 'C00000', '05B050', 'F99845', '7030A0', '00B0F0', 'FF0000', 'FFC000', '001F60', '808080', 'E6007E', '595959',
]);

/** Abu-abu untuk jawaban non-substantif (Tidak tahu, Menolak, …) berurutan. */
const NON_SUBSTANTIVE_GREYS = Object.freeze(['808080', 'A6A6A6', '595959', 'BFBFBF']);
const MATRIX_NON_SUBSTANTIVE = 'A6A6A6';

/** Palet ordinal positif → negatif untuk matriks bila warna semantik bentrok/tak dikenal. */
const ORDINAL = Object.freeze({
  1: ['0070C0'],
  2: ['0070C0', 'C00000'],
  3: ['0070C0', 'BFBFBF', 'C00000'],
  4: ['0070C0', '00B0F0', 'FF0000', 'C00000'],
  5: ['0070C0', '00B0F0', 'BFBFBF', 'FF0000', 'C00000'],
});

const NON_SUBSTANTIVE = /^(tidak tahu|tt\/?tj|tidak jawab|tidak menjawab|menolak( menjawab)?|tidak tahu\s*\/\s*(tidak jawab|menolak menjawab)|rahasia|belum (tahu|memutuskan)|ragu|tidak ada jawaban)/i;

const EXACT = Object.freeze({
  'sangat puas': '0070C0',
  puas: '00B0F0',
  'tidak puas': 'C00000',
  'sangat tidak puas': 'FF0000',
  baik: '0070C0',
  'tidak baik': 'FF0000',
  buruk: 'FF0000',
  'partai gerindra': 'C00000',
  gerindra: 'C00000',
  'pdi perjuangan': 'FF0000',
  pdip: 'FF0000',
  'pdi-p': 'FF0000',
  psi: 'E6007E',
  pks: 'F99845',
  'partai demokrat': '0070C0',
  demokrat: '0070C0',
  pkb: '05B050',
  pan: '05B0F0',
  'partai golkar': 'FFFF00',
  golkar: 'FFFF00',
  'partai nasdem': '001F60',
  nasdem: '001F60',
});

// Urutan penting: aturan pertama yang cocok menang. Non-substantif diperiksa
// LEBIH DULU (sebelum /^tidak /) agar "Tidak tahu" tidak menjadi merah.
const RULES = Object.freeze([
  [/^sangat (tidak|kurang) /, 'FF0000'],
  [/^(sangat|jauh) (buruk|menurun|memburuk|jelek)/, 'FF0000'],
  [/^sangat /, '0070C0'],
  [/^(jauh )?(meningkat|membaik)/, '0070C0'],
  [/^(tidak|kurang) /, 'C00000'],
  [/^(buruk|menurun|memburuk|sedikit menurun|sedikit memburuk)/, 'C00000'],
  [/^(puas|setuju|baik|sedikit meningkat|sedikit membaik|cukup)/, '00B0F0'],
]);

function hex2(v) {
  return Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0').toUpperCase();
}

/** Rampa linier abu-abu a → b sebanyak k warna. */
function linearRamp(a, b, k) {
  if (k <= 0) return [];
  if (k === 1) return [b];
  const pa = parseInt(a.slice(0, 2), 16);
  const pb = parseInt(b.slice(0, 2), 16);
  const out = [];
  for (let i = 0; i < k; i++) {
    const v = hex2(pa + ((pb - pa) * i) / (k - 1));
    out.push(v + v + v);
  }
  return out;
}

/**
 * Warna seri batang gelombang (terlama → gelombang ini). Selalu tepat n warna:
 * pptxgenjs mewarnai tiap TITIK berbeda bila satu seri diberi > 1 warna, dan
 * memilih warna acak bila daftarnya kurang (pitfall #7).
 */
function waveSeriesColors(n) {
  const count = Math.max(1, Math.floor(n) || 1);
  if (count <= 1) return [CURRENT];
  const prev = count - 1;
  return [...(GREY_RAMPS[prev] || linearRamp('D9D9D9', '404040', prev)), CURRENT];
}

function normLabel(label) {
  return String(label == null ? '' : label)
    .toLowerCase()
    .replace(/&/g, ' dan ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isNonSubstantive(label) {
  return NON_SUBSTANTIVE.test(normLabel(label));
}

/** Warna semantik untuk label, atau null bila tidak dikenal. */
function semanticColor(label) {
  const n = normLabel(label);
  if (!n) return null;
  // hasOwnProperty: label "__proto__"/"constructor" tidak boleh membaca prototipe.
  if (Object.prototype.hasOwnProperty.call(EXACT, n)) return EXACT[n];
  if (NON_SUBSTANTIVE.test(n)) return '808080';
  for (const [re, color] of RULES) if (re.test(n)) return color;
  return null;
}

/** Warna untuk label: peta tepat → aturan → palet kategorikal [idx % 12]. */
function colorForLabel(label, idx = 0) {
  return semanticColor(label) || CATEGORICAL[((idx % CATEGORICAL.length) + CATEGORICAL.length) % CATEGORICAL.length];
}

/**
 * Warna garis tren per seri (seri = kategori jawaban), unik dalam satu grafik.
 *   series: [{ name, role: 'substantive'|'nonSubstantive'|'other' }]
 * Non-substantif → abu-abu berurutan; warna yang sudah dipakai diganti warna
 * kategorikal berikutnya yang belum terpakai.
 */
function trendSeriesColors(series) {
  const used = new Set();
  let grey = 0;
  return (series || []).map((s, i) => {
    const name = s && s.name;
    const nonSub = (s && s.role === 'nonSubstantive') || isNonSubstantive(name);
    if (nonSub) {
      const c = NON_SUBSTANTIVE_GREYS[grey % NON_SUBSTANTIVE_GREYS.length];
      grey += 1;
      used.add(c);
      return c;
    }
    let c = colorForLabel(name, i);
    if (used.has(c)) c = CATEGORICAL.find((x) => !used.has(x) && !NON_SUBSTANTIVE_GREYS.includes(x)) || c;
    used.add(c);
    return c;
  });
}

/**
 * Warna seri matriks (seri = opsi jawaban, urutan opsi). Non-substantif selalu
 * A6A6A6. Bila ada warna semantik yang bentrok atau label tak dikenal, semua seri
 * substantif memakai palet ordinal menurut posisi (positif → negatif).
 *   items: string[] (label) atau [{ name, role }]
 */
function matrixColors(items) {
  const list = (items || []).map((it) => (typeof it === 'string' ? { name: it, role: null } : { name: it && it.name, role: it && it.role }));
  const nonSub = list.map((it) => it.role === 'nonSubstantive' || isNonSubstantive(it.name));
  const subIdx = list.map((_, i) => i).filter((i) => !nonSub[i]);
  const semantic = subIdx.map((i) => semanticColor(list[i].name));
  const clash = semantic.some((c) => !c || c === '808080') || new Set(semantic).size !== semantic.length;
  const k = subIdx.length;
  const ordinal = ORDINAL[k] || subIdx.map((_, j) => CATEGORICAL[j % CATEGORICAL.length]);
  const out = list.map(() => MATRIX_NON_SUBSTANTIVE);
  subIdx.forEach((i, j) => { out[i] = clash ? ordinal[j] : semantic[j]; });
  return out;
}

/**
 * Warna teks di atas isian: kecerahan YIQ ≥ 0,5 → hitam, selain itu putih.
 * (Cocok dengan render terverifikasi: hitam di 00B0F0/A6A6A6/FFFF00, putih di
 * 0070C0/C00000/FF0000.)
 */
function textOn(hex) {
  const h = String(hex || '').replace('#', '');
  if (!/^[0-9A-Fa-f]{6}$/.test(h)) return '000000';
  const r = parseInt(h.slice(0, 2), 16);
  const g = parseInt(h.slice(2, 4), 16);
  const b = parseInt(h.slice(4, 6), 16);
  const yiq = (299 * r + 587 * g + 114 * b) / 1000 / 255;
  return yiq >= 0.5 ? '000000' : 'FFFFFF';
}

module.exports = {
  CURRENT,
  GREY_RAMPS,
  CATEGORICAL,
  NON_SUBSTANTIVE,
  NON_SUBSTANTIVE_GREYS,
  ORDINAL,
  linearRamp,
  waveSeriesColors,
  normLabel,
  isNonSubstantive,
  semanticColor,
  colorForLabel,
  trendSeriesColors,
  matrixColors,
  textOn,
};
