/**
 * report/config/fieldSpecs.js — registri isian sampul & metodologi (PLAN §3.2)
 * plus validasi nilai per jenis isian. Satu sumber untuk server, editor
 * (diserialkan ke bundle sebagai `field_specs`) dan resolver.
 *
 * Murni: tanpa DB, tanpa pptxgenjs.
 */
'use strict';

const {
  cleanText, parseIdNumber, isIsoDate, daysBetween, fmtCount, toJakartaYmd, roundHalfUp,
} = require('../format');
const { issue, fillMessage } = require('../contracts');

const BOTH = Object.freeze(['online', 'tatap_muka']);
const ONLINE = Object.freeze(['online']);
const TATAP = Object.freeze(['tatap_muka']);

/** Tipe pertanyaan yang bisa diagregasi (sama dengan aggregateResults.AGGREGATABLE_TYPES). */
const AGGREGATABLE_TYPES = Object.freeze([
  'single_choice', 'multiple_choice', 'rating_scale', 'numeric_scale', 'matrix', 'indonesia_region',
]);
const AGGREGATABLE_SET = new Set(AGGREGATABLE_TYPES);

/** questions[q].chart yang diizinkan per tipe (selain 'auto'), PLAN §3.1. */
const CHARTS_BY_TYPE = Object.freeze({
  single_choice: Object.freeze(['bar', 'line']),
  multiple_choice: Object.freeze(['bar', 'line']),
  rating_scale: Object.freeze(['bar', 'line', 'rating_table']),
  numeric_scale: Object.freeze(['bar']),
  matrix: Object.freeze([]),
  indonesia_region: Object.freeze(['bar']),
});

/** questions[q].sort yang diizinkan per tipe (selain 'auto'), PLAN §3.1. */
const SORTS_BY_TYPE = Object.freeze({
  single_choice: Object.freeze(['questionnaire', 'value']),
  multiple_choice: Object.freeze(['questionnaire', 'value']),
  rating_scale: Object.freeze(['questionnaire']),
  numeric_scale: Object.freeze(['questionnaire']),
  matrix: Object.freeze(['questionnaire']),
  indonesia_region: Object.freeze(['value']),
});

const TYPE_LABELS = Object.freeze({
  single_choice: 'pilihan tunggal',
  multiple_choice: 'pilihan ganda',
  rating_scale: 'skala penilaian',
  numeric_scale: 'skala angka',
  matrix: 'matriks',
  indonesia_region: 'wilayah',
});

const CHART_LABELS = Object.freeze({
  auto: 'Otomatis', bar: 'Batang', line: 'Garis tren', rating_table: 'Tabel skala 1–10',
});

const SORT_LABELS = Object.freeze({
  auto: 'Otomatis', questionnaire: 'Sesuai urutan kuesioner', value: 'Dari persentase terbesar',
});

function chartOptionsFor(type) {
  return ['auto', ...(CHARTS_BY_TYPE[type] || [])];
}

function sortOptionsFor(type) {
  return ['auto', ...(SORTS_BY_TYPE[type] || [])];
}

const spec = (s) => Object.freeze({ hideable: false, allowEmpty: false, ...s });

/** Isian sampul (group 'cover'). Peta sampul (cover.map) bukan Entry — lihat reportConfig.js. */
const COVER_FIELD_SPECS = Object.freeze([
  spec({
    group: 'cover', key: 'mode_label', kind: 'text', modes: BOTH, label: 'Label jenis survei',
    auto_kind: 'derived', allowEmpty: true, maxLength: 40,
    help: 'Kosongkan bila sampul tidak perlu label jenis survei.',
  }),
  spec({
    group: 'cover', key: 'title_lines', kind: 'lines', modes: BOTH, label: 'Judul sampul',
    auto_kind: 'derived', maxItems: 2, maxLength: 60, warnLength: 28,
    help: 'Maksimal 2 baris; ditampilkan huruf kapital.',
  }),
  spec({
    group: 'cover', key: 'client', kind: 'text', modes: BOTH, label: 'Klien',
    auto_kind: 'none', allowEmpty: true, maxLength: 120,
    help: 'Tampil di sampul di bawah judul.', placeholder: 'Mis. Dinas Contoh',
  }),
  spec({
    group: 'cover', key: 'period_text', kind: 'text', modes: BOTH, label: 'Teks periode di sampul',
    auto_kind: 'derived', maxLength: 60,
    help: "Ubah tanggalnya di tab Metodologi. Isi di sini hanya untuk teks khusus, mis. 'NOVEMBER 2026'.",
  }),
]);

/** Isian metodologi (group 'methodology'), urutan = urutan tampil di editor. */
const METHOD_FIELD_SPECS = Object.freeze([
  spec({
    group: 'methodology', key: 'title', kind: 'text', modes: BOTH, label: 'Judul slide metodologi',
    auto_kind: 'boilerplate', maxLength: 80,
  }),
  spec({
    group: 'methodology', key: 'sample_size', kind: 'int', modes: BOTH,
    label: Object.freeze({ online: 'Data masuk (responden)', tatap_muka: 'Jumlah sampel (responden)' }),
    auto_kind: 'data', min: 1, max: 1000000,
  }),
  spec({
    group: 'methodology', key: 'fieldwork_period', kind: 'daterange', modes: BOTH, label: 'Periode pengambilan data',
    auto_kind: 'data',
  }),
  spec({
    group: 'methodology', key: 'province_count', kind: 'int', modes: BOTH, label: 'Jumlah provinsi',
    auto_kind: 'data', hideable: true, min: 1, max: 38,
  }),
  spec({
    group: 'methodology', key: 'data_summary', kind: 'textarea', modes: ONLINE, label: 'Ringkasan data dan sampel',
    auto_kind: 'derived', hideable: true, maxLength: 400,
  }),
  spec({
    group: 'methodology', key: 'design_notes', kind: 'list', modes: ONLINE, label: 'Catatan desain survei',
    auto_kind: 'boilerplate', hideable: true, minItems: 1, maxItems: 8, maxLength: 400,
    help: 'Gunakan **tebal** dan *miring* untuk penekanan.',
  }),
  spec({
    group: 'methodology', key: 'population_sources', kind: 'list', modes: ONLINE, label: 'Sumber data target populasi',
    auto_kind: 'none', allowEmpty: true, maxItems: 8, maxLength: 400,
    placeholder: 'Mis. Usia: data kependudukan 2025',
  }),
  spec({
    group: 'methodology', key: 'population', kind: 'textarea', modes: TATAP, label: 'Populasi',
    auto_kind: 'boilerplate', hideable: true, maxLength: 600,
  }),
  spec({
    group: 'methodology', key: 'sampling_method', kind: 'textarea', modes: TATAP, label: 'Metode penarikan sampel',
    auto_kind: 'boilerplate', hideable: true, maxLength: 800,
  }),
  spec({
    group: 'methodology', key: 'coverage', kind: 'text', modes: TATAP, label: 'Cakupan wilayah',
    auto_kind: 'data', hideable: true, maxLength: 300,
  }),
  spec({
    group: 'methodology', key: 'confidence_level', kind: 'select', modes: TATAP, label: 'Tingkat kepercayaan',
    auto_kind: 'boilerplate', options: Object.freeze([90, 95, 99]),
  }),
  spec({
    group: 'methodology', key: 'moe', kind: 'pct', modes: TATAP, label: 'Margin of error',
    auto_kind: 'derived', hideable: true, min: 0.1, max: 20, decimals: 2,
    help: 'Otomatis: z × √(0,25/n) (z = 1,96 pada tingkat kepercayaan 95%); asumsi simple random sampling.',
  }),
  spec({
    group: 'methodology', key: 'interview_method', kind: 'textarea', modes: TATAP, label: 'Metode wawancara',
    auto_kind: 'boilerplate', hideable: true, maxLength: 600,
  }),
  spec({
    group: 'methodology', key: 'quality_control', kind: 'textarea', modes: BOTH, label: 'Kontrol kualitas',
    auto_kind: Object.freeze({ online: 'none', tatap_muka: 'boilerplate' }), hideable: true, maxLength: 800,
  }),
  spec({
    group: 'methodology', key: 'weighting_note', kind: 'textarea', modes: BOTH, label: 'Catatan pembobotan',
    auto_kind: 'none', allowEmpty: true, maxLength: 800,
    help: 'Persentase di laporan ini **tidak dibobot**. Isi hanya untuk penjelasan; kosongkan agar tidak tampil.',
  }),
  spec({
    group: 'methodology', key: 'extra_notes', kind: 'list', modes: BOTH, label: 'Catatan tambahan',
    auto_kind: 'none', allowEmpty: true, maxItems: 20, maxLength: 400,
    help: 'Poin tambahan di slide metodologi.',
  }),
  spec({
    group: 'methodology', key: 'wave_history', kind: 'toggle', modes: BOTH, label: 'Tabel riwayat gelombang',
    auto_kind: 'data', hideable: true,
  }),
  spec({
    group: 'methodology', key: 'sample_profile', kind: 'toggle', modes: BOTH, label: 'Tabel profil sampel',
    auto_kind: 'data', hideable: true,
  }),
  spec({
    group: 'methodology', key: 'province_table', kind: 'toggle', modes: BOTH, label: 'Tabel sebaran provinsi',
    auto_kind: 'data', hideable: true,
  }),
]);

const FIELD_SPECS = Object.freeze([...COVER_FIELD_SPECS, ...METHOD_FIELD_SPECS]);

const SPEC_INDEX = new Map(FIELD_SPECS.map((s) => [`${s.group}.${s.key}`, s]));

/** group 'cover' | 'methodology'. */
function specFor(group, key) {
  return SPEC_INDEX.get(`${group}.${key}`) || null;
}

/** Jalur config untuk group: cover → 'cover', methodology → 'methodology_fields'. */
function groupPath(group) {
  return group === 'cover' ? 'cover' : 'methodology_fields';
}

/** auto_kind sesuai mode (quality_control: online 'none', tatap 'boilerplate'). */
function autoKindFor(s, mode) {
  if (s.auto_kind && typeof s.auto_kind === 'object') return s.auto_kind[mode] || s.auto_kind.tatap_muka;
  return s.auto_kind;
}

/** Label isian untuk pesan (label per mode → pilih sesuai mode, bawaan tatap muka). */
function labelFor(s, mode) {
  if (s.label && typeof s.label === 'object') return s.label[mode] || s.label.tatap_muka || s.label.online;
  return s.label;
}

/** FIELD_SPECS → JSON polos untuk bundle editor. */
function serializeFieldSpecs() {
  return FIELD_SPECS.map((s) => JSON.parse(JSON.stringify(s)));
}

// ── Validasi nilai ───────────────────────────────────────────────────────────

const FIELD_MESSAGES = Object.freeze({
  ENTRY_INVALID: 'Format isian tidak valid.',
  TEXT_TOO_LONG: '{label}: maksimal {max} karakter (sekarang {len}).',
  INT_INVALID: '{label} harus bilangan bulat, mis. 1230 atau 1.230.',
  INT_RANGE: '{label} harus antara {min} dan {max}.',
  PCT_INVALID: 'Margin of error harus angka antara 0,1 dan 20 (persen), mis. 2,8.',
  PCT_RANGE: 'Margin of error harus angka antara 0,1 dan 20 (persen), mis. 2,8.',
  SELECT_INVALID: 'Tingkat kepercayaan harus 90, 95, atau 99 persen.',
  DATE_INVALID_START: 'Tanggal mulai tidak valid.',
  DATE_INVALID_END: 'Tanggal selesai tidak valid.',
  DATE_ORDER: 'Tanggal mulai harus sebelum atau sama dengan tanggal selesai.',
  DATE_SPAN: 'Rentang periode lebih dari 366 hari — periksa tahunnya.',
  DATE_YEAR: 'Tahun harus antara 2000 dan {max}.',
  LIST_TOO_MANY: 'Maksimal {max} poin.',
  LINES_TOO_MANY: 'Judul sampul maksimal 2 baris.',
});

function fieldError(code, path, params, msgKey) {
  return { error: issue(code, 'error', fillMessage(FIELD_MESSAGES[msgKey || code], params), { path }) };
}

function tooLong(s, path, label, len) {
  return fieldError('TEXT_TOO_LONG', path, { label, max: fmtCount(s.maxLength), len: fmtCount(len) });
}

/**
 * Validasi nilai mentah satu isian (methodology §5.1).
 * @returns {{value: *} | {empty: true} | {error: Issue}}
 *   path = jalur nilai, mis. 'methodology_fields.moe.value'.
 */
function validateFieldValue(s, raw, { path = '', mode = 'tatap_muka', now = new Date() } = {}) {
  const label = labelFor(s, mode);
  switch (s.kind) {
    case 'text':
    case 'textarea': {
      if (typeof raw !== 'string' && typeof raw !== 'number') return fieldError('ENTRY_INVALID', path);
      const t = cleanText(String(raw), { multiline: s.kind === 'textarea' });
      if (!t) return { empty: true };
      if (s.maxLength && t.length > s.maxLength) return tooLong(s, path, label, t.length);
      return { value: t };
    }
    case 'lines':
    case 'list': {
      const arr = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split('\n') : null);
      if (!arr) return fieldError('ENTRY_INVALID', path);
      const items = [];
      for (const it of arr) {
        if (it === null || it === undefined) continue;
        if (typeof it !== 'string' && typeof it !== 'number') return fieldError('ENTRY_INVALID', path);
        const t = cleanText(String(it), { multiline: false });
        if (!t) continue;
        if (s.maxLength && t.length > s.maxLength) return tooLong(s, path, label, t.length);
        items.push(t);
      }
      if (!items.length) return { empty: true };
      if (s.maxItems && items.length > s.maxItems) {
        return s.kind === 'lines'
          ? fieldError('LINES_TOO_MANY', path)
          : fieldError('LIST_TOO_MANY', path, { max: s.maxItems });
      }
      return { value: items };
    }
    case 'int': {
      if (raw === '' || (typeof raw === 'string' && !raw.trim())) return { empty: true };
      const n = parseIdNumber(raw, { integer: true });
      if (n === null) return fieldError('INT_INVALID', path, { label });
      if ((s.min !== undefined && n < s.min) || (s.max !== undefined && n > s.max)) {
        return fieldError('INT_RANGE', path, { label, min: fmtCount(s.min), max: fmtCount(s.max) });
      }
      return { value: n };
    }
    case 'pct': {
      if (raw === '' || (typeof raw === 'string' && !raw.trim())) return { empty: true };
      const n = parseIdNumber(raw);
      if (n === null) return fieldError('PCT_INVALID', path);
      const v = roundHalfUp(n, s.decimals === undefined ? 2 : s.decimals);
      if (v < s.min || v > s.max) return fieldError('PCT_RANGE', path);
      return { value: v };
    }
    case 'select': {
      if (raw === '' || raw === null) return { empty: true };
      const n = typeof raw === 'number' ? raw : parseIdNumber(String(raw).replace(/%$/, ''), { integer: true });
      if (n === null || !s.options.includes(n)) return fieldError('SELECT_INVALID', path);
      return { value: n };
    }
    case 'daterange': {
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return fieldError('ENTRY_INVALID', path);
      const start = typeof raw.start === 'string' ? raw.start.trim() : raw.start;
      const end = typeof raw.end === 'string' ? raw.end.trim() : raw.end;
      if (!start && !end) return { empty: true };
      if (!isIsoDate(start)) return fieldError('DATE_INVALID', `${path}.start`, null, 'DATE_INVALID_START');
      if (!isIsoDate(end)) return fieldError('DATE_INVALID', `${path}.end`, null, 'DATE_INVALID_END');
      if (start > end) return fieldError('DATE_ORDER', path);
      const nowYmd = toJakartaYmd(now) || new Date().toISOString().slice(0, 10);
      const maxYear = Number(nowYmd.slice(0, 4)) + 1;
      if (Number(start.slice(0, 4)) < 2000 || Number(end.slice(0, 4)) > maxYear) {
        return fieldError('DATE_YEAR', path, { max: maxYear });
      }
      if (daysBetween(start, end) > 366) return fieldError('DATE_SPAN', path);
      return { value: { start, end } };
    }
    case 'toggle':
      // Toggle hanya mengenal `hidden`; nilai diabaikan.
      return { empty: true };
    default:
      return fieldError('ENTRY_INVALID', path);
  }
}

function isAggregatableType(type) {
  return AGGREGATABLE_SET.has(type);
}

module.exports = {
  AGGREGATABLE_TYPES,
  isAggregatableType,
  CHARTS_BY_TYPE,
  SORTS_BY_TYPE,
  TYPE_LABELS,
  CHART_LABELS,
  SORT_LABELS,
  chartOptionsFor,
  sortOptionsFor,
  COVER_FIELD_SPECS,
  METHOD_FIELD_SPECS,
  FIELD_SPECS,
  FIELD_MESSAGES,
  specFor,
  groupPath,
  autoKindFor,
  labelFor,
  serializeFieldSpecs,
  validateFieldValue,
};
