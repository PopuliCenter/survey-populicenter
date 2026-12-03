/**
 * spreadsheet.js — util ekspor/impor CSV & Excel (.xlsx).
 *
 * exceljs di-*dynamic import* agar tidak membebani bundle utama — hanya dimuat
 * saat pengguna benar-benar mengunduh template Excel atau memilih file .xlsx.
 */

export async function getExcelJS() {
  const mod = await import('exceljs');
  return mod.default || mod;
}

/** Simpan Blob sebagai unduhan berkas di browser. */
export function saveBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/**
 * Unduh file .xlsx dari header + baris (array of array).
 *
 * `options.extraSheets` menambah sheet berikutnya (mis. "Petunjuk"):
 * [{ name, rows: [[...]], widths?: number[], boldRows?: number[] }]. Sheet
 * pertama tetap sheet data — server hanya membaca sheet pertama.
 */
export async function downloadXlsx(filename, sheetName, headers, rows, options = {}) {
  const ExcelJS = await getExcelJS();
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(sheetName || 'Sheet1');
  ws.addRow(headers);
  ws.getRow(1).font = { bold: true };
  for (const r of rows) ws.addRow(r);
  ws.columns.forEach((c) => { c.width = 24; });
  for (const extra of options.extraSheets || []) {
    const sheet = wb.addWorksheet(extra.name);
    for (const r of extra.rows || []) sheet.addRow(r);
    for (const i of extra.boldRows || []) sheet.getRow(i).font = { bold: true };
    (extra.widths || []).forEach((w, i) => { sheet.getColumn(i + 1).width = w; });
    sheet.eachRow((row) => { row.alignment = { wrapText: true, vertical: 'top' }; });
  }
  const buf = await wb.xlsx.writeBuffer();
  saveBlob(
    new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename
  );
}

/** Unduh objek sebagai file .json (rapi/indented). */
export function downloadJson(filename, obj) {
  saveBlob(
    new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json;charset=utf-8;' }),
    filename
  );
}

/**
 * Susun teks CSV. `delimiter` bawaan koma; `;` cocok untuk Excel berlokal
 * Indonesia (yang memakai titik koma). Sel berisi pemisah/kutip/baris baru
 * dikutip sesuai RFC 4180. `bom: true` menambah BOM UTF-8 agar Excel membaca
 * huruf non-ASCII (mis. "Ma’ruf") dengan benar.
 */
export function buildCsv(headers, rows, { delimiter = ',', bom = false, eol = '\n' } = {}) {
  const esc = (v) => {
    const s = String(v ?? '');
    return s.includes(delimiter) || /["\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.map(esc).join(delimiter), ...rows.map((r) => r.map(esc).join(delimiter))];
  return `${bom ? '\uFEFF' : ''}${lines.join(eol)}`;
}

/** Unduh file .csv dari header + baris (array of array). */
export function downloadCsv(filename, headers, rows, options = {}) {
  saveBlob(new Blob([buildCsv(headers, rows, options)], { type: 'text/csv;charset=utf-8;' }), filename);
}

/** Nama berkas dari header Content-Disposition (filename* lebih diutamakan). */
export function filenameFromDisposition(header) {
  const h = String(header || '');
  const star = h.match(/filename\*\s*=\s*(?:UTF-8|utf-8)?''([^;]+)/);
  if (star) {
    try { return decodeURIComponent(star[1].trim().replace(/^"|"$/g, '')); } catch { /* jatuh ke filename= */ }
  }
  const plain = h.match(/filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;]+)/);
  if (plain) return (plain[1] || plain[2] || '').trim() || null;
  return null;
}

/** Potongan nama berkas yang aman dari judul ("Survei Nov I/2026" → "survei-nov-i-2026"). */
export function slugify(text, fallback = 'survei') {
  const s = String(text || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036F]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return s || fallback;
}

/**
 * Parse File (.csv atau .xlsx) menjadi array objek dengan kunci = header
 * (huruf kecil). Baris kosong dilewati. `__row` = nomor baris di berkas,
 * untuk pesan galat yang menunjuk tepat ke barisnya.
 */
export async function parseSpreadsheet(file) {
  const name = (file.name || '').toLowerCase();
  if (name.endsWith('.xlsx')) return parseXlsx(file);
  if (name.endsWith('.csv')) return parseCsvFile(file);
  throw new Error('Format tidak didukung. Gunakan file .csv atau .xlsx.');
}

// Ambil teks sel dengan andal: cell.text menangani rich text, hyperlink (mis.
// email yang di-autolink Excel), hasil formula, angka — hindari "[object Object]".
function cellText(cell) {
  if (!cell) return '';
  // Tanggal asli Excel → 2026-12-31 (cell.text berupa "Thu Dec 31 2026 …").
  if (cell.value instanceof Date) return cell.value.toISOString().slice(0, 10);
  const t = cell.text;
  if (t !== undefined && t !== null && t !== '') return String(t).trim();
  const v = cell.value;
  return v !== undefined && v !== null ? String(v).trim() : '';
}

async function parseXlsx(file) {
  const ExcelJS = await getExcelJS();
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await file.arrayBuffer());
  const ws = wb.worksheets[0];
  if (!ws || ws.rowCount === 0) return [];
  const headers = [];
  ws.getRow(1).eachCell({ includeEmpty: true }, (cell) => {
    headers.push(cellText(cell).toLowerCase());
  });
  const rows = [];
  for (let i = 2; i <= ws.rowCount; i++) {
    const row = ws.getRow(i);
    const obj = {};
    let has = false;
    headers.forEach((h, j) => {
      if (!h) return;
      const s = cellText(row.getCell(j + 1));
      obj[h] = s;
      if (s) has = true;
    });
    if (has) rows.push({ ...obj, __row: i });
  }
  return rows;
}

async function parseCsvFile(file) {
  // Excel lama menyimpan CSV sebagai Windows-1252, bukan UTF-8.
  const buf = await file.arrayBuffer();
  let text;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  } catch {
    text = new TextDecoder('windows-1252').decode(buf);
  }
  return parseCsvText(text);
}

/** Teks CSV → baris objek. Pemisah (; , tab) ditebak dari baris header. */
export function parseCsvText(input) {
  const text = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const header = text.split('\n').find((l) => l.trim() !== '') || '';
  const delimiter = [';', ',', '\t'].reduce((best, d) => (header.split(d).length > header.split(best).length ? d : best), ';');

  const records = []; // { line, cells }
  let cells = [];
  let cur = '';
  let quoted = false;
  let line = 1;
  let startLine = 1;
  const endCell = () => { cells.push(cur.trim()); cur = ''; };
  const endRecord = () => {
    endCell();
    if (cells.some(Boolean)) records.push({ line: startLine, cells });
    cells = [];
  };
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (c === '\n') line += 1;
    if (quoted) {
      if (c !== '"') cur += c;
      else if (text[i + 1] === '"') { cur += '"'; i += 1; } else quoted = false;
    } else if (c === '"' && cur.trim() === '') { cur = ''; quoted = true; } else if (c === delimiter) endCell();
    else if (c === '\n') { endRecord(); startLine = line; } else cur += c;
  }
  endRecord();
  if (!records.length) return [];
  const headers = records[0].cells.map((h) => h.toLowerCase());
  return records.slice(1).map((r) => {
    const obj = { __row: r.line };
    headers.forEach((h, i) => { if (h) obj[h] = r.cells[i] ?? ''; });
    return obj;
  });
}
