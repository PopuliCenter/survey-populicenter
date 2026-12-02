/**
 * Fungsi murni tab Tabel Silang (PLAN §5 WP6; bentuk = data §1, C21).
 *
 * crosstabs = { low_n_threshold, min_n_display, mark_low_n, show_dividers,
 *               breakdowns: [{id, label, source}], targets: [{question_id, matrix_row,
 *               breakdown_ids, column_groups, title}] }
 * source = {kind:'question', question_id, groups, rest_label}
 *        | {kind:'province_region', question_id, scheme:'populi4'|'pulau7'|'custom', groups}
 *        | {kind:'age_bands', question_id, bands:[{label, min, max}]}
 * `target.breakdown_ids`: null = semua kategori pembanding (urutan breakdowns[]); [] = tidak ada.
 * `show_dividers` hanya disimpan bila false. Tidak ada `enabled` (itu slides.enabled.crosstabs).
 */
import { stableStringify } from '../hooks/useDeckPreview';
import { uniqueId } from '../waves/waveUtils';

export const CT_LIMITS = Object.freeze({ breakdowns: 10, targets: 30, groups: 20, bands: 10, label: 60, title: 120 });

export const DEFAULT_CROSSTABS = Object.freeze({
  low_n_threshold: 30,
  min_n_display: 0,
  mark_low_n: true,
  show_dividers: true,
  breakdowns: [],
  targets: [],
});

/** Jenis pertanyaan per jenis sumber (data §3.7). */
export const BREAKDOWN_TYPES = Object.freeze({
  question: ['single_choice', 'rating_scale'],
  province_region: ['indonesia_region', 'single_choice'],
  age_bands: ['numeric_scale', 'short_text', 'date'],
});
export const TARGET_TYPES = Object.freeze(['single_choice', 'multiple_choice', 'rating_scale', 'matrix']);

/** Kelompok usia bawaan templat (cadangan bila crosstab-sources belum termuat). */
export const DEFAULT_AGE_BANDS = Object.freeze([
  { label: '17-25 tahun', min: 17, max: 25 },
  { label: '26-35 tahun', min: 26, max: 35 },
  { label: '36-45 tahun', min: 36, max: 45 },
  { label: '46-55 tahun', min: 46, max: 55 },
  { label: '56 tahun ke atas', min: 56, max: null },
]);

export const SCHEME_LABELS = Object.freeze({
  populi4: '4 wilayah — Sumatera, Jawa bagian barat, Jawa bagian tengah/timur, Indonesia Timur',
  pulau7: '7 pulau besar',
  custom: 'Kustom',
});

export const CROSSTAB_COPY = Object.freeze({
  title: 'Tabulasi silang (INDIKATIF)',
  intro: 'Pilih kategori pembanding dan pertanyaan yang ingin dirinci. Setiap pasangan menjadi satu slide "KATEGORI …: INDIKATIF" dengan baris BASELINE (hasil keseluruhan).',
  empty: 'Belum ada tabel silang. Pilih pertanyaan yang ingin dibedah dan kategori pembedanya (mis. jenis kelamin, wilayah, usia). Hasilnya bersifat indikatif karena jumlah responden per kategori terbatas.',
  noSources: 'Tidak ada pertanyaan pilihan tunggal atau wilayah yang bisa dipakai sebagai kategori pembeda.',
  status: (on) => `Slide tabulasi silang: ${on ? 'Aktif' : 'Nonaktif'}`,
  statusLink: 'atur di Isi Laporan',
  count: (pairs, dividers) => (pairs > 0
    ? `Akan dibuat ${pairs} slide tabel silang${dividers ? ` + ${dividers} slide pembatas` : ''}.`
    : 'Belum ada pasangan tabel silang.'),
  targetsTitle: '1. Pertanyaan yang dirinci',
  breakdownsTitle: '2. Kategori pembanding',
  previewTitle: '3. Pratinjau tabel',
  suggest: 'Sarankan otomatis',
  suggestNone: 'Tidak ada saran baru.',
  suggestAdded: (k) => `${k} kategori pembanding ditambahkan.`,
  addBreakdown: '+ Kategori pembanding',
  lowN: 'n kecil',
  lowNTip: 'Angka untuk kategori ini tidak stabil; pertimbangkan menggabungkan kategori.',
  counting: 'Menghitung n…',
  previewLoading: 'Menghitung tabel…',
  previewEmpty: 'Pilih minimal satu pertanyaan dan satu kategori pembanding untuk melihat pratinjau tabel.',
  previewFail: (msg) => `Pratinjau tabel gagal: ${msg}.`,
  retry: 'Coba lagi',
  unclassified: (n) => `${n} responden tidak masuk kategori mana pun (kosong/di luar kelompok); tidak dihitung di baris tabel, tetap ada di BASELINE.`,
  tooManyRows: (k) => `${k} baris mungkin tidak muat di satu slide; gunakan pengelompokan.`,
  slideTitle: (label) => `Judul slide: ${breakdownTitle(label)}`,
  sameQuestion: 'sama dengan pertanyaan ini',
  narrativeLabel: 'Narasi tabel silang',
  narrativeOf: (label) => `Narasi ${label}`,
  showPair: 'Tampilkan',
  resetNarrative: 'Kembali ke narasi otomatis',
});

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
const clone = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/** Konfigurasi dengan bawaan terisi (tanpa mengubah masukan). */
export function readCrosstabs(raw) {
  const c = isObj(raw) ? raw : {};
  return {
    ...DEFAULT_CROSSTABS,
    ...c,
    show_dividers: c.show_dividers !== false,
    mark_low_n: c.mark_low_n !== false,
    breakdowns: Array.isArray(c.breakdowns) ? c.breakdowns.filter(isObj) : [],
    targets: Array.isArray(c.targets) ? c.targets.filter(isObj) : [],
  };
}

/** Bentuk banding (bawaan terisi) untuk deteksi perubahan semu. */
export function comparableCrosstabs(raw) {
  const c = readCrosstabs(raw);
  return {
    ...c,
    targets: c.targets.map((t) => ({
      question_id: t.question_id,
      matrix_row: t.matrix_row ?? null,
      breakdown_ids: Array.isArray(t.breakdown_ids) ? t.breakdown_ids : null,
      column_groups: t.column_groups ?? null,
      title: t.title ?? null,
    })),
  };
}

export function crosstabsIsDefault(raw) {
  return stableStringify(comparableCrosstabs(raw)) === stableStringify(comparableCrosstabs(undefined));
}

/** "KATEGORI JENIS KELAMIN: INDIKATIF". */
export function breakdownTitle(label) {
  const t = String(label == null ? '' : label).replace(/\s+/g, ' ').trim().toLocaleUpperCase('id-ID');
  return `KATEGORI ${t || '…'}: INDIKATIF`;
}

export function shortLabel(text, max = CT_LIMITS.label) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1).trimEnd()}…` : t;
}

/** Jenis sumber yang mungkin untuk jenis pertanyaan. */
export function kindsForType(type) {
  return Object.keys(BREAKDOWN_TYPES).filter((k) => BREAKDOWN_TYPES[k].includes(type) && !(k === 'province_region' && type === 'single_choice'));
}

/**
 * Sumber kategori yang layak: dari GET crosstab-sources bila ada, selain itu
 * dari pertanyaan bundel (tanpa saran). Bentuk: {question_id, text, type, options, kinds, suggestion}.
 */
export function eligibleSources(sourcesRes, bundleQuestions) {
  if (sourcesRes && Array.isArray(sourcesRes.sources)) return sourcesRes.sources.filter((s) => s && s.question_id);
  return (Array.isArray(bundleQuestions) ? bundleQuestions : [])
    .map((q) => ({ question_id: q.id, text: q.text, type: q.type, options: q.options, kinds: kindsForType(q.type), suggestion: null }))
    .filter((s) => s.kinds.length > 0);
}

/** Pertanyaan yang bisa dirinci: {question_id, text, type, matrix_rows}. */
export function eligibleTargets(sourcesRes, bundleQuestions) {
  if (sourcesRes && Array.isArray(sourcesRes.targets)) return sourcesRes.targets.filter((t) => t && t.question_id);
  return (Array.isArray(bundleQuestions) ? bundleQuestions : [])
    .filter((q) => TARGET_TYPES.includes(q.type))
    .map((q) => ({
      question_id: q.id,
      text: q.text,
      type: q.type,
      // Cermin backend categories.matrixRows: baris objek → label (atau value).
      matrix_rows: q.type === 'matrix' && isObj(q.options) && Array.isArray(q.options.rows)
        ? q.options.rows.map((r) => (isObj(r) ? String(r.label ?? r.value) : String(r)))
        : null,
    }));
}

/** Opsi sumber {key,label} untuk pengelompokan opsi. */
export function sourceOptions(source) {
  const opts = source && Array.isArray(source.options) ? source.options : null;
  if (opts) {
    return opts.filter((o) => o && o.value !== undefined && o.value !== null).map((o) => ({ key: String(o.value), label: String(o.label ?? o.value) }));
  }
  if (source && source.type === 'rating_scale' && isObj(source.options)) {
    const { min, max } = source.options;
    if (Number.isInteger(min) && Number.isInteger(max) && max >= min && max - min <= 100) {
      const out = [];
      for (let i = min; i <= max; i += 1) out.push({ key: String(i), label: String(i) });
      return out;
    }
  }
  return [];
}

/** Sumber bawaan untuk satu jenis. */
export function defaultSource(kind, questionId, defaultAgeBands = DEFAULT_AGE_BANDS) {
  if (kind === 'province_region') return { kind, question_id: questionId, scheme: 'populi4', groups: null };
  if (kind === 'age_bands') return { kind, question_id: questionId, bands: clone(defaultAgeBands) };
  return { kind: 'question', question_id: questionId, groups: null, rest_label: null };
}

/**
 * Kategori pembanding baru dari satu sumber. Saran server (mis. bd_gender,
 * pengelompokan pendidikan) dipakai bila jenisnya sama dan id-nya belum terpakai.
 */
export function newBreakdown(src, { kind, takenIds, defaultAgeBands } = {}) {
  const taken = takenIds instanceof Set ? takenIds : new Set(takenIds || []);
  const k = kind || (Array.isArray(src.kinds) && src.kinds[0]) || kindsForType(src.type)[0] || 'question';
  const sug = src.suggestion && src.suggestion.source && src.suggestion.source.kind === k ? src.suggestion : null;
  const id = sug && sug.id && !taken.has(sug.id) ? sug.id : uniqueId('bd', taken);
  const source = sug ? clone(sug.source) : defaultSource(k, src.question_id, defaultAgeBands);
  return { id, label: shortLabel(sug && sug.label ? sug.label : src.text), source };
}

/** Nama otomatis kategori dari sumbernya (nama saran server, selain itu teks pertanyaan). */
export function autoBreakdownLabel(src) {
  if (!src) return '';
  return shortLabel(src.suggestion && src.suggestion.label ? src.suggestion.label : src.text);
}

/**
 * Ganti pertanyaan sumber satu kategori: sumber baru memakai saran server bila
 * jenisnya cocok (selain itu bawaan jenis pertama). Nama ikut berganti hanya bila
 * nama lama masih nama otomatis sumber lama (atau kosong) — nama yang diketik
 * pengguna dipertahankan.
 */
export function switchBreakdownSource(bd, oldSrc, newSrc, defaultAgeBands = DEFAULT_AGE_BANDS) {
  const k = (Array.isArray(newSrc.kinds) && newSrc.kinds[0]) || kindsForType(newSrc.type)[0] || 'question';
  const sug = newSrc.suggestion && newSrc.suggestion.source && newSrc.suggestion.source.kind === k ? newSrc.suggestion.source : null;
  const source = sug ? clone(sug) : defaultSource(k, newSrc.question_id, defaultAgeBands);
  const cur = String((bd && bd.label) || '').trim();
  const wasAuto = !cur || (!!oldSrc && (cur === autoBreakdownLabel(oldSrc) || cur === shortLabel(oldSrc.text)));
  return { ...bd, label: wasAuto ? autoBreakdownLabel(newSrc) : bd.label, source };
}

/**
 * "Sarankan otomatis": tambahkan saran yang id-nya belum ada & pertanyaannya
 * belum dipakai kategori lain. Tidak pernah menimpa kategori yang sudah ada.
 * @returns {{ next: object, added: object[] }}
 */
export function suggestFromSources(raw, sources) {
  const c = isObj(raw) ? raw : {};
  const breakdowns = Array.isArray(c.breakdowns) ? c.breakdowns.slice() : [];
  const ids = new Set(breakdowns.map((b) => b.id));
  const usedQ = new Set(breakdowns.map((b) => b.source && b.source.question_id).filter(Boolean));
  const targetQ = new Set((Array.isArray(c.targets) ? c.targets : []).map((t) => t.question_id));
  const added = [];
  for (const s of Array.isArray(sources) ? sources : []) {
    if (breakdowns.length >= CT_LIMITS.breakdowns) break;
    const sug = s && s.suggestion;
    if (!sug || !sug.id || !sug.source) continue;
    if (ids.has(sug.id) || usedQ.has(sug.source.question_id) || targetQ.has(sug.source.question_id)) continue;
    const bd = { id: sug.id, label: shortLabel(sug.label || s.text), source: clone(sug.source) };
    breakdowns.push(bd);
    added.push(bd);
    ids.add(bd.id);
    usedQ.add(sug.source.question_id);
  }
  return { next: added.length ? { ...c, breakdowns } : c, added };
}

/** Pasangan yang pertanyaannya sama (server melewatinya). */
export function selfPair(target, bd) {
  return !!(target && bd && bd.source && bd.source.question_id === target.question_id);
}

/** id kategori efektif untuk satu target (null = semua), urut breakdowns[]. */
export function effectiveBreakdownIds(target, breakdowns) {
  const all = (breakdowns || []).map((b) => b.id);
  if (!target || !Array.isArray(target.breakdown_ids)) return all;
  const set = new Set(target.breakdown_ids);
  return all.filter((id) => set.has(id));
}

/** Nyalakan/matikan satu kategori untuk target; semua menyala lagi → null (ikut kategori baru). */
export function toggleTargetBreakdown(target, bdId, on, breakdowns) {
  const all = (breakdowns || []).map((b) => b.id);
  const cur = new Set(effectiveBreakdownIds(target, breakdowns));
  if (on) cur.add(bdId);
  else cur.delete(bdId);
  const ids = all.filter((id) => cur.has(id));
  return { ...target, breakdown_ids: ids.length === all.length ? null : ids };
}

/** Jumlah slide: pasangan (tanpa pasangan pertanyaan-sama) & pembatas per target berpasangan. */
export function pairCount(raw) {
  const c = readCrosstabs(raw);
  const byId = new Map(c.breakdowns.map((b) => [b.id, b]));
  let pairs = 0;
  let withPairs = 0;
  for (const t of c.targets) {
    const n = effectiveBreakdownIds(t, c.breakdowns).filter((id) => !selfPair(t, byId.get(id))).length;
    pairs += n;
    if (n > 0) withPairs += 1;
  }
  return { pairs, dividers: c.show_dividers ? withPairs : 0 };
}

/** Status blok slide tabel silang: pilihan eksplisit di Isi Laporan, atau otomatis. */
export function crosstabSlidesActive(draft) {
  const explicit = draft && isObj(draft.slides) && isObj(draft.slides.enabled) ? draft.slides.enabled.crosstabs : undefined;
  const c = readCrosstabs(draft && draft.crosstabs);
  const auto = c.targets.length > 0 && c.breakdowns.length > 0;
  return { active: typeof explicit === 'boolean' ? explicit : auto, explicit: typeof explicit === 'boolean' };
}

/** Pindahkan elemen i ke atas/bawah. */
export function moveIndex(list, i, dir) {
  const j = dir === 'up' ? i - 1 : i + 1;
  if (!Array.isArray(list) || i < 0 || i >= list.length || j < 0 || j >= list.length) return list;
  const next = list.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

// ── Kelompok anggota (opsi / provinsi) ────────────────────────────────────────

/** Indeks kelompok pemilik anggota, atau -1. */
export function memberOwner(groups, member, field = 'values') {
  return (groups || []).findIndex((g) => Array.isArray(g && g[field]) && g[field].includes(member));
}

/**
 * Centang/lepas anggota di kelompok `gi`. Mencentang anggota yang sudah ada di
 * kelompok lain MEMINDAHKANNYA (satu anggota hanya di satu kelompok).
 */
export function setMember(groups, gi, member, on, field = 'values') {
  return (groups || []).map((g, i) => {
    const list = Array.isArray(g[field]) ? g[field] : [];
    if (i === gi) {
      if (on) return list.includes(member) ? g : { ...g, [field]: [...list, member] };
      return { ...g, [field]: list.filter((m) => m !== member) };
    }
    return on && list.includes(member) ? { ...g, [field]: list.filter((m) => m !== member) } : g;
  });
}

/**
 * Masalah pengelompokan opsi: opsi di dua kelompok (galat), nama kosong (galat),
 * opsi belum berkelompok (petunjuk; dihitung "Lainnya" bila rest_label diisi).
 */
export function groupValueIssues(groups, options) {
  const labelOf = new Map((options || []).map((o) => [o.key, o.label]));
  const seen = new Map();
  const errors = [];
  (groups || []).forEach((g, gi) => {
    if (!String((g && g.label) || '').trim()) errors.push({ index: gi, message: 'Nama kelompok wajib diisi' });
    for (const v of (g && g.values) || []) {
      if (seen.has(v) && seen.get(v) !== gi) errors.push({ index: gi, message: `Opsi '${labelOf.get(v) || v}' ada di dua kelompok` });
      else seen.set(v, gi);
    }
  });
  const ungrouped = (options || []).filter((o) => !seen.has(o.key)).map((o) => o.label);
  return { errors, ungrouped };
}

/**
 * Masalah wilayah kustom: provinsi di dua wilayah (galat), nama kosong (galat),
 * provinsi yang belum masuk wilayah mana pun (petunjuk).
 */
export function regionGroupIssues(groups, provinces) {
  const labelOf = new Map((provinces || []).map((p) => [p.key, p.label]));
  const seen = new Map();
  const errors = [];
  (groups || []).forEach((g, gi) => {
    if (!String((g && g.label) || '').trim()) errors.push({ index: gi, message: 'Nama wilayah wajib diisi' });
    for (const p of (g && g.provinces) || []) {
      if (seen.has(p) && seen.get(p) !== gi) errors.push({ index: gi, message: `Provinsi ${labelOf.get(p) || p} ada di dua wilayah` });
      else seen.set(p, gi);
    }
  });
  const missing = (provinces || []).filter((p) => !seen.has(p.key)).map((p) => p.label);
  return { errors, missing };
}

/** Salinan kelompok skema prasetel (untuk "Kustom"). */
export function copySchemeGroups(scheme) {
  return (scheme && Array.isArray(scheme.groups) ? scheme.groups : []).map((g) => ({
    label: g.label,
    note: g.note ?? null,
    provinces: Array.isArray(g.provinces) ? g.provinces.slice() : [],
  }));
}

/**
 * Masalah kelompok usia: rentang tidak valid (0 ≤ min ≤ 120; max kosong = ke
 * atas, selain itu min ≤ max ≤ 120), nama kosong, dan rentang tumpang tindih.
 */
export function ageBandIssues(bands) {
  const list = Array.isArray(bands) ? bands : [];
  const errors = [];
  const valid = [];
  list.forEach((b, i) => {
    const label = String((b && b.label) || '').trim();
    if (!label) errors.push({ index: i, message: 'Nama kelompok usia wajib diisi' });
    const min = b && b.min;
    const max = b && b.max;
    const okMin = Number.isInteger(min) && min >= 0 && min <= 120;
    const okMax = max === null || max === undefined || (Number.isInteger(max) && max <= 120 && okMin && max >= min);
    if (!okMin || !okMax) {
      errors.push({ index: i, message: `Rentang usia tidak valid: ${label || `baris ${i + 1}`}` });
      return;
    }
    valid.push({ i, label: label || `baris ${i + 1}`, min, max: max ?? Infinity });
  });
  const overlaps = [];
  for (let a = 0; a < valid.length; a += 1) {
    for (let b = a + 1; b < valid.length; b += 1) {
      const x = valid[a];
      const y = valid[b];
      if (x.min <= y.max && y.min <= x.max) {
        overlaps.push({ a: x.i, b: y.i, message: `Rentang usia tumpang tindih: ${x.label} dan ${y.label}` });
      }
    }
  }
  return { errors, overlaps };
}

/** Teks ketikan angka usia → int | null (kosong). NaN bila tidak valid. */
export function parseAgeInput(text) {
  const t = String(text == null ? '' : text).trim();
  if (t === '') return null;
  return /^\d{1,3}$/.test(t) ? Number(t) : NaN;
}

/** Tautan dalam ?ct=<qid>|<bdId>. */
export function parseCt(ct) {
  if (typeof ct !== 'string' || !ct.includes('|')) return null;
  const [qid, bd] = ct.split('|');
  return qid && bd ? { qid, bd } : null;
}

/** Kunci pasangan internal (matriks: baris ikut agar unik). */
export function pairKey(table) {
  const t = (table && table.target) || {};
  const b = (table && table.breakdown) || {};
  return `${t.question_id || ''}|${t.matrix_row || ''}|${b.id || ''}`;
}
