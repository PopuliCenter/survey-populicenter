/**
 * bulkUpload.js — template & penanganan galat unggah massal TPD
 * (POST /surveyors/bulk-upload dan POST /surveyors/bulk-assign/:surveyId).
 */
import { downloadCsv, downloadXlsx } from './spreadsheet';

// Membuat ratusan akun (bcrypt per baris) bisa >30 dtk — batas bawaan axios.
// Tanpa ini modal melaporkan gagal padahal server tetap menyimpan. Harus DI
// BAWAH proxy_read_timeout nginx (120 dtk): bila lebih lama, nginx yang lebih
// dulu memutus dengan 504 berisi HTML dan pesan batas waktu kita tak pernah tampil.
export const BULK_TIMEOUT_MS = 115000;

// Server mungkin tetap menyelesaikan proses walau jawabannya tak sampai.
const MAYBE_SAVED = 'Data mungkin tetap tersimpan — muat ulang halaman dan periksa daftar TPD sebelum mengunggah ulang.';

// Excel berlokal Indonesia memakai titik koma; BOM agar huruf non-ASCII benar.
export const TEMPLATE_CSV_OPTIONS = { delimiter: ';', bom: true, eol: '\r\n' };

const GUIDE_HEAD = ['Kolom', 'Wajib?', 'Keterangan'];
const GUIDE_WIDTHS = [16, 12, 90];

export const TEMPLATES = {
  tpd: {
    baseName: 'template_akun_tpd',
    sheetName: 'TPD',
    headers: ['nama', 'email', 'password'],
    guide: [
      GUIDE_HEAD,
      ['nama', 'Wajib', 'Nama lengkap TPD.'],
      ['email', 'Wajib', 'Email untuk login. Satu email untuk satu akun; tidak boleh sama dengan akun yang sudah ada.'],
      ['password', 'Wajib', 'Minimal 8 karakter, berisi huruf besar, huruf kecil, dan angka.'],
      [],
      ['Cara mengisi'],
      ['• Isi data mulai baris 2 di sheet pertama ("TPD"). Satu baris = satu akun.'],
      ['• Urutan kolom bebas; kolom lain diabaikan.'],
      ['• Maksimal 500 baris per file.'],
      ['• Alamat @example.com ditolak — jangan memakai alamat contoh.'],
      ['• Semua baris diperiksa dulu. Bila ada satu baris salah, tidak ada akun yang dibuat.'],
      ['• Simpan sebagai .xlsx atau CSV (pemisah koma atau titik koma), maksimal 5 MB.'],
    ],
  },
  assign: {
    baseName: 'template_penugasan_tpd',
    sheetName: 'Penugasan',
    headers: ['email_tpd', 'kuota', 'nomor_awal', 'nomor_akhir'],
    guide: [
      GUIDE_HEAD,
      ['email_tpd', 'Wajib', 'Email akun TPD yang sudah terdaftar dan aktif.'],
      ['kuota', 'Wajib', 'Jumlah maksimum kuesioner yang boleh dikirim TPD di survei ini (bilangan bulat ≥ 1).'],
      ['nomor_awal', 'Opsional', 'Nomor kuesioner pertama untuk TPD ini (angka 0 ke atas, mis. 1). Isi bersama nomor_akhir.'],
      ['nomor_akhir', 'Opsional', 'Nomor kuesioner terakhir (angka, mis. 30). Kosongkan keduanya bila nomor yang sudah ada tidak ingin diubah.'],
      [],
      ['Cara mengisi'],
      ['• Isi mulai baris 2 di sheet pertama ("Penugasan"). Satu baris = satu TPD.'],
      ['• Urutan kolom bebas; kolom lain (mis. nama dan terisi dari file "Unduh penugasan") diabaikan.'],
      ['• TPD yang sudah tertugas diperbarui kuotanya; yang belum akan ditugaskan.'],
      ['• Di file "Unduh penugasan", nomor_awal & nomor_akhir kosong bila nomor TPD itu bukan satu rentang angka berurutan — biarkan kosong agar nomornya tidak berubah.'],
      ['• Nomor tidak boleh bentrok dengan TPD lain di survei ini. Nol di depan mengikuti nomor yang sudah ada (bawaan 3 digit, mis. 001).'],
      ['• Maksimal 500 baris per file. Bila ada satu baris salah, tidak ada yang disimpan.'],
      ['• Simpan sebagai .xlsx atau CSV (pemisah koma atau titik koma), maksimal 5 MB.'],
    ],
  },
};

/** Unduh template (hanya baris judul, tanpa baris contoh). */
export async function downloadTemplate(kind, format) {
  const t = TEMPLATES[kind];
  if (format === 'csv') {
    downloadCsv(`${t.baseName}.csv`, t.headers, [], TEMPLATE_CSV_OPTIONS);
    return;
  }
  const boldRows = [1, t.guide.findIndex((r) => r[0] === 'Cara mengisi') + 1];
  await downloadXlsx(`${t.baseName}.xlsx`, t.sheetName, t.headers, [], {
    extraSheets: [{ name: 'Petunjuk', rows: t.guide, widths: GUIDE_WIDTHS, boldRows }],
  });
}

/** Berkas .xls lama — ditolak lebih awal dengan pesan yang sama dengan server. */
export const LEGACY_XLS_MESSAGE = 'Format .xls lama tidak didukung — simpan sebagai .xlsx atau CSV.';
export function isLegacyXls(file) {
  return /\.xls$/i.test(file?.name || '');
}

// Batas ukuran file = batas multer di server (nginx menerima s.d. 10 MB).
export const MAX_UPLOAD_BYTES = 5 * 1024 * 1024;
export const FILE_TOO_LARGE_MESSAGE = 'File terlalu besar — maksimal 5 MB.';
export function isTooLarge(file) {
  return Number(file?.size) > MAX_UPLOAD_BYTES;
}

/** Galat file yang bisa diketahui sebelum mengunggah (format .xls, ukuran). */
export function precheckFile(file) {
  if (!file) return null;
  if (isLegacyXls(file)) return LEGACY_XLS_MESSAGE;
  if (isTooLarge(file)) return FILE_TOO_LARGE_MESSAGE;
  return null;
}

/**
 * Ubah galat unggah menjadi bentuk tampilan.
 * - Galat per baris → { rows: [{row, message}], summary }.
 * - Galat file/judul kolom (errors kosong, atau baris 0 dari server lama) →
 *   satu pesan umum, tanpa "Baris 0".
 * - Galat gerbang (nginx: 413/502/503/504, badan HTML) dan batas waktu → pesan
 *   bahasa Indonesia, tak pernah teks axios "Request failed with status code …".
 * @returns {{ general: string|null, summary: string|null, rows: {row:number,message:string}[] }}
 */
export function describeUploadError(err, fallback = 'Terjadi kesalahan saat upload.') {
  const general = (text) => ({ general: text, summary: null, rows: [] });
  const status = Number(err?.response?.status) || 0;
  const data = err?.response?.data;
  const httpNote = status ? ` Server membalas HTTP ${status}.` : '';
  if (!err?.response) {
    if (err?.code === 'ECONNABORTED' || err?.code === 'ETIMEDOUT' || /timeout/i.test(err?.message || '')) {
      return general(`Server belum selesai memproses dalam batas waktu (±2 menit). ${MAYBE_SAVED}`);
    }
    return general(`Koneksi ke server terputus. ${MAYBE_SAVED}`);
  }
  if (status === 413) return general(FILE_TOO_LARGE_MESSAGE);
  if (status === 502 || status === 503 || status === 504) {
    return general(`Server tidak menjawab tepat waktu (HTTP ${status}). ${MAYBE_SAVED}`);
  }
  // Badan bukan JSON (halaman galat HTML dari proxy) → jangan tampilkan mentah.
  if (data != null && typeof data !== 'object') {
    return general(`${fallback}${httpNote}`);
  }
  const list = Array.isArray(data?.errors) ? data.errors.filter(Boolean) : [];
  const rows = list.filter((e) => Number(e.row) > 0);
  const fileLevel = list.filter((e) => !(Number(e.row) > 0)).map((e) => e.message).filter(Boolean);
  if (rows.length > 0) {
    return { general: fileLevel.join(' ') || null, summary: data?.error || null, rows };
  }
  return general(fileLevel.join(' ') || data?.error || data?.message || `${fallback}${httpNote}`);
}
