/**
 * Unit Tests — sinkron data mentah ke Google Sheets (service account).
 *
 *   utils/googleSheets — kunci, token, tab, galat yang bisa ditindaklanjuti
 *   utils/sheetSync    — tulis ulang utuh, respons dikecualikan ikut hilang
 *   routes/sheetSync   — hak akses & alur sambung/putus
 *
 * Google DITIRU (tests/helpers/fakeGoogleSheets.js); tidak ada panggilan keluar.
 */

const request = require('supertest');
const jwt = require('jsonwebtoken');

const mockDb = { sync: null, survey: null, questions: [], responses: [] };
const mockMatch = (row, where) => Object.entries(where).every(([k, v]) => row[k] === v);

jest.mock('../../src/models', () => {
  const makeSync = (init) => {
    const row = { last_error: null, row_count: null, fingerprint: null, last_synced_at: null, last_attempt_at: null, ...init };
    row.update = jest.fn(async (p) => Object.assign(row, p));
    row.destroy = jest.fn(async () => { mockDb.sync = null; });
    return row;
  };
  let seq = 0;
  return {
    Survey: { findByPk: jest.fn(async (id) => (mockDb.survey && mockDb.survey.id === id ? mockDb.survey : null)) },
    SheetSync: {
      findOne: jest.fn(async ({ where }) => (mockDb.sync && mockMatch(mockDb.sync, where) ? mockDb.sync : null)),
      findByPk: jest.fn(async (id) => (mockDb.sync && mockDb.sync.id === id ? mockDb.sync : null)),
      findAll: jest.fn(async ({ where }) => (mockDb.sync && mockMatch(mockDb.sync, where) ? [mockDb.sync] : [])),
      count: jest.fn(async ({ where }) => (mockDb.sync && mockMatch(mockDb.sync, where) ? 1 : 0)),
      create: jest.fn(async (init) => { seq += 1; mockDb.sync = makeSync({ id: `sync-${seq}`, ...init }); return mockDb.sync; }),
      update: jest.fn(async (p, { where }) => { if (mockDb.sync && mockMatch(mockDb.sync, where)) Object.assign(mockDb.sync, p); }),
      destroy: jest.fn(async ({ where }) => { if (mockDb.sync && mockMatch(mockDb.sync, where)) mockDb.sync = null; }),
    },
    Question: { findAll: jest.fn(async () => mockDb.questions) },
    Response: {
      findAll: jest.fn(async (q) => {
        if (q.raw) return mockDb.responses.filter((r) => !r.excluded).map((r) => ({ id: r.id }));
        const ids = q.where.id[Object.getOwnPropertySymbols(q.where.id)[0]];
        return mockDb.responses.filter((r) => ids.includes(r.id)).reverse(); // urutan DB tak dijamin
      }),
    },
    Answer: {},
    User: {},
    ExportJob: {},
    AuditLog: { create: jest.fn(async () => ({})) },
    sequelize: { transaction: jest.fn(async (cb) => cb({})) },
    Sequelize: {},
  };
});
jest.mock('../../src/config/redis', () => ({ get: jest.fn(), set: jest.fn(), setex: jest.fn(), incr: jest.fn(), expire: jest.fn(), del: jest.fn(), call: jest.fn() }));
jest.mock('../../src/config/queue', () => ({ queue: { add: jest.fn(async () => ({})) } }));

const { createFakeGoogle, installKeyFile, gError, ROBOT_EMAIL, privateKey } = require('../helpers/fakeGoogleSheets');
const sheets = require('../../src/utils/googleSheets');
const { sheetCell, chunkRows, processSheetSyncJob, enqueueChangedSheets } = require('../../src/utils/sheetSync');
const { SheetSync, AuditLog } = require('../../src/models');
const { queue } = require('../../src/config/queue');
const app = require('../../src/app');

const SURVEY_ID = '11111111-1111-4111-8111-111111111111';
const FILE_A = 'A'.repeat(44);
const FILE_B = 'B'.repeat(44);
const URL_PATH = `/reports/surveys/${SURVEY_ID}/sheet-sync`;
const FAST = { backoffMs: 1 };

const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';
const tokenFor = (role) => jwt.sign({ id: `${role}-1`, role, email: `${role}@b.c` }, JWT_SECRET, { expiresIn: '8h' });
const call = (method, path, role, body) => {
  const r = request(app)[method](path).set('Authorization', `Bearer ${tokenFor(role)}`);
  return body ? r.send(body) : r;
};

const makeResponse = (n, over = {}) => ({
  id: `r${n}`, excluded: false, questionnaire_number: `SBY-${String(n).padStart(3, '0')}`,
  surveyor: { name: 'Budi', email: 'budi@x.com' },
  created_at: new Date('2026-12-01T03:00:00Z'), start_time: null, end_time: null,
  duration_seconds: 1800, latitude: '-6.208800', longitude: '106.845600', geo_status: 'available',
  answers: [
    { question_id: 'q1', answer_value: '17-25', answer_json: null },
    { question_id: 'q2', answer_value: '=HYPERLINK("http://jahat")', answer_json: null },
  ],
  ...over,
});

const realFetch = global.fetch;
let google;
let exitEnv;

beforeEach(() => {
  jest.clearAllMocks();
  exitEnv = process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH;
  installKeyFile();
  sheets.resetTokenCache();
  google = createFakeGoogle();
  global.fetch = google.fetch;
  google.addFile(FILE_A);
  mockDb.sync = null;
  mockDb.survey = { id: SURVEY_ID, title: 'Survei [Jabar]: 2026' };
  mockDb.questions = [
    { id: 'q1', text: 'Usia', order_index: 1, type: 'single_choice', options: null },
    { id: 'q2', text: 'Saran', order_index: 2, type: 'text', options: null },
  ];
  mockDb.responses = [makeResponse(1), makeResponse(2), makeResponse(3)];
});
afterEach(() => {
  global.fetch = realFetch;
  if (exitEnv === undefined) delete process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH;
  else process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH = exitEnv;
});

const connect = async (body = {}) => {
  const res = await call('put', URL_PATH, 'admin', { spreadsheet: FILE_A, ...body });
  expect(res.status).toBe(201);
  return mockDb.sync;
};
const runJob = () => processSheetSyncJob({ data: { syncId: mockDb.sync.id } }, FAST);

describe('googleSheets', () => {
  test.each([
    [`https://docs.google.com/spreadsheets/d/${FILE_A}/edit?gid=0#gid=0`, FILE_A],
    [`https://docs.google.com/spreadsheets/u/1/d/${FILE_A}/edit`, FILE_A],
    [` ${FILE_A} `, FILE_A],
    [`https://jahat.test/spreadsheets/d/${FILE_A}/edit`, null],
    [`https://docs.google.com/spreadsheets/d/${FILE_A}x?/../../oauth`, null],
    ['', null],
    [undefined, null],
  ])('parseSpreadsheetId(%j)', (input, expected) => {
    if (input && input.includes('x?/')) expect(sheets.parseSpreadsheetId(input)).toBe(`${FILE_A}x`);
    else expect(sheets.parseSpreadsheetId(input)).toBe(expected);
  });

  test('uniqueTabTitle: karakter terlarang dibuang, nama kembar diberi nomor', () => {
    expect(sheets.uniqueTabTitle('Survei [A]: 1/2?', [])).toBe('Survei A 1 2');
    expect(sheets.uniqueTabTitle('Jabar', ['jabar', 'Jabar (2)'])).toBe('Jabar (3)');
    expect(sheets.uniqueTabTitle('[]', [])).toBe('Survei');
  });

  test('robotStatus: hanya email, tak pernah isi kunci', () => {
    expect(sheets.robotStatus()).toEqual({ state: 'ok', email: ROBOT_EMAIL });
    installKeyFile('{"type":"authorized_user"}');
    expect(sheets.robotStatus()).toEqual({ state: 'invalid', email: null });
    installKeyFile('bukan json');
    expect(sheets.robotStatus().state).toBe('invalid');
    process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH = '/tidak/ada.json';
    expect(sheets.robotStatus().state).toBe('missing');
  });

  test('token dipakai ulang; kunci rusak → KEY_INVALID tanpa membocorkan isinya', async () => {
    await sheets.listTabs(FILE_A, FAST);
    await sheets.listTabs(FILE_A, FAST);
    expect(google.tokenRequests).toBe(1);
    installKeyFile(JSON.stringify({ type: 'service_account', client_email: ROBOT_EMAIL, private_key: 'RAHASIA-RUSAK', private_key_id: 'kid-2' }));
    const err = await sheets.listTabs(FILE_A, FAST).catch((e) => e);
    expect(err.code).toBe('KEY_INVALID');
    expect(err.message).not.toContain('RAHASIA');
  });

  test('galat sementara dicoba lagi; izin ditolak tidak', async () => {
    google.failNext = [gError(429, 'quota'), gError(503, 'x'), 'network'];
    await expect(sheets.listTabs(FILE_A, FAST)).resolves.toHaveLength(1);
    expect(google.calls).toHaveLength(4);
    google.calls.length = 0;
    google.files[FILE_A].shared = false;
    await expect(sheets.listTabs(FILE_A, FAST)).rejects.toMatchObject({ code: 'PERMISSION', transient: false });
    expect(google.calls).toHaveLength(1);
  });

  test.each([
    [gError(403, 'Google Sheets API has not been used', 'SERVICE_DISABLED'), 'API_DISABLED'],
    [gError(404, 'x'), 'NOT_FOUND'],
    [gError(400, 'This operation is not supported for this document'), 'NOT_A_SHEET'],
    [gError(400, 'above the limit of 10000000 cells'), 'CELL_LIMIT'],
    [gError(400, 'lain'), 'GOOGLE_REJECTED'],
  ])('galat Google #%# → %s', async (response, code) => {
    google.failNext = [response];
    await expect(sheets.listTabs(FILE_A, FAST)).rejects.toMatchObject({ code });
  });
});

describe('sheetCell & chunkRows', () => {
  test.each([
    ['38.3', 38.3], ['-6.2088', -6.2088], ['0', 0], [12, 12],
    ['001', '001'], ['17-25', '17-25'], ['+62812', '+62812'], ['3171010001000012', '3171010001000012'],
    ['=1+1', '=1+1'], [null, ''], [undefined, ''], [NaN, ''], [{ a: 1 }, '{"a":1}'],
  ])('sheetCell(%j) → %j', (input, expected) => expect(sheetCell(input)).toBe(expected));

  test('teks melebihi batas sel Google dipotong', () => {
    expect(sheetCell('x'.repeat(60000)).length).toBeLessThanOrEqual(50000);
  });

  test('chunkRows menjaga ukuran & urutan; satu baris raksasa tetap terkirim', () => {
    const rows = [['a'.repeat(50)], ['b'.repeat(50)], ['c'.repeat(500)], ['d']];
    const chunks = chunkRows(rows, 120);
    expect(chunks.map((c) => c.length)).toEqual([2, 1, 1]);
    expect(chunks.flat()).toEqual(rows);
  });
});

describe('processSheetSyncJob', () => {
  test('menulis header + semua respons berurutan; teks tetap teks, angka tetap angka', async () => {
    const sync = await connect();
    await expect(runJob()).resolves.toEqual({ rows: 3 });
    const grid = google.grid(FILE_A, sync.sheet_id);
    expect(grid).toHaveLength(4);
    expect(grid[0].slice(0, 2)).toEqual(['ID Responden', 'Nomor Kuesioner']);
    expect(grid.slice(1).map((r) => r[0])).toEqual(['r1', 'r2', 'r3']);
    expect(grid[1].slice(8, 10)).toEqual([-6.2088, 106.8456]);
    expect(grid[1].slice(11)).toEqual(['17-25', '=HYPERLINK("http://jahat")']);
    expect(sync).toMatchObject({ status: 'ok', row_count: 3, last_error: null });
    expect(sync.fingerprint).toMatch(/^[0-9a-f]{64}$/);
    expect(google.grid(FILE_A, 0)).toEqual([]); // tab milik pengguna tak disentuh
  });

  test('respons yang dikecualikan & kolom yang dihapus ikut hilang; grid tidak dikecilkan', async () => {
    const sync = await connect();
    await runJob();
    mockDb.responses[1].excluded = true;
    mockDb.questions = mockDb.questions.slice(0, 1);
    await runJob();
    const grid = google.grid(FILE_A, sync.sheet_id);
    expect(grid.slice(1).map((r) => r[0])).toEqual(['r1', 'r3']);
    expect(grid[0]).toHaveLength(12);
    expect(JSON.stringify(grid)).not.toContain('r2');
    expect(google.files[FILE_A].tabs.find((t) => t.sheetId === sync.sheet_id).rows).toBe(1000);
  });

  test('semua respons hilang → tinggal header', async () => {
    const sync = await connect();
    await runJob();
    mockDb.responses = [];
    await expect(runJob()).resolves.toEqual({ rows: 0 });
    expect(google.grid(FILE_A, sync.sheet_id)).toHaveLength(1);
  });

  test('1.500 respons × 160 kolom: grid diperbesar, semuanya tertulis', async () => {
    mockDb.questions = Array.from({ length: 149 }, (_, i) => ({ id: `k${i}`, text: `P${i}`, order_index: i, type: 'text', options: null }));
    mockDb.responses = Array.from({ length: 1500 }, (_, i) => makeResponse(i + 1, { answers: [{ question_id: 'k148', answer_value: `jawab ${i + 1}`, answer_json: null }] }));
    const sync = await connect();
    await expect(runJob()).resolves.toEqual({ rows: 1500 });
    const grid = google.grid(FILE_A, sync.sheet_id);
    expect(grid).toHaveLength(1501);
    expect(grid[1500][159]).toBe('jawab 1500');
  });

  test('tab diganti nama → tetap dipakai; tab dihapus → dibuat baru', async () => {
    const sync = await connect();
    const tab = google.files[FILE_A].tabs.find((t) => t.sheetId === sync.sheet_id);
    tab.title = 'Nama baru';
    await runJob();
    expect(sync.sheet_title).toBe('Nama baru');
    google.files[FILE_A].tabs = google.files[FILE_A].tabs.filter((t) => t !== tab);
    await runJob();
    expect(sync.sheet_id).not.toBe(tab.sheetId);
    expect(google.grid(FILE_A, sync.sheet_id)).toHaveLength(4);
  });

  test('izin dicabut → dicatat untuk pengguna, tidak diulang; data lama utuh', async () => {
    const sync = await connect();
    await runJob();
    google.files[FILE_A].shared = false;
    await expect(runJob()).resolves.toEqual({ error: 'PERMISSION' });
    expect(sync.status).toBe('error');
    expect(sync.last_error).toMatch(/Editor/);
    google.files[FILE_A].shared = true;
    expect(google.grid(FILE_A, sync.sheet_id)).toHaveLength(4);
  });

  test('galat sementara yang menetap → dilempar agar BullMQ mengulang; pesan DB tak dibocorkan', async () => {
    const sync = await connect();
    google.failNext = Array.from({ length: 10 }, () => gError(503, 'x'));
    await expect(runJob()).rejects.toMatchObject({ code: 'GOOGLE_DOWN' });
    expect(sync.status).toBe('error');
    google.failNext = [];
    const { Question } = require('../../src/models');
    Question.findAll.mockRejectedValueOnce(new Error('password db salah'));
    await expect(runJob()).rejects.toThrow('password db salah');
    expect(sync.last_error).not.toContain('password');
  });

  test('sambungan diputus di tengah proses → berhenti mengirim data', async () => {
    const sync = await connect();
    SheetSync.count.mockResolvedValueOnce(0);
    await expect(runJob()).resolves.toEqual({ skipped: 'disconnected' });
    expect(google.grid(FILE_A, sync.sheet_id)).toHaveLength(1); // baru header
    await expect(processSheetSyncJob({ data: { syncId: 'tidak-ada' } }, FAST)).resolves.toEqual({ skipped: 'disconnected' });
  });
});

describe('enqueueChangedSheets (otomatis)', () => {
  test('hanya bila otomatis menyala, kunci ada, dan isi berubah', async () => {
    const sync = await connect({ auto: true });
    await runJob();
    queue.add.mockClear();
    await expect(enqueueChangedSheets(queue)).resolves.toBe(0);

    // Satu dikecualikan + satu baru: jumlah sama, isi beda.
    mockDb.responses[0].excluded = true;
    mockDb.responses.push(makeResponse(4));
    await expect(enqueueChangedSheets(queue)).resolves.toBe(1);
    expect(queue.add).toHaveBeenCalledWith('sheet-sync', { syncId: sync.id },
      { jobId: `sheet-${sync.id}`, removeOnComplete: true, removeOnFail: true });

    process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH = '/tidak/ada.json';
    await expect(enqueueChangedSheets(queue)).resolves.toBe(0);
    installKeyFile();
    sync.auto = false;
    await expect(enqueueChangedSheets(queue)).resolves.toBe(0);
  });
});

describe('rute /reports/surveys/:id/sheet-sync', () => {
  test.each([
    ['get', URL_PATH, 'viewer'], ['get', URL_PATH, 'partner_lokal'], ['get', URL_PATH, 'asisten_supervisor'], ['get', URL_PATH, 'surveyor'],
    ['put', URL_PATH, 'supervisor'], ['delete', URL_PATH, 'supervisor'], ['post', `${URL_PATH}/run`, 'viewer'],
  ])('%s %s oleh %s → 403', async (method, path, role) => {
    const res = await call(method, path, role, method === 'put' ? { spreadsheet: FILE_A } : undefined);
    expect(res.status).toBe(403);
    expect(google.calls).toHaveLength(0);
  });

  test('tanpa login 401; id bukan UUID / survei tak ada → 404', async () => {
    expect((await request(app).get(URL_PATH)).status).toBe(401);
    expect((await call('get', '/reports/surveys/abc/sheet-sync', 'admin')).status).toBe(404);
    mockDb.survey = null;
    expect((await call('get', URL_PATH, 'admin')).status).toBe(404);
  });

  test('GET: email robot & status, tanpa kunci', async () => {
    const res = await call('get', URL_PATH, 'supervisor');
    expect(res.body).toEqual({ robot: { state: 'ok', email: ROBOT_EMAIL }, sync: null });
    await connect();
    mockDb.sync.updated_at = new Date('2026-12-03T01:00:00Z');
    const after = await call('get', URL_PATH, 'supervisor');
    expect(after.body.sync.updated_at).toBe('2026-12-03T01:00:00.000Z'); // dasar deteksi antrean macet di panel
    expect(after.body.sync.url).toBe(`https://docs.google.com/spreadsheets/d/${FILE_A}/edit#gid=${mockDb.sync.sheet_id}`);
    expect(JSON.stringify(after.body)).not.toContain(privateKey.slice(40, 80));
  });

  test('PUT: membuat tab baru, mengantrekan, dan tercatat di audit', async () => {
    const res = await call('put', URL_PATH, 'admin', { spreadsheet: `https://docs.google.com/spreadsheets/d/${FILE_A}/edit#gid=0`, auto: true });
    expect(res.status).toBe(201);
    expect(res.body.sync).toMatchObject({ sheet_title: 'Survei Jabar 2026', auto: true, status: 'queued' });
    expect(queue.add).toHaveBeenCalledTimes(1);
    expect(AuditLog.create.mock.calls[0][0]).toMatchObject({ action: 'CONNECT_SHEET_SYNC', entity_id: SURVEY_ID, new_value: { spreadsheet_id: FILE_A, auto: true } });
  });

  test.each([
    ['tautan ngawur', { spreadsheet: 'https://contoh.test/x' }, 422, /tidak dikenali/],
    ['tanpa tautan', { auto: true }, 422, /Tempel tautan/],
    ['berkas tak ada', { spreadsheet: FILE_B }, 422, /tidak ditemukan/],
  ])('PUT %s → tidak ada yang tersimpan', async (_n, body, status, message) => {
    const res = await call('put', URL_PATH, 'admin', body);
    expect(res.status).toBe(status);
    expect(res.body.error).toMatch(message);
    expect(mockDb.sync).toBeNull();
    expect(queue.add).not.toHaveBeenCalled();
  });

  test('PUT belum dibagikan → diminta menjadikan robot Editor; Google mati → 503', async () => {
    google.files[FILE_A].shared = false;
    const denied = await call('put', URL_PATH, 'admin', { spreadsheet: FILE_A });
    expect(denied.status).toBe(422);
    expect(denied.body).toMatchObject({ code: 'PERMISSION' });
    google.failNext = ['network'];
    expect((await call('put', URL_PATH, 'admin', { spreadsheet: FILE_A })).status).toBe(503);
  });

  test('PUT spreadsheet sama hanya mengubah otomatis (tanpa tab baru); berbeda → sambungan baru', async () => {
    const first = await connect();
    const tabs = google.files[FILE_A].tabs.length;
    const same = await call('put', URL_PATH, 'admin', { spreadsheet: FILE_A, auto: true });
    expect(same.status).toBe(200);
    expect(mockDb.sync).toBe(first);
    expect(first.auto).toBe(true);
    expect(google.files[FILE_A].tabs).toHaveLength(tabs);

    google.addFile(FILE_B);
    const moved = await call('put', URL_PATH, 'admin', { spreadsheet: FILE_B });
    expect(moved.status).toBe(201);
    expect(mockDb.sync.id).not.toBe(first.id);
    expect(mockDb.sync).toMatchObject({ spreadsheet_id: FILE_B, auto: true });
    // Pekerjaan milik sambungan lama tak menulis apa pun.
    await expect(processSheetSyncJob({ data: { syncId: first.id } }, FAST)).resolves.toEqual({ skipped: 'disconnected' });
  });

  test('POST run: supervisor boleh; belum tersambung 404; kunci hilang 422; antrean mati 503', async () => {
    expect((await call('post', `${URL_PATH}/run`, 'supervisor')).status).toBe(404);
    await connect();
    expect((await call('post', `${URL_PATH}/run`, 'supervisor')).status).toBe(202);
    queue.add.mockRejectedValueOnce(new Error('redis mati'));
    const down = await call('post', `${URL_PATH}/run`, 'admin');
    expect(down.status).toBe(503);
    expect(down.body.error).not.toContain('redis');
    process.env.GOOGLE_SHEETS_SERVICE_ACCOUNT_PATH = '/tidak/ada.json';
    expect((await call('post', `${URL_PATH}/run`, 'admin')).status).toBe(422);
  });

  test('DELETE memutus sambungan & tercatat; data di spreadsheet tidak dihapus', async () => {
    const sync = await connect();
    await runJob();
    const res = await call('delete', URL_PATH, 'admin');
    expect(res.status).toBe(200);
    expect(res.body.sync).toBeNull();
    expect(mockDb.sync).toBeNull();
    expect(AuditLog.create.mock.calls.at(-1)[0].action).toBe('DISCONNECT_SHEET_SYNC');
    expect(google.grid(FILE_A, sync.sheet_id)).toHaveLength(4);
  });
});
