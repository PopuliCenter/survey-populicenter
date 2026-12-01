'use strict';

/**
 * tpdBulk — helper murni (tanpa DB) untuk unggah akun TPD, unggah penugasan,
 * dan ekspor penugasan per survei.
 */
const ExcelJS = require('exceljs');
const { MAX_NUMBER_RANGE, MAX_NUMBER_DIGITS } = require('./validators');

/** Kolom file akun TPD (urutan bebas; alias pertama = nama di template). */
const TPD_COLUMNS = [
  { key: 'nama', aliases: ['nama', 'name'] },
  { key: 'email', aliases: ['email'] },
  { key: 'password', aliases: ['password'] },
];

/** Kolom file penugasan. Kolom lain (nama, terisi dari file ekspor) diabaikan. */
const ASSIGN_COLUMNS = [
  { key: 'email', aliases: ['email_tpd', 'email_surveyor', 'email'] },
  { key: 'kuota', aliases: ['kuota', 'kuota_per_tpd', 'quota'] },
  { key: 'nomor_awal', aliases: ['nomor_awal'], required: false },
  { key: 'nomor_akhir', aliases: ['nomor_akhir'], required: false },
];

const EXPORT_HEADERS = ['email_tpd', 'nama', 'kuota', 'nomor_awal', 'nomor_akhir', 'terisi'];
const DEFAULT_NUMBER_WIDTH = 3;

/** "3", "3 dan 7", "3, 5 dan 7" */
function joinId(items) {
  const list = items.map(String);
  if (list.length <= 1) return list.join('');
  return `${list.slice(0, -1).join(', ')} dan ${list[list.length - 1]}`;
}

/**
 * Galat email ganda di dalam satu file: setiap kemunculan SETELAH yang pertama
 * diberi pesan "Email muncul N kali (baris X dan Y)".
 * @param {Array<{ row: number, email: string }>} entries - email sudah dinormalisasi
 * @returns {Array<{ row: number, message: string }>}
 */
function duplicateEmailErrors(entries) {
  const byEmail = new Map();
  for (const e of entries) {
    if (!e.email) continue;
    if (!byEmail.has(e.email)) byEmail.set(e.email, []);
    byEmail.get(e.email).push(e.row);
  }
  const errors = [];
  for (const rows of byEmail.values()) {
    if (rows.length < 2) continue;
    const message = `Email muncul ${rows.length} kali (baris ${joinId(rows)})`;
    for (const row of rows.slice(1)) errors.push({ row, message });
  }
  return errors;
}

/** Urutkan galat per baris (stabil) — agar pengguna membaca dari atas ke bawah. */
function sortRowErrors(errors) {
  return errors
    .map((e, i) => ({ e, i }))
    .sort((a, b) => a.e.row - b.e.row || a.i - b.i)
    .map(({ e }) => e);
}

/**
 * Jalankan fn untuk tiap item dengan konkurensi terbatas, hasil sesuai urutan.
 * @template T, R
 * @param {T[]} items
 * @param {number} limit
 * @param {(item: T, index: number) => Promise<R>} fn
 * @returns {Promise<R[]>}
 */
async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  }
  const workers = [];
  for (let k = 0; k < Math.min(limit, items.length); k++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

// ─── Nomor kuesioner ──────────────────────────────────────────────────────────

const isDigits = (s) => typeof s === 'string' && /^\d+$/.test(s);

/**
 * Kunci pembanding nomor kuesioner (kontrak S1, sama persis dengan frontend):
 * nomor angka dibandingkan tanpa nol di depan ("001" = "1"), nomor lain apa
 * adanya ("RT01" ≠ "RT1"). Hanya untuk membandingkan — nilai tersimpan tidak
 * pernah ditulis ulang.
 * @param {unknown} n
 * @returns {string}
 */
function numberKey(n) {
  const s = n === undefined || n === null ? '' : String(n).trim();
  return isDigits(s) ? s.replace(/^0+(?=\d)/, '') : s;
}

/**
 * Nilai bilangan dari nomor angka yang TEPAT sebagai bilangan JS (≤ 15 digit
 * bermakna); null untuk nomor non-angka atau yang terlalu panjang.
 * @param {unknown} raw
 * @returns {number|null}
 */
function exactInt(raw) {
  const key = numberKey(raw);
  return isDigits(key) && key.length <= MAX_NUMBER_DIGITS ? Number(key) : null;
}

/** Tulis n dengan nol di depan sampai `width` digit (tak pernah memotong). */
function formatNumber(n, width) {
  return String(n).padStart(width, '0');
}

/**
 * Lebar nol-depan yang SUDAH dipakai di survei: panjang nomor-angka terpendek
 * (nomor ber-padding sama panjang; nomor di atas batas padding lebih panjang).
 * Belum ada nomor → 3 ("001").
 * @param {string[]} numbers
 */
function detectNumberWidth(numbers) {
  let width = Infinity;
  for (const raw of numbers || []) {
    const s = String(raw).trim();
    if (isDigits(s)) width = Math.min(width, s.length);
  }
  return width === Infinity ? DEFAULT_NUMBER_WIDTH : width;
}

/** @returns {string[]} */
function expandRange(start, end, width) {
  const out = new Array(end - start + 1);
  for (let n = start, i = 0; n <= end; n++, i++) out[i] = formatNumber(n, width);
  return out;
}

/**
 * Bila daftar nomor = satu rentang angka yang utuh (tanpa celah/duplikat, tiap
 * nomor ≤ 15 digit bermakna), kembalikan { start, end, width }; selain itu null
 * (mis. ["001","005"], ["1","001"], "A-01").
 * @param {unknown} numbers
 */
function numbersAsRange(numbers) {
  if (!Array.isArray(numbers) || numbers.length === 0) return null;
  const ints = [];
  let width = Infinity;
  for (const raw of numbers) {
    const s = String(raw).trim();
    const n = exactInt(s);
    if (n === null) return null;
    width = Math.min(width, s.length);
    ints.push(n);
  }
  ints.sort((a, b) => a - b);
  for (let i = 1; i < ints.length; i++) {
    if (ints[i] !== ints[0] + i) return null;
  }
  return { start: ints[0], end: ints[ints.length - 1], width };
}

/**
 * Ringkas daftar angka terurut menjadi teks rentang: "001–010, 015, 020–022".
 * @param {number[]} ints - terurut naik, unik
 * @param {number} width
 * @param {number} [maxParts]
 */
function compressNumbers(ints, width, maxParts = 5) {
  const parts = [];
  let i = 0;
  while (i < ints.length) {
    let j = i;
    while (j + 1 < ints.length && ints[j + 1] === ints[j] + 1) j++;
    parts.push(i === j
      ? formatNumber(ints[i], width)
      : `${formatNumber(ints[i], width)}–${formatNumber(ints[j], width)}`);
    i = j + 1;
  }
  if (parts.length > maxParts) return `${parts.slice(0, maxParts).join(', ')}, …`;
  return parts.join(', ');
}

/**
 * Rentang untuk kolom nomor_awal/nomor_akhir file ekspor — HANYA bila unggah
 * ulang menerimanya: satu rentang angka utuh, tiap nomor ≤ 15 digit bermakna,
 * paling banyak MAX_NUMBER_RANGE nomor. Selain itu null → kolom dikosongkan
 * (kosong = nomor yang sudah ada dipertahankan saat diunggah ulang).
 * @param {unknown} numbers
 */
function exportableRange(numbers) {
  const range = numbersAsRange(numbers);
  if (!range || range.end - range.start + 1 > MAX_NUMBER_RANGE) return null;
  return range;
}

/**
 * Cari bentrok nomor antar-TPD pada keadaan AKHIR survei setelah file diterapkan.
 * - TPD yang rentangnya diatur file: nomor lamanya diganti (tidak dihitung bentrok).
 * - TPD lain mempertahankan nomornya → tidak boleh beririsan dengan rentang file.
 * - Rentang antar-baris file juga tidak boleh beririsan.
 * Perbandingan memakai kunci S1 (numberKey: "001" = "1") agar TPD tidak memegang
 * nomor yang terbaca sama. Nomor non-angka / > 15 digit bermakna tak mungkin sama
 * dengan nomor di rentang file, jadi dilewati.
 *
 * @param {Array<{ row: number, surveyorId: string, start: number, end: number }>} ranges
 * @param {Array<{ surveyor_id: string, assigned_numbers: unknown }>} existingQuotas - semua baris kuota survei
 * @param {number} width - lebar tampilan nomor di pesan
 * @param {(ownerId: string) => string} describeOwner - "Budi (budi@x.com)"
 * @returns {Array<{ row: number, message: string }>}
 */
function findNumberClashes(ranges, existingQuotas, width, describeOwner) {
  const errors = [];
  const overridden = new Set(ranges.map((r) => r.surveyorId));

  const owned = [];
  for (const q of existingQuotas) {
    if (overridden.has(q.surveyor_id) || !Array.isArray(q.assigned_numbers)) continue;
    for (const raw of q.assigned_numbers) {
      const n = exactInt(raw);
      if (n !== null) owned.push({ n, owner: q.surveyor_id });
    }
  }
  owned.sort((a, b) => a.n - b.n);

  const lowerBound = (x) => {
    let lo = 0;
    let hi = owned.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (owned[mid].n < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  };

  // 1) Bentrok dengan nomor TPD lain yang tetap.
  for (const r of ranges) {
    const byOwner = new Map();
    for (let i = lowerBound(r.start); i < owned.length && owned[i].n <= r.end; i++) {
      const o = owned[i];
      if (o.owner === r.surveyorId) continue;
      if (!byOwner.has(o.owner)) byOwner.set(o.owner, new Set());
      byOwner.get(o.owner).add(o.n);
    }
    if (byOwner.size === 0) continue;
    const parts = [...byOwner.entries()].slice(0, 3).map(([owner, set]) => {
      const ints = [...set].sort((a, b) => a - b);
      return `${compressNumbers(ints, width)} milik ${describeOwner(owner)}`;
    });
    const more = byOwner.size > 3 ? ` dan ${byOwner.size - 3} TPD lain` : '';
    errors.push({
      row: r.row,
      message: `Nomor ${formatNumber(r.start, width)}–${formatNumber(r.end, width)} bentrok dengan nomor TPD lain di survei ini: ${parts.join('; ')}${more}`,
    });
  }

  // 2) Bentrok antar-baris file.
  for (let a = 0; a < ranges.length; a++) {
    for (let b = 0; b < ranges.length; b++) {
      if (a === b) continue;
      const x = ranges[a];
      const y = ranges[b];
      if (x.start <= y.end && y.start <= x.end) {
        errors.push({
          row: x.row,
          message: `Rentang nomor bentrok dengan baris ${y.row} (${formatNumber(y.start, width)}–${formatNumber(y.end, width)})`,
        });
      }
    }
  }
  return errors;
}

// ─── Ekspor penugasan ─────────────────────────────────────────────────────────

/** Judul survei → potongan nama file aman ASCII. */
function slugify(title) {
  const slug = String(title || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return slug || 'survei';
}

/**
 * Baris ekspor dari data penugasan.
 * @param {Array<{ email: string, name: string, quota: number, assigned_numbers: unknown, filled: number }>} items
 * @returns {Array<{ email_tpd: string, nama: string, kuota: number, nomor_awal: string, nomor_akhir: string,
 *   terisi: number, width: number|null, start: number|null, end: number|null }>}
 */
function buildExportRows(items) {
  return items
    .map((it) => {
      const range = exportableRange(it.assigned_numbers);
      return {
        email_tpd: it.email || '',
        nama: it.name || '',
        kuota: it.quota,
        nomor_awal: range ? formatNumber(range.start, range.width) : '',
        nomor_akhir: range ? formatNumber(range.end, range.width) : '',
        terisi: it.filled || 0,
        width: range ? range.width : null,
        start: range ? range.start : null,
        end: range ? range.end : null,
      };
    })
    .sort((a, b) => a.nama.localeCompare(b.nama, 'id', { sensitivity: 'base' })
      || a.email_tpd.localeCompare(b.email_tpd));
}

/** Sel CSV ber-pemisah `;` (kutip bila perlu). */
function csvCell(value) {
  const s = value === undefined || value === null ? '' : String(value);
  return /[;"\r\n,]|^\s|\s$/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

/** Cegah formula-injection di Excel untuk teks bebas (nama). */
function neutralizeFormula(s) {
  return /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
}

/**
 * CSV untuk Excel Indonesia: pemisah `;`, BOM UTF-8, akhir baris CRLF.
 * @returns {Buffer}
 */
function buildAssignmentCsv(rows) {
  const lines = [EXPORT_HEADERS.join(';')];
  for (const r of rows) {
    lines.push([
      csvCell(r.email_tpd),
      csvCell(neutralizeFormula(r.nama)),
      csvCell(r.kuota),
      csvCell(r.nomor_awal),
      csvCell(r.nomor_akhir),
      csvCell(r.terisi),
    ].join(';'));
  }
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf-8');
}

const PETUNJUK_ROWS = [
  ['Kolom', 'Keterangan'],
  ['email_tpd', 'Email akun TPD (wajib). Akun harus sudah dibuat dan aktif.'],
  ['nama', 'Nama TPD — hanya informasi, diabaikan saat diunggah ulang.'],
  ['kuota', 'Jumlah kuesioner yang boleh dikirim TPD di survei ini (wajib, angka bulat 1–100000, tanpa titik/koma).'],
  ['nomor_awal', 'Nomor kuesioner pertama untuk TPD ini (opsional, isi bersama nomor_akhir).'],
  ['nomor_akhir', 'Nomor kuesioner terakhir untuk TPD ini (opsional). Kosongkan keduanya untuk mempertahankan nomor yang sudah ada.'],
  ['terisi', 'Jumlah kuesioner yang sudah terkirim — hanya informasi, diabaikan saat diunggah ulang.'],
  ['', ''],
  ['Cara pakai', 'Ubah kuota atau nomor, tambah baris TPD baru, lalu unggah file ini lewat "Upload penugasan". Baris yang tidak berubah dibiarkan.'],
  ['', 'TPD yang barisnya dihapus dari file TIDAK dilepas dari survei.'],
];

/**
 * Workbook ekspor penugasan: lembar "Penugasan" (bisa langsung diunggah ulang)
 * + lembar "Petunjuk".
 * @returns {Promise<Buffer>}
 */
async function buildAssignmentXlsx(rows, surveyTitle) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Populi Center';
  wb.title = `Penugasan TPD — ${surveyTitle || ''}`.trim();

  const ws = wb.addWorksheet('Penugasan', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'email_tpd', key: 'email_tpd', width: 32 },
    { header: 'nama', key: 'nama', width: 28 },
    { header: 'kuota', key: 'kuota', width: 10 },
    { header: 'nomor_awal', key: 'nomor_awal', width: 13 },
    { header: 'nomor_akhir', key: 'nomor_akhir', width: 13 },
    { header: 'terisi', key: 'terisi', width: 10 },
  ];
  ws.getRow(1).font = { bold: true };

  for (const r of rows) {
    const row = ws.addRow({
      email_tpd: r.email_tpd,
      nama: r.nama,
      kuota: r.kuota,
      // Disimpan sebagai angka berformat nol-depan ("001") — tampil apa adanya
      // tanpa peringatan "angka disimpan sebagai teks".
      nomor_awal: r.start ?? null,
      nomor_akhir: r.end ?? null,
      terisi: r.terisi,
    });
    if (r.width && r.width > 1) {
      const fmt = '0'.repeat(r.width);
      row.getCell('nomor_awal').numFmt = fmt;
      row.getCell('nomor_akhir').numFmt = fmt;
    }
  }

  const help = wb.addWorksheet('Petunjuk');
  help.columns = [{ width: 14 }, { width: 100 }];
  PETUNJUK_ROWS.forEach((r) => help.addRow(r));
  help.getRow(1).font = { bold: true };

  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = {
  TPD_COLUMNS,
  ASSIGN_COLUMNS,
  EXPORT_HEADERS,
  DEFAULT_NUMBER_WIDTH,
  joinId,
  duplicateEmailErrors,
  sortRowErrors,
  mapWithConcurrency,
  formatNumber,
  numberKey,
  detectNumberWidth,
  expandRange,
  numbersAsRange,
  exportableRange,
  compressNumbers,
  findNumberClashes,
  slugify,
  buildExportRows,
  buildAssignmentCsv,
  buildAssignmentXlsx,
};
