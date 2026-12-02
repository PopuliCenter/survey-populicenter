/**
 * report/format.js — satu-satunya sumber format angka, tanggal, dan teks untuk
 * laporan v2 (PLAN §3.11). Murni (tanpa DB/pptxgenjs), aman di Jest.
 *
 * Aturan penting:
 *   - JANGAN pakai toLocaleString untuk angka: hasilnya bergantung build ICU.
 *     Semua angka teks memakai koma desimal dan titik ribuan, dibentuk manual.
 *   - Persentase di data adalah angka 0–100 bersatu desimal (pct1). Jumlah grup
 *     (kurung, narasi, gelembung, positive_sum tabel silang) mengikuti aturan
 *     "jumlah tampilan": round1(Σ round1(nilai)) — pembaca mencocokkan angka
 *     yang mereka lihat di slide (PLAN C8).
 *   - Tanggal 'YYYY-MM-DD' selalu WIB (Asia/Jakarta, UTC+7, tanpa DST).
 */
'use strict';

const DASH = '–'; // en dash: nilai kosong di tabel ("–")

const MONTHS_ID = Object.freeze([
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember',
]);
const MONTH_ABBR_ID = Object.freeze(['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Ags', 'Sep', 'Okt', 'Nov', 'Des']);

const WIB_OFFSET_MS = 7 * 60 * 60 * 1000;
const ISO_DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

// ── Angka ────────────────────────────────────────────────────────────────────

/** sign(x) · round(|x|·10^d + 1e-9) / 10^d — pembulatan setengah ke atas yang tahan galat biner. */
function roundHalfUp(x, d = 0) {
  if (!isNum(x)) return NaN;
  const f = 10 ** d;
  const r = (Math.sign(x) * Math.round(Math.abs(x) * f + 1e-9)) / f;
  return r === 0 ? 0 : r; // tanpa -0
}

/** Bulatkan ke 1 desimal (setengah ke atas). */
function round1(x) {
  return roundHalfUp(x, 1);
}

/** Persen 1 desimal dari hitungan bulat: n > 0 ? round(c·1000/n)/10 : 0. */
function pct1(count, n) {
  if (!isNum(n) || n <= 0 || !isNum(count)) return 0;
  return Math.round((count * 1000) / n) / 10;
}

/**
 * Aturan jumlah tampilan: round1(Σ round1(values[i])) untuk i di idxs (semua
 * indeks bila idxs tidak diberikan). null bila salah satu anggota null/bukan angka.
 */
function displaySum(values, idxs) {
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

/** 38.25 → "38,3"; 1234.5 → "1.234,5"; null/NaN → "–". */
function fmtDec(x, d = 1) {
  if (!isNum(x)) return DASH;
  const r = roundHalfUp(x, d);
  const [intPart, frac] = Math.abs(r).toFixed(d).split('.');
  const body = groupThousands(intPart) + (frac !== undefined ? `,${frac}` : '');
  return (r < 0 ? '-' : '') + body;
}

/** 29.3 → "29,3%"; null → "–". */
function fmtPct(x, d = 1) {
  if (!isNum(x)) return DASH;
  return `${fmtDec(x, d)}%`;
}

/** 1230 → "1.230"; -1230 → "-1.230"; null/NaN → "". */
function fmtCount(n) {
  if (!isNum(n)) return '';
  const r = roundHalfUp(n, 0);
  return (r < 0 ? '-' : '') + groupThousands(String(Math.abs(r)));
}

/** Angka di narasi: 46 → "46"; 38.3 → "38,3"; null → "–". */
function fmtNarrNum(x) {
  if (!isNum(x)) return DASH;
  const r = round1(x);
  return Number.isInteger(r) ? fmtCount(r) : fmtDec(r, 1);
}

/**
 * Margin of error: "±2,8%". Satu desimal; dua desimal hanya untuk nilai MANUAL
 * yang desimal keduanya bukan nol (PLAN C9): 2.83 → "±2,83%".
 *   opts.manual === true  → nilai isian pengguna (≤ 2 desimal tervalidasi)
 *   opts.manual === false → nilai hitungan rumus (selalu 1 desimal)
 *   tanpa opts            → heuristik: nilai yang tepat 2 desimal dianggap manual
 *                           (hasil rumus hampir tak pernah tepat 2 desimal)
 * null/NaN → "".
 */
function fmtMoe(x, opts = {}) {
  if (!isNum(x)) return '';
  const manual = opts && typeof opts.manual === 'boolean'
    ? opts.manual
    : Math.abs(x * 100 - Math.round(x * 100)) < 1e-6;
  const hundredths = Math.round(Math.abs(roundHalfUp(x, 2)) * 100) % 10;
  const decimals = manual && hundredths !== 0 ? 2 : 1;
  return `±${fmtDec(x, decimals)}%`;
}

/**
 * Baca angka ketikan gaya Indonesia (methodology §5.3), identik di frontend.
 *   '1.230' (integer) → 1230; '2,8' → 2.8; '±2,83%' → 2.83; '1.234,5' → 1234.5;
 *   '1,234.5' → null (ambigu); '' / 'abc' → null.
 */
function parseIdNumber(input, { integer = false } = {}) {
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

/** 'YYYY-MM-DD' dan tanggal kalender yang benar-benar ada. */
function isIsoDate(s) {
  if (typeof s !== 'string') return false;
  const m = ISO_DATE_RE.exec(s);
  if (!m) return false;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const d = Number(m[3]);
  const t = new Date(Date.UTC(y, mo - 1, d));
  return t.getUTCFullYear() === y && t.getUTCMonth() === mo - 1 && t.getUTCDate() === d;
}

function utcDay(ymd) {
  const m = ISO_DATE_RE.exec(ymd);
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

/** Selisih hari b − a (tanggal ISO); null bila salah satu tidak valid. */
function daysBetween(a, b) {
  if (!isIsoDate(a) || !isIsoDate(b)) return null;
  return Math.round((utcDay(b) - utcDay(a)) / 86400000);
}

/**
 * Tanggal kalender WIB 'YYYY-MM-DD'.
 *   'YYYY-MM-DD' → apa adanya (bila valid); string berwaktu / Date / epoch ms →
 *   momen itu di WIB ('2026-11-15T18:30:00Z' → '2026-11-16'). Tidak valid → null.
 */
function toJakartaYmd(d) {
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

const PERIOD_STYLES = new Set(['cover', 'footer', 'method', 'history']);

/**
 * Teks periode (PLAN §3.11; methodology §3.2 dengan pemisah C5):
 *   cover   "16 - 19 NOVEMBER 2026" · "28 OKTOBER - 2 NOVEMBER 2026"
 *   footer  "16 – 19 NOVEMBER 2026" (en dash berspasi; awalan "PERIODE SURVEI: " ditambah pemanggil)
 *   method  "16-19 November 2026" · "28 Oktober - 2 November 2026" · "28 Desember 2026 - 3 Januari 2027"
 *   history = method
 * Satu hari → "16 November 2026" (kapital untuk cover/footer). Tanpa start → null;
 * tanpa end → satu hari. start > end ditukar.
 */
function formatPeriod(period, style = 'method') {
  const st = PERIOD_STYLES.has(style) ? style : 'method';
  let start = toJakartaYmd(period && period.start);
  let end = toJakartaYmd(period && period.end);
  if (!start) return null;
  if (!end) end = start;
  if (end < start) [start, end] = [end, start];
  const a = ymdParts(start);
  const b = ymdParts(end);
  const upper = st === 'cover' || st === 'footer';
  const mon = (m) => (upper ? toUpperId(MONTHS_ID[m - 1]) : MONTHS_ID[m - 1]);
  if (start === end) return `${a.d} ${mon(a.m)} ${a.y}`;
  const sep = st === 'footer' ? ' – ' : ' - ';
  if (a.y === b.y && a.m === b.m) {
    const daySep = st === 'cover' ? ' - ' : st === 'footer' ? ' – ' : '-';
    return `${a.d}${daySep}${b.d} ${mon(a.m)} ${a.y}`;
  }
  if (a.y === b.y) return `${a.d} ${mon(a.m)}${sep}${b.d} ${mon(b.m)} ${b.y}`;
  return `${a.d} ${mon(a.m)} ${a.y}${sep}${b.d} ${mon(b.m)} ${b.y}`;
}

/** '2026-11-16' → 'Nov 26'; tidak valid → null. */
function waveCodeFor(ymd) {
  const day = toJakartaYmd(ymd);
  if (!day) return null;
  const { y, m } = ymdParts(day);
  return `${MONTH_ABBR_ID[m - 1]} ${String(y).slice(-2)}`;
}

const ROMAN = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
function toRoman(n) {
  let out = '';
  let rest = n;
  for (const [v, s] of ROMAN) {
    while (rest >= v) { out += s; rest -= v; }
  }
  return out;
}

/**
 * Saran kode gelombang untuk SEMUA gelombang (tertaut + survei ini), data §3.8.
 * @param {Array<{key: string, start_date: string|Date|null}>} waves
 * @returns {Map<string,string>} key → "Nov 26", atau "Nov I 26" / "Nov II 26" bila
 *   ≥ 2 gelombang berbagi bulan-tahun (angka romawi menurut start_date, lalu urutan
 *   masukan). start_date null/tidak valid → tidak ada entri.
 */
function suggestWaveCodes(waves) {
  const out = new Map();
  const groups = new Map();
  (Array.isArray(waves) ? waves : []).forEach((w, idx) => {
    if (!w) return;
    const day = toJakartaYmd(w.start_date);
    if (!day) return;
    const base = waveCodeFor(day);
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push({ key: w.key, day, idx });
  });
  for (const [base, list] of groups) {
    if (list.length === 1) {
      out.set(list[0].key, base);
      continue;
    }
    list.sort((p, q) => (p.day < q.day ? -1 : p.day > q.day ? 1 : p.idx - q.idx));
    const [mon, yy] = base.split(' ');
    list.forEach((w, i) => out.set(w.key, `${mon} ${toRoman(i + 1)} ${yy}`));
  }
  return out;
}

// ── Teks ─────────────────────────────────────────────────────────────────────

/** Huruf kapital gaya Indonesia (bukan aturan Turki untuk i). */
function toUpperId(s) {
  return String(s == null ? '' : s).toLocaleUpperCase('id-ID');
}

/**
 * Judul sampul 1–2 baris (methodology §3.4): bersihkan "Salinan dari", kurung di
 * akhir, dan awalan "Survei [Online|Nasional|Tatap Muka]" (bila sisanya ≥ 2 kata);
 * ≤ target karakter → satu baris; selain itu dibagi di batas kata dengan baris
 * terpanjang sependek mungkin (seri → baris atas lebih panjang).
 */
function splitTitleLines(title, { maxLines = 2, target = 26 } = {}) {
  let t = String(title == null ? '' : title).replace(/\s+/g, ' ').trim();
  t = t.replace(/^Salinan dari\s+/i, '');
  t = t.replace(/\s*[[(][^\])]*[\])]$/, '').trim();
  const m = /^Survei\s+(?:(?:Online|Nasional|Tatap Muka)\s+)?(.*)$/i.exec(t);
  if (m && m[1].split(' ').filter(Boolean).length >= 2) t = m[1];
  const u = toUpperId(t);
  if (!u) return [];
  if (u.length <= target || maxLines < 2) return [u];
  const words = u.split(' ');
  if (words.length < 2) return [u];
  let best = null;
  for (let i = 1; i < words.length; i++) {
    const a = words.slice(0, i).join(' ');
    const b = words.slice(i).join(' ');
    const score = Math.max(a.length, b.length);
    if (!best || score < best.score || (score === best.score && a.length >= b.length && best.a.length < best.b.length)) {
      best = { score, a, b };
    }
  }
  return [best.a, best.b];
}

/** ['a'] → 'a'; ['a','b'] → 'a dan b'; ['a','b','c'] → 'a, b, dan c'. */
function joinId(items) {
  const list = (Array.isArray(items) ? items : []).filter((x) => x !== null && x !== undefined && x !== '').map(String);
  if (list.length <= 1) return list[0] || '';
  if (list.length === 2) return `${list[0]} dan ${list[1]}`;
  return `${list.slice(0, -1).join(', ')}, dan ${list[list.length - 1]}`;
}

const PROVINCE_TITLE_EXCEPTIONS = {
  JAKARTA: 'DKI Jakarta',
  'DKI JAKARTA': 'DKI Jakarta',
  YOGYAKARTA: 'DI Yogyakarta',
  'DI YOGYAKARTA': 'DI Yogyakarta',
  'DAERAH ISTIMEWA YOGYAKARTA': 'DI Yogyakarta',
};

/** Nama provinsi kanonik → judul: JAKARTA → "DKI Jakarta", "KEPULAUAN RIAU" → "Kepulauan Riau". */
function titleCaseProvince(norm) {
  const key = String(norm == null ? '' : norm).replace(/\s+/g, ' ').trim().toUpperCase();
  if (PROVINCE_TITLE_EXCEPTIONS[key]) return PROVINCE_TITLE_EXCEPTIONS[key];
  return key.toLowerCase().split(' ').filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(' ');
}

const XML_INVALID_RE = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g; // eslint-disable-line no-control-regex
const LONE_SURROGATE_RE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;

/**
 * Buang karakter yang membuat XML PPTX rusak (U+000B dari Word, surrogate yatim)
 * dan seragamkan baris baru. Mempertahankan \n, \t, dan emoji. Idempoten.
 */
function sanitizeText(s) {
  return String(s == null ? '' : s)
    .replace(/\r\n?/g, '\n')
    .replace(XML_INVALID_RE, '')
    .replace(LONE_SURROGATE_RE, '');
}

/**
 * Pembersih isian pengguna di normaliser konfigurasi (methodology §3.5):
 * CRLF → LF, karakter XML-ilegal dibuang, spasi di ujung baris dibuang, ≥ 3 baris
 * baru dijadikan 2, trim. multiline:false → baris baru menjadi satu spasi.
 */
function cleanText(s, { multiline = true } = {}) {
  let t = sanitizeText(s)
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!multiline) t = t.replace(/[ \t]*\n+[ \t]*/g, ' ').trim();
  return t;
}

const BOLD_RE = /\*\*(?=\S)([\s\S]*?\S)\*\*/g;
const ITALIC_RE = /\*(?=[^\s*])([^*]*?[^\s*])\*|\*([^\s*])\*/g;

function splitByRe(text, re, onMatch, onPlain) {
  re.lastIndex = 0;
  let last = 0;
  let m;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) onPlain(text.slice(last, m.index));
    onMatch(m[1] !== undefined ? m[1] : m[2]);
    last = m.index + m[0].length;
  }
  if (last < text.length) onPlain(text.slice(last));
}

/**
 * Markup sebaris → run: hanya **tebal** dan *miring* (boleh bersarang: miring di
 * dalam tebal). Penanda tak berpasangan tetap teks biasa.
 * @returns {Array<{text: string, bold: boolean, italic: boolean}>}
 */
function parseInlineMarkup(s) {
  const text = String(s == null ? '' : s);
  const runs = [];
  const push = (t, bold, italic) => {
    if (!t) return;
    const prev = runs[runs.length - 1];
    if (prev && prev.bold === bold && prev.italic === italic) prev.text += t;
    else runs.push({ text: t, bold, italic });
  };
  const italics = (t, bold) => splitByRe(t, ITALIC_RE, (x) => push(x, bold, true), (x) => push(x, bold, false));
  splitByRe(text, BOLD_RE, (x) => italics(x, true), (x) => italics(x, false));
  return runs;
}

/** Markup dibuang: "**a** dan *b*" → "a dan b". */
function flattenMarkup(s) {
  return parseInlineMarkup(s).map((r) => r.text).join('');
}

module.exports = {
  roundHalfUp,
  round1,
  pct1,
  displaySum,
  fmtDec,
  fmtPct,
  fmtCount,
  fmtNarrNum,
  fmtMoe,
  parseIdNumber,
  isIsoDate,
  daysBetween,
  toJakartaYmd,
  formatPeriod,
  waveCodeFor,
  suggestWaveCodes,
  MONTHS_ID,
  MONTH_ABBR_ID,
  splitTitleLines,
  joinId,
  titleCaseProvince,
  toUpperId,
  sanitizeText,
  cleanText,
  parseInlineMarkup,
  flattenMarkup,
};
