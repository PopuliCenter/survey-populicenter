const { cleanText, normalizeEmail, isValidEmail, isExampleEmail } = require('./email');

/**
 * Validates password meets security requirements
 * @param {string} password - Password to validate
 * @returns {boolean} - True if valid, false otherwise
 */
function validatePassword(password) {
  if (!password || password.length < 8) return false;
  if (!/[A-Z]/.test(password)) return false;
  if (!/[a-z]/.test(password)) return false;
  if (!/[0-9]/.test(password)) return false;
  return true;
}

/**
 * Validates quota value is a positive integer greater than 0
 * @param {*} value - Value to validate
 * @returns {boolean} - True if valid positive integer > 0, false otherwise
 */
function validateQuota(value) {
  return Number.isInteger(value) && value > 0;
}

/**
 * Validates email format — aturan yang SAMA dengan model User (validator.isEmail
 * bawaan Sequelize), setelah dibersihkan & dinormalisasi. Dulu memakai regex
 * longgar sehingga `a@x.c` / `john..doe@x.com` lolos lalu INSERT gagal (500).
 * @param {string} email - Email to validate
 * @returns {boolean} - True if valid email format, false otherwise
 */
function validateEmail(email) {
  if (!email || typeof email !== 'string') return false;
  return isValidEmail(normalizeEmail(email));
}

const PASSWORD_RULE_MSG = 'Password harus minimal 8 karakter, mengandung huruf besar, huruf kecil, dan angka';
const EXAMPLE_ROW_MSG = 'Hapus baris contoh dari template sebelum mengunggah.';
const MAX_QUOTA = 100000;
// Satu TPD paling banyak memegang 100.000 nomor kuesioner per survei.
const MAX_NUMBER_RANGE = 100000;
// Nomor kuesioner angka paling banyak 15 digit bermakna (tanpa nol depan) —
// batas bilangan bulat yang TEPAT di JS & Excel; cukup untuk nomor berkode
// wilayah seperti "3171010001".
const MAX_NUMBER_DIGITS = 15;

/**
 * Kuota dari file/teks: HANYA angka bulat polos (/^\d+$/), 1..100000.
 * `1e2`, `0x1A`, `50.0`, `1.000` (pemisah ribuan) ditolak dengan pesan jelas —
 * dulu divalidasi dengan Number() tetapi disimpan dengan parseInt() (1e2 → 1).
 * @param {*} raw
 * @returns {{ value: number|null, error: string|null }}
 */
function parseQuotaStrict(raw) {
  const s = cleanText(raw);
  if (s === '') return { value: null, error: 'Kuota wajib diisi' };
  if (/^\d{1,3}([.,]\d{3})+$/.test(s)) {
    return {
      value: null,
      error: `Kuota "${s}" memakai pemisah ribuan — tulis angkanya saja tanpa titik/koma, mis. ${s.replace(/[.,]/g, '')}`,
    };
  }
  if (!/^\d+$/.test(s)) {
    return { value: null, error: `Kuota harus bilangan bulat 1–${MAX_QUOTA} (terbaca: "${s.slice(0, 30)}")` };
  }
  if (s.replace(/^0+/, '').length > String(MAX_QUOTA).length) {
    return { value: null, error: `Kuota maksimal ${MAX_QUOTA}` };
  }
  const n = Number(s);
  if (n < 1) return { value: null, error: 'Kuota minimal 1' };
  if (n > MAX_QUOTA) return { value: null, error: `Kuota maksimal ${MAX_QUOTA}` };
  return { value: n, error: null };
}

/**
 * Rentang nomor kuesioner opsional dari file (nomor_awal + nomor_akhir).
 * Keduanya kosong → tidak ada rentang (nomor yang sudah ada dibiarkan).
 * Menerima 0 dan paling banyak 15 digit bermakna — sama dengan yang bisa
 * ditulis ekspor penugasan, agar file ekspor selalu bisa diunggah ulang.
 * @returns {{ range: { start: number, end: number }|null, error: string|null }}
 */
function parseNumberRange(awalRaw, akhirRaw) {
  const awal = cleanText(awalRaw);
  const akhir = cleanText(akhirRaw);
  if (awal === '' && akhir === '') return { range: null, error: null };
  if (awal === '' || akhir === '') {
    return { range: null, error: 'Isi nomor_awal dan nomor_akhir sekaligus, atau kosongkan keduanya.' };
  }
  for (const [label, s] of [['nomor_awal', awal], ['nomor_akhir', akhir]]) {
    if (!/^\d+$/.test(s)) {
      return { range: null, error: `${label} harus angka bulat, mis. 1 atau 001 (terbaca: "${s.slice(0, 30)}")` };
    }
    if (s.replace(/^0+/, '').length > MAX_NUMBER_DIGITS) {
      return {
        range: null,
        error: `${label} terlalu besar — maksimal ${MAX_NUMBER_DIGITS} digit (terbaca: "${s.slice(0, 30)}")`,
      };
    }
  }
  const start = Number(awal);
  const end = Number(akhir);
  if (start > end) {
    return { range: null, error: `nomor_awal (${awal}) lebih besar dari nomor_akhir (${akhir})` };
  }
  const count = end - start + 1;
  if (count > MAX_NUMBER_RANGE) {
    return { range: null, error: `Rentang nomor terlalu panjang: ${count} nomor (maksimal ${MAX_NUMBER_RANGE} per TPD)` };
  }
  return { range: { start, end }, error: null };
}

/**
 * Validates a single TPD-account row for bulk upload.
 * Checks: nama wajib (≤255), email valid (aturan model), bukan email contoh,
 * password memenuhi aturan keamanan.
 * @param {{ nama: string, email: string, password: string }} row
 * @returns {{ valid: boolean, errors: string[], nama: string, email: string, example: boolean }}
 *   `email` sudah dinormalisasi (trim + huruf kecil).
 */
function validateBulkSurveyorRow(row) {
  const errors = [];
  const nama = cleanText(row.nama);
  const email = normalizeEmail(row.email);
  const password = row.password === undefined || row.password === null ? '' : String(row.password);

  // Baris contoh template (john@example.com …): cukup satu pesan yang jelas.
  if (email && isExampleEmail(email)) {
    return { valid: false, errors: [EXAMPLE_ROW_MSG], nama, email, example: true };
  }

  if (!nama) errors.push('Nama wajib diisi');
  else if (nama.length > 255) errors.push('Nama terlalu panjang (maksimal 255 karakter)');

  if (!email) errors.push('Email wajib diisi');
  else if (!isValidEmail(email)) errors.push(`Email tidak valid: "${email.slice(0, 60)}"`);

  if (!password) errors.push('Password wajib diisi');
  else if (!validatePassword(password)) errors.push(PASSWORD_RULE_MSG);

  return { valid: errors.length === 0, errors, nama, email, example: false };
}

/**
 * Validates a single assignment row for bulk assign.
 * Checks: email TPD terisi, kuota bulat ketat 1..100000, nomor_awal/nomor_akhir
 * opsional (keduanya atau tidak sama sekali).
 *
 * Email contoh template (@example.com) atau berformat tak valid TIDAK masuk
 * `errors`, melainkan `emailError`: rute hanya menolaknya bila email itu tidak
 * cocok dengan akun TPD mana pun (akun uji/lama "tpd1@example.com" tetap bisa
 * ditugaskan & file ekspornya bisa diunggah ulang).
 * @param {{ email?: string, email_surveyor?: string, kuota: *, nomor_awal?: string, nomor_akhir?: string }} row
 * @returns {{ valid: boolean, errors: string[], emailError: string|null, email: string, rawEmail: string,
 *   kuota: number|null, range: { start: number, end: number }|null, example: boolean }}
 */
function validateBulkAssignRow(row) {
  const errors = [];
  const rawEmail = cleanText(row.email !== undefined ? row.email : row.email_surveyor);
  const email = rawEmail.toLowerCase();

  let emailError = null;
  const example = Boolean(email) && isExampleEmail(email);
  if (!email) errors.push('Email TPD wajib diisi');
  else if (example) emailError = EXAMPLE_ROW_MSG;
  else if (!isValidEmail(email)) emailError = `Email tidak valid: "${email.slice(0, 60)}"`;

  const quota = parseQuotaStrict(row.kuota);
  if (quota.error) errors.push(quota.error);

  const nums = parseNumberRange(row.nomor_awal, row.nomor_akhir);
  if (nums.error) errors.push(nums.error);

  return {
    valid: errors.length === 0 && !emailError,
    errors,
    emailError,
    email,
    rawEmail,
    kuota: quota.value,
    range: nums.range,
    example,
  };
}

/**
 * Validasi format tanggal YYYY-MM-DD dan pastikan tanggal valid.
 * @param {string} dateStr
 * @returns {boolean}
 */
function validateDateFormat(dateStr) {
  if (!dateStr || typeof dateStr !== 'string') return false;
  const regex = /^\d{4}-\d{2}-\d{2}$/;
  if (!regex.test(dateStr)) return false;

  const [year, month, day] = dateStr.split('-').map(Number);
  const date = new Date(year, month - 1, day);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/**
 * Validasi format waktu HH:mm (24 jam).
 * @param {string} timeStr
 * @returns {boolean}
 */
function validateTimeFormat(timeStr) {
  if (!timeStr || typeof timeStr !== 'string') return false;
  const regex = /^\d{2}:\d{2}$/;
  if (!regex.test(timeStr)) return false;

  const [hours, minutes] = timeStr.split(':').map(Number);
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59;
}

/**
 * Validasi jawaban date terhadap konfigurasi min/max.
 * @param {string} dateStr - Jawaban tanggal
 * @param {object} config - { min_date, max_date }
 * @returns {{ valid: boolean, error?: string }}
 */
function validateDateAnswer(dateStr, config) {
  if (!validateDateFormat(dateStr)) {
    return { valid: false, error: 'Format tanggal harus YYYY-MM-DD' };
  }

  if (config) {
    const minDate = config.min_date;
    const maxDate = config.max_date;

    if (minDate && dateStr < minDate) {
      return { valid: false, error: `Tanggal harus antara ${minDate} dan ${maxDate || '...'}` };
    }
    if (maxDate && dateStr > maxDate) {
      return { valid: false, error: `Tanggal harus antara ${minDate || '...'} dan ${maxDate}` };
    }
  }

  return { valid: true };
}

/**
 * Validasi jawaban matrix terhadap konfigurasi rows/columns.
 * @param {object} answer - Objek jawaban { "row1": "col1", ... }
 * @param {object} config - { rows: [...], columns: [...] }
 * @param {boolean} isRequired - Apakah pertanyaan wajib
 * @returns {{ valid: boolean, error?: string }}
 */
function validateMatrixAnswer(answer, config, isRequired) {
  if (!answer || typeof answer !== 'object' || Array.isArray(answer)) {
    if (isRequired) {
      return { valid: false, error: 'Semua baris matrix wajib dijawab' };
    }
    return { valid: true };
  }

  const rows = config.rows || [];
  const columns = config.columns || [];

  // Validate each key is in rows and each value is in columns
  const answerKeys = Object.keys(answer);
  for (const key of answerKeys) {
    if (!rows.includes(key)) {
      return { valid: false, error: 'Jawaban matrix tidak valid' };
    }
    if (!columns.includes(answer[key])) {
      return { valid: false, error: 'Jawaban matrix tidak valid' };
    }
  }

  // If required, all rows must have an answer
  if (isRequired) {
    for (const row of rows) {
      if (!(row in answer)) {
        return { valid: false, error: 'Semua baris matrix wajib dijawab' };
      }
    }
  }

  return { valid: true };
}

module.exports = {
  validatePassword,
  validateQuota,
  validateEmail,
  validateBulkSurveyorRow,
  validateBulkAssignRow,
  parseQuotaStrict,
  parseNumberRange,
  MAX_QUOTA,
  MAX_NUMBER_RANGE,
  MAX_NUMBER_DIGITS,
  PASSWORD_RULE_MSG,
  EXAMPLE_ROW_MSG,
  validateDateFormat,
  validateTimeFormat,
  validateDateAnswer,
  validateMatrixAnswer,
};
