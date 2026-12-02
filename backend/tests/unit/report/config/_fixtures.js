/**
 * Data sintetis bersama untuk tes WP2 (repo publik: hanya "Survei Contoh …", n = 1.230).
 */
'use strict';

const SID = 'f1c2a3b4-0000-4000-8000-000000000001';
const PREV = 'f1c2a3b4-0000-4000-8000-000000000002';
const OLDER = 'f1c2a3b4-0000-4000-8000-000000000003';

const opts = (...labels) => labels.map((label, i) => ({ value: String(i + 1), label }));

/** Pertanyaan survei contoh (urut order_index). */
const QUESTIONS = Object.freeze([
  { id: 'q-gender', type: 'single_choice', order_index: 0, text: 'Jenis kelamin responden', options: opts('Laki-laki', 'Perempuan') },
  { id: 'q-age', type: 'single_choice', order_index: 1, text: 'Kelompok usia responden', options: opts('17-25', '26-35', '36-45', '46+') },
  { id: 'q-prov', type: 'indonesia_region', order_index: 2, text: 'Provinsi tempat tinggal', options: null },
  { id: 'q-puas', type: 'single_choice', order_index: 3, text: 'Seberapa puas Anda dengan layanan publik?', options: opts('Sangat puas', 'Puas', 'Tidak puas', 'Sangat tidak puas') },
  { id: 'q-rating', type: 'rating_scale', order_index: 4, text: 'Nilai kinerja pelayanan (1-10)', options: { min: 1, max: 10 } },
  { id: 'q-matrix', type: 'matrix', order_index: 5, text: 'Penilaian aspek layanan', options: { rows: ['Kecepatan'], columns: ['Baik', 'Buruk'] } },
  { id: 'q-open', type: 'text', order_index: 6, text: 'Saran untuk layanan', options: null },
  { id: 'q-num', type: 'numeric_scale', order_index: 7, text: 'Usia (tahun)', options: { min: 17, max: 90 } },
].map((q) => Object.freeze(q)));

const SURVEY = Object.freeze({
  id: SID, title: 'Survei Contoh Kepuasan Layanan Publik', type: 'daerah', status: 'active',
  start_date: '2026-11-15T17:00:00.000Z', end_date: '2026-11-19T16:59:59.000Z', region_targets: [],
});

/** ReportStats sintetis (sama bentuknya dengan fixture WP0 stats.min.json). */
function stats(over = {}) {
  return {
    n_valid: 1230,
    excluded_count: 12,
    reviewed_count: 400,
    fieldwork: {
      source: 'responses', n: 1230, start_date: '2026-11-16', end_date: '2026-11-19',
      first_at: '2026-11-16T01:02:03.000Z', last_at: '2026-11-19T14:40:00.000Z',
      days: [], main_range: { start_date: '2026-11-16', end_date: '2026-11-19' }, outliers: [],
    },
    schedule: { start: '2026-11-16', end: '2026-11-19' },
    province: {
      question_id: 'q-prov', count: 3,
      provinces: [
        { key: 'JAWA BARAT', label: 'Jawa Barat', n: 500 },
        { key: 'JAWA TENGAH', label: 'Jawa Tengah', n: 430 },
        { key: 'JAKARTA', label: 'DKI Jakarta', n: 300 },
      ],
      unknown: [],
    },
    target: { total: 1200, source: 'quota' },
    design: { rt_selection: true, rt_selection_count: 2, gender_parity: true, verifications: ['audio', 'gps'] },
    ...over,
  };
}

module.exports = { SID, PREV, OLDER, QUESTIONS, SURVEY, stats };
