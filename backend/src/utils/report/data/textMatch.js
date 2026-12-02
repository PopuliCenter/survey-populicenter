/**
 * report/data/textMatch.js — normalisasi teks pertanyaan/label dan ukuran
 * kemiripan untuk pencocokan antar-gelombang (data §3.2). Murni.
 *
 * Kenapa soft Jaccard, bukan rasio Levenshtein: "…kinerja Menteri Keuangan?" vs
 * "…kinerja Menteri Pertahanan?" punya rasio Levenshtein ≈ 0,85 (salah cocok
 * otomatis), sedangkan Jaccard token kontennya ≈ 0,6 → masuk "perlu dicek".
 * Levenshtein hanya dipakai di dalam tokensMatch untuk menoleransi salah ketik.
 */
'use strict';

const STOPWORDS = new Set([
  'yang', 'dan', 'di', 'ke', 'dari', 'ini', 'itu', 'anda', 'bapak', 'ibu', 'bpk', 'sdr', 'saudara',
  'apakah', 'apa', 'bagaimana', 'menurut', 'dengan', 'untuk', 'atau', 'pada', 'dalam', 'akan', 'sudah', 'telah', 'saat',
  'adalah', 'sebagai', 'oleh', 'tersebut', 'para', 'nya', 'kah', 'pun', 'lah', 'juga', 'saja', 'secara', 'terhadap', 'kepada',
  'tentang', 'seperti', 'bisa', 'dapat', 'mohon', 'silakan', 'sebutkan', 'pilih', 'jawaban', 'pertanyaan',
]);

const TEMPORAL = new Set([
  'januari', 'februari', 'maret', 'april', 'mei', 'juni', 'juli', 'agustus', 'september', 'oktober',
  'november', 'desember', 'jan', 'feb', 'mar', 'apr', 'jun', 'jul', 'ags', 'agu', 'agt', 'sep', 'sept', 'okt', 'nov', 'des',
]);

const INSTRUCTION_PAREN = /\((?:\s*%\s*|[^()]*\b(?:persen|pilih|jawaban|boleh|sebutkan|tunjukkan|kartu|bacakan|dibacakan|spontan|isi|tulis|wajib|opsional)\b[^()]*)\)/g;
const COMBINING_MARKS = /[̀-ͯ]/g;

function foldLower(text) {
  return String(text == null ? '' : text).normalize('NFKD').replace(COMBINING_MARKS, '').toLowerCase();
}

/** Huruf kecil, tanpa diakritik, tanpa instruksi/penomoran, satu spasi. */
function normalizeQuestionText(text) {
  let s = foldLower(text);
  s = s.replace(/<[^>]+>/g, ' ') // sisa HTML
    .replace(/\[[^\]]*\]/g, ' ') // [BACAKAN], [INTERVIEWER: …]
    .replace(INSTRUCTION_PAREN, ' ') // "(%)", "(boleh lebih dari satu)"
    .replace(/^\s*(?:(?:no|nomor|q|p|pertanyaan)\s*)?[a-z]{0,2}\d{1,3}[a-z]?\s*[.):-]\s*/, '') // "Q12." "A1)" "12." "P5:"
    .replace(/^\s*[ivxlc]{1,5}\s*[.)]\s+/, '') // "iv) "
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

/** Token konten: panjang ≥ 2, bukan stopword/bulan, bukan tahun 19xx/20xx; unik, urutan asli. */
function contentTokens(norm) {
  const out = [];
  const seen = new Set();
  for (const t of String(norm == null ? '' : norm).split(' ')) {
    if (t.length < 2 || STOPWORDS.has(t) || TEMPORAL.has(t) || /^(?:19|20)\d{2}$/.test(t) || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out;
}

/**
 * Jarak Levenshtein dua baris. Bila semua sel satu baris sudah > max, langsung
 * kembalikan max + 1 (keluar dini).
 */
function levenshtein(a, b, max = Infinity) {
  const s = String(a);
  const t = String(b);
  if (s === t) return 0;
  if (!s.length) return Math.min(t.length, max + 1);
  if (!t.length) return Math.min(s.length, max + 1);
  if (Math.abs(s.length - t.length) > max) return max + 1;
  let prev = new Array(t.length + 1);
  let cur = new Array(t.length + 1);
  for (let j = 0; j <= t.length; j++) prev[j] = j;
  for (let i = 1; i <= s.length; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= t.length; j++) {
      const cost = s.charCodeAt(i - 1) === t.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (cur[j] < rowMin) rowMin = cur[j];
    }
    if (rowMin > max) return max + 1;
    [prev, cur] = [cur, prev];
  }
  return prev[t.length];
}

/**
 * Kesamaan token bertoleransi: sama; atau yang lebih pendek (≥ 5 huruf) adalah
 * awalan yang lebih panjang ("pemerintah"~"pemerintahan"); atau keduanya ≥ 6 huruf
 * dan Levenshtein ≤ 1 (salah ketik).
 */
function tokensMatch(a, b) {
  if (a === b) return true;
  const [short, long] = a.length <= b.length ? [a, b] : [b, a];
  if (short.length >= 5 && long.startsWith(short)) return true;
  if (a.length >= 6 && b.length >= 6 && levenshtein(a, b, 1) <= 1) return true;
  return false;
}

/** Soft Jaccard rakus: cocok / (|A| + |B| − cocok). Keduanya kosong → 0. */
function softJaccard(A, B) {
  const a = Array.isArray(A) ? A : [];
  const b = Array.isArray(B) ? B : [];
  if (!a.length && !b.length) return 0;
  const used = new Array(b.length).fill(false);
  let matched = 0;
  for (const x of a) {
    for (let j = 0; j < b.length; j++) {
      if (!used[j] && tokensMatch(x, b[j])) {
        used[j] = true;
        matched += 1;
        break;
      }
    }
  }
  return matched / (a.length + b.length - matched);
}

const round3 = (x) => Math.round(x * 1000) / 1000;

/** 1 bila teks ternormalisasi sama (dan tidak kosong), selain itu softJaccard token konten; 3 desimal. */
function textSimilarity(textA, textB) {
  const na = normalizeQuestionText(textA);
  const nb = normalizeQuestionText(textB);
  if (na && na === nb) return 1;
  return round3(softJaccard(contentTokens(na), contentTokens(nb)));
}

/** "1. Sangat Puas" → "sangat puas"; "Lainnya (sebutkan)" → "lainnya"; "&" → "dan". */
function normalizeLabel(label) {
  let s = foldLower(label);
  s = s.replace(/^\s*\(?(?:\d{1,2}|[a-z])\s*[.)]\s+/, '')
    .replace(/\([^()]*\b(?:sebutkan|tuliskan|tulis|isi)\b[^()]*\)/g, ' ')
    .replace(/&/g, ' dan ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return s;
}

const DK_ANY = /\b(tidak tahu|tdk tahu|tidak tau|tt)\b/;
const RF_ANY = /\b(menolak|tidak menjawab|tidak jawab|tj|rahasia)\b/;
const DK_RE = /^(tidak tahu|tdk tahu|tidak tau|tt|belum tahu)$/;
const RF_RE = /^(menolak menjawab|menolak|tidak menjawab|tidak jawab|tj|rahasia|tidak mau menjawab|tidak bersedia menjawab|tidak ingin menjawab)$/;
const UND_RE = /^(belum (menentukan|memutuskan)( pilihan)?|masih ragu( ragu)?|ragu ragu|belum ada pilihan)$/;
const NONE_RE = /^(tidak ada|tidak ada satupun|tidak satupun|tidak memilih)$/;
const OTHER_RE = /^(lainnya|lain lain|yang lain|lain|other|(partai|tokoh|calon) lainnya)$/;

/**
 * Tag jawaban non-substantif dari label ternormalisasi.
 * @returns {'DKRF'|'DK'|'RF'|'UND'|'NONE'|'OTHER'|null}
 */
function nonsubstantiveTag(norm, key) {
  if (key === '__other__') return 'OTHER';
  const s = String(norm == null ? '' : norm);
  if (DK_ANY.test(s) && RF_ANY.test(s)) return 'DKRF';
  if (DK_RE.test(s)) return 'DK';
  if (RF_RE.test(s)) return 'RF';
  if (UND_RE.test(s)) return 'UND';
  if (NONE_RE.test(s)) return 'NONE';
  if (OTHER_RE.test(s)) return 'OTHER';
  return null;
}

const GENERIC = new Set(['partai', 'bapak', 'ibu', 'pak', 'bu', 'h', 'hj', 'dr', 'ir', 'prof', 'drs', 'kh', 'gus', 'tokoh', 'provinsi', 'kabupaten', 'kota']);
const MODIFIERS = new Set(['tidak', 'tak', 'kurang', 'belum', 'bukan', 'sangat', 'cukup', 'agak', 'sekali', 'lebih', 'paling', 'amat', 'terlalu', 'sedikit', 'jauh']);

function trigrams(s) {
  const p = ` ${s} `;
  const out = new Set();
  for (let i = 0; i + 3 <= p.length; i++) out.add(p.slice(i, i + 3));
  return out;
}

/**
 * Kemiripan label ternormalisasi, 0..1. Sama → 1; beda token pengubah (tidak,
 * sangat, …) → 0 (jangan pernah cocokkan "puas"↔"tidak puas"); satu himpunan token
 * (tanpa kata generik) termuat di yang lain → 0,9 ("gerindra" ⊂ "partai gerindra");
 * selain itu koefisien Dice trigram huruf.
 */
function labelSimilarity(normA, normB) {
  const a = String(normA == null ? '' : normA);
  const b = String(normB == null ? '' : normB);
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = new Set(a.split(' '));
  const tb = new Set(b.split(' '));
  for (const t of ta) if (!tb.has(t) && MODIFIERS.has(t)) return 0;
  for (const t of tb) if (!ta.has(t) && MODIFIERS.has(t)) return 0;
  const ga = [...ta].filter((t) => !GENERIC.has(t));
  const gb = [...tb].filter((t) => !GENERIC.has(t));
  if (ga.length && gb.length) {
    const sa = new Set(ga);
    const sb = new Set(gb);
    if (ga.every((t) => sb.has(t)) || gb.every((t) => sa.has(t))) return 0.9;
  }
  const A = trigrams(a);
  const B = trigrams(b);
  let shared = 0;
  for (const g of A) if (B.has(g)) shared += 1;
  return round3((2 * shared) / (A.size + B.size));
}

module.exports = {
  STOPWORDS,
  normalizeQuestionText,
  contentTokens,
  tokensMatch,
  softJaccard,
  textSimilarity,
  levenshtein,
  normalizeLabel,
  nonsubstantiveTag,
  labelSimilarity,
};
