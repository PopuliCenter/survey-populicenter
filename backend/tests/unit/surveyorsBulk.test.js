/**
 * Tes rute unggah akun TPD, unggah penugasan, dan unduh penugasan — end-to-end
 * lewat multer + fileParser + validator + rute nyata, dengan model in-memory
 * bersemantik Postgres (email peka huruf, unique index, rollback transaksi).
 */
jest.mock('../../src/models', () => require('../helpers/memoryModels').createMemoryModels());

jest.mock('../../src/config/redis', () => ({
  get: jest.fn().mockResolvedValue(null),
  set: jest.fn(),
  setex: jest.fn(),
  incr: jest.fn(),
  expire: jest.fn(),
  del: jest.fn(),
}));

const request = require('supertest');
const jwt = require('jsonwebtoken');
const bcrypt = require('bcrypt');
const ExcelJS = require('exceljs');

const app = require('../../src/app');
const models = require('../../src/models');
const { EXPORT_HEADERS } = require('../../src/utils/tpdBulk');

const { state, reset, newId } = models.__memory;
const JWT_SECRET = process.env.JWT_SECRET || 'your-secret-key-change-in-production';

const SURVEY_ID = '11111111-1111-4111-8111-111111111111';
const OTHER_SURVEY_ID = '22222222-2222-4222-8222-222222222222';
const XLSX_MT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const ADMIN_ID = 'ad000000-0000-4000-8000-000000000001';

const token = (role = 'admin', id = ADMIN_ID) => jwt.sign({ id, role, email: `${role}@x.com` }, JWT_SECRET, { expiresIn: '1h' });
const auth = (role) => ({ Authorization: `Bearer ${token(role)}` });

function addUser(email, extra = {}) {
  const u = {
    id: newId('cccccccc'),
    name: extra.name || email.split('@')[0],
    email,
    role: 'surveyor',
    is_active: true,
    password_hash: 'x',
    created_at: new Date(Date.now() + state.users.length),
    ...extra,
  };
  state.users.push(u);
  return u;
}

function addQuota(user, quota, assigned_numbers = null, survey_id = SURVEY_ID) {
  const q = { id: newId('dddddddd'), survey_id, surveyor_id: user.id, quota, assigned_numbers };
  state.quotas.push(q);
  return q;
}

const range = (a, b, w = 3) => Array.from({ length: b - a + 1 }, (_, i) => String(a + i).padStart(w, '0'));
const csv = (lines) => Buffer.from(lines.join('\r\n') + '\r\n', 'utf-8');

async function xlsx(headers, rows) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Data');
  ws.addRow(headers);
  rows.forEach((r) => ws.addRow(r));
  return Buffer.from(await wb.xlsx.writeBuffer());
}

function uploadTpd(buf, filename = 'tpd.csv', contentType = 'text/csv') {
  return request(app).post('/surveyors/bulk-upload').set(auth('admin'))
    .attach('file', buf, { filename, contentType });
}

function uploadAssign(buf, filename = 'penugasan.csv', contentType = 'text/csv', surveyId = SURVEY_ID) {
  return request(app).post(`/surveyors/bulk-assign/${surveyId}`).set(auth('admin'))
    .attach('file', buf, { filename, contentType });
}

function exportAssign(format, surveyId = SURVEY_ID) {
  const req = request(app).get(`/surveyors/bulk-assign/${surveyId}/export${format ? `?format=${format}` : ''}`)
    .set(auth('admin'));
  return req.buffer(true).parse((res, cb) => {
    const chunks = [];
    res.on('data', (c) => chunks.push(c));
    res.on('end', () => cb(null, Buffer.concat(chunks)));
  });
}

/** Kontrak C2: baris galat selalu ≥ 1 (tak pernah "Baris 0"). */
function expectContract422(res) {
  expect(res.status).toBe(422);
  expect(typeof res.body.error).toBe('string');
  expect(Array.isArray(res.body.errors)).toBe(true);
  for (const e of res.body.errors) {
    expect(e.row).toBeGreaterThanOrEqual(2);
    expect(typeof e.message).toBe('string');
  }
}

let hashLog;
let inFlight;
let maxInFlight;

beforeEach(() => {
  reset();
  state.surveys.push(
    { id: SURVEY_ID, title: 'Survei Pilkada Kota X 2026', status: 'draft' },
    { id: OTHER_SURVEY_ID, title: 'Lain', status: 'active' }
  );
  hashLog = [];
  inFlight = 0;
  maxInFlight = 0;
  jest.spyOn(bcrypt, 'hash').mockImplementation(async (pw, rounds) => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    hashLog.push({ pw, rounds });
    await new Promise((r) => setTimeout(r, 3));
    inFlight -= 1;
    return `$2b$${rounds}$fakehash${hashLog.length}`;
  });
});

afterEach(() => {
  jest.restoreAllMocks();
});

// ─── POST /surveyors/bulk-upload ──────────────────────────────────────────────

describe('POST /surveyors/bulk-upload — akun TPD', () => {
  test('xlsx: judul urutan bebas + alias, email dinormalisasi, hash cost 12 paralel ≤4 SEBELUM transaksi, audit tanpa password', async () => {
    const rows = Array.from({ length: 9 }, (_, i) => [`Passw0rd${i}`, ` TPD${i}@X.com `, `TPD ${i}`, 'abaikan']);
    const buf = await xlsx(['Password', 'EMAIL', 'Name', 'Catatan'], rows);
    let hashesAtTxStart = null;
    state.hooks.onTransactionStart = () => { hashesAtTxStart = hashLog.length; };

    const res = await uploadTpd(buf, 'tpd.xlsx', XLSX_MT);

    expect(res.status).toBe(201);
    expect(res.body.created_count).toBe(9);
    expect(state.users.map((u) => u.email)).toEqual(rows.map((_, i) => `tpd${i}@x.com`));
    expect(state.users.every((u) => u.role === 'surveyor' && u.is_active)).toBe(true);
    expect(state.users[0].name).toBe('TPD 0');
    expect(hashLog.every((h) => h.rounds === 12)).toBe(true);
    expect(maxInFlight).toBeGreaterThan(1);
    expect(maxInFlight).toBeLessThanOrEqual(4);
    expect(hashesAtTxStart).toBe(9); // semua hash selesai sebelum transaksi dibuka
    expect(state.transactions).toBe(1);

    expect(state.audit).toHaveLength(1);
    expect(state.audit[0]).toMatchObject({
      user_id: ADMIN_ID,
      action: 'BULK_CREATE_SURVEYORS',
      new_value: { count: 9, emails: rows.map((_, i) => `tpd${i}@x.com`) },
    });
    expect(JSON.stringify(state.audit)).not.toMatch(/Passw0rd/);
  });

  test('CSV Excel Indonesia: titik koma + BOM + nama berkoma/berkutip + baris ;; dilewati', async () => {
    const buf = Buffer.from([
      `${String.fromCharCode(0xfeff)}nama;email;password`,
      '"Siti Aminah, S.Pd";siti@x.com;Rahasia123',
      '"Budi ""Bob"" Santoso";budi@x.com;"Pass;word1"',
      ';;',
      '',
    ].join('\r\n'), 'utf-8');
    const res = await uploadTpd(buf);
    expect(res.status).toBe(201);
    expect(state.users.map((u) => u.name)).toEqual(['Siti Aminah, S.Pd', 'Budi "Bob" Santoso']);
    expect(hashLog.map((h) => h.pw).sort()).toEqual(['Pass;word1', 'Rahasia123']);
  });

  test('CSV Windows-1252 ("CSV (Comma delimited)") → nama tidak rusak', async () => {
    const buf = Buffer.concat([
      Buffer.from('nama,email,password\r\nMa', 'latin1'),
      Buffer.from([0x92]),
      Buffer.from('ruf,maruf@x.com,Passw0rd1\r\n', 'latin1'),
    ]);
    const res = await uploadTpd(buf);
    expect(res.status).toBe(201);
    expect(state.users[0].name).toBe(`Ma${String.fromCharCode(0x2019)}ruf`);
  });

  test('email dengan karakter tak terlihat (zero-width) disimpan bersih', async () => {
    const zw = String.fromCharCode(0x200b);
    const res = await uploadTpd(csv(['nama,email,password', `Ani,ani${zw}@x.com,Passw0rd1`]));
    expect(res.status).toBe(201);
    expect(state.users[0].email).toBe('ani@x.com');
  });

  test('email yang ditolak model (a@x.c, john..doe@x.com) → 422 per baris, bukan 500', async () => {
    const res = await uploadTpd(csv([
      'nama,email,password',
      'A,a@x.c,Passw0rd1',
      'B,john..doe@x.com,Passw0rd1',
      'C,c@x.com,Passw0rd1',
    ]));
    expectContract422(res);
    expect(res.body.errors).toEqual([
      { row: 2, message: 'Email tidak valid: "a@x.c"' },
      { row: 3, message: 'Email tidak valid: "john..doe@x.com"' },
    ]);
    expect(res.body.error).toMatch(/^2 baris perlu diperbaiki\. Belum ada akun yang dibuat/);
    expect(state.users).toHaveLength(0);
    expect(hashLog).toHaveLength(0);
  });

  test('baris contoh template (example.com) ditolak dengan pesan khusus', async () => {
    const res = await uploadTpd(csv(['nama,email,password', 'John Doe,john@example.com,Password123', 'Ani,ani@x.com,Passw0rd1']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{ row: 2, message: 'Hapus baris contoh dari template sebelum mengunggah.' }]);
    expect(state.users).toHaveLength(0);
  });

  test('nomor baris mengikuti Excel walau ada baris kosong di tengah', async () => {
    const res = await uploadTpd(csv(['nama,email,password', 'Ani,ani@x.com,Passw0rd1', ',,', '', 'Budi,budi-tanpa-at,Passw0rd1']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{ row: 5, message: 'Email tidak valid: "budi-tanpa-at"' }]);
  });

  test('email ganda di dalam file (beda huruf) → "Email muncul 2 kali (baris 2 dan 4)"', async () => {
    const res = await uploadTpd(csv(['nama,email,password', 'A,ani@x.com,Passw0rd1', 'B,b@x.com,Passw0rd1', 'C,ANI@x.com,Passw0rd1']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{ row: 4, message: 'Email muncul 2 kali (baris 2 dan 4)' }]);
  });

  test('akun lama "Budi@X.com" tidak bisa diduplikasi lewat "budi@x.com"', async () => {
    addUser('Budi@X.com');
    const res = await uploadTpd(csv(['nama,email,password', 'B,budi@x.com,Passw0rd1']));
    expectContract422(res);
    expect(res.body.errors[0]).toMatchObject({ row: 2, message: expect.stringMatching(/^Email sudah terdaftar/) });
    expect(state.users).toHaveLength(1);
  });

  test('password lemah & nama kosong → pesan per kolom', async () => {
    const res = await uploadTpd(csv(['nama,email,password', ',x@y.com,lemah']));
    expectContract422(res);
    expect(res.body.errors.map((e) => e.message)).toEqual([
      'Nama wajib diisi',
      'Password harus minimal 8 karakter, mengandung huruf besar, huruf kecil, dan angka',
    ]);
  });

  test.each([
    ['tpd.xls', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'application/vnd.ms-excel', /^Format \.xls lama tidak didukung/],
    ['tpd.csv', Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]), 'text/csv', /^Format \.xls lama tidak didukung/],
    ['tpd.xlsx', Buffer.concat([Buffer.from('PK\u0003\u0004'), Buffer.alloc(64, 1)]), XLSX_MT, /tidak dapat dibaca/],
    ['tpd.csv', Buffer.from('nama;email\r\nAni;ani@x.com\r\n'), 'text/csv', /kolom wajib belum ada: password/],
    ['tpd.csv', Buffer.from(''), 'text/csv', /File kosong|belum dipilih/],
    ['tpd.csv', Buffer.from('nama,email,password\r\n'), 'text/csv', /belum berisi data/],
    ['tpd.pdf', Buffer.from('%PDF'), 'application/pdf', /Format file tidak didukung/],
  ])('masalah tingkat file (%s) → 422 { error, errors: [] }', async (filename, buf, ct, pattern) => {
    const res = await uploadTpd(buf, filename, ct);
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([]);
    expect(res.body.error).toMatch(pattern);
    expect(state.users).toHaveLength(0);
  });

  test('lebih dari 500 baris → 422 tingkat file; tepat 500 diterima', async () => {
    const lines = (n) => ['nama,email,password', ...Array.from({ length: n }, (_, i) => `T${i},t${i}@x.com,Passw0rd1`)];
    const tooMany = await uploadTpd(csv(lines(501)));
    expect(tooMany.status).toBe(422);
    expect(tooMany.body.errors).toEqual([]);
    expect(tooMany.body.error).toMatch(/501 baris data, melebihi batas 500/);

    const ok = await uploadTpd(csv(lines(500)));
    expect(ok.status).toBe(201);
    expect(ok.body.created_count).toBe(500);
  });

  test('tanpa file → 422 tingkat file', async () => {
    const res = await request(app).post('/surveyors/bulk-upload').set(auth('admin'));
    expect(res.status).toBe(422);
    expect(res.body).toEqual({ error: expect.stringMatching(/belum dipilih/), errors: [] });
  });

  test('bentrok unique saat commit (balapan) → atomik: tak ada akun & audit, 422', async () => {
    state.hooks.onTransactionStart = () => { addUser('ani@x.com', { role: 'supervisor' }); };
    const res = await uploadTpd(csv(['nama,email,password', 'B,budi@x.com,Passw0rd1', 'A,ani@x.com,Passw0rd1']));
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([]);
    expect(state.users.map((u) => u.email)).toEqual(['ani@x.com']); // hanya yang disisipkan "proses lain"
    expect(state.audit).toHaveLength(0);
  });

  test('klien memutus koneksi selama hashing (timeout peramban) → tidak ada akun yang diam-diam dibuat', async () => {
    const server = app.listen(0);
    try {
      const { port } = server.address();
      const boundary = '----tpdBoundary';
      const fileText = ['nama,email,password', 'Ani,ani@x.com,Passw0rd1', 'Budi,budi@x.com,Passw0rd1'].join('\r\n');
      const body = Buffer.from([
        `--${boundary}`,
        'Content-Disposition: form-data; name="file"; filename="tpd.csv"',
        'Content-Type: text/csv',
        '',
        fileText,
        `--${boundary}--`,
        '',
      ].join('\r\n'));

      const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
      let clientReq;
      let hashesDone;
      const allHashed = new Promise((resolve) => { hashesDone = resolve; });
      bcrypt.hash.mockImplementation(async (pw, rounds) => {
        hashLog.push({ pw, rounds });
        if (hashLog.length === 1) clientReq.destroy(); // pengguna "menyerah" di tengah hashing
        await new Promise((r) => setTimeout(r, 30));
        if (hashLog.length === 2) hashesDone();
        return `$2b$${rounds}$fake`;
      });

      clientReq = require('http').request({
        port,
        method: 'POST',
        path: '/surveyors/bulk-upload',
        headers: {
          Authorization: `Bearer ${token('admin')}`,
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length,
        },
      });
      clientReq.on('error', () => {}); // socket hang up — diharapkan
      clientReq.end(body);

      await allHashed;
      await new Promise((r) => setTimeout(r, 50));
      expect(hashLog).toHaveLength(2);
      expect(state.transactions).toBe(0);
      expect(state.users).toHaveLength(0);
      expect(state.audit).toHaveLength(0);
      expect(warn).toHaveBeenCalledWith(expect.stringMatching(/terputus.*2 akun TIDAK dibuat/));
    } finally {
      await new Promise((r) => server.close(r));
    }
  });

  test('viewer ditolak 403', async () => {
    const res = await request(app).post('/surveyors/bulk-upload').set(auth('viewer'))
      .attach('file', csv(['nama,email,password']), { filename: 'a.csv', contentType: 'text/csv' });
    expect(res.status).toBe(403);
  });
});

// ─── POST /surveyors/bulk-assign/:surveyId ────────────────────────────────────

describe('POST /surveyors/bulk-assign/:surveyId — penugasan', () => {
  let ani; let budi; let eko;
  beforeEach(() => {
    ani = addUser('ani@x.com', { name: 'Ani' });
    budi = addUser('Budi@X.com', { name: 'Budi' }); // data lama berhuruf besar
    addUser('cici@x.com', { name: 'Cici', is_active: false });
    eko = addUser('eko@x.com', { name: 'Eko' });
    addUser('sup@x.com', { name: 'Sup', role: 'supervisor' });
  });

  test('email dicocokkan tanpa peduli huruf besar/kecil; survei draf boleh; audit dicatat', async () => {
    const res = await uploadAssign(csv(['email_tpd;kuota', 'ANI@x.com;30', 'budi@x.com;20']));
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ assigned_count: 2, created: 2, updated: 0, unchanged: 0 });
    const q = (u) => state.quotas.find((x) => x.surveyor_id === u.id);
    expect(q(ani)).toMatchObject({ survey_id: SURVEY_ID, quota: 30, assigned_numbers: null });
    expect(q(budi)).toMatchObject({ quota: 20 });
    expect(state.audit).toHaveLength(1);
    expect(state.audit[0]).toMatchObject({
      action: 'BULK_ASSIGN_SURVEYORS',
      entity_id: SURVEY_ID,
      new_value: expect.objectContaining({ survey_id: SURVEY_ID, created: 2, updated: 0 }),
    });
  });

  test('kolom lama email_surveyor + kolom urutan bebas + kolom tambahan', async () => {
    const res = await uploadAssign(csv(['Kuota Per TPD,Nama,Email_Surveyor,terisi', '15,Ani,ani@x.com,99']));
    expect(res.status).toBe(201);
    expect(state.quotas[0].quota).toBe(15);
  });

  test('TPD nonaktif / tak ada / bukan TPD → pesan "Akun TPD … tidak ditemukan atau nonaktif"', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota', 'cici@x.com,5', 'hilang@x.com,5', 'sup@x.com,5', 'ani@x.com,5']));
    expectContract422(res);
    expect(res.body.errors).toEqual([2, 3, 4].map((row) => ({
      row, message: 'Akun TPD dengan email ini tidak ditemukan atau nonaktif',
    })));
    expect(state.quotas).toHaveLength(0);
  });

  test('akun lama kembar beda huruf: email persis dipilih; selain itu diminta menulis persis', async () => {
    const dediLama = addUser('Dedi@X.com', { name: 'Dedi Lama' });
    addUser('dedi@x.com', { name: 'Dedi Baru' });
    const ok = await uploadAssign(csv(['email_tpd,kuota', 'Dedi@X.com,5']));
    expect(ok.status).toBe(201);
    expect(state.quotas[0].surveyor_id).toBe(dediLama.id);

    const amb = await uploadAssign(csv(['email_tpd,kuota', 'DEDI@x.com,5']));
    expectContract422(amb);
    expect(amb.body.errors[0].message).toMatch(/Ada 2 akun TPD .*Dedi@X\.com, dedi@x\.com/);
  });

  test('email ganda di file → "Email muncul 2 kali (baris 2 dan 3)", tak ada yang disimpan', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota', 'ani@x.com,30', 'ANI@x.com,10']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{ row: 3, message: 'Email muncul 2 kali (baris 2 dan 3)' }]);
    expect(state.quotas).toHaveLength(0);
  });

  test('kuota ketat: 1e2, 0x1A, 1.000, 0, 100001, kosong, 50.0 ditolak; 007 dan 100000 diterima', async () => {
    const bad = await uploadAssign(csv([
      'email_tpd,kuota',
      'ani@x.com,1e2',
      'budi@x.com,0x1A',
      'eko@x.com,"1.000"',
    ]));
    expectContract422(bad);
    expect(bad.body.errors.map((e) => e.row)).toEqual([2, 3, 4]);
    expect(bad.body.errors[2].message).toMatch(/pemisah ribuan.*1000/);

    const bad2 = await uploadAssign(csv(['email_tpd;kuota', 'ani@x.com;0', 'budi@x.com;100001', 'eko@x.com;', 'cici@x.com;50.0']));
    expectContract422(bad2);
    const byRow = {};
    for (const e of bad2.body.errors) byRow[e.row] = `${byRow[e.row] || ''} | ${e.message}`;
    expect(byRow[2]).toMatch(/minimal 1/);
    expect(byRow[3]).toMatch(/maksimal 100000/);
    expect(byRow[4]).toMatch(/wajib diisi/);
    expect(byRow[5]).toMatch(/bilangan bulat/);
    expect(state.quotas).toHaveLength(0);

    const ok = await uploadAssign(csv(['email_tpd,kuota', 'ani@x.com,007', 'budi@x.com,100000']));
    expect(ok.status).toBe(201);
    expect(state.quotas.map((q) => q.quota).sort((a, b) => a - b)).toEqual([7, 100000]);
  });

  test('baris contoh template ditolak', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota', 'john@example.com,50']));
    expectContract422(res);
    expect(res.body.errors[0].message).toBe('Hapus baris contoh dari template sebelum mengunggah.');
  });

  test('nomor_awal/akhir: survei tanpa nomor → lebar 3 ("001")', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,30,1,30', 'budi@x.com,10,,']));
    expect(res.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === ani.id).assigned_numbers).toEqual(range(1, 30));
    expect(state.quotas.find((q) => q.surveyor_id === budi.id).assigned_numbers).toBeNull();
  });

  test('lebar nol-depan mengikuti yang sudah dipakai di survei (tanpa padding / 4 digit)', async () => {
    addQuota(eko, 10, range(1, 10, 1));
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,10,11,20']));
    expect(res.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === ani.id).assigned_numbers).toEqual(range(11, 20, 1));

    // Survei lain dengan nomor 4 digit.
    addQuota(eko, 10, range(1, 10, 4), OTHER_SURVEY_ID);
    const res2 = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,5,0011,0015']), 'p.csv', 'text/csv', OTHER_SURVEY_ID);
    expect(res2.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === ani.id && q.survey_id === OTHER_SURVEY_ID).assigned_numbers)
      .toEqual(range(11, 15, 4));
  });

  test('nomor_awal tanpa nomor_akhir → galat baris; kolom berpasangan hilang → galat file', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,30,1,']));
    expectContract422(res);
    expect(res.body.errors[0].message).toMatch(/nomor_awal dan nomor_akhir sekaligus/);

    const res2 = await uploadAssign(csv(['email_tpd,kuota,nomor_awal', 'ani@x.com,30,1']));
    expect(res2.status).toBe(422);
    expect(res2.body.errors).toEqual([]);
    expect(res2.body.error).toMatch(/nomor_awal dan nomor_akhir harus ada keduanya/);
  });

  test('total rentang nomor di satu file > 100000 → galat tingkat file (cegah ledakan memori)', async () => {
    const res = await uploadAssign(csv([
      'email_tpd,kuota,nomor_awal,nomor_akhir',
      'ani@x.com,10,1,60000',
      'budi@x.com,10,60001,120000',
    ]));
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([]);
    expect(res.body.error).toMatch(/120000 nomor, melebihi batas 100000/);
    expect(state.quotas).toHaveLength(0);
  });

  test('bentrok dengan nomor TPD LAIN di survei yang sama → 422, tak ada yang disimpan', async () => {
    addQuota(eko, 30, range(1, 30));
    addQuota(ani, 30, range(100, 129), OTHER_SURVEY_ID); // survei lain: bukan bentrok
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,16,25,40']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{
      row: 2,
      message: 'Nomor 025–040 bentrok dengan nomor TPD lain di survei ini: 025–030 milik Eko (eko@x.com)',
    }]);
    expect(state.quotas.filter((q) => q.survey_id === SURVEY_ID)).toHaveLength(1);
  });

  test('bentrok antar-baris file → galat di kedua baris', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,10,1,10', 'budi@x.com,10,5,15']));
    expectContract422(res);
    expect(res.body.errors.map((e) => e.row)).toEqual([2, 3]);
    expect(res.body.errors[0].message).toMatch(/baris 3/);
  });

  test('tukar rentang antar-TPD dalam satu file diperbolehkan (keadaan akhir tanpa bentrok)', async () => {
    addQuota(ani, 10, range(1, 10));
    addQuota(budi, 10, range(11, 20));
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,10,11,20', 'Budi@X.com,10,1,10']));
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ created: 0, updated: 2, unchanged: 0 });
    expect(state.quotas.find((q) => q.surveyor_id === ani.id).assigned_numbers).toEqual(range(11, 20));
  });

  test('upsert: hitung baru/berubah/tetap; kolom nomor kosong mempertahankan nomor lama', async () => {
    addQuota(ani, 30, range(1, 30));
    addQuota(budi, 20, null);
    const res = await uploadAssign(csv([
      'email_tpd,kuota,nomor_awal,nomor_akhir',
      'ani@x.com,40,,', // kuota berubah, nomor tetap
      'budi@x.com,20,,', // tetap
      'eko@x.com,5,31,35', // baru
    ]));
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ assigned_count: 3, created: 1, updated: 1, unchanged: 1 });
    expect(state.quotas.find((q) => q.surveyor_id === ani.id)).toMatchObject({ quota: 40, assigned_numbers: range(1, 30) });
    expect(state.quotas.find((q) => q.surveyor_id === eko.id).assigned_numbers).toEqual(range(31, 35));
    expect(state.audit[0].new_value).toMatchObject({ created: 1, updated: 1, unchanged: 1, updated_emails: ['ani@x.com'] });
  });

  test('rentang sama secara numerik ("1".."30" vs 001–030) dianggap tidak berubah', async () => {
    addQuota(ani, 30, range(1, 30, 1));
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,30,001,030']));
    expect(res.body).toMatchObject({ unchanged: 1, updated: 0 });
    expect(state.updateCalls).toBe(0);
    expect(state.quotas[0].assigned_numbers).toEqual(range(1, 30, 1));
  });

  test('survei tidak ada / id bukan UUID → 404', async () => {
    const res = await uploadAssign(csv(['email_tpd,kuota', 'ani@x.com,5']), 'p.csv', 'text/csv', '33333333-3333-4333-8333-333333333333');
    expect(res.status).toBe(404);
    const res2 = await uploadAssign(csv(['email_tpd,kuota', 'ani@x.com,5']), 'p.csv', 'text/csv', 'bukan-uuid');
    expect(res2.status).toBe(404);
  });

  test('pemisah ; dan judul salah → galat file yang jelas, bukan "Baris 0"', async () => {
    const res = await uploadAssign(csv(['email;jumlah', 'ani@x.com;5']));
    expect(res.status).toBe(422);
    expect(res.body.errors).toEqual([]);
    expect(res.body.error).toMatch(/kolom wajib belum ada: kuota/);
  });
});

// ─── GET /surveyors/bulk-assign/:surveyId/export ──────────────────────────────

describe('GET /surveyors/bulk-assign/:surveyId/export + unggah ulang (round-trip)', () => {
  let ani; let budi; let zaki;
  beforeEach(() => {
    ani = addUser('ani@x.com', { name: 'Ani' });
    budi = addUser('Budi@X.com', { name: 'budi' }); // email lama berhuruf besar
    addUser('budi@x.com', { name: 'Budi Kembar' }); // kembar beda huruf, tak ditugaskan
    zaki = addUser('zaki@x.com', { name: '=Zaki' });
    const other = addUser('lain@x.com', { name: 'Lain' });
    addQuota(ani, 30, range(1, 30));
    addQuota(budi, 20, null);
    addQuota(zaki, 10, ['031', '035']); // tak berurutan → kolom nomor kosong
    addQuota(other, 9, range(1, 9), OTHER_SURVEY_ID);
    const resp = (surveyor_id, qn, excluded = false) => state.responses.push({
      id: newId('eeeeeeee'), survey_id: SURVEY_ID, surveyor_id, questionnaire_number: qn, excluded,
    });
    resp(ani.id, 'PKX-20261101-001');
    resp(ani.id, 'PKX-20261101-002');
    resp(ani.id, 'PENDING-abc'); // belum selesai → tak dihitung
    resp(ani.id, 'PKX-20261101-003', true); // dikecualikan → tak memakan kuota
    resp(budi.id, 'PKX-20261101-031');
  });

  test('xlsx: nama file, kolom, urut nama, nomor berformat, terisi = memakan kuota', async () => {
    const res = await exportAssign('xlsx');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/spreadsheetml/);
    expect(res.headers['content-disposition']).toMatch(/attachment; filename="penugasan-survei-pilkada-kota-x-2026\.xlsx"/);
    expect(res.headers['cache-control']).toBe('no-store');

    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(res.body);
    const ws = wb.getWorksheet('Penugasan');
    expect(ws.getRow(1).values.slice(1)).toEqual(EXPORT_HEADERS);
    const vals = [2, 3, 4].map((r) => ws.getRow(r).values.slice(1, 7));
    // Urut nama tanpa peduli huruf: "=Zaki" < "Ani" < "budi" (simbol dulu).
    expect(vals.map((v) => v[1])).toEqual(['=Zaki', 'Ani', 'budi']);
    const aniRow = ws.getRow(3);
    expect(aniRow.getCell(1).value).toBe('ani@x.com');
    expect(aniRow.getCell(3).value).toBe(30);
    expect(aniRow.getCell(4).value).toBe(1);
    expect(aniRow.getCell(4).numFmt).toBe('000');
    expect(aniRow.getCell(5).value).toBe(30);
    expect(aniRow.getCell(6).value).toBe(2);
    expect(ws.getRow(4).getCell(1).value).toBe('Budi@X.com');
    expect(ws.getRow(4).getCell(6).value).toBe(1);
    expect(wb.getWorksheet('Petunjuk')).toBeDefined();
  });

  test('format default = xlsx', async () => {
    const res = await exportAssign(null);
    expect(res.status).toBe(200);
    expect(res.headers['content-disposition']).toMatch(/\.xlsx"/);
  });

  test('csv: BOM + ; + CRLF, nomor ber-padding, formula dinetralkan', async () => {
    const res = await exportAssign('csv');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/csv/);
    expect(res.headers['content-disposition']).toMatch(/filename="penugasan-survei-pilkada-kota-x-2026\.csv"/);
    expect([...res.body.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    const lines = res.body.toString('utf-8').slice(1).split('\r\n');
    expect(lines.slice(0, 4)).toEqual([
      'email_tpd;nama;kuota;nomor_awal;nomor_akhir;terisi',
      "zaki@x.com;'=Zaki;10;;;0",
      'ani@x.com;Ani;30;001;030;2',
      'Budi@X.com;budi;20;;;1',
    ]);
  });

  test.each(['xlsx', 'csv'])('round-trip %s: unduh → unggah ulang tanpa diubah → tidak ada yang berubah', async (format) => {
    const before = JSON.parse(JSON.stringify(state.quotas));
    const file = await exportAssign(format);
    const res = await uploadAssign(file.body, `penugasan.${format}`, format === 'csv' ? 'text/csv' : XLSX_MT);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ assigned_count: 3, created: 0, updated: 0, unchanged: 3 });
    expect(state.quotas).toEqual(before);
    expect(state.updateCalls).toBe(0);
  });

  test.each(['xlsx', 'csv'])('round-trip %s: TPD nonaktif yang tertugas & akun kembar lama yang keduanya tertugas', async (format) => {
    const nonaktif = addUser('nonaktif@x.com', { name: 'Nonaktif', is_active: false });
    addQuota(nonaktif, 12, range(40, 51));
    const kembar = state.users.find((u) => u.email === 'budi@x.com');
    addQuota(kembar, 7, null);
    const before = JSON.parse(JSON.stringify(state.quotas));

    const file = await exportAssign(format);
    const res = await uploadAssign(file.body, `penugasan.${format}`, format === 'csv' ? 'text/csv' : XLSX_MT);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({ assigned_count: 5, created: 0, updated: 0, unchanged: 5 });
    expect(state.quotas).toEqual(before);
  });

  test('TPD nonaktif yang sudah tertugas boleh diubah kuotanya; penugasan BARU untuk akun nonaktif ditolak', async () => {
    const nonaktif = addUser('nonaktif@x.com', { name: 'Nonaktif', is_active: false });
    addQuota(nonaktif, 12, null);
    addUser('baru-nonaktif@x.com', { is_active: false });
    const ok = await uploadAssign(csv(['email_tpd;kuota', 'nonaktif@x.com;15']));
    expect(ok.status).toBe(201);
    expect(ok.body).toMatchObject({ created: 0, updated: 1 });
    expect(state.quotas.find((q) => q.surveyor_id === nonaktif.id).quota).toBe(15);

    const bad = await uploadAssign(csv(['email_tpd;kuota', 'baru-nonaktif@x.com;5']));
    expectContract422(bad);
    expect(bad.body.errors).toEqual([{ row: 2, message: 'Akun TPD dengan email ini tidak ditemukan atau nonaktif' }]);
  });

  test('round-trip dengan perubahan: kuota & rentang diedit di file ekspor', async () => {
    const file = await exportAssign('csv');
    const text = file.body.toString('utf-8').replace('ani@x.com;Ani;30;001;030;2', 'ani@x.com;Ani;40;101;140;2');
    const res = await uploadAssign(Buffer.from(text, 'utf-8'), 'penugasan.csv');
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ updated: 1, unchanged: 2 });
    expect(state.quotas.find((q) => q.surveyor_id === ani.id)).toMatchObject({ quota: 40, assigned_numbers: range(101, 140) });
  });

  test('survei tanpa penugasan → hanya baris judul', async () => {
    state.quotas = [];
    const res = await exportAssign('csv');
    expect(res.body.toString('utf-8').slice(1)).toBe('email_tpd;nama;kuota;nomor_awal;nomor_akhir;terisi\r\n');
  });

  test('404 survei tak ada, 422 format salah, 403 viewer, 401 tanpa token', async () => {
    expect((await exportAssign('xlsx', '33333333-3333-4333-8333-333333333333')).status).toBe(404);
    expect((await exportAssign('pdf')).status).toBe(422);
    const viewer = await request(app).get(`/surveyors/bulk-assign/${SURVEY_ID}/export`).set(auth('viewer'));
    expect(viewer.status).toBe(403);
    const anon = await request(app).get(`/surveyors/bulk-assign/${SURVEY_ID}/export`);
    expect(anon.status).toBe(401);
  });

  test('supervisor boleh mengunduh', async () => {
    const res = await request(app).get(`/surveyors/bulk-assign/${SURVEY_ID}/export?format=csv`).set(auth('supervisor'));
    expect(res.status).toBe(200);
  });
});

// ─── Perbaikan hasil review (B2–B6, S2) ───────────────────────────────────────

describe('review B2/B3: file ekspor yang tidak diubah selalu bisa diunggah ulang', () => {
  const upload = (format, file) => uploadAssign(file.body, `penugasan.${format}`, format === 'csv' ? 'text/csv' : XLSX_MT);

  test.each(['xlsx', 'csv'])('%s: data lama kembar nol-depan antar-TPD ("1".."3" vs "001".."003") → 201 tanpa perubahan', async (format) => {
    const ani = addUser('ani@x.com', { name: 'Ani' });
    const budi = addUser('budi@x.com', { name: 'Budi' });
    addQuota(ani, 3, ['1', '2', '3']);
    addQuota(budi, 3, ['001', '002', '003']);
    const before = JSON.parse(JSON.stringify(state.quotas));

    const file = await exportAssign(format);
    const res = await upload(format, file);

    expect(res.status).toBe(201);
    expect(res.body).toEqual({ assigned_count: 2, created: 0, updated: 0, unchanged: 2 });
    expect(state.quotas).toEqual(before);
    expect(state.updateCalls).toBe(0);
  });

  test('rentang yang DIUBAH tetap dicek bentrok terhadap nomor lama TPD lain (kunci S1)', async () => {
    const ani = addUser('ani@x.com', { name: 'Ani' });
    const budi = addUser('budi@x.com', { name: 'Budi' });
    addQuota(ani, 3, ['1', '2', '3']);
    addQuota(budi, 3, ['004', '005', '006']);
    // Ani tetap (rentang sama), Budi digeser ke 2–4 → bentrok dengan "2","3" milik Ani.
    const res = await uploadAssign(csv(['email_tpd;kuota;nomor_awal;nomor_akhir', 'ani@x.com;3;1;3', 'budi@x.com;3;2;4']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{
      row: 3,
      message: 'Nomor 2–4 bentrok dengan nomor TPD lain di survei ini: 2–3 milik Ani (baris 2)',
    }]);
    expect(state.quotas.find((q) => q.surveyor_id === budi.id).assigned_numbers).toEqual(['004', '005', '006']);
  });

  test.each(['xlsx', 'csv'])('%s: nomor mulai 000 dan kode wilayah 10 digit → ekspor & unggah ulang tanpa perubahan', async (format) => {
    addQuota(addUser('ani@x.com', { name: 'Ani' }), 3, ['000', '001', '002']);
    addQuota(addUser('budi@x.com', { name: 'Budi' }), 3, ['3171010001', '3171010002', '3171010003']);
    const before = JSON.parse(JSON.stringify(state.quotas));

    const file = await exportAssign(format);
    if (format === 'csv') {
      const lines = file.body.toString('utf-8').slice(1).split('\r\n');
      expect(lines).toContain('ani@x.com;Ani;3;000;002;0');
      expect(lines).toContain('budi@x.com;Budi;3;3171010001;3171010003;0');
    }
    const res = await upload(format, file);

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    expect(state.quotas).toEqual(before);
  });

  test('nomor 16 digit (tak tepat) → kolom nomor kosong di ekspor → unggah ulang mempertahankannya', async () => {
    addQuota(addUser('ani@x.com', { name: 'Ani' }), 2, ['1234567890123456', '1234567890123457']);
    const file = await exportAssign('csv');
    expect(file.body.toString('utf-8')).toContain('ani@x.com;Ani;2;;;0');
    const res = await uploadAssign(file.body, 'penugasan.csv');
    expect(res.body).toMatchObject({ unchanged: 1 });
    expect(state.quotas[0].assigned_numbers).toEqual(['1234567890123456', '1234567890123457']);
  });

  test('file baru dengan nomor_awal 0 diterima', async () => {
    const ani = addUser('ani@x.com', { name: 'Ani' });
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,3,0,2']));
    expect(res.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === ani.id).assigned_numbers).toEqual(['000', '001', '002']);
  });
});

describe('review B4/B5: email contoh & email tersimpan yang tidak bersih', () => {
  test('akun TPD uji "tpd1@example.com" yang ADA boleh ditugaskan lewat file & round-trip ekspor', async () => {
    const uji = addUser('tpd1@example.com', { name: 'TPD Uji' });
    const res = await uploadAssign(csv(['email_tpd;kuota', 'TPD1@example.com;5']));
    expect(res.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === uji.id)).toMatchObject({ quota: 5 });

    const file = await exportAssign('csv');
    const again = await uploadAssign(file.body, 'penugasan.csv');
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ unchanged: 1 });
  });

  test('email contoh yang TIDAK cocok akun TPD mana pun tetap ditolak dengan satu pesan', async () => {
    addUser('admin@example.com', { role: 'admin' }); // bukan TPD → tetap dianggap baris contoh
    const res = await uploadAssign(csv(['email_tpd;kuota', 'john@example.com;abc', 'admin@example.com;5']));
    expectContract422(res);
    expect(res.body.errors).toEqual([
      { row: 2, message: 'Hapus baris contoh dari template sebelum mengunggah.' },
      { row: 3, message: 'Hapus baris contoh dari template sebelum mengunggah.' },
    ]);
  });

  test('unggah AKUN (bulk-upload) tetap menolak @example.com', async () => {
    const res = await uploadTpd(csv(['nama,email,password', 'Uji,tpd9@example.com,Passw0rd1']));
    expectContract422(res);
    expect(res.body.errors[0].message).toBe('Hapus baris contoh dari template sebelum mengunggah.');
    expect(state.users).toHaveLength(0);
  });

  test('email tersimpan berkarakter tak terlihat (data lama) tetap cocok & round-trip ekspor', async () => {
    const budi = addUser('bu\u200Bdi@x.com\u00AD', { name: 'Budi' });
    const res = await uploadAssign(csv(['email_tpd;kuota', 'budi@x.com;7']));
    expect(res.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === budi.id)).toMatchObject({ quota: 7 });

    const file = await exportAssign('csv');
    const again = await uploadAssign(file.body, 'penugasan.csv');
    expect(again.status).toBe(201);
    expect(again.body).toMatchObject({ unchanged: 1 });
  });

  test('email lama berformat tak valid yang cocok akun TPD boleh; yang tak cocok → "Email tidak valid"', async () => {
    const lama = addUser('ani@x.c', { name: 'Ani Lama' });
    const res = await uploadAssign(csv(['email_tpd;kuota', 'ani@x.c;4']));
    expect(res.status).toBe(201);
    expect(state.quotas.find((q) => q.surveyor_id === lama.id)).toMatchObject({ quota: 4 });

    const bad = await uploadAssign(csv(['email_tpd;kuota', 'eko@x.c;4']));
    expectContract422(bad);
    expect(bad.body.errors).toEqual([{ row: 2, message: 'Email tidak valid: "eko@x.c"' }]);
  });

  test('bulk-upload menolak email yang sama dengan akun lama berkarakter tak terlihat', async () => {
    addUser('bu\u200Bdi@x.com', { name: 'Budi' });
    const res = await uploadTpd(csv(['nama,email,password', 'Budi,budi@x.com,Passw0rd1']));
    expectContract422(res);
    expect(res.body.errors[0].message).toMatch(/Email sudah terdaftar/);
  });
});

describe('review B6: unggah penugasan serentak — kunci survei & cek di dalam transaksi', () => {
  let ani; let eko;
  beforeEach(() => {
    ani = addUser('ani@x.com', { name: 'Ani' });
    eko = addUser('eko@x.com', { name: 'Eko' });
  });

  test('baris survei dikunci (FOR NO KEY UPDATE) di dalam transaksi', async () => {
    const spy = jest.spyOn(models.Survey, 'findByPk');
    const res = await uploadAssign(csv(['email_tpd;kuota', 'ani@x.com;5']));
    expect(res.status).toBe(201);
    expect(spy).toHaveBeenCalledWith(SURVEY_ID, expect.objectContaining({
      lock: 'NO KEY UPDATE',
      transaction: expect.any(Object),
    }));
  });

  test('penugasan yang baru di-commit unggahan lain terlihat oleh cek bentrok → 422, tak ada yang disimpan', async () => {
    // Unggahan lain commit tepat sebelum transaksi ini mulai (dulu cek bentrok
    // memakai data yang dibaca di luar transaksi → keduanya lolos).
    state.hooks.onTransactionStart = () => { addQuota(eko, 30, range(1, 30)); };
    const res = await uploadAssign(csv(['email_tpd,kuota,nomor_awal,nomor_akhir', 'ani@x.com,16,25,40']));
    expectContract422(res);
    expect(res.body.errors).toEqual([{
      row: 2,
      message: 'Nomor 025–040 bentrok dengan nomor TPD lain di survei ini: 025–030 milik Eko (eko@x.com)',
    }]);
    expect(state.quotas.find((q) => q.surveyor_id === ani.id)).toBeUndefined();
    expect(state.audit).toHaveLength(0);
  });

  test('survei terhapus di antara pengecekan awal dan kunci → 404', async () => {
    jest.spyOn(models.Survey, 'findByPk').mockResolvedValueOnce(null);
    const res = await uploadAssign(csv(['email_tpd;kuota', 'ani@x.com;5']));
    expect(res.status).toBe(404);
    expect(state.quotas).toHaveLength(0);
  });

  test('baris kuota lenyap saat diperbarui (dilepas lewat jalur lain) → tidak dihitung "diperbarui": semua dibatalkan', async () => {
    addQuota(ani, 10, null);
    jest.spyOn(models.SurveyorQuota, 'update').mockResolvedValueOnce([0]);
    const res = await uploadAssign(csv(['email_tpd;kuota', 'ani@x.com;20', 'eko@x.com;5']));
    expect(res.status).toBe(422);
    expect(res.body).toEqual({
      error: 'Penugasan survei ini baru saja diubah lewat jalur lain. Tidak ada yang disimpan — unggah ulang file.',
      errors: [],
    });
    // Rollback: penugasan baru Eko & jejak audit tidak tersimpan.
    expect(state.quotas.find((q) => q.surveyor_id === eko.id)).toBeUndefined();
    expect(state.audit).toHaveLength(0);
  });
});

describe('review S2: GET /surveyors — quotas[].filled = memakan kuota', () => {
  test('filled tidak menghitung PENDING & respons yang dikecualikan; response_count tetap seperti dulu', async () => {
    const ani = addUser('ani@x.com', { name: 'Ani' });
    addQuota(ani, 30, null);
    addQuota(ani, 5, null, OTHER_SURVEY_ID);
    const resp = (survey_id, qn, extra = {}) => state.responses.push({
      id: newId('eeeeeeee'), survey_id, surveyor_id: ani.id, questionnaire_number: qn,
      excluded: false, end_time: new Date(), ...extra,
    });
    resp(SURVEY_ID, 'PKX-1-001');
    resp(SURVEY_ID, 'PKX-1-002');
    resp(SURVEY_ID, 'PKX-1-003', { excluded: true }); // fraud → tak memakan kuota
    resp(SURVEY_ID, 'PKX-1-005', { excluded: true });
    resp(SURVEY_ID, 'PKX-1-004', { end_time: null }); // tanpa end_time → tetap memakan kuota
    resp(SURVEY_ID, 'PENDING-abc', { end_time: null });
    resp(OTHER_SURVEY_ID, 'LAIN-1-001');

    const res = await request(app).get('/surveyors').set(auth('admin'));

    expect(res.status).toBe(200);
    const quotas = Object.fromEntries(res.body[0].quotas.map((q) => [q.survey_id, q]));
    // filled = 001, 002, 004 (gerbang kuota & "terisi" ekspor);
    // response_count lama = 001, 002, 003, 005 (end_time terisi, termasuk dikecualikan).
    expect(quotas[SURVEY_ID]).toMatchObject({ quota: 30, filled: 3, response_count: 4 });
    expect(quotas[OTHER_SURVEY_ID]).toMatchObject({ quota: 5, filled: 1, response_count: 1 });

    // Sama dengan kolom "terisi" file ekspor.
    const file = await exportAssign('csv');
    expect(file.body.toString('utf-8')).toContain('ani@x.com;Ani;30;;;3');
  });
});
