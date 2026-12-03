'use strict';

/**
 * googleSheets.js — klien kecil Google Sheets API v4 dengan service account.
 *
 * Sengaja tanpa paket googleapis (besar): token OAuth = JWT RS256 yang
 * ditandatangani kunci service account (jsonwebtoken sudah dipakai aplikasi),
 * sisanya fetch biasa.
 *
 * Kunci: berkas JSON di ./secrets pada host, di-mount read-only ke backend &
 * worker (pola yang sama dengan Firebase). Dibaca ulang tiap dipakai, jadi
 * mengganti kunci tidak perlu restart. Tak pernah masuk DB, log, atau respons API.
 */

const fs = require('fs');
const jwt = require('jsonwebtoken');

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const API_URL = 'https://sheets.googleapis.com/v4/spreadsheets';
const SCOPE = 'https://www.googleapis.com/auth/spreadsheets';

/** Galat dengan pesan yang aman & bisa ditindaklanjuti pengguna. */
class SheetsError extends Error {
  /** @param {string} code @param {string} message @param {boolean} [transient] layak dicoba lagi */
  constructor(code, message, transient = false) {
    super(message);
    this.name = 'SheetsError';
    this.code = code;
    this.transient = transient;
  }
}

/**
 * @returns {{ state: 'ok', key: object } | { state: 'missing' } | { state: 'invalid' }}
 */
function readServiceAccount() {
  const keyPath = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH;
  if (!keyPath) return { state: 'missing' };
  let text;
  try {
    text = fs.readFileSync(keyPath, 'utf8');
  } catch (err) {
    return { state: err.code === 'ENOENT' ? 'missing' : 'invalid' };
  }
  try {
    const key = JSON.parse(text);
    const ok = key && key.type === 'service_account'
      && typeof key.client_email === 'string' && typeof key.private_key === 'string';
    return ok ? { state: 'ok', key } : { state: 'invalid' };
  } catch {
    return { state: 'invalid' };
  }
}

/** Status kunci untuk UI: hanya email robot, tidak pernah isi kunci. */
function robotStatus() {
  const r = readServiceAccount();
  return { state: r.state, email: r.state === 'ok' ? r.key.client_email : null };
}

let tokenCache = null; // { id, token, expiresAt }

async function accessToken(timeoutMs) {
  const r = readServiceAccount();
  if (r.state === 'missing') throw new SheetsError('NOT_CONFIGURED', 'Kunci Google Sheets belum dipasang di server.');
  if (r.state === 'invalid') throw new SheetsError('KEY_INVALID', 'Berkas kunci Google Sheets di server tidak bisa dibaca.');
  const { client_email: email, private_key: privateKey, private_key_id: kid } = r.key;
  const id = `${email}|${kid || ''}`;
  if (tokenCache && tokenCache.id === id && tokenCache.expiresAt > Date.now()) return tokenCache.token;

  let assertion;
  try {
    assertion = jwt.sign({ scope: SCOPE }, privateKey, {
      algorithm: 'RS256', issuer: email, audience: TOKEN_URL, expiresIn: 3600, ...(kid ? { keyid: kid } : {}),
    });
  } catch {
    throw new SheetsError('KEY_INVALID', 'Berkas kunci Google Sheets di server tidak valid.');
  }
  const res = await send(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion }).toString(),
  }, timeoutMs);
  const body = await res.json().catch(() => ({}));
  if (!res.ok || !body.access_token) {
    if (res.status >= 500 || res.status === 429) {
      throw new SheetsError('GOOGLE_DOWN', 'Google sedang tidak merespons. Coba lagi sebentar.', true);
    }
    throw new SheetsError('KEY_INVALID', 'Google menolak kunci di server (kunci dihapus, atau jam server meleset).');
  }
  tokenCache = { id, token: body.access_token, expiresAt: Date.now() + (Number(body.expires_in || 3600) - 300) * 1000 };
  return tokenCache.token;
}

async function send(url, init, timeoutMs) {
  try {
    return await fetch(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new SheetsError('NETWORK', 'Server tidak bisa menghubungi Google. Coba lagi sebentar.', true);
  }
}

function toError(status, body) {
  const err = (body && body.error) || {};
  const reasons = (Array.isArray(err.details) ? err.details : []).map((d) => d && d.reason);
  const text = String(err.message || '');
  if (status === 401) return new SheetsError('AUTH', 'Google menolak kunci di server.', true);
  if (status === 403 && (reasons.includes('SERVICE_DISABLED') || /has not been used|is disabled/i.test(text))) {
    return new SheetsError('API_DISABLED', 'Google Sheets API belum diaktifkan di project Google Cloud pemilik kunci.');
  }
  if (status === 403) {
    return new SheetsError('PERMISSION', 'Email robot belum jadi Editor di spreadsheet ini. Bagikan spreadsheet ke email robot sebagai Editor.');
  }
  if (status === 404) return new SheetsError('NOT_FOUND', 'Spreadsheet tidak ditemukan. Periksa lagi tautannya.');
  if (status === 400 && /not supported for this document/i.test(text)) {
    return new SheetsError('NOT_A_SHEET', 'Itu berkas Excel di Google Drive. Buka lalu pilih File → Simpan sebagai Google Spreadsheet.');
  }
  if (status === 400 && /10000000 cells|limit of \d+ cells/i.test(text)) {
    return new SheetsError('CELL_LIMIT', 'Spreadsheet sudah mencapai batas 10 juta sel dari Google. Pakai spreadsheet lain.');
  }
  if (status === 429) return new SheetsError('RATE', 'Batas permintaan Google tercapai. Coba lagi beberapa menit lagi.', true);
  if (status >= 500) return new SheetsError('GOOGLE_DOWN', 'Google sedang tidak merespons. Coba lagi sebentar.', true);
  return new SheetsError('GOOGLE_REJECTED', `Google menolak permintaan (HTTP ${status}).`);
}

const sleep = (ms) => new Promise((r) => { setTimeout(r, ms); });

/**
 * @param {{ retries?: number, timeoutMs?: number, backoffMs?: number }} [opts]
 *   retries — percobaan ulang untuk galat sementara. Pakai 0 untuk permintaan yang
 *   tidak idempoten (addSheet) dan untuk rute web (jangan menahan pengguna lama).
 */
async function request(method, path, body, { retries = 5, timeoutMs = 60000, backoffMs = 2000 } = {}) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      const token = await accessToken(timeoutMs);
      const res = await send(`${API_URL}/${path}`, {
        method,
        headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
        ...(body ? { body: JSON.stringify(body) } : {}),
      }, timeoutMs);
      const json = await res.json().catch(() => null);
      if (res.ok) return json || {};
      if (res.status === 401) tokenCache = null; // token dicabut lebih awal → minta baru
      throw toError(res.status, json);
    } catch (err) {
      if (!(err instanceof SheetsError) || !err.transient || attempt >= retries) throw err;
      // 2, 4, 8, 16, 32 dtk — total > 60 dtk, melewati jendela kuota per menit Google.
      await sleep(backoffMs * 2 ** attempt);
    }
  }
}

/** ID spreadsheet dari URL address bar atau ID polos; null bila tak dikenali. */
function parseSpreadsheetId(input) {
  const s = String(input || '').trim();
  const m = /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([A-Za-z0-9_-]{20,100})(?:[/?#]|$)/.exec(s);
  if (m) return m[1];
  return /^[A-Za-z0-9_-]{20,100}$/.test(s) ? s : null;
}

/** Daftar tab: [{ sheetId, title, rows, cols }]. */
async function listTabs(spreadsheetId, opts) {
  const res = await request('GET', `${spreadsheetId}?fields=sheets.properties(sheetId,title,gridProperties(rowCount,columnCount))`, null, opts);
  return (res.sheets || []).map(({ properties: p }) => ({
    sheetId: p.sheetId || 0,
    title: p.title,
    rows: (p.gridProperties && p.gridProperties.rowCount) || 0,
    cols: (p.gridProperties && p.gridProperties.columnCount) || 0,
  }));
}

/** Judul tab yang sah & belum dipakai di spreadsheet itu. */
function uniqueTabTitle(title, existing) {
  const base = String(title || '').replace(/[[\]*?:/\\'\p{Cc}]/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) || 'Survei';
  const taken = new Set(existing.map((t) => String(t).toLowerCase()));
  let name = base;
  for (let i = 2; taken.has(name.toLowerCase()); i += 1) name = `${base} (${i})`;
  return name;
}

/** Buat tab BARU (tak pernah memakai tab milik pengguna). */
async function addTab(spreadsheetId, title, opts) {
  const tabs = await listTabs(spreadsheetId, opts);
  const name = uniqueTabTitle(title, tabs.map((t) => t.title));
  const res = await request('POST', `${spreadsheetId}:batchUpdate`, {
    requests: [{ addSheet: { properties: { title: name, gridProperties: { rowCount: 1000, columnCount: 26, frozenRowCount: 1 } } } }],
  }, { ...opts, retries: 0 });
  const p = res.replies[0].addSheet.properties;
  return { sheetId: p.sheetId, title: p.title, rows: 1000, cols: 26 };
}

/** Perbesar grid bila kurang. Tak pernah mengecilkan: itu merusak rumus yang merujuk tab ini. */
async function growTab(spreadsheetId, tab, rows, cols, opts) {
  const rowCount = Math.max(tab.rows, rows);
  const columnCount = Math.max(tab.cols, cols);
  if (rowCount === tab.rows && columnCount === tab.cols) return tab;
  await request('POST', `${spreadsheetId}:batchUpdate`, {
    requests: [{
      updateSheetProperties: {
        properties: { sheetId: tab.sheetId, gridProperties: { rowCount, columnCount } },
        fields: 'gridProperties(rowCount,columnCount)',
      },
    }],
  }, opts);
  return { ...tab, rows: rowCount, cols: columnCount };
}

/** Tulis blok nilai mulai baris `startRow` (0-based). RAW: teks tak pernah jadi rumus/tanggal. */
async function writeRows(spreadsheetId, sheetId, startRow, values, opts) {
  if (!values.length) return;
  await request('POST', `${spreadsheetId}/values:batchUpdateByDataFilter`, {
    valueInputOption: 'RAW',
    data: [{
      dataFilter: {
        gridRange: {
          sheetId,
          startRowIndex: startRow,
          endRowIndex: startRow + values.length,
          startColumnIndex: 0,
          endColumnIndex: values[0].length,
        },
      },
      majorDimension: 'ROWS',
      values,
    }],
  }, opts);
}

/** Kosongkan sisa di bawah `usedRows` dan di kanan `usedCols` (mis. respons yang dikecualikan). */
async function clearOutside(spreadsheetId, tab, usedRows, usedCols, opts) {
  const dataFilters = [];
  const { sheetId, rows, cols } = tab;
  if (rows > usedRows) {
    dataFilters.push({ gridRange: { sheetId, startRowIndex: usedRows, endRowIndex: rows, startColumnIndex: 0, endColumnIndex: cols } });
  }
  if (cols > usedCols) {
    dataFilters.push({ gridRange: { sheetId, startRowIndex: 0, endRowIndex: usedRows, startColumnIndex: usedCols, endColumnIndex: cols } });
  }
  if (dataFilters.length) await request('POST', `${spreadsheetId}/values:batchClearByDataFilter`, { dataFilters }, opts);
}

/** Hanya untuk tes: lupakan token yang tersimpan. */
function resetTokenCache() {
  tokenCache = null;
}

module.exports = {
  SheetsError,
  robotStatus,
  parseSpreadsheetId,
  uniqueTabTitle,
  listTabs,
  addTab,
  growTab,
  writeRows,
  clearOutside,
  resetTokenCache,
};
