/**
 * Format angka & tanggal gaya Indonesia untuk editor laporan.
 *
 * Cermin dari backend/src/utils/report/format.js (vektor tes sama). Editor
 * TIDAK menghitung ulang teks turunan (MoE, periode, narasi): nilai itu datang
 * sudah terformat dari server (resolve/bundle/deck). Modul ini hanya untuk
 * menggemakan ketikan pengguna, ringkasan data, dan label kecil di UI.
 *
 * Jangan pakai toLocaleString untuk angka: hasilnya beda antar-ICU/peramban.
 */

const DASH = '–';

export const MONTHS_ID = Object.freeze([
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]);
export const MONTH_ABBR_ID = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des']);

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// ── Angka ────────────────────────────────────────────────────────────────────

/** sign(x) · round(|x|·10^d + 1e-9) / 10^d. */
export function roundHalfUp(x, d = 0) {
  if (!isNum(x)) return NaN;
  const f = 10 ** d;
  const r = (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9)) / f;
  return r === 0 ? 0 : r;
}

export function round1(x) {
  return roundHalfUp(x, 1);
}

/** n > 0 ? round(c·1000/n)/10 : 0. */
export function pct1(count, n) {
  if (!isNum(n) || n <= 0 || !isNum(count)) return 0;
  return Math.round((count * 1000) / n) / 10;
}

/** Jumlah tampilan round1(Σ round1(values[i])); null bila ada anggota null. */
export function displaySum(values, idxs) {
  if (!Array.isArray(values)) return null;
  const list = Array.isArray(idxs) ? idxs : values.map((_, i) => i);
  let sum = 0;
  for (const i of list) {
    const v = values[i];
    if (!isNum(v)) return null;
    sum += round1(v);
  }
  return round1(sum);
}

function groupThousands(intDigits) {
  return intDigits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** 38.25 → "38,3"; 1234.5 → "1.234,5"; null → "–". */
export function fmtDec(x, d = 1) {
  if (!isNum(x)) return DASH;
  const r = roundHalfUp(x, d);
  const [intPart, frac] = Math.abs(r).toFixed(d).split('.');
  return (r < 0 ? '-' : '') + groupThousands(intPart) + (frac !== undefined ? `,${frac}` : '');
}

/** 29.3 → "29,3%"; null → "–". */
export function fmtPct(x, d = 1) {
  if (!isNum(x)) return DASH;
  return `${fmtDec(x, d)}%`;
}

/** 1230 → "1.230"; null → "". */
export function fmtCount(n) {
  if (!isNum(n)) return '';
  const r = roundHalfUp(n, 0);
  return (r < 0 ? '-' : '') + groupThousands(String(Math.abs(r)));
}

/** 46 → "46"; 38.3 → "38,3"; null → "–". */
export function fmtNarrNum(x) {
  if (!isNum(x)) return DASH;
  const r = round1(x);
  return Number.isInteger(r) ? fmtCount(r) : fmtDec(r, 1);
}

/** "±2,8%"; 2 desimal hanya untuk nilai manual dengan desimal kedua ≠ 0 ("±2,83%"). */
export function fmtMoe(x, opts = {}) {
  if (!isNum(x)) return '';
  const manual = opts && typeof opts.manual === 'boolean'
    ? opts.manual
    : Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;
  const hundredths = Math.round(Math.abs(roundHalfUp(x, 2)) * 100) % 10;
  return `±${fmtDec(x, manual && hundredths !== 0 ? 2 : 1)}%`;
}

/**
 * Baca ketikan angka gaya Indonesia — identik dengan backend (methodology §5.3).
 *   '1.230' (integer) → 1230; '2,8' → 2.8; '±2,83%' → 2.83; '1,234.5' → null.
 */
export function parseIdNumber(input, { integer = false } = {}) {
  if (typeof input === 'number') {
    if (!Number.isFinite(input)) return null;
    if (integer && !Number.isInteger(input)) return null;
    return input;
  }
  if (typeof input !== 'string') return null;
  let s = input.trim().replace(/^±/, '').replace(/%$/, '').replace(/\s+/g, '');
  if (!/^-?[\d.,]+$/.test(s) || !/\d/.test(s)) return null;
  const hasDot = s.includes('.');
  const hasComma = s.includes(',');
  if (integer) {
    if (hasComma) return null;
    if (hasDot) {
      if (!/^-?\d{1,3}(\.\d{3})+$/.test(s)) return null;
      s = s.replace(/\./g, '');
    }
  } else if (hasDot && hasComma) {
    if (s.lastIndexOf(',') < s.lastIndexOf('.')) return null;
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (hasComma) {
    if (s.indexOf(',') !== s.lastIndexOf(',')) return null;
    s = s.replace(',', '.');
  }
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  if (integer && !Number.isInteger(n)) return null;
  return n;
}

// ── Tanggal ──────────────────────────────────────────────────────────────────

export function isIsoDate(s) {
  if (typeof s !== 'string') return false;
  const m = ISO_DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

/** Tanggal kalender WIB 'YYYY-MM-DD' dari 'YYYY-MM-DD', string berwaktu, Date, atau epoch ms. */
export function toJakartaYmd(d) {
  if (d === null || d === undefined || d === '') return null;
  if (typeof d === 'string' && ISO_DATE_RE.test(d)) return isIsoDate(d) ? d : null;
  const t = d instanceof Date ? d.getTime() : (typeof d === 'number' ? d : new Date(d).getTime());
  if (!Number.isFinite(t)) return null;
  return new Date(t + WIB_OFFSET_MS).toISOString().slice(0, 10);
}

function ymdParts(ymd) {
  const m = ISO_DATE_RE.exec(ymd);
  return { y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) };
}

const toUpper = (s) => String(s).toLocaleUpperCase('id-ID');
const PERIOD_STYLES = new Set(['cover', 'footer', 'method', 'history']);

/** Sama dengan backend formatPeriod: cover "16 - 19 NOVEMBER 2026", footer en dash, method "16-19 November 2026". */
export function formatPeriod(period, style = 'method') {
  const st = PERIOD_STYLES.has(style) ? style : 'method';
  let start = toJakartaYmd(period && period.start);
  let end = toJakartaYmd(period && period.end);
  if (!start) return null;
  if (!end) end = start;
  if (end < start) [start, end] = [end, start];
  const a = ymdParts(start);
  const b = ymdParts(end);
  const upper = st === 'cover' || st === 'footer';
  const mon = (m) => (upper ? toUpper(MONTHS_ID[m - 1]) : MONTHS_ID[m - 1]);
  if (start === end) return `${a.d} ${mon(a.m)} ${a.y}`;
  const sep = st === 'footer' ? ' – ' : ' - ';
  if (a.y === b.y && a.m === b.m) {
    const daySep = st === 'cover' ? ' - ' : st === 'footer' ? ' – ' : '-';
    return `${a.d}${daySep}${b.d} ${mon(a.m)} ${a.y}`;
  }
  if (a.y === b.y) return `${a.d} ${mon(a.m)}${sep}${b.d} ${mon(b.m)} ${b.y}`;
  return `${a.d} ${mon(a.m)} ${a.y}${sep}${b.d} ${mon(b.m)} ${b.y}`;
}

/** '2026-11-16' → "16 November 2026"; tidak valid → "". */
export function fmtDateId(value) {
  const day = toJakartaYmd(value);
  if (!day) return '';
  const { y, m, d } = ymdParts(day);
  return `${d} ${MONTHS_ID[m - 1]} ${y}`;
}

/**
 * Tanggal + jam WIB untuk catatan seperti "Ada perubahan yang belum tersimpan
 * dari {tanggal jam}": "21 November 2026 10.09". Tidak valid → "".
 */
export function fmtDateTimeId(value) {
  const t = value instanceof Date ? value.getTime() : (typeof value === 'number' ? value : new Date(value).getTime());
  if (!Number.isFinite(t)) return '';
  const iso = new Date(t + WIB_OFFSET_MS).toISOString();
  const { y, m, d } = ymdParts(iso.slice(0, 10));
  return `${d} ${MONTHS_ID[m - 1]} ${y} ${iso.slice(11, 13)}.${iso.slice(14, 16)}`;
}

/** '2026-11-16' → "Nov 26". */
export function waveCodeFor(value) {
  const day = toJakartaYmd(value);
  if (!day) return null;
  const { y, m } = ymdParts(day);
  return `${MONTH_ABBR_ID[m - 1]} ${String(y).slice(-2)}`;
}

// ── Teks ─────────────────────────────────────────────────────────────────────

/** ['a','b','c'] → 'a, b, dan c'. */
export function joinId(items) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x !== null && x !== undefined && x !== '').map(String);
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} dan ${list[1]}`;
  return `${list.slice(0, -1).join(', ')}, dan ${list[list.length - 1]}`;
}

/**
 * Normalisasi spasi untuk membandingkan narasi dengan teks otomatis (server
 * menghitung basis_hash dari teks yang dinormalisasi dengan cara yang sama).
 */
export function normalizeWhitespace(s) {
  return String(s == null ? '' : s).replace(/\s+/g, ' ').trim();
}

/** Dua teks sama setelah normalisasi spasi. */
export function sameText(a, b) {
  return normalizeWhitespace(a) === normalizeWhitespace(b);
}
