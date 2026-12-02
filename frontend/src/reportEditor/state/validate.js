/**
 * Validasi klien untuk draft konfigurasi laporan.
 *
 * Aturannya mengikuti katalog galat server (methodology §5.1) dan FIELD_SPECS
 * dari bundel, supaya pengguna melihat kesalahan sebelum menekan Simpan. Server
 * tetap penentu akhir: galat 422 dan galat dari /resolve dipetakan ke isian yang
 * sama lewat `issuesToFieldMap`.
 *
 * Kunci isian (fieldId):
 *   'mode' · 'confidential' · 'cover.<key>' · 'methodology_fields.<key>' ·
 *   'section_groups.<groupId>' · 'questions.<qid>.<prop>' · 'narratives.<key>' · 'slides'
 */
import { isIsoDate, fmtCount } from '../format';
import { COVER_MAP_MODES, COVER_MAP_MAX_CODES } from '../contracts';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);
const isNum = (x) => typeof x === 'number' && Number.isFinite(x);

export const LIMITS = Object.freeze({
  groupTitle: 80,
  groupSubtitle: 120,
  groups: 30,
  questionTitle: 120,
  questionText: 500,
  narrative: 2000,
  confidentialText: 60,
});

/** Mode efektif: tanpa pilihan = tatap muka (PLAN C24). */
export function effectiveMode(draft) {
  return draft && draft.mode === 'online' ? 'online' : 'tatap_muka';
}

export function specLabel(spec, mode) {
  if (!spec) return '';
  const l = spec.label;
  if (l && typeof l === 'object') return l[mode] || l.tatap_muka || l.online || spec.key;
  return l || spec.key;
}

export function specAutoKind(spec, mode) {
  const k = spec && spec.auto_kind;
  if (k && typeof k === 'object') return k[mode] || 'none';
  return k || 'none';
}

export function isApplicable(spec, mode) {
  return !spec || !Array.isArray(spec.modes) || spec.modes.includes(mode);
}

/** Jalur Issue server ('methodology_fields.moe.value', 'section_groups[1].title') → fieldId. */
export function fieldIdForPath(path) {
  const parts = String(path == null ? '' : path).replace(/\[(\d+)\]/g, '.$1').split('.').filter(Boolean);
  if (!parts.length) return '';
  const [top, a, b] = parts;
  if (top === 'questions') return [top, a, b].filter(Boolean).join('.');
  if (top === 'narratives' || top === 'narrative_meta') {
    // kunci narasi tabel silang memuat titik dua, bukan titik — cukup potongan pertama
    return a === undefined ? top : `narratives.${a}`;
  }
  if (a === undefined) return top;
  return `${top}.${a}`;
}

/** Tab editor yang memuat isian itu (untuk lencana jumlah galat di tab). */
export function tabForField(fieldId) {
  const id = String(fieldId || '');
  const top = id.split('.')[0];
  if (top === 'mode' || top === 'cover' || top === 'confidential') return 'sampul';
  if (top === 'methodology_fields') return 'metodologi';
  if (top === 'narratives' || top === 'narrative_meta') return id.slice(top.length + 1).startsWith('xt:') ? 'silang' : 'isi';
  if (['demographics', 'section_groups', 'questions', 'slides'].includes(top)) return 'isi';
  if (top === 'waves' || top === 'question_map') return 'gelombang';
  if (top === 'crosstabs') return 'silang';
  return null;
}

/**
 * Issue[] → { fieldId: pesan } (pesan pertama per isian). Indeks bagian
 * diterjemahkan ke id bagian draft agar cocok dengan kartu yang tampil.
 */
export function issuesToFieldMap(issues, draft) {
  const out = {};
  for (const it of Array.isArray(issues) ? issues : []) {
    if (!it || (it.level && it.level !== 'error')) continue;
    let id = fieldIdForPath(it.path);
    const m = /^section_groups\.(\d+)$/.exec(id);
    if (m && draft && Array.isArray(draft.section_groups) && draft.section_groups[Number(m[1])]) {
      id = `section_groups.${draft.section_groups[Number(m[1])].id}`;
    }
    if (!id) id = '_';
    if (!(id in out)) out[id] = it.message || 'Isian tidak valid.';
  }
  return out;
}

/**
 * Target navigasi editor untuk jalur Issue: tab pemilik isian, plus pertanyaan
 * (`q`) atau pasangan tabel silang (`ct`) bila jalurnya menunjuk ke sana.
 * Jalur tanpa tab (mis. peringatan data tanpa `path`) → null.
 */
export function targetForPath(path) {
  const id = fieldIdForPath(path);
  const tab = tabForField(id);
  if (!tab) return null;
  const [top, key] = id.split('.');
  if (top === 'questions' && key) return { tab, q: key };
  if (top === 'narratives' && key) {
    if (!key.startsWith('xt:')) return { tab, q: key };
    const [, qid, bd] = key.split(':');
    return qid && bd ? { tab, ct: `${qid}|${bd}` } : { tab };
  }
  return { tab };
}

const issueKey = (it) => `${it.code || ''}|${it.path || ''}|${it.message || ''}`;

/**
 * Peringatan untuk ringkasan "hal perlu diperiksa sebelum mengunduh" (methodology §8.1).
 *
 * Sumber: peringatan data dari bundel (yang BUKAN hasil resolve — bagian itu
 * digantikan hasil resolve terbaru untuk draft) ditambah `liveWarnings` (resolve
 * terbaru, atau resolved bundel bagi pengguna lihat saja). Hanya level 'warning',
 * unik per (code, path, message). Peringatan peta sampul dari bundel dibuang bila
 * pilihan peta di draft sudah berubah — pratinjau peta menampilkan statusnya sendiri.
 *
 * @param {object} bundle
 * @param {object[]} liveWarnings
 * @param {{ mapChanged?: boolean }} [opts]
 * @returns {object[]} Issue[]
 */
export function reviewWarnings(bundle, liveWarnings, { mapChanged = false } = {}) {
  const b = isPlainObject(bundle) ? bundle : {};
  const fromResolve = new Set(
    (b.resolved && Array.isArray(b.resolved.warnings) ? b.resolved.warnings : []).filter(Boolean).map(issueKey),
  );
  const data = (Array.isArray(b.warnings) ? b.warnings : []).filter((w) => w
    && !fromResolve.has(issueKey(w))
    && !(mapChanged && String(w.path || '').startsWith('cover.map')));
  const out = [];
  const seen = new Set();
  for (const w of [...data, ...(Array.isArray(liveWarnings) ? liveWarnings : [])]) {
    if (!w || w.level !== 'warning' || !w.message) continue;
    const k = issueKey(w);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(w);
  }
  return out;
}

/**
 * Galat milik satu tab: `[{ id, message }]` urut fieldId (sama dengan sumber lencana
 * jumlah galat di tab, `countByTab`). Dipakai tab yang tidak punya isian per kunci
 * (Gelombang, Tabel Silang) agar galat yang menghalangi Simpan tetap terlihat.
 */
export function errorsForTab(errorMap, tab) {
  return Object.keys(errorMap || {})
    .filter((id) => tabForField(id) === tab)
    .sort()
    .map((id) => ({ id, message: errorMap[id] }));
}

/**
 * Pesan `details[]` respons 422 yang unik (urutan server), untuk banner "Gagal
 * menyimpan" — termasuk galat pada isian yang tidak punya tempat di formulir.
 */
export function detailMessages(details) {
  const out = [];
  for (const d of Array.isArray(details) ? details : []) {
    const m = d && typeof d.message === 'string' ? d.message.trim() : '';
    if (m && !out.includes(m)) out.push(m);
  }
  return out;
}

/** { fieldId: pesan } → { tab: jumlah }. */
export function countByTab(errorMap) {
  const out = {};
  for (const id of Object.keys(errorMap || {})) {
    const tab = tabForField(id);
    if (tab) out[tab] = (out[tab] || 0) + 1;
  }
  return out;
}

// ── Isian ber-spec (sampul & metodologi) ─────────────────────────────────────

/**
 * Nilai manual yang kosong (teks kosong, daftar tanpa poin berisi, periode tanpa
 * tanggal). Bukan galat (methodology §8.2): server membuang nilainya saat Simpan,
 * jadi isian kembali otomatis — editor cukup memberi petunjuk "Kosong = …".
 * Pengecualian: label mode sampul (allowEmpty) menyimpan "" = tanpa label.
 */
export function isBlankValue(kind, value) {
  if (typeof value === 'string') return !value.trim();
  if (Array.isArray(value)) return !value.some((x) => typeof x === 'string' && x.trim());
  if (kind === 'daterange' && isPlainObject(value)) return !value.start && !value.end;
  return false;
}

function checkText(spec, label, value) {
  if (typeof value !== 'string') return `${label}: format isian tidak valid.`;
  const len = value.length;
  if (!value.trim()) return null;
  if (spec.maxLength && len > spec.maxLength) return `${label}: maksimal ${fmtCount(spec.maxLength)} karakter (sekarang ${fmtCount(len)}).`;
  return null;
}

function checkInt(spec, label, value) {
  if (!Number.isInteger(value)) return `${label} harus bilangan bulat, mis. 1230 atau 1.230.`;
  if ((isNum(spec.min) && value < spec.min) || (isNum(spec.max) && value > spec.max)) {
    return `${label} harus antara ${fmtCount(spec.min)} dan ${fmtCount(spec.max)}.`;
  }
  return null;
}

function checkPct(spec, label, value) {
  const min = isNum(spec.min) ? spec.min : 0.1;
  const max = isNum(spec.max) ? spec.max : 20;
  const dec = isNum(spec.decimals) ? spec.decimals : 2;
  const okDec = isNum(value) && Math.abs(value * 10 ** dec - Math.round(value * 10 ** dec)) < 1e-6;
  if (!isNum(value) || value < min || value > max || !okDec) {
    const fmt = (x) => String(x).replace('.', ',');
    return `${label} harus angka antara ${fmt(min)} dan ${fmt(max)} (persen), mis. 2,8.`;
  }
  return null;
}

function checkSelect(spec, label, value) {
  const opts = Array.isArray(spec.options) ? spec.options : [];
  if (!opts.some((o) => o === value || (o && typeof o === 'object' && o.value === value))) {
    if (spec.key === 'confidence_level') return 'Tingkat kepercayaan harus 90, 95, atau 99 persen.';
    return `${label}: pilihan tidak valid.`;
  }
  return null;
}

function checkDateRange(value, now) {
  if (isBlankValue('daterange', value)) return null;
  if (!isPlainObject(value) || !isIsoDate(value.start) || !isIsoDate(value.end)) return 'Tanggal mulai/selesai tidak valid.';
  if (value.start > value.end) return 'Tanggal mulai harus sebelum atau sama dengan tanggal selesai.';
  const days = (Date.parse(`${value.end}T00:00:00Z`) - Date.parse(`${value.start}T00:00:00Z`)) / 86400000;
  if (days > 366) return 'Rentang periode lebih dari 366 hari — periksa tahunnya.';
  const maxYear = new Date(now).getUTCFullYear() + 1;
  const y1 = Number(value.start.slice(0, 4));
  const y2 = Number(value.end.slice(0, 4));
  if (y1 < 2000 || y2 > maxYear) return `Tahun harus antara 2000 dan ${maxYear}.`;
  return null;
}

function checkList(spec, label, value) {
  if (!Array.isArray(value) || value.some((x) => typeof x !== 'string')) return `${label}: format isian tidak valid.`;
  if (isBlankValue('list', value)) return null;
  if (isNum(spec.maxItems) && value.length > spec.maxItems) return `Maksimal ${spec.maxItems} poin.`;
  if (spec.maxLength) {
    const i = value.findIndex((x) => x.length > spec.maxLength);
    if (i >= 0) return `Poin ${i + 1}: maksimal ${fmtCount(spec.maxLength)} karakter (sekarang ${fmtCount(value[i].length)}).`;
  }
  return null;
}

function checkLines(spec, value) {
  if (!Array.isArray(value) || value.some((x) => typeof x !== 'string')) return 'Judul sampul: format isian tidak valid.';
  const max = isNum(spec.maxItems) ? spec.maxItems : 2;
  if (value.length > max) return `Judul sampul maksimal ${max} baris.`;
  if (isBlankValue('lines', value)) return null;
  if (spec.maxLength) {
    const i = value.findIndex((x) => x.length > spec.maxLength);
    if (i >= 0) return `Baris ${i + 1} judul: maksimal ${spec.maxLength} karakter (sekarang ${value[i].length}).`;
  }
  return null;
}

/** Galat untuk satu entri {value?, hidden?} menurut spec-nya; null bila sah. */
export function validateEntry(spec, entry, { mode = 'tatap_muka', now = Date.now() } = {}) {
  if (!spec || !isPlainObject(entry) || entry.value === undefined) return null;
  const label = specLabel(spec, mode);
  const v = entry.value;
  switch (spec.kind) {
    case 'text':
    case 'textarea':
      return checkText(spec, label, v);
    case 'int':
      return checkInt(spec, label, v);
    case 'pct':
      return checkPct(spec, label, v);
    case 'select':
      return checkSelect(spec, label, v);
    case 'daterange':
      return checkDateRange(v, now);
    case 'list':
      return checkList(spec, label, v);
    case 'lines':
      return checkLines(spec, v);
    default:
      return null;
  }
}

/** Galat peta sampul (PLAN §3.1 CoverMapConfig); null bila sah atau otomatis. */
export function validateCoverMap(map) {
  if (map === undefined || map === null) return null;
  if (!isPlainObject(map) || !COVER_MAP_MODES.includes(map.mode)) return 'Pilihan peta sampul tidak dikenal.';
  if (map.mode === 'provinsi' || map.mode === 'kabkota') {
    const codes = Array.isArray(map.codes) ? map.codes : [];
    if (codes.length < 1 || codes.length > COVER_MAP_MAX_CODES) return 'Pilih minimal satu wilayah (maks. 10).';
  }
  if (map.mode === 'custom' && !(map.image && map.image.key)) return 'Unggah gambar peta terlebih dahulu.';
  return null;
}

/**
 * Validasi seluruh draft.
 *
 * @param {object} draft
 * @param {{ fieldSpecs?: object[], questions?: object[], now?: number }} ctx
 * @returns {{ errors: Record<string,string>, warnings: Record<string,string> }}
 */
export function validateDraft(draft, ctx = {}) {
  const errors = {};
  const warnings = {};
  if (!isPlainObject(draft)) return { errors, warnings };
  const now = ctx.now ?? Date.now();
  const mode = effectiveMode(draft);
  const specs = Array.isArray(ctx.fieldSpecs) ? ctx.fieldSpecs : [];

  if (draft.mode !== undefined && draft.mode !== 'online' && draft.mode !== 'tatap_muka') {
    errors.mode = 'Mode survei harus "online" atau "tatap_muka".';
  }

  for (const spec of specs) {
    const groupKey = spec.group === 'cover' ? 'cover' : 'methodology_fields';
    const entry = isPlainObject(draft[groupKey]) ? draft[groupKey][spec.key] : undefined;
    const msg = validateEntry(spec, entry, { mode, now });
    if (msg) errors[`${groupKey}.${spec.key}`] = msg;
  }

  const mapMsg = validateCoverMap(isPlainObject(draft.cover) ? draft.cover.map : undefined);
  if (mapMsg) errors['cover.map'] = mapMsg;

  if (isPlainObject(draft.confidential) && typeof draft.confidential.text === 'string'
    && draft.confidential.text.length > LIMITS.confidentialText) {
    errors.confidential = `Teks label maksimal ${LIMITS.confidentialText} karakter.`;
  }

  const groups = Array.isArray(draft.section_groups) ? draft.section_groups : [];
  if (groups.length > LIMITS.groups) errors.section_groups = `Maksimal ${LIMITS.groups} bagian.`;
  for (const g of groups) {
    if (!g) continue;
    const id = `section_groups.${g.id}`;
    const title = typeof g.title === 'string' ? g.title : '';
    if (!title.trim()) errors[id] = 'Nama bagian wajib diisi.';
    else if (title.length > LIMITS.groupTitle) errors[id] = `Nama bagian maksimal ${LIMITS.groupTitle} karakter.`;
    else if (typeof g.subtitle === 'string' && g.subtitle.length > LIMITS.groupSubtitle) {
      errors[id] = `Subjudul maksimal ${LIMITS.groupSubtitle} karakter.`;
    }
  }

  const qById = new Map((Array.isArray(ctx.questions) ? ctx.questions : []).map((q) => [q.id, q]));
  for (const [qid, s] of Object.entries(isPlainObject(draft.questions) ? draft.questions : {})) {
    if (!isPlainObject(s)) continue;
    // Judul/teks kosong bukan galat: server membuangnya saat Simpan (kembali otomatis).
    if (typeof s.title === 'string' && s.title.trim()) {
      if (s.title.length > LIMITS.questionTitle) errors[`questions.${qid}.title`] = `Judul slide maksimal ${LIMITS.questionTitle} karakter.`;
      else if (s.title.length > 60) warnings[`questions.${qid}.title`] = 'Judul panjang akan menjadi 2 baris.';
    }
    if (typeof s.question_text === 'string' && s.question_text.trim()) {
      if (s.question_text.length > LIMITS.questionText) {
        errors[`questions.${qid}.question_text`] = `Teks pertanyaan maksimal ${fmtCount(LIMITS.questionText)} karakter.`;
      }
    }
    const q = qById.get(qid);
    if (q && s.chart !== undefined && Array.isArray(q.chart_options) && !q.chart_options.includes(s.chart)) {
      errors[`questions.${qid}.chart`] = 'Jenis grafik ini tidak tersedia untuk pertanyaan ini.';
    }
    if (q && s.sort !== undefined && Array.isArray(q.sort_options) && !q.sort_options.includes(s.sort)) {
      errors[`questions.${qid}.sort`] = 'Urutan ini tidak tersedia untuk pertanyaan ini.';
    }
  }

  for (const [key, text] of Object.entries(isPlainObject(draft.narratives) ? draft.narratives : {})) {
    if (typeof text !== 'string') continue;
    if (!text.trim()) errors[`narratives.${key}`] = 'Narasi kosong. Tulis narasi atau kembali ke narasi otomatis.';
    else if (text.length > LIMITS.narrative) {
      errors[`narratives.${key}`] = `Narasi maksimal ${fmtCount(LIMITS.narrative)} karakter (sekarang ${fmtCount(text.length)}).`;
    }
  }

  return { errors, warnings };
}
