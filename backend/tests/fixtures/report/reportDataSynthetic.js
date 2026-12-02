/**
 * Fixture SINTETIS lapisan data laporan v2 (WP1; PLAN §5 WP1, data §9.14).
 *
 *   syntheticDatabase({ waves, crosstabs, n, seed })  → isi "DB" dalam memori:
 *       { surveyId, surveys, questions, responses, answers }
 *   syntheticReportData({ waves, crosstabs, n, seed, include }) → ReportData (PLAN §3.3)
 *       dibangun SINKRON lewat jalur murni yang sama dengan buildReportData
 *       (prepareReportInputs → planWaves → createReportPlan → finish), tanpa DB.
 *
 * Semua isi buatan (repo publik): "Survei Contoh …", "Partai A–G", UUID
 * f1c2a3b4-…, jawaban dari PRNG berbenih (mulberry32) sehingga deterministik.
 * Dipakai tes WP1 (paritas pengemudi DB vs jalur murni), tes model WP4, dan
 * smoke pipeline WP8.
 */
'use strict';

const {
  prepareReportInputs, planWaves, createReportPlan,
} = require('../../../src/utils/report/data/buildReportData');

const SURVEY_ID = 'f1c2a3b4-0000-4000-8000-000000000001';
const GENERATED_AT = '2026-11-21T03:20:00.000Z';
const WIB_MS = 7 * 3600 * 1000;
const DAY_MS = 86400000;

/** PRNG berbenih (mulberry32). */
function mulberry32(seed) {
  let a = seed >>> 0;
  return function next() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickWeighted(rand, items, weights) {
  const total = weights.reduce((s, w) => s + w, 0);
  let x = rand() * total;
  for (let i = 0; i < items.length; i += 1) {
    x -= weights[i];
    if (x < 0) return items[i];
  }
  return items[items.length - 1];
}

const opt = (value, label) => ({ value: String(value), label });
const prevSurveyId = (w) => `f1c2a3b4-0000-4000-8000-${String(100 + w).padStart(12, '0')}`;

/** Jadwal gelombang: w = 0 survei ini; 1 = gelombang lalu terbaru; dst. */
function waveSchedule(w) {
  if (w === 0) return { start: '2026-11-16', days: 4 };
  if (w === 1) return { start: '2026-11-02', days: 4 }; // sebulan dengan survei ini → Nov I / Nov II
  const d = new Date(Date.UTC(2026, 10 - (w - 1), 12));
  return { start: d.toISOString().slice(0, 10), days: 4 };
}

const PROVINCES = [
  ['Jawa Barat', 18], ['Jawa Timur', 16], ['Jawa Tengah', 14], ['DKI Jakarta', 9], ['Banten', 6],
  ['D.I. Yogyakarta', 3], ['Sumatera Utara', 6], ['Sumatera Selatan', 4], ['Lampung', 4], ['Bali', 3],
  ['Sulawesi Selatan', 4], ['Kalimantan Timur', 3], ['Nusa Tenggara Timur', 2], ['Papua', 1],
  ['Luar Negeri', 0.2],
];

/** Definisi pertanyaan per gelombang (variasi kecil antar-gelombang untuk menguji pencocokan). */
function questionsFor(w, surveyId, totalWaves) {
  const p = w === 0 ? 'q' : `p${w}`;
  const oldest = w === totalWaves - 1 && w > 0;
  const qs = [
    { id: `${p}-gender`, text: 'Jenis kelamin responden', type: 'single_choice', options: [opt(1, 'Laki-laki'), opt(2, 'Perempuan')] },
    { id: `${p}-age`, text: 'Berapa usia Anda saat ini?', type: 'numeric_scale', options: { min: 17, max: 80 } },
    { id: `${p}-prov`, text: 'Provinsi tempat tinggal responden', type: 'indonesia_region', options: { level: 'regency' } },
    {
      id: `${p}-puas`,
      text: w === 0 ? 'Seberapa puas Anda terhadap layanan publik di daerah Anda?' : 'Seberapa puas Anda dengan layanan publik di daerah Anda?',
      type: 'single_choice',
      options: [opt(1, 'Sangat puas'), opt(2, 'Puas'), opt(3, 'Tidak puas'), opt(4, 'Sangat tidak puas'), opt(8, 'Tidak tahu')],
    },
    {
      id: `${p}-arah`,
      text: 'Bagaimana kondisi ekonomi rumah tangga Anda dibandingkan tahun lalu?',
      type: 'single_choice',
      options: w >= 2
        // Gelombang lama memisahkan DK & RF; gelombang ini menggabungkannya (banyak-ke-satu).
        ? [opt(1, 'Jauh lebih baik'), opt(2, 'Lebih baik'), opt(3, 'Sama saja'), opt(4, 'Lebih buruk'), opt(5, 'Jauh lebih buruk'), opt(8, 'Tidak tahu'), opt(9, 'Tidak menjawab')]
        : [opt(1, 'Jauh lebih baik'), opt(2, 'Lebih baik'), opt(3, 'Sama saja'), opt(4, 'Lebih buruk'), opt(5, 'Jauh lebih buruk'), opt(8, 'Tidak tahu/Tidak menjawab')],
    },
    {
      id: `${p}-partai`,
      text: 'Jika pemilu diadakan hari ini, partai mana yang akan Anda pilih?',
      type: 'single_choice',
      options: [
        ...['A', 'B', 'C', 'D', 'E', 'F'].map((x, i) => opt(i + 1, `Partai ${x}`)),
        ...(w >= 3 ? [] : [opt(7, 'Partai G')]), // Partai G baru muncul → null di gelombang lama
        ...(w === 2 ? [opt(10, 'Partai Lama')] : []), // tanpa padanan → option_unmatched
        opt(98, 'Belum memutuskan'), opt(99, 'Rahasia'),
      ],
    },
    {
      id: `${p}-media`,
      text: 'Dari mana Anda biasanya mendapatkan berita? (boleh lebih dari satu)',
      type: 'multiple_choice',
      allow_other: true,
      options: [opt('tv', 'Televisi'), opt('medsos', 'Media sosial'), opt('koran', 'Koran'), opt('radio', 'Radio')],
    },
    { id: `${p}-rating`, text: 'Berapa nilai Anda untuk kinerja pelayanan kelurahan (1-10)?', type: 'rating_scale', options: { min: 1, max: 10 } },
    {
      id: `${p}-matrix`,
      text: 'Bagaimana penilaian Anda terhadap fasilitas berikut?',
      type: 'matrix',
      options: { rows: ['Kebersihan', 'Keamanan', w === 1 ? 'Transportasi' : 'Transportasi umum'], columns: ['Baik', 'Cukup', 'Buruk', 'Tidak tahu'] },
    },
    { id: `${p}-saran`, text: 'Saran untuk perbaikan layanan', type: 'long_text', options: null },
  ];
  return qs
    .filter((q) => !(oldest && q.id.endsWith('-media'))) // gelombang tertua belum menanyakan media
    .map((q, i) => ({ allow_other: false, ...q, survey_id: surveyId, order_index: i }));
}

/** Satu jawaban sintetis (atau undefined = tidak dijawab). */
function answerFor(q, rand, w, gender) {
  const key = q.id.split('-').slice(1).join('-');
  const drift = w * 0.015; // kepuasan sedikit naik dari gelombang lama ke baru
  switch (key) {
    case 'gender': return { answer_value: gender, answer_json: null };
    case 'age': return rand() < 0.01 ? undefined : { answer_value: String(17 + Math.floor(rand() * 60)), answer_json: null };
    case 'prov': {
      const name = pickWeighted(rand, PROVINCES.map((x) => x[0]), PROVINCES.map((x) => x[1]));
      return { answer_value: null, answer_json: { province_name: name, regency_name: null } };
    }
    case 'puas': return { answer_value: pickWeighted(rand, ['1', '2', '3', '4', '8'], [0.08 - drift / 2, 0.38 - drift, 0.36 + drift, 0.12 + drift / 2, 0.06]), answer_json: null };
    case 'arah': {
      const values = q.options.map((o) => o.value);
      const weights = values.length === 7 ? [0.05, 0.27, 0.38, 0.2, 0.06, 0.025, 0.015] : [0.06, 0.29, 0.36, 0.19, 0.06, 0.04];
      return { answer_value: pickWeighted(rand, values, weights), answer_json: null };
    }
    case 'partai': {
      const values = q.options.map((o) => o.value);
      const weights = values.map((v) => ({ 1: 18, 2: 15, 3: 13, 4: 10, 5: 8, 6: 6, 7: 4, 10: 3, 98: 14, 99: 6 }[v] || 1));
      return { answer_value: pickWeighted(rand, values, weights), answer_json: null };
    }
    case 'media': {
      const picks = [];
      if (rand() < 0.7) picks.push('tv');
      if (rand() < 0.6) picks.push('medsos');
      if (rand() < 0.15) picks.push('koran');
      if (rand() < 0.1) picks.push('radio');
      if (rand() < 0.05) picks.push('__other__:podcast');
      if (!picks.length) return rand() < 0.5 ? undefined : { answer_value: null, answer_json: [] };
      return { answer_value: null, answer_json: picks };
    }
    case 'rating': return { answer_value: String(Math.min(10, Math.max(1, Math.round(6.2 + drift * 10 + (rand() + rand() + rand() - 1.5) * 4)))), answer_json: null };
    case 'matrix': {
      const obj = {};
      for (const row of q.options.rows) {
        if (rand() < 0.02) continue;
        obj[row] = pickWeighted(rand, q.options.columns, [0.45, 0.35, 0.15, 0.05]);
      }
      return { answer_value: null, answer_json: obj };
    }
    case 'saran': return rand() < 0.5 ? { answer_value: 'Pelayanan contoh', answer_json: null } : undefined;
    default: return undefined;
  }
}

/**
 * "DB" sintetis dalam memori.
 * @param {{ waves?: number, crosstabs?: boolean, n?: number, prevN?: number, seed?: number }} [opts]
 *   waves = jumlah gelombang termasuk survei ini (1 = tanpa gelombang lalu)
 */
function syntheticDatabase({ waves = 3, crosstabs = true, n = 1230, prevN = 600, seed = 1230 } = {}) {
  const total = Math.max(1, Math.min(12, Math.floor(waves)));
  const rand = mulberry32(seed);
  const surveys = [];
  const questions = [];
  const responses = [];
  const answers = [];

  for (let w = 0; w < total; w += 1) {
    const id = w === 0 ? SURVEY_ID : prevSurveyId(w);
    const sched = waveSchedule(w);
    const end = new Date(Date.parse(`${sched.start}T00:00:00Z`) + (sched.days - 1) * DAY_MS).toISOString().slice(0, 10);
    const qs = questionsFor(w, id, total);
    questions.push(...qs);
    surveys.push({
      id,
      title: w === 0 ? 'Survei Contoh Kepuasan Layanan Publik' : `Survei Contoh Kepuasan Layanan Publik [gelombang ${w}]`,
      type: 'daerah',
      status: w === 0 ? 'active' : 'inactive',
      start_date: `${sched.start}T00:00:00.000Z`,
      end_date: `${end}T00:00:00.000Z`,
      report_config: { mode: w === total - 1 && w > 0 ? 'tatap_muka' : 'online' },
    });
    const count = w === 0 ? n : prevN;
    for (let i = 0; i < count; i += 1) {
      const rid = `${id.slice(-4)}-r${String(i).padStart(6, '0')}`;
      const day = Math.floor(rand() * sched.days);
      const wibMs = Date.parse(`${sched.start}T00:00:00Z`) + day * DAY_MS + (7 + rand() * 14) * 3600 * 1000;
      const start = new Date(wibMs - WIB_MS);
      responses.push({
        id: rid,
        survey_id: id,
        questionnaire_number: `SC${w}-${String(i).padStart(5, '0')}`,
        excluded: false,
        start_time: start,
        end_time: new Date(start.getTime() + (10 + rand() * 20) * 60000),
      });
      const gender = rand() < 0.5 ? '1' : '2';
      for (const q of qs) {
        const a = answerFor(q, rand, w, gender);
        if (a) answers.push({ response_id: rid, question_id: q.id, ...a });
      }
    }
    // Respons yang TIDAK boleh terhitung: dikecualikan & PENDING.
    responses.push({ id: `${id.slice(-4)}-x000001`, survey_id: id, questionnaire_number: `SC${w}-X1`, excluded: true, start_time: new Date(Date.parse(`${sched.start}T03:00:00Z`)), end_time: null });
    responses.push({ id: `${id.slice(-4)}-x000002`, survey_id: id, questionnaire_number: 'PENDING-abc', excluded: false, start_time: new Date(Date.parse(`${sched.start}T04:00:00Z`)), end_time: null });
    for (const r of responses.slice(-2)) answers.push({ response_id: r.id, question_id: `${w === 0 ? 'q' : `p${w}`}-gender`, answer_value: '1', answer_json: null });
  }

  const current = surveys[0];
  const items = surveys.slice(1).map((s, idx) => ({
    id: `w_s${idx + 1}`,
    survey_id: s.id,
    code: null,
    order: total - 2 - idx, // terlama = 0
    in_charts: true,
    in_history: true,
    period_override: null,
    mode_override: null,
  }));
  items.push({
    id: 'w_manual', survey_id: null, code: 'Ags 25', order: -1, in_charts: false, in_history: true,
    period_override: '4-8 Agustus 2025', mode_override: 'tatap_muka',
  });
  current.report_config = {
    version: 2,
    mode: 'online',
    demographics: ['q-gender', 'q-prov'],
    waves: { current_code: null, chart_max: 7, line_max: 12, history_max: 12, items },
    // Keputusan manual: gelombang tertua dicocokkan manual untuk q-puas.
    question_map: total >= 3 ? { 'q-puas': { [prevSurveyId(total - 1)]: `p${total - 1}-puas` } } : {},
    ...(crosstabs ? {
      crosstabs: {
        low_n_threshold: 30,
        min_n_display: 0,
        mark_low_n: true,
        breakdowns: [
          { id: 'bd_gender', label: 'Jenis Kelamin', source: { kind: 'question', question_id: 'q-gender', groups: null, rest_label: null } },
          { id: 'bd_region', label: 'Wilayah', source: { kind: 'province_region', question_id: 'q-prov', scheme: 'populi4', groups: null } },
          {
            id: 'bd_age',
            label: 'Kelompok Usia',
            source: {
              kind: 'age_bands',
              question_id: 'q-age',
              bands: [
                { label: '17-25 tahun', min: 17, max: 25 }, { label: '26-35 tahun', min: 26, max: 35 },
                { label: '36-45 tahun', min: 36, max: 45 }, { label: '46-55 tahun', min: 46, max: 55 },
                { label: '56 tahun ke atas', min: 56, max: null },
              ],
            },
          },
        ],
        targets: [
          { question_id: 'q-puas', matrix_row: null, breakdown_ids: null, column_groups: null, title: 'Kepuasan terhadap layanan publik' },
          { question_id: 'q-partai', matrix_row: null, breakdown_ids: ['bd_gender', 'bd_region'], column_groups: null, title: null },
          { question_id: 'q-media', matrix_row: null, breakdown_ids: ['bd_age'], column_groups: null, title: null },
          { question_id: 'q-matrix', matrix_row: 'Keamanan', breakdown_ids: ['bd_gender'], column_groups: null, title: null },
        ],
      },
    } : {}),
  };
  return { surveyId: SURVEY_ID, surveys, questions, responses, answers };
}

/** Respons committed (sama dengan COMMITTED_FILTER) urut id — seperti pemindaian keyset. */
function committedResponses(db, surveyId) {
  return db.responses
    .filter((r) => r.survey_id === surveyId && r.excluded === false && r.questionnaire_number !== 'PENDING' && !r.questionnaire_number.startsWith('PENDING-'))
    .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/** Baris hari lapangan (bentuk keluaran loadFieldworkDays) dari respons dalam memori. */
function fieldworkDays(db, surveyIds) {
  const out = new Map(surveyIds.map((id) => [id, []]));
  for (const id of surveyIds) {
    const byDay = new Map();
    for (const r of committedResponses(db, id)) {
      const day = new Date(r.start_time.getTime() + WIB_MS).toISOString().slice(0, 10);
      const last = r.end_time || r.start_time;
      const d = byDay.get(day) || { date: day, n: 0, first_at: r.start_time, last_at: last };
      d.n += 1;
      if (r.start_time < d.first_at) d.first_at = r.start_time;
      if (last > d.last_at) d.last_at = last;
      byDay.set(day, d);
    }
    out.set(id, [...byDay.values()].sort((a, b) => (a.date < b.date ? -1 : 1)));
  }
  return out;
}

function answersIndex(db) {
  const idx = new Map();
  for (const a of db.answers) {
    if (!idx.has(a.response_id)) idx.set(a.response_id, new Map());
    idx.get(a.response_id).set(a.question_id, { answer_value: a.answer_value, answer_json: a.answer_json });
  }
  return idx;
}

function feed(db, idx, surveyId, qids, onResponse) {
  const want = new Set(qids);
  for (const r of committedResponses(db, surveyId)) {
    const all = idx.get(r.id) || new Map();
    const answers = new Map([...all].filter(([qid]) => want.has(qid)));
    onResponse({ id: r.id, start_time: r.start_time, end_time: r.end_time, answers });
  }
}

/**
 * ReportData sintetis lewat jalur murni buildReportData (sinkron, tanpa DB).
 * @param {{ waves?: number, crosstabs?: boolean, n?: number, prevN?: number, seed?: number,
 *           include?: string[], db?: object }} [opts]
 */
function syntheticReportData(opts = {}) {
  const db = opts.db || syntheticDatabase(opts);
  const survey = db.surveys.find((s) => s.id === db.surveyId);
  const base = prepareReportInputs({
    surveyId: db.surveyId,
    survey,
    questions: db.questions.filter((q) => q.survey_id === db.surveyId),
    include: opts.include || ['trends', 'crosstabs', 'history'],
  });
  const linkedById = new Map(db.surveys.filter((s) => base.linkedIds.includes(s.id)).map((s) => [s.id, s]));
  const ctx = planWaves(base, { linkedById, daysBySurvey: fieldworkDays(db, [db.surveyId, ...linkedById.keys()]) });
  const prevQuestionsBySurvey = new Map(ctx.prevQuestionSurveyIds.map((id) => [id, db.questions.filter((q) => q.survey_id === id)]));
  const plan = createReportPlan(ctx, { prevQuestionsBySurvey });
  const idx = answersIndex(db);
  feed(db, idx, db.surveyId, plan.currentQuestionIds, (r) => plan.addCurrent(r));
  for (const scan of plan.previousScans) feed(db, idx, scan.surveyId, scan.questionIds, (r) => plan.addPrevious(scan.surveyId, r));
  const rd = plan.finish();
  rd.generated_at = GENERATED_AT;
  return rd;
}

module.exports = {
  SURVEY_ID,
  GENERATED_AT,
  mulberry32,
  prevSurveyId,
  syntheticDatabase,
  syntheticReportData,
  committedResponses,
  fieldworkDays,
};
