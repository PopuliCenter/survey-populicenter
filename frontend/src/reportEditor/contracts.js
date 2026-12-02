/**
 * Kontrak bersama editor laporan (cermin PLAN §3 / backend utils/report/contracts.js).
 *
 * Tab, label pilihan, kunci slide & narasi, kelas gabung PUT, dan konstanta peta
 * sampul dipakai oleh semua bagian editor (WP5–WP7). Jangan menyalin nilainya.
 *
 * Props tab yang DIBEKUKAN (WP5 memasang tab dari WP6 & WP7):
 * @typedef {{ tab: 'sampul'|'metodologi'|'isi'|'gelombang'|'silang'|'pratinjau', q?: string, ct?: string, slide?: string }} EditorTarget
 *   `ct` = '<questionId>|<breakdownId>' (pasangan tabel silang); `slide` = kunci slide.
 * @typedef {{ surveyId: string, canEdit: boolean, bundle: object, draft: object,
 *             setKey: (key: 'waves'|'question_map'|'crosstabs', value: any) => void,
 *             onNavigate: (target: EditorTarget) => void,
 *             errors?: Record<string, string> }} WavesTabProps
 * @typedef {{ surveyId: string, canEdit: boolean, bundle: object, draft: object,
 *             setKey: (key: string, value: any) => void,
 *             setNarrative: (key: string, text: string|null, basisHash: string|null) => void,
 *             onNavigate: (target: EditorTarget) => void,
 *             errors?: Record<string, string> }} CrosstabTabProps
 *   `errors` (opsional, tambahan setelah WP0) = peta galat editor `{ fieldId: pesan }`
 *   (validasi klien, /resolve, dan 422 server); tab menampilkan yang menjadi miliknya
 *   (`waves*`/`question_map*`, atau `crosstabs*`/`narratives.xt:*`).
 * @typedef {{ surveyId: string, canEdit: boolean, draft: object, dirty: boolean,
 *             onNavigate: (target: EditorTarget) => void,
 *             onAutoTexts: (map: Record<string, {text: string, hash?: string}>) => void }} PreviewTabProps
 */

// ── Tab & tautan dalam ───────────────────────────────────────────────────────

export const TAB_IDS = Object.freeze(['sampul', 'metodologi', 'isi', 'gelombang', 'silang', 'pratinjau']);
export const DEFAULT_TAB = 'sampul';
export const TAB_LABELS = Object.freeze({
  sampul: 'Sampul & Umum',
  metodologi: 'Metodologi',
  isi: 'Isi Laporan',
  gelombang: 'Gelombang',
  silang: 'Tabel Silang',
  pratinjau: 'Pratinjau',
});

export function isTabId(t) {
  return TAB_IDS.includes(t);
}

/** Tab tak dikenal → 'sampul'. */
export function normalizeTab(t) {
  return isTabId(t) ? t : DEFAULT_TAB;
}

/**
 * Target navigasi `{ tab, q?, ct?, slide? }` → objek query (?tab=&q=&ct=&slide=).
 * Kunci kosong tidak ditulis.
 */
export function targetToParams(target) {
  const t = target || {};
  const out = { tab: normalizeTab(t.tab) };
  for (const k of ['q', 'ct', 'slide']) {
    if (typeof t[k] === 'string' && t[k]) out[k] = t[k];
  }
  return out;
}

/** URLSearchParams (atau objek biasa) → target `{ tab, q?, ct?, slide? }`. */
export function paramsToTarget(params) {
  const get = (k) => (params && typeof params.get === 'function' ? params.get(k) : params && params[k]) || null;
  const out = { tab: normalizeTab(get('tab')) };
  for (const k of ['q', 'ct', 'slide']) {
    const v = get(k);
    if (v) out[k] = v;
  }
  return out;
}

// ── Mode survei & label ──────────────────────────────────────────────────────

export const SURVEY_MODES = Object.freeze(['online', 'tatap_muka']);
export const MODE_LABELS = Object.freeze({ online: 'Survei online', tatap_muka: 'Survei tatap muka' });
export const METHOD_LABELS = Object.freeze({ online: 'Survei Online', tatap_muka: 'Survei Tatap Muka' });

export const QUESTION_TYPE_LABELS = Object.freeze({
  single_choice: 'Pilihan tunggal',
  multiple_choice: 'Pilihan ganda',
  rating_scale: 'Skala penilaian',
  numeric_scale: 'Skala angka',
  matrix: 'Matriks',
  indonesia_region: 'Wilayah',
});

/** Pilihan "Jenis grafik" (opsi per pertanyaan datang dari bundle.questions[].chart_options). */
export const CHART_LABELS = Object.freeze({
  auto: 'Otomatis',
  bar: 'Batang',
  line: 'Garis tren',
  rating_table: 'Tabel skala 1–10',
});

/** Pilihan "Urutan kategori". */
export const SORT_LABELS = Object.freeze({
  auto: 'Otomatis',
  questionnaire: 'Sesuai urutan kuesioner',
  value: 'Dari persentase terbesar',
});

// ── Blok slide ───────────────────────────────────────────────────────────────

export const MIDDLE_BLOCKS = Object.freeze(['methodology', 'profile', 'results', 'crosstabs']);
export const SLIDE_BLOCKS = Object.freeze(['cover', ...MIDDLE_BLOCKS, 'closing']);
export const BLOCK_LABELS = Object.freeze({
  cover: 'Sampul',
  methodology: 'Metodologi',
  profile: 'Profil responden',
  results: 'Hasil survei',
  crosstabs: 'Tabel silang',
  closing: 'Penutup',
});

// ── Kelas gabung PUT v2 (PLAN §3.1) ──────────────────────────────────────────

export const ENTRY_MERGE_KEYS = Object.freeze(['cover', 'methodology_fields', 'questions', 'narratives', 'narrative_meta']);
export const REPLACE_KEYS = Object.freeze([
  'mode', 'confidential', 'demographics', 'section_groups', 'slides', 'waves', 'question_map', 'crosstabs',
]);
export const SERVER_KEYS = Object.freeze(['version', 'rev', 'updated_at', 'updated_by', '_meta', 'sections', 'methodology']);

// ── Peta & gambar sampul ─────────────────────────────────────────────────────

/** Teks kredit peta — string PERSIS (PLAN §3.10). */
export const MAP_CREDIT = 'Peta: geoBoundaries — © kontributor OpenStreetMap (ODbL); BPS/OCHA (CC BY 3.0 IGO)';
export const COVER_ORANGE = 'F16022';
export const COVER_MAP_MODES = Object.freeze(['auto', 'nasional', 'provinsi', 'kabkota', 'none', 'custom']);
export const COVER_MAP_MODE_LABELS = Object.freeze({
  auto: 'Otomatis (ikuti cakupan survei)',
  nasional: 'Nasional (Indonesia)',
  provinsi: 'Provinsi…',
  kabkota: 'Kab/Kota…',
  none: 'Tanpa peta',
  custom: 'Gambar sendiri…',
});
export const COVER_MAP_MAX_CODES = 10;
export const COVER_IMAGE_TYPES = Object.freeze(['image/png', 'image/jpeg']);
export const COVER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

// ── Kunci slide & narasi (PLAN §3.8) ─────────────────────────────────────────

const FORBIDDEN_KEYS = ['__proto__', 'constructor', 'prototype'];
export const NARRATIVE_KEY_RE = /^(?:[A-Za-z0-9_-]{1,64}|xt:[A-Za-z0-9_-]{1,64}:[A-Za-z0-9_-]{1,40})$/;
export const NARRATIVE_SOFT_LIMIT = 480;

const part = (k) => (Number.isInteger(k) && k >= 2 ? `:p${k}` : '');

/** cover/methodology/closing adalah STRING; sisanya fungsi (identik dengan backend). */
export const slideKey = Object.freeze({
  cover: 'cover',
  methodology: 'methodology',
  closing: 'closing',
  profile: (k) => `profile:${k}`,
  section: (groupId) => `section:${groupId}`,
  question: (qid, k) => `q:${qid}${part(k)}`,
  xtDivider: (qid) => `xt-divider:${qid}`,
  crosstab: (qid, bd, k) => `xt:${qid}:${bd}${part(k)}`,
});

export const narrativeKey = Object.freeze({
  question: (qid) => String(qid),
  crosstab: (qid, bd) => `xt:${qid}:${bd}`,
});

export function isNarrativeKey(k) {
  if (typeof k !== 'string' || !NARRATIVE_KEY_RE.test(k)) return false;
  return !k.split(':').some((p) => FORBIDDEN_KEYS.includes(p));
}

/** 'q-5' → {kind:'question', questionId}; 'xt:q-5:bd_jk' → {kind:'crosstab', questionId, breakdownId}. */
export function parseNarrativeKey(k) {
  if (!isNarrativeKey(k)) return null;
  if (k.startsWith('xt:')) {
    const [, questionId, breakdownId] = k.split(':');
    return { kind: 'crosstab', questionId, breakdownId };
  }
  return { kind: 'question', questionId: k };
}

const SLIDE_KEY_PATTERNS = [
  [/^cover$/, () => ({ kind: 'cover' })],
  [/^methodology$/, () => ({ kind: 'methodology' })],
  [/^closing$/, () => ({ kind: 'closing' })],
  [/^profile:([1-9]\d*)$/, (m) => ({ kind: 'profile', index: Number(m[1]) })],
  [/^section:([A-Za-z0-9_-]{1,64})$/, (m) => ({ kind: 'section', groupId: m[1] })],
  [/^q:([A-Za-z0-9_-]{1,64})(?::p([2-9]|[1-9]\d+))?$/, (m) => ({ kind: 'question', questionId: m[1], part: m[2] ? Number(m[2]) : 1 })],
  [/^xt-divider:([A-Za-z0-9_-]{1,64})$/, (m) => ({ kind: 'xtDivider', questionId: m[1] })],
  [/^xt:([A-Za-z0-9_-]{1,64}):([A-Za-z0-9_-]{1,40})(?::p([2-9]|[1-9]\d+))?$/,
    (m) => ({ kind: 'crosstab', questionId: m[1], breakdownId: m[2], part: m[3] ? Number(m[3]) : 1 })],
];

/** Urai kunci slide → {kind, ...}; tidak dikenal → null. */
export function parseSlideKey(key) {
  if (typeof key !== 'string') return null;
  for (const [re, build] of SLIDE_KEY_PATTERNS) {
    const m = re.exec(key);
    if (m) return build(m);
  }
  return null;
}

/**
 * Tab editor untuk mengubah slide tertentu (tautan "Ubah di editor" di pratinjau):
 * sampul → sampul, metodologi → metodologi, tabel silang → silang, sisanya (termasuk
 * penutup, yang hanya bisa ditampilkan/disembunyikan di panel blok) → isi.
 */
export function editorTargetForSlide(key) {
  const p = parseSlideKey(key);
  if (!p) return { tab: 'pratinjau' };
  if (p.kind === 'cover') return { tab: 'sampul' };
  if (p.kind === 'methodology') return { tab: 'metodologi' };
  if (p.kind === 'crosstab') return { tab: 'silang', ct: `${p.questionId}|${p.breakdownId}` };
  if (p.kind === 'xtDivider') return { tab: 'silang' };
  if (p.kind === 'question') return { tab: 'isi', q: p.questionId };
  return { tab: 'isi' };
}

// ── Nada status & banner (komponen bersama) ──────────────────────────────────

export const STATUS_TONES = Object.freeze(['positive', 'warning', 'negative', 'neutral']);
export const BANNER_TONES = Object.freeze(['info', 'warning', 'error', 'readonly']);

/** Nama aset GET /public/report-assets/:name. */
export const REPORT_ASSET_NAMES = Object.freeze(['watermark', 'dots', 'logo']);
