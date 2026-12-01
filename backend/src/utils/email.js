'use strict';

/**
 * email.js — satu aturan email untuk seluruh jalur akun TPD.
 *
 * - normalizeEmail: bersihkan karakter tak terlihat (zero-width, NBSP — sering
 *   ikut tersalin dari WhatsApp/Excel), trim, lalu huruf kecil. Email disimpan
 *   dalam bentuk ini mulai sekarang.
 * - isValidEmail: aturan YANG SAMA dengan model User (`validate: { isEmail: true }`
 *   → validator.isEmail milik Sequelize). Baris yang lolos di sini tak akan
 *   pernah gagal validasi model saat INSERT (dulu: regex longgar → 500).
 * - whereEmailCI / whereEmailInCI: pencocokan email TANPA peduli huruf besar/kecil
 *   & karakter tak terlihat. Data lama bisa berhuruf besar atau menyimpan
 *   zero-width (jalur unggah lama), dan unique index Postgres peka huruf — jadi
 *   sisi tersimpan selalu dibandingkan lewat
 *   `regexp_replace(lower(email), '[…tak terlihat…]', '', 'g')`.
 * - findEmailOwner / resolveEmailUpdate: cek duplikat untuk buat/ubah akun
 *   (semua role) dengan aturan yang sama.
 */
const { Validator, Op, fn, col, where } = require('sequelize');

// Zero-width space/non-joiner/joiner, word joiner, BOM, soft hyphen → dibuang.
// INVISIBLE_CHARS ditulis sebagai escape JS; string yang dihasilkan berisi
// karakter ASLI dan dipakai sebagai pola regex Postgres (lihat storedEmailKey).
// INVISIBLE_RE = himpunan yang SAMA (200B–200D ditulis sebagai rentang agar
// lint tidak salah membaca ZWJ di kelas karakter) — dijaga oleh tes unit.
const INVISIBLE_CHARS = '\u200B\u200C\u200D\u2060\uFEFF\u00AD';
const INVISIBLE_RE = /[\u200B-\u200D\u2060\uFEFF\u00AD]/g;
// NBSP & kawan-kawan → spasi biasa (lalu di-trim di tepi).
const NBSP_RE = /[\u00A0\u2007\u202F]/g;

/**
 * Bersihkan teks sel/inputan: buang karakter tak terlihat, NBSP → spasi, trim.
 * @param {*} value
 * @returns {string}
 */
function cleanText(value) {
  if (value === undefined || value === null) return '';
  return String(value).replace(INVISIBLE_RE, '').replace(NBSP_RE, ' ').trim();
}

/**
 * @param {*} email
 * @returns {string} email bersih, trim, huruf kecil ('' bila kosong)
 */
function normalizeEmail(email) {
  return cleanText(email).toLowerCase();
}

/**
 * Aturan validitas email = aturan model User (validator.isEmail bawaan Sequelize).
 * @param {*} email
 * @returns {boolean}
 */
function isValidEmail(email) {
  if (typeof email !== 'string' || email === '') return false;
  if (email.length > 255) return false; // kolom VARCHAR(255)
  return Validator.isEmail(email);
}

/** Email contoh dari template (john@example.com dll.) — jangan sampai jadi akun. */
function isExampleEmail(email) {
  return /@example\.(com|org)$/i.test(String(email || '').trim());
}

/**
 * Email TERSIMPAN versi pembanding: huruf kecil tanpa karakter tak terlihat.
 * Pola dikirim sebagai literal string yang di-escape Sequelize (bukan SQL mentah).
 */
function storedEmailKey() {
  return fn('regexp_replace', fn('lower', col('email')), `[${INVISIBLE_CHARS}]`, '', 'g');
}

/**
 * Kondisi WHERE: email tersimpan (bersih, huruf kecil) = email-ternormalisasi.
 * @param {string} email
 */
function whereEmailCI(email) {
  return where(storedEmailKey(), normalizeEmail(email));
}

/**
 * Kondisi WHERE: email tersimpan (bersih, huruf kecil) IN (...email-ternormalisasi).
 * @param {string[]} emails
 */
function whereEmailInCI(emails) {
  return where(storedEmailKey(), { [Op.in]: emails.map(normalizeEmail) });
}

/**
 * Akun (role apa pun) yang sudah memakai email ini — tanpa peduli huruf
 * besar/kecil & karakter tak terlihat. Untuk cek duplikat saat buat/ubah akun.
 * @param {object} User - model User
 * @param {string} email - email ternormalisasi
 * @param {string} [excludeId] - id akun yang sedang diubah (dikecualikan)
 */
function findEmailOwner(User, email, excludeId) {
  const cond = whereEmailCI(email);
  return User.findOne({
    where: excludeId === undefined ? cond : { [Op.and]: [cond, { id: { [Op.ne]: excludeId } }] },
  });
}

/**
 * Putuskan perubahan email pada PUT akun (aturan sama dengan PUT /surveyors/:id):
 * - tidak dikirim (undefined/null) atau sama persis → { keep: true }
 * - tidak valid → { status: 422, error }
 * - dipakai akun lain → { status: 409, error }
 * - selain itu → { email } ternormalisasi untuk disimpan. Bila hanya beda huruf
 *   dari email lama tetapi ada akun kembar lama → { keep: true } (biarkan).
 * @param {object} User - model User
 * @param {{ id: string, email: string }} account - akun yang diubah
 * @param {*} rawEmail - email dari body permintaan
 * @returns {Promise<{ keep: true } | { email: string } | { status: number, error: string }>}
 */
async function resolveEmailUpdate(User, account, rawEmail) {
  if (rawEmail === undefined || rawEmail === null) return { keep: true };
  const email = normalizeEmail(rawEmail);
  // Email lama berformat tak valid yang dikirim balik apa adanya (form selalu
  // mengirim email) dibiarkan — akun lama tetap bisa disunting.
  if (String(rawEmail).trim() === account.email && !isValidEmail(email)) return { keep: true };
  if (!isValidEmail(email)) return { status: 422, error: 'Email tidak valid' };
  if (email === account.email) return { keep: true };
  const existing = await findEmailOwner(User, email, account.id);
  if (!existing) return { email };
  if (email !== normalizeEmail(account.email)) return { status: 409, error: 'Email sudah terdaftar' };
  return { keep: true };
}

module.exports = {
  INVISIBLE_CHARS,
  cleanText,
  normalizeEmail,
  isValidEmail,
  isExampleEmail,
  whereEmailCI,
  whereEmailInCI,
  findEmailOwner,
  resolveEmailUpdate,
};
