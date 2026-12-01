const ExcelJS = require('exceljs');
const { cleanText } = require('./email');

/**
 * fileParser — baca file unggahan Excel (.xlsx) / CSV menjadi baris data.
 *
 * Dirancang untuk file yang dibuat/disimpan orang lapangan dengan Excel versi
 * apa pun, termasuk Excel berlokal Indonesia:
 * - Judul kolom dicocokkan TANPA peduli huruf besar/kecil, spasi, garis bawah,
 *   atau tanda hubung, URUTAN BEBAS, dan boleh memakai alias (mis. `email_tpd`
 *   atau `email_surveyor`). Kolom tambahan diabaikan.
 * - CSV: pemisah dideteksi otomatis dari baris judul (`,` `;` atau TAB — Excel
 *   lokal Indonesia menyimpan CSV dengan `;`), tanda kutip RFC-4180 (termasuk
 *   `""` di dalam kutipan dan baris baru di dalam sel) dihormati, BOM UTF-8
 *   dibuang, dan file yang bukan UTF-8 valid dibaca sebagai Windows-1252
 *   (format "CSV (Comma delimited)" Excel Windows).
 * - Baris yang semua selnya kosong (mis. `,,` dari baris berformat) dilewati.
 * - Karakter tak terlihat (zero-width, NBSP) dibuang dari setiap sel.
 * - .xls lama dan .xlsx rusak/terkunci ditolak dengan pesan yang jelas.
 *
 * Nomor baris (`_row`) = nomor baris seperti yang terlihat di Excel (judul =
 * baris 1), sehingga pesan galat bisa langsung dicari pengguna.
 */

const MSG = {
  unsupported: 'Format file tidak didukung. Gunakan file Excel (.xlsx) atau CSV (.csv).',
  xls: 'Format .xls lama tidak didukung — simpan sebagai .xlsx atau CSV.',
  encrypted: 'File Excel ini terkunci kata sandi. Buka di Excel, hapus kata sandinya, simpan sebagai .xlsx, lalu unggah lagi.',
  corrupt: 'File Excel tidak dapat dibaca (rusak atau bukan .xlsx yang valid). Buka file di Excel, simpan ulang sebagai .xlsx atau CSV, lalu unggah lagi.',
  empty: 'File kosong. Isi judul kolom di baris 1 dan data mulai baris 2.',
};

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const OLE_MAGIC = Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

/**
 * Normalisasi judul kolom untuk pencocokan: huruf kecil, buang semua selain
 * huruf/angka. "Email TPD", "email_tpd", "E-mail tpd" → "emailtpd".
 * @param {*} h
 * @returns {string}
 */
function normHeader(h) {
  return cleanText(h).toLowerCase().replace(/[^a-z0-9]/g, '');
}

/**
 * @typedef {{ key: string, aliases?: string[], required?: boolean }} ColumnSpec
 */

/**
 * Terima daftar kolom lama (array string) atau ColumnSpec[].
 * @param {Array<string|ColumnSpec>} columns
 * @returns {Array<{ key: string, aliases: string[], required: boolean, norm: string[] }>}
 */
function normalizeSpec(columns) {
  return columns.map((c) => {
    const spec = typeof c === 'string' ? { key: c } : c;
    const aliases = spec.aliases && spec.aliases.length ? spec.aliases : [spec.key];
    return {
      key: spec.key,
      aliases,
      required: spec.required !== false,
      norm: aliases.map(normHeader),
    };
  });
}

/**
 * Petakan judul kolom → indeks kolom. Alias yang lebih awal di daftar menang
 * bila beberapa ada sekaligus; judul ganda → kemunculan pertama.
 * @param {string[]} headers - judul mentah
 * @param {ReturnType<typeof normalizeSpec>} spec
 * @returns {{ map: Record<string, number>, error: string|null }}
 */
function mapHeaders(headers, spec) {
  const normalized = headers.map(normHeader);
  const map = {};
  const missing = [];
  for (const col of spec) {
    let idx = -1;
    for (const alias of col.norm) {
      idx = normalized.indexOf(alias);
      if (idx !== -1) break;
    }
    if (idx !== -1) map[col.key] = idx;
    else if (col.required) missing.push(col.aliases[0]);
  }
  if (missing.length === 0) return { map, error: null };

  const required = spec.filter((c) => c.required).map((c) => c.aliases[0]);
  const optional = spec.filter((c) => !c.required).map((c) => c.aliases[0]);
  const found = headers.map((h) => cleanText(h)).filter(Boolean);
  let msg = `Judul kolom tidak sesuai — kolom wajib belum ada: ${missing.join(', ')}. `
    + `Baris 1 harus berisi judul kolom: ${required.join(', ')}`
    + (optional.length ? ` (opsional: ${optional.join(', ')})` : '')
    + ', urutan bebas.';
  if (found.length) {
    const shown = found.slice(0, 8).map((h) => `"${h.slice(0, 40)}"`).join(', ');
    msg += ` Judul yang terbaca: ${shown}${found.length > 8 ? ', …' : ''}.`;
  } else {
    msg += ' Baris 1 file ini kosong.';
  }
  if (found.length === 1) {
    msg += ' Pastikan kolom dipisah koma (,) atau titik koma (;), atau unggah file .xlsx.';
  }
  return { map, error: msg };
}

/**
 * Bangun objek baris dari nilai sel; null bila semua sel yang dipakai kosong.
 * @param {(i: number) => string} getValue - ambil nilai sel bersih per indeks kolom
 * @param {Record<string, number>} map
 * @param {ReturnType<typeof normalizeSpec>} spec
 * @param {number} rowNumber
 */
function buildRow(getValue, map, spec, rowNumber) {
  const obj = { _row: rowNumber };
  let hasValue = false;
  for (const col of spec) {
    const idx = map[col.key];
    const v = idx === undefined ? '' : getValue(idx);
    obj[col.key] = v;
    if (v) hasValue = true;
  }
  return hasValue ? obj : null;
}

// ─── Dekode teks ──────────────────────────────────────────────────────────────

// Windows-1252 0x80–0x9F (sisanya identik dengan Latin-1). Tabel manual agar
// tidak bergantung pada build ICU Node.
const CP1252_HIGH = [
  0x20ac, 0xfffd, 0x201a, 0x0192, 0x201e, 0x2026, 0x2020, 0x2021,
  0x02c6, 0x2030, 0x0160, 0x2039, 0x0152, 0xfffd, 0x017d, 0xfffd,
  0xfffd, 0x2018, 0x2019, 0x201c, 0x201d, 0x2022, 0x2013, 0x2014,
  0x02dc, 0x2122, 0x0161, 0x203a, 0x0153, 0xfffd, 0x017e, 0x0178,
];

function decodeCp1252(buf) {
  let out = '';
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    out += String.fromCharCode(b >= 0x80 && b <= 0x9f ? CP1252_HIGH[b - 0x80] : b);
  }
  return out;
}

/**
 * Dekode buffer CSV: BOM UTF-8/UTF-16 dihormati; UTF-8 tak valid → Windows-1252.
 * @param {Buffer} buffer
 * @returns {string}
 */
function decodeText(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(buffer.subarray(2));
  }
  if (buffer.length >= 2 && buffer[0] === 0xfe && buffer[1] === 0xff) {
    // UTF-16 BE: tukar byte lalu dekode sebagai LE.
    const body = Buffer.from(buffer.subarray(2, 2 + Math.floor((buffer.length - 2) / 2) * 2));
    body.swap16();
    return new TextDecoder('utf-16le').decode(body);
  }
  let body = buffer;
  if (body.length >= 3 && body[0] === 0xef && body[1] === 0xbb && body[2] === 0xbf) {
    body = body.subarray(3);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(body);
  } catch {
    return decodeCp1252(body);
  }
}

// ─── CSV ──────────────────────────────────────────────────────────────────────

/**
 * Deteksi pemisah dari baris judul: hitung `,` `;` TAB di luar tanda kutip.
 * @param {string} text
 * @returns {string}
 */
function detectDelimiter(text) {
  const counts = { ',': 0, ';': 0, '\t': 0 };
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') inQuotes = !inQuotes;
    else if (!inQuotes && (c === '\n' || c === '\r')) {
      // Baris judul selesai — kecuali baris itu kosong (lompati baris kosong awal).
      if (counts[','] + counts[';'] + counts['\t'] > 0) break;
    } else if (!inQuotes && c in counts) counts[c]++;
  }
  let best = ',';
  for (const d of [';', '\t']) {
    if (counts[d] > counts[best]) best = d;
  }
  return best;
}

/**
 * Parser CSV RFC-4180 (toleran): kutipan, `""` escape, baris baru di dalam sel,
 * akhir baris CRLF/LF/CR. Spasi sebelum kutip pembuka diabaikan.
 * @param {string} text
 * @param {string} delimiter
 * @returns {string[][]} rekaman mentah (termasuk rekaman kosong, agar nomor baris tetap)
 */
function parseCsvRecords(text, delimiter) {
  const records = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const n = text.length;

  const endField = () => { row.push(field); field = ''; };
  const endRecord = () => { endField(); records.push(row); row = []; };

  while (i < n) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i++; continue;
      }
      field += c; i++; continue;
    }
    if (c === '"' && field.trim() === '') { field = ''; inQuotes = true; i++; continue; }
    if (c === delimiter) { endField(); i++; continue; }
    if (c === '\r') { endRecord(); i += text[i + 1] === '\n' ? 2 : 1; continue; }
    if (c === '\n') { endRecord(); i++; continue; }
    field += c; i++;
  }
  // Rekaman terakhir tanpa akhir baris.
  if (field !== '' || row.length > 0 || inQuotes) endRecord();
  return records;
}

function parseCSV(buffer, spec) {
  let text = decodeText(buffer);

  // Baris khusus Excel "sep=;" — tentukan pemisah, tak terlihat di Excel.
  let delimiter = null;
  const sepMatch = /^sep=(.)\r?\n?/i.exec(text);
  if (sepMatch) {
    delimiter = sepMatch[1];
    text = text.slice(sepMatch[0].length);
  }
  if (!text.trim()) return { rows: [], columns: [], error: MSG.empty };
  if (!delimiter) delimiter = detectDelimiter(text);

  const records = parseCsvRecords(text, delimiter);
  const isBlank = (rec) => rec.every((v) => cleanText(v) === '');

  const headerIdx = records.findIndex((rec) => !isBlank(rec));
  if (headerIdx === -1) return { rows: [], columns: [], error: MSG.empty };

  const { map, error } = mapHeaders(records[headerIdx], spec);
  if (error) return { rows: [], columns: [], error };

  const rows = [];
  for (let r = headerIdx + 1; r < records.length; r++) {
    const rec = records[r];
    const obj = buildRow((i) => cleanText(rec[i]), map, spec, r + 1);
    if (obj) rows.push(obj);
  }
  return { rows, columns: Object.keys(map), error: null };
}

// ─── Excel ────────────────────────────────────────────────────────────────────

/**
 * Ambil teks sel Excel dengan andal. `cell.text` menangani rich text,
 * hyperlink (mis. email yang di-autolink Excel), hasil formula, angka, dan
 * tanggal — menghindari "[object Object]" dari String(cell.value).
 * @param {object} cell
 * @returns {string}
 */
function cellToString(cell) {
  if (!cell) return '';
  let t;
  try {
    t = cell.text;
  } catch {
    t = undefined;
  }
  if (t !== undefined && t !== null && t !== '') return cleanText(t);
  const v = cell.value;
  if (v === undefined || v === null || typeof v === 'object') return '';
  return cleanText(v);
}

/** Nilai sel per kolom (indeks 0-based) dari satu baris worksheet. */
function rowValues(row) {
  const values = [];
  row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
    values[colNumber - 1] = cellToString(cell);
  });
  for (let i = 0; i < values.length; i++) if (values[i] === undefined) values[i] = '';
  return values;
}

async function parseExcel(buffer, spec) {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(buffer);
  } catch {
    return { rows: [], columns: [], error: MSG.corrupt };
  }

  // Pilih lembar pertama yang judul kolomnya cocok (mis. lembar "Petunjuk"
  // dipindah ke depan tetap aman). Bila tak ada yang cocok, laporkan galat
  // judul dari lembar pertama yang berisi.
  let firstError = null;
  for (const ws of workbook.worksheets) {
    if (!ws || ws.rowCount === 0) continue;
    let headerRowNumber = -1;
    let headers = null;
    for (let r = 1; r <= ws.rowCount; r++) {
      const vals = rowValues(ws.getRow(r));
      if (vals.some((v) => v !== '')) { headerRowNumber = r; headers = vals; break; }
    }
    if (headerRowNumber === -1) continue;

    const { map, error } = mapHeaders(headers, spec);
    if (error) {
      if (!firstError) firstError = error;
      continue;
    }

    const rows = [];
    for (let r = headerRowNumber + 1; r <= ws.rowCount; r++) {
      const row = ws.getRow(r);
      const obj = buildRow((i) => cellToString(row.getCell(i + 1)), map, spec, r);
      if (obj) rows.push(obj);
    }
    return { rows, columns: Object.keys(map), error: null };
  }
  return { rows: [], columns: [], error: firstError || MSG.empty };
}

// ─── Entri utama ──────────────────────────────────────────────────────────────

function startsWith(buffer, magic) {
  return buffer.length >= magic.length && buffer.subarray(0, magic.length).equals(magic);
}

/**
 * Parse file CSV atau Excel.
 *
 * Routing: isi file (magic bytes) → ekstensi nama file → mimetype (cadangan).
 * Mimetype dari browser sering keliru (Windows menandai .xlsx sebagai
 * `application/vnd.ms-excel` atau `application/octet-stream`).
 *
 * @param {Buffer} buffer
 * @param {string} mimetype - cadangan bila nama file tak dikenali
 * @param {Array<string|ColumnSpec>} columns - kolom yang dibaca (dengan alias)
 * @param {string} [filename]
 * @returns {Promise<{ rows: Array<Record<string, string> & { _row: number }>, columns: string[], error: string|null }>}
 *   `error` = masalah tingkat FILE (format/judul/kosong); `columns` = kunci kolom yang ada di file.
 */
async function parseUploadFile(buffer, mimetype, columns, filename = '') {
  const spec = normalizeSpec(columns);
  const name = String(filename || '').toLowerCase().trim();
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer || '');

  if (buf.length === 0) return { rows: [], columns: [], error: MSG.empty };

  // Kontainer OLE2: .xls lama, atau .xlsx terenkripsi (kata sandi).
  if (startsWith(buf, OLE_MAGIC)) {
    return { rows: [], columns: [], error: name.endsWith('.xlsx') ? MSG.encrypted : MSG.xls };
  }
  if (name.endsWith('.xls')) return { rows: [], columns: [], error: MSG.xls };

  const isZip = startsWith(buf, ZIP_MAGIC);
  if (name.endsWith('.xlsx')) {
    if (!isZip) return { rows: [], columns: [], error: MSG.corrupt };
    return parseExcel(buf, spec);
  }
  if (name.endsWith('.csv')) {
    // .csv yang ternyata workbook (diganti nama) tetap dibaca sebagai Excel.
    return isZip ? parseExcel(buf, spec) : parseCSV(buf, spec);
  }

  // Cadangan: mimetype.
  if (mimetype === XLSX_MIME) {
    return isZip ? parseExcel(buf, spec) : { rows: [], columns: [], error: MSG.corrupt };
  }
  if (mimetype === 'text/csv' || mimetype === 'application/vnd.ms-excel') {
    return isZip ? parseExcel(buf, spec) : parseCSV(buf, spec);
  }

  return { rows: [], columns: [], error: MSG.unsupported };
}

module.exports = {
  parseUploadFile,
  // diekspor untuk tes
  detectDelimiter,
  parseCsvRecords,
  decodeText,
  normHeader,
  MESSAGES: MSG,
};
