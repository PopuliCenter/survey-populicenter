/**
 * questionnaireNumbers.js — util nomor kuesioner yang ditugaskan ke TPD.
 *
 * Dipakai di Manajemen TPD (modal "Ubah penugasan", pembagian nomor otomatis
 * saat menugaskan banyak TPD, kolom "Nomor kuesioner" di tabel per survei).
 *
 * Nomor disimpan sebagai STRING (boleh berawalan, mis. "SBY-001"). Rentang
 * ditampilkan ringkas dengan tanda pisah en ("001–030") dan bisa diketik balik.
 *
 * Bentrok/ganda dibandingkan lewat numberKey(): nomor yang seluruhnya angka
 * dibandingkan sebagai bilangan ("001" = "1"), lainnya apa adanya ("RT01" ≠
 * "RT1") — sama dengan server. Nilai tersimpan tidak pernah diubah oleh
 * perbandingan ini.
 */

export const MAX_NUMBERS = 5000;
// Nomor angka terbesar yang diterima (15 digit — tepat sebagai bilangan JS).
const MAX_NUMBER_VALUE = 999999999999999;

const EN_DASH = '–';
const ALL_DIGITS = /^\d+$/;

/**
 * Kunci pembanding nomor kuesioner: angka murni tanpa nol di depan ("001" →
 * "1", "000" → "0"); selain itu teks apa adanya (setelah trim).
 */
export function numberKey(n) {
  const s = String(n ?? '').trim();
  return ALL_DIGITS.test(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

/**
 * Nomor angka murni yang lebih pendek dari lebar survei diberi nol di depan
 * ("5" → "005" bila lebar 3). Lebar ≤ 1, nomor berawalan, atau nomor yang
 * sudah cukup panjang tidak diubah (tak pernah memotong).
 */
export function padNumber(n, width) {
  const s = String(n ?? '').trim();
  if (!(width > 1) || !ALL_DIGITS.test(s) || s.length >= width) return s;
  return s.padStart(width, '0');
}

function splitSuffix(token) {
  const m = String(token).match(/^(.*?)(\d+)$/);
  return m ? { prefix: m[1], digits: m[2], num: parseInt(m[2], 10) } : null;
}

// Lebar nol di depan untuk rentang "awal–akhir": ikut digit awal bila awalnya
// bernol di depan atau panjang kedua ujung sama; selain itu tanpa padding.
function rangeWidth(startDigits, endDigits) {
  if (startDigits.length > 1 && startDigits[0] === '0') return startDigits.length;
  if (startDigits.length === endDigits.length) return startDigits.length;
  return 0;
}

// Digit bermakna (tanpa nol di depan) — batas 15 digit sama dengan server.
const significantDigits = (d) => d.replace(/^0+(?=\d)/, '').length;

function expandRange(prefix, startDigits, endDigits) {
  // Di atas 15 digit angka JS tak lagi tepat (i + 1 bisa sama dengan i) →
  // perulangan tak berujung dan tab membeku. Tolak lebih dulu.
  if (significantDigits(startDigits) > 15 || significantDigits(endDigits) > 15) {
    return { error: 'Nomor terlalu besar (maks. 15 digit).' };
  }
  const a = parseInt(startDigits, 10);
  const b = parseInt(endDigits, 10);
  if (b < a) return { error: `Rentang terbalik: ${prefix}${startDigits}${EN_DASH}${endDigits}` };
  if (b - a + 1 > MAX_NUMBERS) return { error: `Rentang terlalu besar (maks. ${MAX_NUMBERS} nomor).` };
  const width = rangeWidth(startDigits, endDigits);
  const out = [];
  for (let i = a; i <= b; i += 1) out.push(`${prefix}${width ? String(i).padStart(width, '0') : String(i)}`);
  return { numbers: out };
}

// Satu token → daftar nomor. Rentang dikenali bila memakai – / — (bebas
// awalan), " - " berspasi, atau "001-030" (dua angka murni tanpa awalan).
// Token lain (mis. "SBY-001", "RT01-05", "2024-001") dianggap satu nomor utuh.
function parseToken(token) {
  const dash = token.match(/^(.*?)(\d+)\s*(?:[–—]|\s-\s)\s*(.*?)(\d+)$/);
  if (dash) {
    const [, p1, d1, p2, d2] = dash;
    if (p2 === '' || p2 === p1) return expandRange(p1, d1, d2);
  }
  const plain = token.match(/^(\d+)-(\d+)$/);
  if (plain) {
    const [, d1, d2] = plain;
    const leading = (d) => d.length > 1 && d[0] === '0';
    const a = parseInt(d1, 10);
    const b = parseInt(d2, 10);
    if (a < b && (d1.length === d2.length || (!leading(d1) && !leading(d2)))) {
      return expandRange('', d1, d2);
    }
  }
  return { numbers: [token] };
}

/** Nomor yang terbaca sama (numberKey) dengan nomor sebelumnya di daftar. */
export function findDuplicates(list) {
  const seen = new Set();
  const dup = [];
  for (const n of list || []) {
    const key = numberKey(n);
    if (seen.has(key) && !dup.includes(n)) dup.push(n);
    seen.add(key);
  }
  return dup;
}

/**
 * Teks bebas → daftar nomor. Pemisah: baris baru, koma, titik koma.
 *
 * opsi:
 *  - keep  — nomor yang SUDAH tersimpan untuk TPD ini. Token yang persis sama
 *            dengan salah satunya dipakai apa adanya (tak pernah dibaca sebagai
 *            rentang/diberi nol), mis. nomor tunggal "RT 01 - 05". Begitu pula
 *            tiap nomor hasil uraian rentang ringkas ("8–10" dari nomor tersimpan
 *            "8","9","10") — nomor lama tak pernah ditulis ulang menjadi "008".
 *  - width — lebar nol di depan survei; nomor angka murni BARU yang lebih
 *            pendek diberi nol ("1-30" → "001"…"030" bila lebar 3).
 * @returns {{ numbers: string[], error: string|null, padded: number }}
 */
export function parseNumberList(text, { keep, width = 0 } = {}) {
  const kept = keep ? new Set([...keep].map((n) => String(n).trim())) : null;
  const tokens = String(text || '')
    .split(/[\n,;]+/)
    .map((s) => s.replace(/[\u200B-\u200D\uFEFF]/g, '').replace(/\u00A0/g, ' ').trim())
    .filter(Boolean);
  const numbers = [];
  let padded = 0;
  for (const t of tokens) {
    if (kept && kept.has(t)) {
      numbers.push(t);
    } else {
      const res = parseToken(t);
      if (res.error) return { numbers: [], error: res.error, padded: 0 };
      for (const n of res.numbers) {
        const p = kept && kept.has(n) ? n : padNumber(n, width);
        if (p !== n) padded += 1;
        numbers.push(p);
      }
    }
    if (numbers.length > MAX_NUMBERS) {
      return { numbers: [], error: `Terlalu banyak nomor (maks. ${MAX_NUMBERS}).`, padded: 0 };
    }
  }
  const dup = findDuplicates(numbers);
  if (dup.length) {
    return { numbers: [], error: `Nomor ganda: ${dup.slice(0, 10).join(', ')}${dup.length > 10 ? '…' : ''}`, padded: 0 };
  }
  return { numbers, error: null, padded };
}

/**
 * Daftar nomor yang diketik (tanpa pembacaan rentang) → nomor angka murni BARU
 * diberi nol sesuai lebar survei; nomor di `keep` (sudah tersimpan) tetap.
 * @returns {{ numbers: string[], padded: number }}
 */
export function padNewNumbers(list, { keep, width = 0 } = {}) {
  const kept = keep ? new Set([...keep].map((n) => String(n).trim())) : null;
  let padded = 0;
  const numbers = (list || []).map((raw) => {
    const s = String(raw).trim();
    if (kept && kept.has(s)) return s;
    const p = padNumber(s, width);
    if (p !== s) padded += 1;
    return p;
  });
  return { numbers, padded };
}

/**
 * Daftar nomor → teks ringkas ("001–030, 045, SBY-001–SBY-010"). Urutan asli
 * dipertahankan; hanya deret berurutan (awalan & lebar sama) yang diringkas,
 * dan HANYA bila teks ringkasnya terbaca balik persis sama — awalan yang
 * mirip pemisah rentang (mis. "RT 01 - 05", "RT 01 - 06") ditulis satu per satu.
 */
export function formatNumberRanges(list) {
  if (!Array.isArray(list) || list.length === 0) return '';
  const parts = [];
  let run = null; // { first, last, prefix, width, num, items }
  const flush = () => {
    if (!run) return;
    const { items } = run;
    if (items.length === 1) {
      parts.push(items[0]);
    } else {
      const text = `${run.first}${EN_DASH}${run.last}`;
      const back = parseToken(text);
      const roundTrips = !back.error && back.numbers.length === items.length
        && back.numbers[0] === run.first && back.numbers[items.length - 1] === run.last;
      if (roundTrips) parts.push(text);
      else parts.push(...items);
    }
    run = null;
  };
  for (const raw of list) {
    const token = String(raw);
    const s = splitSuffix(token);
    if (run && s && s.prefix === run.prefix) {
      const expected = `${run.prefix}${String(run.num + 1).padStart(run.width, '0')}`;
      if (expected === token) {
        run.last = token;
        run.num += 1;
        run.items.push(token);
        continue;
      }
    }
    flush();
    if (s) {
      run = { first: token, last: token, prefix: s.prefix, width: s.digits.length, num: s.num, items: [token] };
    } else {
      parts.push(token);
    }
  }
  flush();
  return parts.join(', ');
}

/** Angka tertinggi dari akhiran digit seluruh nomor (0 bila tak ada). */
export function maxNumericSuffix(numbers) {
  let mx = 0;
  for (const n of numbers || []) {
    const s = splitSuffix(n);
    if (s && s.num > mx) mx = s.num;
  }
  return mx;
}

/** Angka terendah dari akhiran digit seluruh nomor (0 bila tak ada). */
export function minNumericSuffix(numbers) {
  let mn = 0;
  for (const n of numbers || []) {
    const s = splitSuffix(n);
    if (s && (!mn || s.num < mn)) mn = s.num;
  }
  return mn;
}

/**
 * Lebar nol di depan yang sudah dipakai di survei: nomor bernol di depan
 * menentukan lebarnya; tanpa itu, panjang akhiran terpendek; kosong → 3.
 */
export function detectPadWidth(numbers, fallback = 3) {
  let padded = 0;
  let shortest = 0;
  for (const n of numbers || []) {
    const s = splitSuffix(n);
    if (!s) continue;
    if (s.digits.length > 1 && s.digits[0] === '0') padded = Math.max(padded, s.digits.length);
    if (!shortest || s.digits.length < shortest) shortest = s.digits.length;
  }
  if (padded) return padded;
  if (shortest) return shortest;
  return fallback;
}

/**
 * Lebar nol di depan untuk nomor yang DIKETIK bebas: hanya bila survei sudah
 * memakai nomor bernol di depan ("001"); selain itu 0 (nomor apa adanya).
 * Beda dengan detectPadWidth yang dipakai untuk blok nomor otomatis.
 */
export function leadingZeroWidth(numbers) {
  let width = 0;
  for (const n of numbers || []) {
    const s = splitSuffix(n);
    if (s && s.digits.length > 1 && s.digits[0] === '0') width = Math.max(width, s.digits.length);
  }
  return width;
}

/** Semua nomor yang dipakai pada respons /surveyors/assigned-numbers/:surveyId. */
export function collectAssignedNumbers(assignments, { excludeIds } = {}) {
  const out = [];
  const skip = excludeIds ? new Set([...excludeIds].map(String)) : null;
  for (const a of assignments || []) {
    if (skip && skip.has(String(a.surveyor_id))) continue;
    for (const n of a.assigned_numbers || []) out.push(String(n).trim());
  }
  return out;
}

/**
 * Bagi blok nomor berurutan per TPD sesuai urutan `ids`.
 * @returns {{ byId: Record<string,string[]>, first: string, last: string } | { error: string }}
 */
export function buildNumberBlocks(ids, quota, start, width = 3) {
  const q = Number(quota);
  const s = Number(start);
  // Nomor 0 sah (sama dengan nomor_awal di file upload penugasan).
  if (!Number.isInteger(s) || s < 0) return { error: 'Nomor awal harus bilangan bulat ≥ 0.' };
  if (!Number.isInteger(q) || q < 1) return { error: 'Kuota harus bilangan bulat ≥ 1.' };
  if (s + q * ids.length - 1 > MAX_NUMBER_VALUE) return { error: 'Nomor terlalu besar (maks. 15 digit).' };
  const pad = (n) => (width > 0 ? String(n).padStart(width, '0') : String(n));
  const byId = {};
  let cursor = s;
  for (const id of ids) {
    const block = [];
    for (let k = 0; k < q; k += 1) { block.push(pad(cursor)); cursor += 1; }
    byId[id] = block;
  }
  return { byId, first: pad(s), last: pad(cursor - 1), pad };
}

/**
 * Nomor dalam `candidate` yang sudah dipakai (`used`: array/Set). Dibanding
 * lewat numberKey — "1" bentrok dengan "001". Mengembalikan teks `candidate`.
 */
export function findClashes(candidate, used) {
  const keys = new Set();
  for (const n of used || []) keys.add(numberKey(n));
  const out = [];
  const seen = new Set();
  for (const n of candidate || []) {
    if (keys.has(numberKey(n)) && !seen.has(n)) {
      seen.add(n);
      out.push(n);
    }
  }
  return out;
}

/** Sama-tidaknya dua daftar nomor (urutan diabaikan). */
export function sameNumberSet(a, b) {
  const x = a || [];
  const y = b || [];
  if (x.length !== y.length) return false;
  const set = new Set(x);
  return y.every((n) => set.has(n));
}
