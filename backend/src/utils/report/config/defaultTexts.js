/**
 * report/config/defaultTexts.js — teks baku metodologi, rumus margin of error,
 * nilai turunan (label mode, cakupan, sampling, kontrol kualitas) dan katalog
 * pesan konfigurasi (methodology §2.3, §3.5, §5).
 *
 * Teks baku di sini metodologi umum (tanpa temuan klien) — aman di repo publik.
 * Tidak ada istilah pembobotan statistik (keputusan pengguna: tanpa pembobotan).
 * Murni: tanpa DB.
 */
'use strict';

const { joinId, titleCaseProvince, roundHalfUp, fmtDec } = require('../format');

const DEFAULT_TEXTS = Object.freeze({
  design_notes_online: Object.freeze([
    'Survei menggunakan pendekatan **non-probability sampling**.',
    'Hasil survei tidak dimaksudkan untuk digeneralisasikan secara statistik ke seluruh populasi, melainkan bersifat eksploratif dan deskriptif.',
    '**Pengumpulan data dilakukan** secara daring (*online survey*) melalui mekanisme *blast* undangan survei via platform **WhatsApp**.',
    'Responden mengisi jawaban secara mandiri pada pertanyaan chatbot WhatsApp Populi Center.',
  ]),
  population: Object.freeze({
    nasional: 'Warga negara Indonesia yang telah memiliki hak pilih, yaitu berusia 17 tahun ke atas atau sudah menikah, di seluruh provinsi di Indonesia.',
    daerah: 'Warga negara Indonesia yang telah memiliki hak pilih, yaitu berusia 17 tahun ke atas atau sudah menikah, dan berdomisili di wilayah survei.',
    lainnya: 'Warga negara Indonesia berusia 17 tahun ke atas atau sudah menikah.',
  }),
  sampling_base: 'Multistage random sampling (penarikan sampel acak bertingkat): wilayah sampel, rumah tangga, hingga responden dipilih secara acak secara berjenjang.',
  sampling_rt: (k) => `Di setiap desa/kelurahan sampel, ${k} RT dipilih secara acak melalui undian digital.`,
  sampling_parity: 'Jenis kelamin responden diselang-seling (laki-laki/perempuan) berdasarkan nomor kuesioner ganjil/genap.',
  interview_method: 'Wawancara tatap muka oleh pewawancara terlatih menggunakan kuesioner terstruktur pada aplikasi survei Populi Center.',
  qc_base: 'Quality control dilakukan melalui spot check (kunjungan atau kontak ulang) terhadap sebagian responden yang dipilih secara acak',
  qc_checks: Object.freeze({ audio: 'rekaman audio', photo: 'foto', gps: 'titik koordinat GPS', signature: 'tanda tangan responden' }),
  methodology_title: 'METODE SURVEI',
  confidential: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI',
  period_heading: 'PERIODE SURVEI',
  profile_title: 'PROFIL RESPONDEN',
  implicit_group_title: 'Hasil Survei',
  rest_group_title: 'Hasil Lainnya',
  fallback_title: 'LAPORAN SURVEI',
});

/** Default jumlah RT per desa bila pengaturan alat lapangan tidak menyebut (routes/rtSelection.js). */
const DEFAULT_RT_COUNT = 2;

const QC_ORDER = Object.freeze(['audio', 'photo', 'gps', 'signature']);

// ── Margin of error ──────────────────────────────────────────────────────────

const Z_BY_CONFIDENCE = Object.freeze({ 90: 1.645, 95: 1.96, 99: 2.576 });
const Z_TEXT = Object.freeze({ 90: '1,645', 95: '1,96', 99: '2,576' });

/**
 * MoE (persen) = z × √(0,25/n) × 100, dibulatkan 4 desimal; asumsi simple random
 * sampling. n bukan bilangan bulat ≥ 1 atau tingkat kepercayaan tak dikenal → null.
 *   computeMoe(1230) → 2.7943 ; computeMoe(1230, 99) → 3.6725
 */
function computeMoe(n, confidence = 95) {
  const z = Z_BY_CONFIDENCE[confidence];
  if (!Number.isInteger(n) || n < 1 || !z) return null;
  return roundHalfUp(z * Math.sqrt(0.25 / n) * 100, 4);
}

// ── Nilai turunan ────────────────────────────────────────────────────────────

/** online → SURVEI ONLINE; tatap muka + nasional → SURVEI NASIONAL; selain itu SURVEI TATAP MUKA. */
function autoModeLabel(mode, surveyType) {
  if (mode === 'online') return 'SURVEI ONLINE';
  if (surveyType === 'nasional') return 'SURVEI NASIONAL';
  return 'SURVEI TATAP MUKA';
}

/** Kunci teks populasi per tipe survei. */
function populationKey(surveyType) {
  return surveyType === 'nasional' || surveyType === 'daerah' ? surveyType : 'lainnya';
}

function populationDefault(surveyType) {
  return DEFAULT_TEXTS.population[populationKey(surveyType)];
}

/** Teks sampling baku + kalimat undian RT + kalimat paritas jenis kelamin (sesuai desain). */
function samplingDefault(design) {
  const d = design || {};
  let t = DEFAULT_TEXTS.sampling_base;
  if (d.rt_selection) t += ` ${DEFAULT_TEXTS.sampling_rt(d.rt_selection_count || DEFAULT_RT_COUNT)}`;
  if (d.gender_parity) t += ` ${DEFAULT_TEXTS.sampling_parity}`;
  return t;
}

/** Keterangan sumber sampling: "(undian RT 2 per desa, selang-seling jenis kelamin)". */
function samplingSourceDetail(design) {
  const d = design || {};
  const parts = [];
  if (d.rt_selection) parts.push(`undian RT ${d.rt_selection_count || DEFAULT_RT_COUNT} per desa`);
  if (d.gender_parity) parts.push('selang-seling jenis kelamin');
  return parts.length ? ` (${parts.join(', ')})` : '';
}

/** Kontrol kualitas baku + pemeriksaan verifikasi yang aktif di alat lapangan. */
function qualityControlDefault(design) {
  const ver = (design && Array.isArray(design.verifications)) ? design.verifications : [];
  const checks = QC_ORDER.filter((k) => ver.includes(k)).map((k) => DEFAULT_TEXTS.qc_checks[k]);
  return `${DEFAULT_TEXTS.qc_base}${checks.length ? `, serta pemeriksaan ${joinId(checks)} pada setiap wawancara` : ''}.`;
}

/**
 * Teks cakupan wilayah (methodology §3.5).
 * @param {string[]} provinces  nama provinsi ternormalisasi (mis. 'JAWA BARAT')
 * @param {number|null} count   jumlah provinsi hasil resolusi (bisa manual)
 */
function coverageText(provinces, count) {
  if (!Number.isInteger(count) || count <= 0) return null;
  const names = [...new Set((provinces || []).filter(Boolean))].sort();
  if (count === 1 && names.length === 1) return `Provinsi ${titleCaseProvince(names[0])}`;
  if (count >= 2 && count <= 4 && names.length === count) return joinId(names.map(titleCaseProvince));
  if (count >= 38) return `Nasional — ${count} provinsi di Indonesia`;
  return `${count} provinsi di Indonesia`;
}

// ── Katalog pesan konfigurasi (methodology §5; PLAN §3.1) ────────────────────

const CONFIG_MESSAGES = Object.freeze({
  // Galat normaliser (422 saat simpan)
  CONFIG_NOT_OBJECT: 'Format konfigurasi tidak valid.',
  BASE_REV_REQUIRED: 'Nomor revisi (base_rev) wajib dikirim. Muat ulang halaman lalu coba lagi.',
  UNSAFE_KEY: 'Kunci tidak valid.',
  ENTRY_MAP_INVALID: 'Format isian tidak valid.',
  MODE_INVALID: 'Mode survei harus "online" atau "tatap_muka".',
  GROUP_TITLE_REQUIRED: 'Nama bagian wajib diisi.',
  GROUP_TITLE_TOO_LONG: 'Nama bagian maksimal 80 karakter (sekarang {len}).',
  GROUP_SUBTITLE_TOO_LONG: 'Subjudul bagian maksimal 120 karakter (sekarang {len}).',
  TOO_MANY_GROUPS: 'Maksimal 30 bagian.',
  DEMO_TOO_MANY: 'Maksimal 30 pertanyaan demografi.',
  QUESTION_TITLE_TOO_LONG: 'Judul slide maksimal 120 karakter (sekarang {len}).',
  QUESTION_TEXT_TOO_LONG: 'Teks pertanyaan di slide maksimal 500 karakter (sekarang {len}).',
  CHART_NOT_ALLOWED: 'Grafik "{chart}" tidak tersedia untuk pertanyaan {type}.',
  SORT_NOT_ALLOWED: 'Urutan "{sort}" tidak tersedia untuk pertanyaan {type}.',
  NARRATIVE_TOO_LONG: 'Narasi maksimal 2.000 karakter (sekarang {len}).',
  CONFIDENTIAL_TOO_LONG: 'Teks label rahasia maksimal 60 karakter (sekarang {len}).',
  CONFIG_TOO_LARGE: 'Konfigurasi laporan terlalu besar (maks. 512 KB).',
  // Peringatan normaliser (tidak memblokir simpan)
  UNKNOWN_FIELD: 'Isian "{key}" tidak dikenal dan diabaikan.',
  QUESTION_MISSING: 'Pertanyaan yang dirujuk ({key}) sudah tidak ada; pengaturannya dibuang.',
  DEMO_NOT_AGGREGATABLE: 'Pertanyaan {key} tidak bisa dipakai sebagai demografi; dibuang.',
  DUP_IN_GROUPS: 'Pertanyaan {key} ada di lebih dari satu bagian; dipakai yang pertama.',
  DEMO_IN_GROUP: 'Pertanyaan demografi {key} dikeluarkan dari bagian "{title}".',
  NARRATIVE_META_INVALID: 'Penanda narasi {key} tidak valid; deteksi perubahan data dimatikan untuk narasi ini.',
  V1_NOTES_TRUNCATED: 'Teks metodologi lama lebih dari {max} baris; sisanya tidak dipindahkan.',
  V1_NOTE_SHORTENED: 'Satu baris metodologi lama dipotong menjadi 400 karakter.',
  I_SIMILAR_SECTIONS: "Ada bagian bernama mirip: '{a}' dan '{b}'. Gabungkan bila maksudnya sama.",
  I_V1_METHODOLOGY_MOVED: "Teks metodologi lama dipindahkan ke 'Catatan tambahan'. Periksa isian terstruktur di atas.",
  // Peringatan & info resolver (methodology §5.2)
  W_MODE_DEFAULT: 'Mode survei belum dipilih; sementara memakai Survei tatap muka.',
  W_NO_RESPONSES: 'Belum ada respons valid.',
  W_SAMPLE_DIFF: 'Berbeda dari data saat ini ({n} respons valid).',
  I_TARGET: 'Capaian {n} dari target {t} ({pct}%).',
  W_SAMPLE_SMALL: 'Sampel sangat kecil (n < 30); margin of error kurang bermakna.',
  W_MOE_FAR: 'Berbeda dari hitungan rumus ({auto}). Pastikan nilai manual ini memang disengaja.',
  W_PERIOD_MISSING: 'Periode belum diketahui — isi manual agar tampil di sampul dan footer.',
  W_DATA_BEFORE_SCHEDULE: 'Respons pertama tercatat {d1}, sebelum jadwal mulai {d2}. Mungkin data uji coba — kecualikan respons tersebut atau isi periode manual.',
  W_DATA_AFTER_SCHEDULE: 'Respons terakhir tercatat {d1}, setelah jadwal selesai {d2}. Periksa respons tersebut atau isi periode manual.',
  W_PERIOD_DATA_OUTSIDE: 'Sebagian respons ({first}–{last}) berada di luar periode yang diisi.',
  W_PERIOD_LONG: 'Periode lapangan lebih dari 45 hari — benar?',
  W_PERIOD_FUTURE: 'Tanggal selesai ada di masa depan.',
  W_PROVINCE_DIFF: 'Data mencatat {k} provinsi.',
  W_PERIOD_TEXT_YEAR: 'Teks periode tidak memuat tahun {y}.',
  W_TITLE_LONG: 'Baris judul panjang ({len} karakter) — huruf akan dikecilkan.',
  W_NARRATIVE_STALE: 'Data berubah sejak narasi ini ditulis. Periksa angka di narasi.',
  W_NARRATIVE_LONG: 'Narasi panjang; bisa meluap di slide.',
  W_GROUP_EMPTY: 'Bagian "{title}" kosong — tidak akan tampil.',
  I_UNGROUPED: '{k} pertanyaan belum masuk bagian — tampil di akhir sebagai "Hasil Lainnya".',
  W_ALL_HIDDEN: 'Semua slide hasil disembunyikan.',
  W_PROFILE_EMPTY: 'Slide Profil Responden aktif tetapi belum ada pertanyaan demografi.',
  I_WEIGHTING_NOTE: 'Persentase di laporan ini tidak dibobot. Pastikan catatan tidak menyiratkan sebaliknya.',
  I_OTHER_MODE_FIELDS: '{k} isian dari mode lain disimpan tetapi tidak dipakai.',
});

/** Persen capaian target, satu desimal gaya Indonesia. */
function fmtTargetPct(n, t) {
  return fmtDec((n / t) * 100, 1);
}

module.exports = {
  DEFAULT_TEXTS,
  DEFAULT_RT_COUNT,
  Z_BY_CONFIDENCE,
  Z_TEXT,
  computeMoe,
  autoModeLabel,
  populationKey,
  populationDefault,
  samplingDefault,
  samplingSourceDetail,
  qualityControlDefault,
  coverageText,
  CONFIG_MESSAGES,
  fmtTargetPct,
};
