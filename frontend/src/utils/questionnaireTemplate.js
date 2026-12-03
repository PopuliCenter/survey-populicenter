/**
 * questionnaireTemplate — template kuesioner (Excel/CSV) & pembacanya.
 *
 * Satu sumber untuk kolom, panduan, codebook, contoh, dan parser, supaya isi
 * panduan tak pernah berbeda dari yang benar-benar diterima aplikasi (contoh
 * di template diuji lewat parser yang sama).
 *
 * Aturan lompat dikirim ke server dalam bentuk PORTABEL: pertanyaan dirujuk
 * dengan urutannya di berkas (question_no/target_no, mulai 1); server yang
 * menggantinya dengan ID asli. Server tetap validator terakhir.
 */
import { getExcelJS, saveBlob, downloadCsv } from './spreadsheet';

const OTHER_VALUE = '__other__';
const YES = ['ya', 'yes', 'true', '1', 'wajib', 'y'];
const NO = ['', 'tidak', 'no', 'false', '0', 'n', 't'];

/** Tipe pertanyaan: kode server, nama di aplikasi, alias, dan cara mengisinya di template. */
export const QUESTION_TYPES = [
  { code: 'single_choice', label: 'Pilihan Tunggal', aliases: ['pilihan_tunggal'], use: 'Responden memilih SATU jawaban.', opsi: 'Wajib, minimal 2. Contoh: 1=Laki-laki|2=Perempuan', range: '-' },
  { code: 'multiple_choice', label: 'Pilihan Ganda', aliases: ['pilihan_ganda'], use: 'Responden boleh memilih LEBIH DARI SATU jawaban. Untuk soal A/B/C/D dengan satu jawaban, pakai Pilihan Tunggal.', opsi: 'Wajib, minimal 2. Contoh: 1=TV|2=Media sosial|3=Koran', range: '-' },
  { code: 'short_text', label: 'Teks Pendek', aliases: ['teks_pendek'], use: 'Isian singkat satu baris. Jawaban disimpan HURUF BESAR.', opsi: '-', range: 'Jumlah huruf paling sedikit / paling banyak' },
  { code: 'long_text', label: 'Teks Panjang', aliases: ['teks_panjang'], use: 'Isian panjang, misalnya saran. Jawaban disimpan HURUF BESAR.', opsi: '-', range: 'Jumlah huruf paling sedikit / paling banyak' },
  { code: 'numeric_scale', label: 'Skala Numerik', aliases: ['skala_numerik', 'angka'], use: 'Isian angka, misalnya usia.', opsi: '-', range: 'Angka terkecil / terbesar, misalnya 17 dan 99' },
  { code: 'date', label: 'Tanggal', aliases: [], use: 'Pilih tanggal.', opsi: '-', range: 'Tanggal terawal / terakhir, format 2026-12-31' },
  { code: 'time', label: 'Waktu', aliases: ['jam'], use: 'Pilih jam dan menit.', opsi: '-', range: '-' },
  { code: 'photo', label: 'Upload Foto', aliases: ['foto'], use: 'Ambil foto dari HP TPD.', opsi: '-', range: '-' },
  { code: 'rating_scale', label: 'Rating Scale', aliases: ['rating', 'skala rating'], use: 'Nilai berurutan, misalnya 1 sampai 5 atau 1 sampai 10.', opsi: 'Opsional: bintang atau angka, lalu label ujung. Contoh: angka|Sangat buruk|Sangat baik', range: 'Nilai terkecil / terbesar, antara 1 dan 10. Kosong = 1 dan 5' },
  { code: 'phone_number', label: 'Nomor Telepon', aliases: ['nomor_telepon', 'telepon'], use: 'Nomor HP, angka saja.', opsi: '-', range: 'Jumlah digit paling sedikit / paling banyak. Kosong = 10 dan 13' },
  { code: 'unique_id', label: 'Nomor Kuesioner', aliases: ['nomor unik', 'nomor kuesioner unik', 'nomor kuesioner (unik)'], use: 'Nomor kuesioner yang tidak boleh kembar dalam satu survei.', opsi: '-', range: 'Jumlah digit paling sedikit / paling banyak. Kosong = 1 dan 20' },
  { code: 'matrix', label: 'Matrix', aliases: ['matriks', 'matrix/grid'], use: 'Beberapa pernyataan dengan pilihan jawaban yang sama.', opsi: 'Wajib, minimal 2 pilihan jawaban (kolom). Contoh: Baik|Cukup|Buruk', range: '-' },
  { code: 'indonesia_region', label: 'Wilayah Indonesia', aliases: ['wilayah', 'wilayah indonesia (dropdown)'], use: 'Pilih wilayah bertingkat.', opsi: 'Opsional, tingkat terakhir: provinsi, kabupaten, kecamatan, atau desa. Kosong = desa', range: '-' },
];
const TYPE_BY_NAME = new Map(QUESTION_TYPES.flatMap((t) => [t.code, t.label.toLowerCase(), ...t.aliases].map((n) => [n, t.code])));
const TYPE_LABEL = Object.fromEntries(QUESTION_TYPES.map((t) => [t.code, t.label]));
const CHOICE = ['single_choice', 'multiple_choice'];
const TEXT = ['short_text', 'long_text'];
// Sama dengan SkipLogicEditor & randomizeOrderValidator.
const CONDITION_SOURCES = [...CHOICE, ...TEXT, 'numeric_scale'];
const NOT_SHUFFLABLE = ['unique_id', 'indonesia_region'];
const REGION_DEPTH = {
  provinsi: 'province', province: 'province',
  kabupaten: 'regency', kota: 'regency', 'kab/kota': 'regency', 'kabupaten/kota': 'regency', regency: 'regency',
  kecamatan: 'district', district: 'district',
  desa: 'village', kelurahan: 'village', 'desa/kelurahan': 'village', village: 'village',
};

export const COLUMNS = [
  { key: 'no', width: 8, rule: 'Opsional', guide: 'Nomor pertanyaan, misalnya P1 atau A1. Wajib unik. Isi bila pertanyaan ini dirujuk di kolom "lompat". Bila kolom ini dikosongkan semua, nomornya P1, P2, P3 dan seterusnya sesuai urutan baris.' },
  { key: 'teks', width: 50, rule: 'WAJIB', guide: 'Kalimat pertanyaan yang dibaca TPD.' },
  { key: 'tipe', width: 20, rule: 'WAJIB', guide: 'Pilih dari daftar. Arti tiap tipe ada di sheet Codebook.' },
  { key: 'wajib', width: 9, rule: 'ya / tidak', guide: 'ya = harus dijawab. Kosong = tidak. Pertanyaan yang terlewati karena lompat tidak ditagih.' },
  { key: 'opsi', width: 40, rule: 'Tergantung tipe', guide: 'Pilihan jawaban, dipisah tanda | (garis tegak). Boleh diberi kode: 1=Laki-laki|2=Perempuan. Kode itulah yang tersimpan di data. Tanpa kode, yang tersimpan adalah teksnya. Isi untuk tipe lain ada di sheet Codebook.' },
  { key: 'baris', width: 30, rule: 'Hanya Matrix', guide: 'Daftar pernyataan matrix, dipisah |. Contoh: Kebersihan|Keamanan|Transportasi' },
  { key: 'lainnya', width: 9, rule: 'ya / tidak', guide: 'Hanya Pilihan Tunggal dan Pilihan Ganda. ya = menambah pilihan "Lainnya" dengan isian bebas. Jangan ditulis lagi di kolom opsi.' },
  { key: 'min', width: 12, rule: 'Opsional', guide: 'Batas bawah. Artinya tergantung tipe: lihat sheet Codebook.' },
  { key: 'maks', width: 12, rule: 'Opsional', guide: 'Batas atas. Artinya tergantung tipe: lihat sheet Codebook.' },
  { key: 'acak_opsi', width: 10, rule: 'ya / tidak', guide: 'Hanya Pilihan Tunggal dan Pilihan Ganda. ya = urutan PILIHAN JAWABAN diacak di HP TPD. Jangan dipakai untuk pilihan berjenjang (Sangat puas … Sangat tidak puas). "Lainnya" tidak ikut diacak.' },
  { key: 'acak_urutan', width: 12, rule: 'ya / tidak', guide: 'ya = urutan PERTANYAAN diacak. Pertanyaan "ya" yang BERURUTAN membentuk satu blok, dan hanya diacak di dalam blok itu. Tidak boleh untuk: Nomor Kuesioner, Wilayah Indonesia, pertanyaan isi otomatis, pertanyaan yang punya aturan lompat, tujuan lompat, atau pertanyaan yang bisa terlewati lompat.' },
  { key: 'lompat', width: 40, rule: 'Opsional', guide: 'Aturan lompat (skip). Contoh: Tidak -> P7 artinya bila jawabannya Tidak, langsung ke P7 dan semua pertanyaan di antaranya dilewati. Cara lengkap ada di bagian Aturan lompat di bawah.' },
  { key: 'isi_otomatis', width: 30, rule: 'Opsional', guide: 'Hanya Pilihan Tunggal. Mengisi jenis kelamin dari Nomor Kuesioner. Contoh: ganjil=Laki-laki|genap=Perempuan' },
];
export const HEADERS = COLUMNS.map((c) => c.key);

const JUMP_GUIDE = [
  ['Bentuk umum', 'syarat -> tujuan. Tujuan ditulis dengan nomor dari kolom "no".'],
  ['Arti lompat', 'Bila syarat terpenuhi, pertanyaan DI ANTARA baris ini dan tujuan dilewati. Pertanyaan tujuan tetap tampil.'],
  ['Arah', 'Hanya boleh maju. Tujuan harus di bawah baris ini.'],
  ['Letak', 'Tulis di baris tempat lompatan DIMULAI, bukan di pertanyaan tujuan.'],
  ['Beberapa aturan', 'Pisahkan dengan titik koma: 2 -> P5; 3 -> P9'],
  ['Beberapa syarat', 'Gabungkan dengan DAN huruf besar: P2 = 1 DAN P4 > 17 -> P9. Semua syarat harus terpenuhi.'],
  ['Syarat ATAU', 'Buat dua aturan dengan tujuan sama: 1 -> P9; 2 -> P9'],
  ['Merujuk pertanyaan lain', 'Boleh memakai jawaban pertanyaan sebelumnya: P2 = 1 -> P9'],
  ['Pilihan "Lainnya"', 'Tulis Lainnya -> P8. Kolom "lainnya" harus ya.'],
  ['Mengakhiri wawancara', 'Tidak ada tujuan "selesai". Buat pertanyaan penutup di akhir, lalu lompat ke sana.'],
  ['Bila opsi memuat ; = atau >', 'Beri kode pada opsinya, lalu pakai kodenya di aturan lompat.'],
];

export const OPERATORS = [
  ['(jawaban saja)', 'Tidak -> P7', 'Jawabannya pilihan itu. Untuk Pilihan Ganda: pilihan itu ada di antara yang dipilih.'],
  ['=', 'P2 = 1 -> P7', 'Sama dengan. Untuk Pilihan Ganda: HANYA pilihan itu yang dipilih.'],
  ['!=', 'P2 != 1 -> P7', 'Tidak sama dengan. Tidak berlaku bila belum dijawab.'],
  ['mengandung', 'P3 mengandung 2 -> P7', 'Pilihan Ganda: pilihan itu termasuk yang dipilih. Teks: memuat kata itu.'],
  ['>', 'P4 > 60 -> P7', 'Lebih besar dari (angka).'],
  ['<', 'P4 < 17 -> P7', 'Lebih kecil dari (angka).'],
  ['terisi', 'P5 terisi -> P7', 'Ada jawabannya.'],
  ['kosong', 'P5 kosong -> P7', 'Tidak dijawab.'],
];

/** Contoh kuesioner lengkap; diuji lewat parser agar selalu sah. */
export const EXAMPLE_ROWS = [
  ['P1', 'Nomor kuesioner', 'Nomor Kuesioner', 'ya', '', '', '', '3', '5', '', '', '', ''],
  ['P2', 'Jenis kelamin responden', 'Pilihan Tunggal', 'ya', '1=Laki-laki|2=Perempuan', '', '', '', '', '', '', '', 'ganjil=Laki-laki|genap=Perempuan'],
  ['P3', 'Di mana Anda tinggal?', 'Wilayah Indonesia', 'ya', 'desa', '', '', '', '', '', '', '', ''],
  ['P4', 'Berapa usia Anda?', 'Skala Numerik', 'ya', '', '', '', '17', '99', '', '', '', ''],
  ['P5', 'Apakah Anda memakai angkutan umum dalam sebulan terakhir?', 'Pilihan Tunggal', 'ya', '1=Ya|2=Tidak', '', '', '', '', '', '', '2 -> P8', ''],
  ['P6', 'Angkutan apa yang Anda pakai? (boleh lebih dari satu)', 'Pilihan Ganda', 'ya', '1=Bus|2=Kereta|3=Angkot', '', 'ya', '', '', 'ya', '', '', ''],
  ['P7', 'Berapa nilai Anda untuk angkutan umum?', 'Rating Scale', 'ya', 'angka|Sangat buruk|Sangat baik', '', '', '1', '10', '', '', '', ''],
  ['P8', 'Bagaimana penilaian Anda terhadap layanan berikut?', 'Matrix', 'ya', 'Baik|Cukup|Buruk|Tidak tahu', 'Kebersihan|Keamanan', '', '', '', '', '', '', ''],
  ['P9', 'Apakah Anda puas dengan layanan kesehatan?', 'Pilihan Tunggal', 'ya', '1=Puas|2=Tidak puas', '', '', '', '', '', 'ya', '', ''],
  ['P10', 'Apakah Anda puas dengan layanan pendidikan?', 'Pilihan Tunggal', 'ya', '1=Puas|2=Tidak puas', '', '', '', '', '', 'ya', '', ''],
  ['P11', 'Nomor telepon responden', 'Nomor Telepon', 'tidak', '', '', '', '10', '13', '', '', '', ''],
  ['P12', 'Saran untuk pemerintah daerah', 'Teks Panjang', 'tidak', '', '', '', '', '500', '', '', '', ''],
];

// ── Parser ───────────────────────────────────────────────────────────────────

const cell = (row, ...keys) => {
  for (const k of keys) if (row[k] !== undefined && row[k] !== null && String(row[k]).trim() !== '') return String(row[k]).trim();
  return '';
};
const splitBar = (s) => s.split('|').map((x) => x.trim()).filter(Boolean);
/** "p 3", "3", "P3" → "P3"; "a1" → "A1". */
const normNo = (s) => {
  const t = String(s).trim().toUpperCase().replace(/\s+/g, '').replace(/\.0+$/, '').replace(/\.$/, '');
  return /^\d+$/.test(t) ? `P${t}` : t;
};

function yesNo(value, column) {
  const v = value.toLowerCase();
  if (YES.includes(v)) return true;
  if (NO.includes(v)) return false;
  throw new Error(`kolom "${column}" harus ya atau tidak (terbaca: "${value}")`);
}

/** "1=Laki-laki|2=Perempuan" atau "Laki-laki|Perempuan" → [{ value, label }]. */
function parseChoices(raw) {
  const parts = splitBar(raw);
  const coded = parts.map((p) => /^([A-Za-z0-9_-]{1,40})\s*=\s*(\S.*)$/.exec(p));
  const some = coded.filter(Boolean).length;
  if (some && some !== parts.length) throw new Error('sebagian opsi memakai kode dan sebagian tidak; beri kode semuanya atau tidak sama sekali');
  const options = parts.map((p, i) => (coded[i] ? { value: coded[i][1], label: coded[i][2].trim() } : { value: p, label: p }));
  if (options.length < 2) throw new Error('kolom "opsi" butuh minimal 2 pilihan, dipisah tanda |');
  for (const field of ['value', 'label']) {
    const seen = new Set();
    for (const o of options) {
      const k = o[field].toLowerCase();
      if (seen.has(k)) throw new Error(`${field === 'value' ? 'kode opsi' : 'opsi'} "${o[field]}" ditulis dua kali`);
      seen.add(k);
    }
  }
  return options;
}

function parseInteger(raw, column) {
  if (raw === '') return undefined;
  if (!/^-?\d+$/.test(raw)) throw new Error(`kolom "${column}" harus bilangan bulat (terbaca: "${raw}")`);
  return Number(raw);
}
function parseNumber(raw, column) {
  if (raw === '') return undefined;
  const n = Number(raw.replace(',', '.'));
  if (!Number.isFinite(n)) throw new Error(`kolom "${column}" harus angka (terbaca: "${raw}")`);
  return n;
}
function parseDate(raw, column) {
  if (raw === '') return null;
  const d = new Date(`${raw}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw) || Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== raw) {
    throw new Error(`kolom "${column}" harus tanggal berformat 2026-12-31 (terbaca: "${raw}")`);
  }
  return raw;
}
const pruned = (o) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));
const withValidation = (v) => (Object.keys(v).length ? { validation: v } : null);

function checkOrder(min, max) {
  if (min !== undefined && max !== undefined && min !== null && max !== null && min > max) {
    throw new Error('kolom "min" tidak boleh lebih besar dari "maks"');
  }
}

/** Kolom opsi/baris/min/maks → `options` sesuai tipe. */
function buildOptions(type, { opsi, baris, min, maks }) {
  if (baris && type !== 'matrix') throw new Error('kolom "baris" hanya untuk tipe Matrix');
  const ranged = ['short_text', 'long_text', 'numeric_scale', 'date', 'rating_scale', 'phone_number', 'unique_id'];
  if ((min || maks) && !ranged.includes(type)) throw new Error(`kolom "min"/"maks" tidak dipakai untuk tipe ${TYPE_LABEL[type]}`);
  const usesOpsi = [...CHOICE, 'matrix', 'rating_scale', 'indonesia_region'];
  if (opsi && !usesOpsi.includes(type)) throw new Error(`kolom "opsi" tidak dipakai untuk tipe ${TYPE_LABEL[type]}`);

  if (CHOICE.includes(type)) return parseChoices(opsi);
  if (type === 'matrix') {
    const rows = splitBar(baris);
    const columns = splitBar(opsi);
    if (rows.length < 1) throw new Error('tipe Matrix butuh kolom "baris" (pernyataan, dipisah |)');
    if (columns.length < 2) throw new Error('tipe Matrix butuh minimal 2 pilihan jawaban di kolom "opsi"');
    if (new Set(rows).size !== rows.length || new Set(columns).size !== columns.length) throw new Error('baris atau pilihan Matrix ada yang kembar');
    return { rows, columns };
  }
  if (type === 'indonesia_region') {
    const depth = REGION_DEPTH[(opsi || 'desa').toLowerCase()];
    if (!depth) throw new Error('kolom "opsi" Wilayah harus provinsi, kabupaten, kecamatan, atau desa');
    return { depth };
  }
  if (type === 'date') {
    const a = parseDate(min, 'min');
    const b = parseDate(maks, 'maks');
    checkOrder(a, b);
    return a || b ? { min_date: a, max_date: b } : null;
  }
  if (type === 'numeric_scale') {
    const a = parseNumber(min, 'min');
    const b = parseNumber(maks, 'maks');
    checkOrder(a, b);
    return withValidation(pruned({ min_value: a, max_value: b }));
  }
  if (!ranged.includes(type)) return null;

  const a = parseInteger(min, 'min');
  const b = parseInteger(maks, 'maks');
  if (type === 'rating_scale') {
    // Label ujung boleh salah satu saja: "angka||Sangat baik".
    const [mode, labelMin, labelMax] = opsi.split('|').map((s) => s.trim() || undefined);
    const display = { angka: 'numbers', numbers: 'numbers', bintang: 'stars', stars: 'stars' }[(mode || 'angka').toLowerCase()];
    if (!display) throw new Error('kolom "opsi" Rating Scale diawali angka atau bintang. Contoh: angka|Sangat buruk|Sangat baik');
    const lo = a ?? 1;
    const hi = b ?? 5;
    if (lo < 1 || hi > 10 || hi <= lo) throw new Error('Rating Scale: min paling kecil 1, maks paling besar 10, dan maks harus lebih besar dari min');
    return { min: lo, max: hi, display, labels: pruned({ min: labelMin, max: labelMax }) };
  }
  if ((a !== undefined && a < 1) || (b !== undefined && b < 1)) throw new Error('kolom "min"/"maks" minimal 1');
  checkOrder(a, b);
  if (TEXT.includes(type)) return withValidation(pruned({ min_length: a, max_length: b }));
  const [lo, hi] = type === 'phone_number' ? [a ?? 10, b ?? 13] : [a ?? 1, b ?? 20];
  checkOrder(lo, hi);
  return { min_length: lo, max_length: hi };
}

/** Cari opsi lewat kode atau labelnya. */
function matchOption(question, text) {
  const t = text.trim().toLowerCase();
  const hit = question.options.find((o) => o.value.toLowerCase() === t) || question.options.find((o) => o.label.toLowerCase() === t);
  if (hit) return hit.value;
  return question.allow_other && t === 'lainnya' ? OTHER_VALUE : null;
}

function parseAutoFill(raw, question) {
  if (!raw) return null;
  if (question.type !== 'single_choice') throw new Error('kolom "isi_otomatis" hanya untuk Pilihan Tunggal');
  const map = {};
  for (const part of splitBar(raw)) {
    const m = /^(ganjil|genap)\s*=\s*(.+)$/i.exec(part);
    const value = m && matchOption(question, m[2]);
    if (!value || value === OTHER_VALUE) throw new Error('kolom "isi_otomatis" ditulis seperti ganjil=Laki-laki|genap=Perempuan, dengan jawaban yang ada di kolom opsi');
    map[m[1].toLowerCase()] = value;
  }
  if (!map.ganjil || !map.genap) throw new Error('kolom "isi_otomatis" harus memuat ganjil dan genap');
  return { source: 'questionnaire_number_parity', odd_value: map.ganjil, even_value: map.genap };
}

const WORD_OPS = { mengandung: 'contains', terisi: 'is_answered', kosong: 'is_empty' };
const SIGN_OPS = { '=': 'equals', '!=': 'not_equals', '<>': 'not_equals', '>': 'greater_than', '<': 'less_than' };

/** Satu syarat → { question_no, operator, value }. `ctx` = { index, questions, positions }. */
function parseCondition(raw, ctx) {
  const { index, questions, positions } = ctx;
  const self = questions[index];
  const text = raw.trim();
  if (!text) throw new Error('syarat lompat kosong');

  // Bentuk singkat: jawaban pertanyaan ini sendiri ("Tidak", "2", "Lainnya").
  if (CHOICE.includes(self.type)) {
    const value = matchOption(self, text);
    if (value) return { question_no: index + 1, operator: self.type === 'multiple_choice' ? 'contains' : 'equals', value };
  }

  const m = /^([^\s=!<>]*)\s*(!=|<>|=|>|<)\s*(\S.*)$/.exec(text)
    || /^(?:(\S+)\s+)?(mengandung)\s+(\S.*)$/i.exec(text)
    || /^(?:(\S+)\s+)?(terisi|kosong)$/i.exec(text);
  if (!m) {
    const hint = CHOICE.includes(self.type) ? ` Pilihan yang ada: ${self.options.map((o) => o.label).join(', ')}.` : '';
    throw new Error(`syarat lompat "${text}" tidak dikenali.${hint}`);
  }
  const ref = m[1] ? normNo(m[1]) : '';
  const position = ref ? positions.get(ref) : index;
  if (position === undefined) throw new Error(`syarat lompat merujuk ${ref}, tetapi nomor itu tidak ada di kolom "no"`);
  if (position > index) throw new Error(`syarat lompat merujuk ${ref} yang letaknya di bawah; hanya boleh pertanyaan ini atau sebelumnya`);
  const source = questions[position];
  if (!CONDITION_SOURCES.includes(source.type)) throw new Error(`tipe ${TYPE_LABEL[source.type]} tidak bisa dipakai sebagai syarat lompat`);

  const operator = SIGN_OPS[m[2]] || WORD_OPS[m[2].toLowerCase()];
  if (operator === 'is_answered' || operator === 'is_empty') return { question_no: position + 1, operator, value: '' };
  let value = m[3].trim();
  if (operator === 'greater_than' || operator === 'less_than') {
    value = value.replace(',', '.');
    if (!Number.isFinite(Number(value))) throw new Error(`syarat lompat "${text}" butuh angka`);
  } else if (CHOICE.includes(source.type)) {
    const option = matchOption(source, value);
    if (!option) throw new Error(`jawaban "${value}" di syarat lompat tidak ada. Pilihan yang ada: ${source.options.map((o) => o.label).join(', ')}`);
    value = option;
  } else if (TEXT.includes(source.type)) {
    value = value.toUpperCase(); // jawaban teks disimpan huruf besar
  }
  return { question_no: position + 1, operator, value };
}

function parseJumps(raw, ctx) {
  return raw.split(/[;\n]+/).map((s) => s.trim()).filter(Boolean).map((rule) => {
    const m = /^(.+?)\s*(?:->|→|=>)\s*(\S+)$/.exec(rule);
    if (!m) throw new Error(`aturan lompat "${rule}" harus berbentuk syarat -> tujuan. Contoh: Tidak -> P7`);
    const targetNo = normNo(m[2]);
    if (['SELESAI', 'AKHIR', 'END'].includes(targetNo)) throw new Error('tidak ada tujuan "selesai"; lompat ke pertanyaan penutup di akhir kuesioner');
    const target = ctx.positions.get(targetNo);
    if (target === undefined) throw new Error(`tujuan lompat ${targetNo} tidak ada di kolom "no"`);
    if (target <= ctx.index) throw new Error(`tujuan lompat ${targetNo} harus di bawah pertanyaan ini`);
    const whole = CHOICE.includes(ctx.questions[ctx.index].type) && matchOption(ctx.questions[ctx.index], m[1]);
    const conditions = (whole ? [m[1]] : m[1].split(/\s+DAN\s+/)).map((c) => parseCondition(c, ctx));
    return { conditions, action: 'jump_to', target_no: target + 1 };
  });
}

/** Aturan blok acak yang sama dengan server (randomizeOrderValidator), dengan pesan per baris. */
function shuffleProblem(index, questions) {
  const q = questions[index];
  if (!q.randomize_order) return null;
  if (NOT_SHUFFLABLE.includes(q.type)) return `tipe ${TYPE_LABEL[q.type]} tidak boleh acak_urutan`;
  if (q.auto_fill) return 'pertanyaan isi otomatis tidak boleh acak_urutan';
  if (q.skip_logic) return 'pertanyaan yang punya aturan lompat tidak boleh acak_urutan';
  for (let s = 0; s < questions.length; s += 1) {
    for (const rule of questions[s].skip_logic || []) {
      const target = rule.target_no - 1;
      if (index === target) return 'pertanyaan tujuan lompat tidak boleh acak_urutan';
      if (index > s && index < target) return 'pertanyaan yang bisa terlewati lompat tidak boleh acak_urutan';
    }
  }
  return null;
}

/**
 * Baris spreadsheet (objek berkunci header huruf kecil) → pertanyaan siap impor.
 * `row.__row` = nomor baris di berkas (dari parseSpreadsheet) untuk pesan galat.
 * @returns {{ questions: object[], errors: string[] }}
 */
export function rowsToQuestions(rows) {
  const errors = [];
  const rowNo = (i) => rows[i].__row || i + 2;
  const questions = rows.map((r, i) => {
    const raw = {
      opsi: cell(r, 'opsi', 'options'), baris: cell(r, 'baris', 'rows'), min: cell(r, 'min'), maks: cell(r, 'maks', 'max'),
    };
    try {
      const text = cell(r, 'teks', 'text');
      if (!text) throw new Error('kolom "teks" kosong');
      const typeName = cell(r, 'tipe', 'type');
      const type = TYPE_BY_NAME.get(typeName.toLowerCase());
      if (!type) throw new Error(`tipe "${typeName || '(kosong)'}" tidak dikenal; lihat sheet Codebook`);
      const isChoice = CHOICE.includes(type);
      const other = yesNo(cell(r, 'lainnya', 'allow_other'), 'lainnya');
      const shuffleOptions = yesNo(cell(r, 'acak_opsi', 'randomize_options'), 'acak_opsi');
      if (!isChoice && (other || shuffleOptions)) throw new Error('kolom "lainnya" dan "acak_opsi" hanya untuk Pilihan Tunggal dan Pilihan Ganda');
      const question = {
        text,
        type,
        is_required: yesNo(cell(r, 'wajib', 'required'), 'wajib'),
        randomize_options: shuffleOptions,
        randomize_order: yesNo(cell(r, 'acak_urutan', 'randomize_order'), 'acak_urutan'),
        allow_other: other,
        options: buildOptions(type, raw),
        skip_logic: null,
      };
      question.auto_fill = parseAutoFill(cell(r, 'isi_otomatis', 'auto_fill'), question);
      return question;
    } catch (err) {
      errors.push({ row: rowNo(i), message: err.message });
      return null;
    }
  });

  // Nomor: eksplisit bila ada satu saja yang terisi; selain itu P1, P2, … menurut urutan.
  const given = rows.map((r) => cell(r, 'no', 'nomor', 'kode'));
  const explicit = given.some(Boolean);
  const positions = new Map();
  given.forEach((g, i) => {
    const no = explicit ? g && normNo(g) : `P${i + 1}`;
    if (!no) return;
    if (positions.has(no)) errors.push({ row: rowNo(i), message: `nomor ${no} dipakai dua kali di kolom "no"` });
    else positions.set(no, i);
  });

  // Lompat diperiksa setelah semua pertanyaan terbaca (merujuk satu sama lain).
  if (questions.every(Boolean)) {
    rows.forEach((r, index) => {
      const raw = cell(r, 'lompat', 'skip', 'skip_logic');
      if (!raw) return;
      try {
        questions[index].skip_logic = parseJumps(raw, { index, questions, positions });
      } catch (err) {
        errors.push({ row: rowNo(index), message: err.message });
      }
    });
    questions.forEach((_q, i) => {
      const problem = shuffleProblem(i, questions);
      if (problem) errors.push({ row: rowNo(i), message: problem });
    });
  }

  errors.sort((a, b) => a.row - b.row);
  return { questions: questions.filter(Boolean), errors: errors.map((e) => `Baris ${e.row}: ${e.message}`) };
}

// ── Penulis: pertanyaan → baris template (kebalikan parser) ──────────────────

const CODE = /^[A-Za-z0-9_-]{1,40}$/;
const bar = (list) => list.map((s) => String(s ?? '').replace(/\s*\|\s*/g, ' / ').trim()).filter(Boolean).join('|');
const given = (v) => (v === undefined || v === null ? '' : String(v));
const DEPTH_NAME = { province: 'provinsi', regency: 'kabupaten', district: 'kecamatan', village: 'desa' };
const OP_TEXT = { equals: '=', not_equals: '!=', contains: 'mengandung', greater_than: '>', less_than: '<', is_answered: 'terisi', is_empty: 'kosong' };

const choicesOf = (q) => (Array.isArray(q.options) ? q.options : [])
  .map((o) => ({ value: given(o?.value ?? o?.label), label: given(o?.label ?? o?.value) }))
  .filter((o) => o.value || o.label);

/** Pilihan ditulis "kode=label" bila kodenya berbeda dari label dan bisa ditulis. */
function choiceStyle(q) {
  const choices = choicesOf(q);
  const coded = choices.some((o) => o.value !== o.label) && choices.every((o) => CODE.test(o.value));
  const name = (value) => {
    if (value === OTHER_VALUE) return 'Lainnya';
    const hit = choices.find((o) => o.value === value);
    return hit && !coded ? hit.label : value;
  };
  return { text: bar(choices.map((o) => (coded ? `${o.value}=${o.label}` : o.label))), name };
}

function rangeColumns(q) {
  const o = q.options || {};
  const v = o.validation || {};
  if (TEXT.includes(q.type)) return [v.min_length, v.max_length];
  if (q.type === 'numeric_scale') return [v.min_value, v.max_value];
  if (q.type === 'date') return [o.min_date, o.max_date];
  if (q.type === 'rating_scale') return [o.min ?? 1, o.max ?? 5];
  if (q.type === 'phone_number') return [o.min_length ?? 10, o.max_length ?? 13];
  if (q.type === 'unique_id') return [o.min_length ?? 1, o.max_length ?? 20];
  return ['', ''];
}

function optionColumn(q) {
  const o = q.options || {};
  if (CHOICE.includes(q.type)) return choiceStyle(q).text;
  if (q.type === 'matrix') return bar(o.columns || []);
  if (q.type === 'indonesia_region') return DEPTH_NAME[o.depth] || 'desa';
  if (q.type === 'rating_scale') {
    const { min = '', max = '' } = o.labels || {};
    const parts = [o.display === 'numbers' ? 'angka' : 'bintang', ...(min || max ? [min, max] : [])];
    return parts.map((s) => String(s).replace(/\|/g, '/')).join('|');
  }
  return '';
}

function conditionText(c, index, questions) {
  const source = questions[c.question_no - 1];
  const value = CHOICE.includes(source.type) ? choiceStyle(source).name(String(c.value)) : String(c.value);
  const shorthand = { single_choice: 'equals', multiple_choice: 'contains' }[source.type];
  if (c.question_no - 1 === index && c.operator === shorthand) return value;
  const op = OP_TEXT[c.operator];
  return ['terisi', 'kosong'].includes(op) ? `P${c.question_no} ${op}` : `P${c.question_no} ${op} ${value}`;
}

/** Bentuk baku untuk membandingkan dua pertanyaan (abaikan bawaan & nilai kosong). */
function canonical(q, withSkip) {
  const clean = (x) => {
    if (Array.isArray(x)) return x.map(clean);
    if (x === null || typeof x !== 'object') return typeof x === 'number' ? x : String(x).trim();
    const entries = Object.keys(x).sort().map((k) => [k, x[k]])
      .filter(([, v]) => v !== undefined && v !== null && v !== '' && !(typeof v === 'object' && !Array.isArray(v) && !Object.keys(v).length));
    return Object.fromEntries(entries.map(([k, v]) => [k, clean(v)]));
  };
  const isChoice = CHOICE.includes(q.type);
  let options = isChoice ? choicesOf(q) : q.options || {};
  if (q.type === 'rating_scale') options = { min: 1, max: 5, display: 'stars', ...options };
  if (q.type === 'phone_number') options = { min_length: 10, max_length: 13, ...options };
  if (q.type === 'unique_id') options = { min_length: 1, max_length: 20, ...options };
  if (q.type === 'indonesia_region') options = { depth: 'village', ...options };
  return JSON.stringify(clean({
    text: given(q.text).replace(/\r\n?/g, '\n'),
    type: q.type,
    flags: [q.is_required, q.randomize_order, isChoice && q.randomize_options, isChoice && q.allow_other].map((f) => (f ? 1 : 0)),
    options: JSON.stringify(clean(options)),
    fill: q.auto_fill ? [q.auto_fill.odd_value, q.auto_fill.even_value].map(String) : [],
    // Jawaban teks disimpan huruf besar, jadi besar-kecil syaratnya tak berarti.
    skip: (withSkip && q.skip_logic ? q.skip_logic : []).map((r) => [r.target_no, ...r.conditions.map((c) => [c.question_no, c.operator, given(c.value).toUpperCase()].join(' '))]),
  }));
}

/**
 * Pertanyaan hasil ekspor server → baris template, sehingga berkasnya bisa
 * diedit lalu diimpor lagi. Hasilnya langsung dibaca ulang lewat parser impor;
 * `lossy` = nomor pertanyaan yang tidak kembali persis sama (mis. tanda | di
 * dalam opsi), supaya pengguna diberi tahu dan memakai JSON untuk salinan utuh.
 * @returns {{ rows: string[][], lossy: string[] }}
 */
export function questionsToRows(questions) {
  const yes = (flag) => (flag ? 'ya' : '');
  const rows = questions.map((q, i) => {
    const isChoice = CHOICE.includes(q.type);
    const [min, max] = rangeColumns(q);
    const fill = q.auto_fill;
    const jumps = (q.skip_logic || []).map((r) => `${r.conditions.map((c) => conditionText(c, i, questions)).join(' DAN ')} -> P${r.target_no}`);
    const row = {
      no: `P${i + 1}`,
      teks: given(q.text),
      tipe: TYPE_LABEL[q.type] || q.type,
      wajib: q.is_required ? 'ya' : 'tidak',
      opsi: optionColumn(q),
      baris: q.type === 'matrix' ? bar(q.options?.rows || []) : '',
      lainnya: yes(isChoice && q.allow_other),
      min: given(min),
      maks: given(max),
      acak_opsi: yes(isChoice && q.randomize_options),
      acak_urutan: yes(q.randomize_order),
      lompat: jumps.join('; '),
      isi_otomatis: fill ? `ganjil=${choiceStyle(q).name(String(fill.odd_value))}|genap=${choiceStyle(q).name(String(fill.even_value))}` : '',
    };
    return HEADERS.map((h) => row[h]);
  });
  const readBack = rowsToQuestions(rows.map((r, i) => ({ ...Object.fromEntries(HEADERS.map((h, j) => [h, r[j]])), __row: i + 1 })));
  const broken = new Set(readBack.errors.map((e) => Number(/^Baris (\d+)/.exec(e)[1])));
  // Parser membuang baris yang gagal terbaca dan baru memeriksa lompat bila semua terbaca.
  const complete = readBack.questions.length === questions.length;
  const parsed = [...readBack.questions];
  const lossy = [];
  questions.forEach((q, i) => {
    const failed = broken.has(i + 1);
    const again = failed && !complete ? null : parsed.shift();
    if (failed || canonical(q, complete) !== canonical(again, complete)) lossy.push(`P${i + 1}`);
  });
  return { rows, lossy };
}

/** Kode jawaban per pertanyaan, untuk sheet "Kode Jawaban" (pegangan pengolah data). */
export function answerCodeRows(questions) {
  return questions.flatMap((q, i) => {
    const head = [`P${i + 1}`, given(q.text), TYPE_LABEL[q.type] || q.type];
    const lines = [];
    const o = q.options || {};
    if (CHOICE.includes(q.type)) {
      choicesOf(q).forEach((c) => lines.push([c.value, c.label]));
      if (q.allow_other) lines.push(['(teks isian)', 'Lainnya']);
    } else if (q.type === 'rating_scale') {
      const lo = o.min ?? 1;
      const hi = o.max ?? 5;
      for (let n = lo; n <= hi; n += 1) lines.push([String(n), (n === lo && o.labels?.min) || (n === hi && o.labels?.max) || '']);
    } else if (q.type === 'matrix') {
      (o.columns || []).forEach((c) => lines.push([c, c]));
      (o.rows || []).forEach((r) => lines.push(['(baris)', r]));
    } else {
      const [min, max] = rangeColumns(q).map(given);
      lines.push(['', min || max ? `Batas: ${min || '…'} sampai ${max || '…'}` : 'Isian bebas']);
    }
    return lines.map((l, j) => [...(j ? ['', '', ''] : head), ...l]);
  });
}

// ── Berkas template ──────────────────────────────────────────────────────────

/**
 * Susun workbook. Template: Kuesioner (kosong), Contoh, Panduan, Codebook.
 * Dengan `questions` (ekspor survei): Kuesioner terisi dan sheet Contoh diganti
 * "Kode Jawaban" milik survei itu.
 */
export function buildTemplateWorkbook(ExcelJS, questions = null) {
  const wb = new ExcelJS.Workbook();
  const bold = { bold: true };
  const headFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF3F4F6' } };
  const wrap = { wrapText: true, vertical: 'top' };

  const addDataSheet = (name, rows) => {
    const ws = wb.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] });
    ws.columns = COLUMNS.map((c) => ({ header: c.key, width: c.width }));
    // Format teks: "1-5" tidak berubah jadi tanggal, "001" tidak jadi 1.
    COLUMNS.forEach((_c, i) => { ws.getColumn(i + 1).numFmt = '@'; });
    ws.getRow(1).eachCell((c, i) => {
      c.font = bold;
      c.fill = headFill;
      c.note = `${COLUMNS[i - 1].rule}\n${COLUMNS[i - 1].guide}`;
    });
    rows.forEach((r) => { ws.addRow(r).alignment = wrap; });
    return ws;
  };

  const form = addDataSheet('Kuesioner', questions ? questionsToRows(questions).rows : []);
  const letter = (key) => form.getColumn(HEADERS.indexOf(key) + 1).letter;
  const list = (key, values, message) => form.dataValidations.add(`${letter(key)}2:${letter(key)}1000`, {
    type: 'list', allowBlank: true, formulae: [`"${values.join(',')}"`], showErrorMessage: true, errorTitle: 'Isian tidak dikenal', error: message,
  });
  list('tipe', QUESTION_TYPES.map((t) => t.label), 'Pilih tipe dari daftar. Artinya ada di sheet Codebook.');
  for (const key of ['wajib', 'lainnya', 'acak_opsi', 'acak_urutan']) list(key, ['ya', 'tidak'], 'Isi ya atau tidak.');

  if (!questions) addDataSheet('Contoh', EXAMPLE_ROWS);

  const addTextSheet = (name, widths, sections) => {
    const ws = wb.addWorksheet(name);
    widths.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    sections.forEach(({ title, head, rows }, i) => {
      if (i) ws.addRow([]);
      ws.addRow([title]).font = { bold: true, size: 13 };
      if (head) ws.addRow(head).eachCell((c) => { c.font = bold; c.fill = headFill; });
      rows.forEach((r) => { ws.addRow(r).alignment = wrap; });
    });
  };
  if (questions) {
    addTextSheet('Kode Jawaban', [8, 60, 20, 24, 60], [
      { title: 'Kode jawaban survei ini', head: ['No', 'Pertanyaan', 'Tipe', 'Tersimpan di data', 'Arti'], rows: answerCodeRows(questions) },
    ]);
  }
  addTextSheet('Panduan', [26, 18, 100], [
    { title: 'Cara memakai', rows: [
      ['1', '', 'Isi sheet "Kuesioner", satu baris per pertanyaan. Hanya sheet itu yang dibaca aplikasi.'],
      ['2', '', questions ? 'Sheet "Kode Jawaban" memuat kode dan arti jawaban survei ini.' : 'Lihat sheet "Contoh" untuk kuesioner lengkap. Barisnya boleh disalin ke sheet "Kuesioner".'],
      ['3', '', 'Jangan mengubah nama kolom di baris pertama. Kolom yang tidak dipakai boleh dikosongkan atau dihapus, kecuali teks dan tipe.'],
      ['4', '', 'Di aplikasi: Survei, lalu Import Kuesioner. Pertanyaan ditambahkan SETELAH pertanyaan yang sudah ada di survei itu.'],
      ['5', '', 'Bila ada baris yang salah, aplikasi menyebut nomor barisnya dan tidak ada yang tersimpan.'],
      ['6', '', 'Setelah impor, buka survei dan coba isi sekali untuk memastikan lompatannya sesuai.'],
    ] },
    { title: 'Arti setiap kolom', head: ['Kolom', 'Pengisian', 'Penjelasan'], rows: COLUMNS.map((c) => [c.key, c.rule, c.guide]) },
    { title: 'Aturan lompat (skip)', rows: JUMP_GUIDE.map(([a, b]) => [a, '', b]) },
    { title: 'Aturan acak', rows: [
      ['acak_opsi', '', 'Mengacak pilihan jawaban di dalam satu pertanyaan.'],
      ['acak_urutan', '', `Mengacak urutan beberapa pertanyaan yang berurutan (satu blok).${questions ? '' : ' Contoh: P9 dan P10 di sheet Contoh.'}`],
      ['Memisahkan dua blok', '', 'Sisipkan satu pertanyaan dengan acak_urutan = tidak di antaranya.'],
      ['Data tetap aman', '', 'Yang diacak hanya tampilannya. Jawaban tersimpan pada pertanyaan yang benar.'],
      ['Acak dan lompat', '', 'Tidak bisa digabung pada pertanyaan yang sama, karena lompat bergantung pada posisi pertanyaan.'],
    ] },
  ]);
  addTextSheet('Codebook', [24, 20, 48, 56, 48], [
    { title: 'Kode tipe pertanyaan (kolom "tipe")', head: ['Nama (dipakai di template)', 'Kode (juga diterima)', 'Kegunaan', 'Kolom "opsi"', 'Kolom "min" / "maks"'], rows: QUESTION_TYPES.map((t) => [t.label, t.code, t.use, t.opsi, t.range]) },
    { title: 'Tanda dan kata di kolom "lompat"', head: ['Tanda/kata', 'Contoh', 'Arti'], rows: OPERATORS },
    { title: 'Kode ya/tidak', head: ['Isian', 'Arti'], rows: [['ya', 'Aktif. Juga diterima: 1, true, wajib'], ['tidak', 'Tidak aktif. Juga diterima: 0, false, kosong']] },
    { title: 'Kode jawaban yang tersimpan di data', head: ['Penulisan di kolom "opsi"', 'Tersimpan', 'Catatan'], rows: [
      ['1=Laki-laki|2=Perempuan', '1 atau 2', 'Disarankan untuk pengolahan di SPSS. Label tetap tampil di HP TPD dan di laporan.'],
      ['Laki-laki|Perempuan', 'Laki-laki / Perempuan', 'Yang tersimpan adalah teksnya.'],
      ['Pilihan "Lainnya"', 'teks isian responden', 'Di ekspor, yang muncul hanya isiannya.'],
    ] },
  ]);
  return wb;
}

/** Tanpa `questions` = template kosong; dengan `questions` = kuesioner survei. */
export async function downloadTemplateXlsx(filename = 'template_kuesioner.xlsx', questions = null) {
  const wb = buildTemplateWorkbook(await getExcelJS(), questions);
  saveBlob(
    new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }),
    filename
  );
}

/** CSV tak bisa memuat panduan. Pemisah `;` + BOM agar rapi di Excel Indonesia. */
export function downloadTemplateCsv(filename = 'template_kuesioner.csv', questions = null) {
  downloadCsv(filename, HEADERS, questions ? questionsToRows(questions).rows : [], { delimiter: ';', bom: true, eol: '\r\n' });
}
