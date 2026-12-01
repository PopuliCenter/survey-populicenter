/**
 * Unit Tests — utils/email.js (review B5): pencocokan email tersimpan tanpa
 * peduli huruf besar/kecil & karakter tak terlihat, dan aturan ubah email.
 */
const { Op } = require('sequelize');
const {
  INVISIBLE_CHARS,
  cleanText,
  normalizeEmail,
  whereEmailCI,
  whereEmailInCI,
  findEmailOwner,
  resolveEmailUpdate,
} = require('../../src/utils/email');

describe('karakter tak terlihat', () => {
  test('INVISIBLE_CHARS = U+200B, 200C, 200D, 2060, FEFF, 00AD (karakter asli, bukan escape)', () => {
    expect([...INVISIBLE_CHARS].map((c) => c.codePointAt(0).toString(16).toUpperCase()))
      .toEqual(['200B', '200C', '200D', '2060', 'FEFF', 'AD']);
  });

  test('cleanText membuang himpunan yang SAMA dengan pola SQL', () => {
    for (const ch of INVISIBLE_CHARS) expect(cleanText(`a${ch}b`)).toBe('ab');
    expect(normalizeEmail(` Bu${INVISIBLE_CHARS}di@X.com `)).toBe('budi@x.com');
  });
});

describe('whereEmailCI / whereEmailInCI', () => {
  test('regexp_replace(lower(email), \'[…]\', \'\', \'g\') = email ternormalisasi', () => {
    const w = whereEmailCI(' Bu\u200Bdi@X.com ');
    expect(w.attribute.fn).toBe('regexp_replace');
    expect(w.attribute.args[0].fn).toBe('lower');
    expect(w.attribute.args[0].args[0].col).toBe('email');
    expect(w.attribute.args.slice(1)).toEqual([`[${INVISIBLE_CHARS}]`, '', 'g']);
    expect(w.logic).toBe('budi@x.com');
  });

  test('IN memakai ekspresi yang sama, daftar dinormalisasi', () => {
    const w = whereEmailInCI(['A@X.com', 'b\u2060@x.com ']);
    expect(w.attribute.fn).toBe('regexp_replace');
    expect(w.logic).toEqual({ [Op.in]: ['a@x.com', 'b@x.com'] });
  });

  test('SQL Postgres yang dihasilkan: pola & nilai di-escape sebagai literal', () => {
    const { Sequelize, DataTypes } = require('sequelize');
    const s = new Sequelize('postgres://u:p@localhost:5432/db', { logging: false });
    const User = s.define('User', { email: DataTypes.STRING }, { tableName: 'users' });
    const sql = s.getQueryInterface().queryGenerator
      .selectQuery('users', { where: whereEmailCI("x'@y.com") }, User);
    expect(sql).toContain(`regexp_replace(lower("email"), '[${INVISIBLE_CHARS}]', '', 'g') = 'x''@y.com'`);
  });
});

describe('findEmailOwner / resolveEmailUpdate', () => {
  const makeUser = (found) => ({ findOne: jest.fn().mockResolvedValue(found) });

  test('findEmailOwner tanpa/dengan pengecualian id', async () => {
    const User = makeUser(null);
    await findEmailOwner(User, 'a@x.com');
    expect(User.findOne.mock.calls[0][0].where.logic).toBe('a@x.com');
    await findEmailOwner(User, 'a@x.com', 'id-1');
    expect(User.findOne.mock.calls[1][0].where[Op.and][1]).toEqual({ id: { [Op.ne]: 'id-1' } });
  });

  test('tidak dikirim / sama persis → keep tanpa query', async () => {
    const User = makeUser(null);
    expect(await resolveEmailUpdate(User, { id: '1', email: 'a@x.com' }, undefined)).toEqual({ keep: true });
    expect(await resolveEmailUpdate(User, { id: '1', email: 'a@x.com' }, null)).toEqual({ keep: true });
    expect(await resolveEmailUpdate(User, { id: '1', email: 'a@x.com' }, ' A@X.com ')).toEqual({ keep: true });
    expect(User.findOne).not.toHaveBeenCalled();
  });

  test('email lama berformat tak valid yang dikirim balik apa adanya → keep (akun tetap bisa disunting)', async () => {
    const User = makeUser(null);
    expect(await resolveEmailUpdate(User, { id: '1', email: 'ani@x.c' }, 'ani@x.c')).toEqual({ keep: true });
    expect(await resolveEmailUpdate(User, { id: '1', email: 'ani@x.c' }, ' ani@x.c ')).toEqual({ keep: true });
    // Diubah ke nilai tak valid lain tetap ditolak.
    expect(await resolveEmailUpdate(User, { id: '1', email: 'ani@x.c' }, 'ani@y.c')).toMatchObject({ status: 422 });
    expect(User.findOne).not.toHaveBeenCalled();
  });

  test('tidak valid / kosong → 422', async () => {
    const User = makeUser(null);
    expect(await resolveEmailUpdate(User, { id: '1', email: 'a@x.com' }, 'a@x.c'))
      .toEqual({ status: 422, error: 'Email tidak valid' });
    expect(await resolveEmailUpdate(User, { id: '1', email: 'a@x.com' }, '')).toMatchObject({ status: 422 });
  });

  test('email baru bebas → disimpan ternormalisasi; dipakai akun lain → 409', async () => {
    expect(await resolveEmailUpdate(makeUser(null), { id: '1', email: 'a@x.com' }, ' B\u200B@X.com'))
      .toEqual({ email: 'b@x.com' });
    expect(await resolveEmailUpdate(makeUser({ id: '2' }), { id: '1', email: 'a@x.com' }, 'b@x.com'))
      .toEqual({ status: 409, error: 'Email sudah terdaftar' });
  });

  test('hanya beda huruf dari email lama tetapi ada akun kembar lama → keep', async () => {
    expect(await resolveEmailUpdate(makeUser({ id: '2' }), { id: '1', email: 'Budi@X.com' }, 'budi@x.com'))
      .toEqual({ keep: true });
  });
});
