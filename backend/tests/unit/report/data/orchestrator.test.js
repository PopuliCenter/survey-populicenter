/**
 * WP1 — langkah murni orkestrator buildReportData (prepareReportInputs →
 * planWaves → createReportPlan → finish) tanpa DB: peringatan yang dibuat di
 * orkestrator (data §4.7: fieldwork_outlier, match_review, match_invalid,
 * dkrf_split) beserta peringatan multi-gelombang, dedup Issue, dan subset include.
 * Masukan buatan kecil (repo publik: tanpa data klien).
 */
'use strict';

const {
  prepareReportInputs, planWaves, createReportPlan, createWarningBag,
} = require('../../../../src/utils/report/data/buildReportData');
const { isIssue } = require('../../../../src/utils/report/contracts');

const CUR = 'f1c2a3b4-0000-4000-8000-0000000000c1';
const PREV = 'f1c2a3b4-0000-4000-8000-0000000000c2';
const opt = (value, label) => ({ value: String(value), label });

const LIKERT = [opt(1, 'Sangat puas'), opt(2, 'Puas'), opt(3, 'Tidak puas'), opt(4, 'Sangat tidak puas')];
const curQuestions = [
  { id: 'q-a', survey_id: CUR, order_index: 1, type: 'single_choice', text: 'Seberapa puas Anda terhadap kinerja pemerintah daerah?',
    options: [...LIKERT, opt(8, 'Tidak tahu'), opt(9, 'Menolak menjawab')] },
  { id: 'q-b', survey_id: CUR, order_index: 2, type: 'single_choice', text: 'Seberapa puas Anda dengan kinerja menteri keuangan saat ini?',
    options: LIKERT },
  { id: 'q-c', survey_id: CUR, order_index: 3, type: 'single_choice', text: 'Kondisi ekonomi rumah tangga Anda saat ini',
    options: [opt(1, 'Lebih baik'), opt(2, 'Sama saja'), opt(3, 'Lebih buruk')] },
];
const prevQuestions = [
  { id: 'p-a', survey_id: PREV, order_index: 1, type: 'single_choice', text: 'Seberapa puas Anda terhadap kinerja pemerintah daerah?',
    options: [...LIKERT, opt(9, 'Tidak tahu/Menolak menjawab')] },
  { id: 'p-b', survey_id: PREV, order_index: 2, type: 'single_choice', text: 'Seberapa puas Anda dengan kinerja menteri pertahanan saat ini?',
    options: LIKERT },
  { id: 'p-c', survey_id: PREV, order_index: 3, type: 'single_choice', text: 'Kondisi ekonomi rumah tangga Anda saat ini',
    options: [opt(1, 'Lebih baik'), opt(2, 'Sama saja'), opt(3, 'Lebih buruk')] },
];

const day = (date, n) => ({ date, n, first_at: new Date(`${date}T02:00:00.000Z`), last_at: new Date(`${date}T09:00:00.000Z`) });

function makeSurvey(config) {
  return { id: CUR, title: 'Survei Contoh Orkestrator', type: 'daerah', status: 'active', start_date: null, end_date: null, report_config: config };
}

const baseConfig = () => ({
  mode: 'online',
  waves: { items: [{ id: 'w_1', survey_id: PREV, code: 'Okt 26', order: 0 }] },
  // Pencocokan manual ke pertanyaan yang tidak ada di gelombang lalu → match_invalid.
  question_map: { 'q-c': { [PREV]: 'p-hilang' } },
});

/** Jalankan jalur murni dengan respons buatan; kembalikan { rd, plan }. */
function run({ config = baseConfig(), include, nCur = 120, nPrev = 40, daysCur } = {}) {
  const base = prepareReportInputs({ surveyId: CUR, survey: makeSurvey(config), questions: curQuestions, include });
  const linkedById = new Map([[PREV, { id: PREV, title: 'Survei Contoh Gelombang Lalu', status: 'inactive', start_date: null, end_date: null, report_config: {} }]]);
  const daysBySurvey = new Map([
    [CUR, daysCur || [day('2026-11-02', 2), day('2026-11-16', 60), day('2026-11-17', nCur - 62)]],
    [PREV, [day('2026-10-12', nPrev)]],
  ]);
  const ctx = planWaves(base, { linkedById, daysBySurvey });
  const plan = createReportPlan(ctx, { prevQuestionsBySurvey: new Map([[PREV, prevQuestions]]) });
  const curKeysA = ['1', '2', '2', '3', '4', '8', '9'];
  for (let i = 0; i < nCur; i += 1) {
    const answers = new Map();
    for (const qid of plan.currentQuestionIds) {
      const v = qid === 'q-a' ? curKeysA[i % curKeysA.length] : String((i % 3) + 1);
      answers.set(qid, { answer_value: v, answer_json: null });
    }
    plan.addCurrent({ id: `r${i}`, start_time: new Date('2026-11-16T03:00:00.000Z'), end_time: null, answers });
  }
  const prevKeysA = ['1', '2', '3', '9'];
  for (const scan of plan.previousScans) {
    for (let i = 0; i < nPrev; i += 1) {
      const answers = new Map();
      for (const qid of scan.questionIds) answers.set(qid, { answer_value: qid === 'p-a' ? prevKeysA[i % 4] : String((i % 3) + 1), answer_json: null });
      plan.addPrevious(scan.surveyId, { id: `p${i}`, start_time: new Date('2026-10-12T03:00:00.000Z'), end_time: null, answers });
    }
  }
  return { rd: plan.finish(), plan, ctx };
}

const codesOf = (rd) => rd.warnings.map((w) => w.code);
const find = (rd, code) => rd.warnings.filter((w) => w.code === code);

describe('peringatan orkestrator (data §4.7)', () => {
  const { rd, plan } = run();

  test('setiap peringatan berbentuk Issue; level "warn" lama tidak pernah muncul', () => {
    expect(rd.warnings.length).toBeGreaterThan(0);
    for (const w of rd.warnings) {
      expect(isIssue(w)).toBe(true);
      expect(['error', 'warning', 'info']).toContain(w.level);
    }
  });

  test('fieldwork_outlier: hari uji jauh sebelumnya diperingatkan, periode TIDAK dipangkas', () => {
    const [w] = find(rd, 'fieldwork_outlier');
    expect(w.level).toBe('warning');
    expect(w.message).toBe('Ada 2 respons pada 2 November 2026, di luar rentang utama 16-17 November 2026. Bila itu data uji, kecualikan responsnya atau isi periode manual.');
    expect(w.context).toEqual({ outliers: [{ date: '2026-11-02', n: 2 }], main_range: { start_date: '2026-11-16', end_date: '2026-11-17' } });
    expect(rd.fieldwork.start_date).toBe('2026-11-02');
    expect(rd.fieldwork.end_date).toBe('2026-11-17');
  });

  test('match_review: subjek berbeda → saran review (tidak dipakai di grafik)', () => {
    const [w] = find(rd, 'match_review');
    expect(w).toMatchObject({ level: 'warning', message: '1 pertanyaan perlu konfirmasi pencocokan untuk gelombang Okt 26.', context: { survey_id: PREV, k: 1 } });
    const b = rd.trends.find((t) => t.question_id === 'q-b');
    expect(b.series).toHaveLength(1);
    expect(b.series[0].is_current).toBe(true);
  });

  test('match_invalid: pencocokan manual ke pertanyaan yang tidak ada → diabaikan', () => {
    const [w] = find(rd, 'match_invalid');
    expect(w.level).toBe('warning');
    expect(w.message).toBe('Pencocokan manual "Kondisi ekonomi rumah tangga Anda saat ini" ↔ gelombang Okt 26 tidak valid (pertanyaan rujukan tidak ditemukan); diabaikan.');
    expect(w.context).toEqual({ question_id: 'q-c', survey_id: PREV, reason: 'question_not_found' });
    // Override tidak sah tidak jatuh ke pencocokan otomatis: q-c tetap satu seri.
    expect(rd.trends.find((t) => t.question_id === 'q-c').series).toHaveLength(1);
  });

  test('dkrf_split: gabungan "Tidak tahu/Menolak" lama vs DK + RF terpisah kini → info, tanpa pemetaan', () => {
    const [w] = find(rd, 'dkrf_split');
    expect(w).toMatchObject({ level: 'info', context: { question_id: 'q-a', survey_id: PREV, keys: ['9'] } });
    const a = rd.trends.find((t) => t.question_id === 'q-a');
    const prev = a.series[0];
    expect(prev.is_current).toBe(false);
    const idx = (label) => a.categories.findIndex((c) => c.label === label);
    expect(prev.values[idx('Tidak tahu')]).toBeNull();
    expect(prev.values[idx('Menolak menjawab')]).toBeNull();
    expect(prev.values[idx('Sangat puas')]).toBe(25);
    // Jawaban lama tanpa padanan dilaporkan dengan persennya.
    const [u] = find(rd, 'option_unmatched').filter((x) => x.context.question_id === 'q-a');
    expect(u.context).toMatchObject({ survey_id: PREV, keys: ['9'], pct: 25 });
  });

  test('peringatan multi-gelombang ikut terkumpul (wave_low_n, mixed_modes)', () => {
    expect(find(rd, 'wave_low_n').map((w) => w.context.question_id)).toEqual(['q-a']);
    expect(codesOf(rd)).toContain('mixed_modes'); // survei ini online, gelombang lalu otomatis tatap_muka
  });

  test('gelombang lalu hanya memindai pertanyaan yang cocok & DIPAKAI', () => {
    expect(plan.previousScans).toEqual([{ surveyId: PREV, questionIds: ['p-a'] }]);
    expect(rd.n_valid).toBe(120);
    expect(rd.current_wave).toEqual({ code: 'Nov 26', code_suggested: true });
  });
});

describe('subset include', () => {
  test("['history']: tanpa pemindaian gelombang lalu; tren satu seri; riwayat tetap dua baris", () => {
    const { rd, plan, ctx } = run({ include: ['history'] });
    expect(ctx.prevQuestionSurveyIds).toEqual([]);
    expect(plan.previousScans).toEqual([]);
    for (const t of rd.trends) expect(t.series).toHaveLength(1);
    expect(rd.wave_history.map((h) => [h.code, h.is_current])).toEqual([['Nov 26', true], ['Okt 26', false]]);
    expect(rd.matching).toBeNull();
    expect(rd.crosstabs).toEqual([]);
    expect(rd.breakdown_counts).toEqual([]);
    expect(codesOf(rd)).not.toContain('match_review');
  });

  test("['matching']: MatchReport tanpa pemindaian jawaban gelombang lalu", () => {
    const { rd, plan } = run({ include: ['matching'] });
    expect(plan.previousScans).toEqual([]);
    expect(rd.matching.waves.map((w) => w.code)).toEqual(['Okt 26']);
    const cells = Object.fromEntries(rd.matching.questions.map((q) => [q.question_id, q.cells[PREV].status]));
    expect(cells).toEqual({ 'q-a': 'auto', 'q-b': 'review', 'q-c': 'invalid' });
    expect(rd.wave_history).toEqual([]);
  });

  test('tanpa respons sama sekali → fieldwork_none (bukan pencilan)', () => {
    const { rd } = run({ include: [], nCur: 0, daysCur: [] });
    expect(codesOf(rd)).toContain('fieldwork_none');
    expect(codesOf(rd)).not.toContain('fieldwork_outlier');
    expect(rd.n_valid).toBe(0);
    for (const t of rd.trends) expect(t.empty).toBe(true);
  });
});

describe('createWarningBag', () => {
  test('dedup per kode + path + slideKey + konteks; level "warn" → "warning"', () => {
    const bag = createWarningBag();
    bag.add({ code: 'x', level: 'warn', message: 'A', context: { q: 1 } });
    bag.add({ code: 'x', level: 'warning', message: 'A lagi', context: { q: 1 } });
    bag.add({ code: 'x', level: 'warning', message: 'B', context: { q: 2 } });
    bag.addAll([{ code: 'x', level: 'info', message: 'C', path: 'waves' }, null, 'bukan issue']);
    bag.addAll(null);
    expect(bag.list()).toEqual([
      { code: 'x', level: 'warning', message: 'A', context: { q: 1 } },
      { code: 'x', level: 'warning', message: 'B', context: { q: 2 } },
      { code: 'x', level: 'info', message: 'C', path: 'waves' },
    ]);
  });
});
