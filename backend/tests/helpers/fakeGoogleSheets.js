'use strict';

/**
 * Tiruan Google OAuth + Sheets API v4 untuk tes (menggantikan global.fetch).
 * Meniru perilaku yang penting bagi sinkron: token wajib sah, menulis di luar
 * grid ditolak, null tidak menimpa sel, '' mengosongkan sel.
 */
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');
const jwt = require('jsonwebtoken');

const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
  modulusLength: 2048,
  publicKeyEncoding: { type: 'spki', format: 'pem' },
  privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
});
const ROBOT_EMAIL = 'robot@contoh.iam.gserviceaccount.com';

/** Berkas kunci tiruan di folder sementara; path-nya dipasang ke env. */
function installKeyFile(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gsheets-'));
  const file = path.join(dir, 'google-sheets.json');
  fs.writeFileSync(file, content ?? JSON.stringify({
    type: 'service_account', client_email: ROBOT_EMAIL, private_key: privateKey, private_key_id: 'kid-1',
  }));
  process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH = file;
  return file;
}

function json(status, body) {
  return { ok: status >= 200 && status < 300, status, json: async () => body };
}
const gError = (status, message, reason) => json(status, {
  error: { code: status, message, details: reason ? [{ reason }] : [] },
});

function createFakeGoogle() {
  const fake = {
    files: {}, // id → { shared, tabs: [{ sheetId, title, rows, cols, cells: Map }] }
    calls: [],
    failNext: [], // respons yang disajikan lebih dulu untuk panggilan API Sheets
    nextSheetId: 1000,
    tokenRequests: 0,
    addFile(id, { shared = true, tabs = ['Sheet1'] } = {}) {
      fake.files[id] = {
        shared,
        tabs: tabs.map((title, i) => ({ sheetId: i, title, rows: 1000, cols: 26, cells: new Map() })),
      };
      return fake.files[id];
    },
    /** Isi tab sebagai matriks sampai baris/kolom terisi terakhir. */
    grid(id, sheetId) {
      const tab = fake.files[id].tabs.find((t) => t.sheetId === sheetId);
      let maxR = -1; let maxC = -1;
      for (const k of tab.cells.keys()) {
        const [r, c] = k.split(',').map(Number);
        maxR = Math.max(maxR, r); maxC = Math.max(maxC, c);
      }
      return Array.from({ length: maxR + 1 }, (_, r) => Array.from({ length: maxC + 1 }, (_x, c) => tab.cells.get(`${r},${c}`) ?? ''));
    },
  };

  fake.fetch = async (url, init = {}) => {
    const body = init.body;
    if (url === 'https://oauth2.googleapis.com/token') {
      fake.tokenRequests += 1;
      const assertion = new URLSearchParams(body).get('assertion');
      try {
        const claims = jwt.verify(assertion, publicKey, { algorithms: ['RS256'], audience: url, issuer: ROBOT_EMAIL });
        if (claims.scope !== 'https://www.googleapis.com/auth/spreadsheets') throw new Error('scope');
      } catch {
        return json(400, { error: 'invalid_grant' });
      }
      return json(200, { access_token: 'tok-ok', expires_in: 3600 });
    }

    const rest = url.replace('https://sheets.googleapis.com/v4/spreadsheets/', '');
    fake.calls.push({ method: init.method, rest, body: body ? JSON.parse(body) : null });
    if (fake.failNext.length) {
      const f = fake.failNext.shift();
      if (f === 'network') throw new TypeError('fetch failed');
      return f;
    }
    if (init.headers.Authorization !== 'Bearer tok-ok') return gError(401, 'unauthenticated');
    const id = rest.split(/[:/?]/)[0];
    const file = fake.files[id];
    if (!file) return gError(404, 'Requested entity was not found.');
    if (!file.shared) return gError(403, 'The caller does not have permission');
    const data = body ? JSON.parse(body) : null;

    if (init.method === 'GET') {
      return json(200, { sheets: file.tabs.map((t) => ({ properties: { sheetId: t.sheetId, title: t.title, gridProperties: { rowCount: t.rows, columnCount: t.cols } } })) });
    }
    const tabOf = (sheetId) => file.tabs.find((t) => t.sheetId === sheetId);
    if (rest === `${id}:batchUpdate`) {
      const replies = [];
      for (const r of data.requests) {
        if (r.addSheet) {
          const p = r.addSheet.properties;
          if (file.tabs.some((t) => t.title === p.title)) return gError(400, 'A sheet with that name already exists');
          const tab = { sheetId: fake.nextSheetId, title: p.title, rows: p.gridProperties.rowCount, cols: p.gridProperties.columnCount, cells: new Map() };
          fake.nextSheetId += 1;
          file.tabs.push(tab);
          replies.push({ addSheet: { properties: { sheetId: tab.sheetId, title: tab.title } } });
        } else {
          const p = r.updateSheetProperties.properties;
          const tab = tabOf(p.sheetId);
          tab.rows = p.gridProperties.rowCount;
          tab.cols = p.gridProperties.columnCount;
          replies.push({});
        }
      }
      return json(200, { replies });
    }
    if (rest === `${id}/values:batchUpdateByDataFilter`) {
      if (data.valueInputOption !== 'RAW') return gError(400, 'tes mewajibkan RAW');
      for (const d of data.data) {
        const g = d.dataFilter.gridRange;
        const tab = tabOf(g.sheetId);
        if (!tab) return gError(400, 'No grid with id');
        if (g.endRowIndex > tab.rows || g.endColumnIndex > tab.cols) return gError(400, 'exceeds grid limits');
        d.values.forEach((row, i) => row.forEach((v, c) => {
          if (v === null) return;
          const key = `${g.startRowIndex + i},${c}`;
          if (v === '') tab.cells.delete(key); else tab.cells.set(key, v);
        }));
      }
      return json(200, {});
    }
    if (rest === `${id}/values:batchClearByDataFilter`) {
      for (const { gridRange: g } of data.dataFilters) {
        const tab = tabOf(g.sheetId);
        if (g.endRowIndex > tab.rows || g.endColumnIndex > tab.cols) return gError(400, 'exceeds grid limits');
        for (const key of [...tab.cells.keys()]) {
          const [r, c] = key.split(',').map(Number);
          if (r >= g.startRowIndex && r < g.endRowIndex && c >= g.startColumnIndex && c < g.endColumnIndex) tab.cells.delete(key);
        }
      }
      return json(200, {});
    }
    return gError(400, `tidak dikenal: ${rest}`);
  };
  return fake;
}

module.exports = { createFakeGoogle, installKeyFile, gError, ROBOT_EMAIL, privateKey };
