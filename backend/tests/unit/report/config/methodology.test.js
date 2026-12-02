/**
 * WP2 — resolusi isian sampul & metodologi dan ResolvedConfig (PLAN §3.2, §3.4;
 * methodology §3.6, §3.10, §5.2).
 */
'use strict';

jest.mock('../../../../src/utils/report/data', () => require('./_fakeDataLayer').create(), { virtual: true });

const {
  resolveFieldEntry, resolveMethodology, resolveCover, resolveReportConfig, waveHistoryRowCount, isProfileEligible,
} = require('../../../../src/utils/report/config/methodology');
const { specFor } = require('../../../../src/utils/report/config/fieldSpecs');
const { resolveOutline, upgradeReportConfig } = require('../../../../src/utils/report/config/reportConfig');
const { DEFAULT_TEXTS } = require('../../../../src/utils/report/config/defaultTexts');
const { SURVEY, QUESTIONS, stats } = require('./_fixtures');
const WP0_INPUT = require('./_wp0ResolveInput.json');
const WP0_STATS = require('../../../fixtures/report/stats.min.json');
const WP0_RESOLVED = require('../../../fixtures/report/resolved.min.json');

const NOW = new Date('2026-11-21T03:00:00Z');
const codes = (list) => list.map((w) => w.code);

function meth(config = {}, over = {}) {
  const mode = over.mode || config.mode || 'tatap_muka';
  const st = over.stats || stats();
  const outline = resolveOutline(config, QUESTIONS);
  return resolveMethodology({ config, survey: over.survey || SURVEY, stats: st, mode, questions: QUESTIONS, outline, now: over.now || NOW });
}
const mf = (fields) => ({ methodology_fields: fields });

describe('resolveFieldEntry (ResolvedField, methodology §3.6)', () => {
  test('otomatis vs manual, tampilan per jenis', () => {
    const spec = specFor('methodology', 'sample_size');
    const auto = resolveFieldEntry(spec, undefined, { value: 1230, source: 'Data' }, 'online');
    expect(auto).toEqual({
      key: 'sample_size', group: 'methodology', applicable: true, value: 1230, display: '1.230', is_auto: true,
      auto_kind: 'data', auto_value: 1230, auto_display: '1.230', source: 'Data', hidden: false, visible: true, warnings: [],
    });
    const manual = resolveFieldEntry(spec, { value: 1250 }, { value: 1230, source: 'Data' }, 'online');
    expect(manual).toMatchObject({ value: 1250, display: '1.250', is_auto: false, auto_value: 1230 });
  });

  test('tidak berlaku di mode ini → tidak terlihat, peringatan ditahan', () => {
    const spec = specFor('methodology', 'moe');
    const w = [{ code: 'X', level: 'warning', message: 'm' }];
    const f = resolveFieldEntry(spec, { value: 2.83 }, { value: 2.79 }, 'online', w);
    expect(f).toMatchObject({ applicable: false, visible: false, warnings: [], display: '±2,83%' });
  });

  test('hidden & toggle', () => {
    const hid = resolveFieldEntry(specFor('methodology', 'coverage'), { hidden: true }, { value: 'Provinsi Jawa Barat' }, 'tatap_muka');
    expect(hid).toMatchObject({ hidden: true, visible: false, display: 'Provinsi Jawa Barat' });
    const tg = resolveFieldEntry(specFor('methodology', 'wave_history'), undefined, { value: true }, 'online');
    expect(tg).toMatchObject({ value: true, display: null, visible: true });
    expect(resolveFieldEntry(specFor('methodology', 'wave_history'), { hidden: true }, { value: true }, 'online').visible).toBe(false);
  });
});

describe('resolveMethodology — tatap muka', () => {
  test('nilai otomatis dari ReportStats', () => {
    const m = meth();
    const f = m.fields;
    expect(m.title).toBe('METODE SURVEI');
    expect(f.sample_size).toMatchObject({ value: 1230, display: '1.230', source: '1.230 respons valid (tidak termasuk 12 yang dikecualikan)' });
    expect(f.confidence_level).toMatchObject({ value: 95, display: '95%' });
    expect(f.moe.value).toBeCloseTo(2.7943, 4);
    expect(f.moe).toMatchObject({ display: '±2,8%', source: 'Rumus 1,96 × √(0,25/n), n = 1.230; asumsi simple random sampling' });
    expect(f.fieldwork_period).toMatchObject({ value: { start: '2026-11-16', end: '2026-11-19' }, display: '16-19 November 2026', source: 'Tanggal wawancara pertama–terakhir' });
    expect(m.period).toEqual({
      start: '2026-11-16', end: '2026-11-19', text_method: '16-19 November 2026',
      text_cover: '16 - 19 NOVEMBER 2026', text_footer: '16 – 19 NOVEMBER 2026',
    });
    expect(f.province_count).toMatchObject({ value: 3, display: '3' });
    expect(f.coverage).toMatchObject({ value: 'DKI Jakarta, Jawa Barat, dan Jawa Tengah', visible: true });
    expect(f.population.value).toBe(DEFAULT_TEXTS.population.daerah);
    expect(f.sampling_method.value).toBe(`${DEFAULT_TEXTS.sampling_base} ${DEFAULT_TEXTS.sampling_rt(2)} ${DEFAULT_TEXTS.sampling_parity}`);
    expect(f.quality_control.value).toBe(`${DEFAULT_TEXTS.qc_base}, serta pemeriksaan rekaman audio dan titik koordinat GPS pada setiap wawancara.`);
    expect(f.interview_method).toMatchObject({ auto_kind: 'boilerplate', visible: true });
    expect(f.data_summary.applicable).toBe(false);
    expect(f.design_notes.applicable).toBe(false);
    expect(f.weighting_note).toMatchObject({ value: null, visible: false });
    expect(f.sample_profile).toMatchObject({ value: false, visible: false });
    expect(f.province_table).toMatchObject({ value: true, visible: true });
    expect(f.wave_history).toMatchObject({ value: false, visible: false });
  });

  test.each([
    ['n manual 400 → MoE otomatis ±4,9%', mf({ sample_size: { value: 400 } }), '±4,9%'],
    ['kepercayaan 99 → ±3,7%', mf({ confidence_level: { value: 99 } }), '±3,7%'],
    ['kepercayaan 90 → ±2,3%', mf({ confidence_level: { value: 90 } }), '±2,3%'],
    ['MoE manual 2,83 → ±2,83%', mf({ moe: { value: 2.83 } }), '±2,83%'],
    ['MoE manual 3,10 → ±3,1%', mf({ moe: { value: 3.1 } }), '±3,1%'],
  ])('%s', (_n, cfg, display) => {
    expect(meth(cfg).fields.moe.display).toBe(display);
  });

  test('W_MOE_FAR: 2,83 tidak (|Δ| ≤ 0,5), 4,0 dengan n=1230 ya', () => {
    expect(codes(meth(mf({ moe: { value: 2.83 } })).warnings)).not.toContain('W_MOE_FAR');
    const far = meth(mf({ moe: { value: 4 } }));
    expect(far.warnings.find((w) => w.code === 'W_MOE_FAR')).toMatchObject({
      level: 'warning', path: 'methodology_fields.moe',
      message: 'Berbeda dari hitungan rumus (±2,8%). Pastikan nilai manual ini memang disengaja.',
    });
  });

  test('MoE disembunyikan / tanpa sampel', () => {
    expect(meth(mf({ moe: { hidden: true } })).fields.moe.visible).toBe(false);
    const none = meth({}, { stats: stats({ n_valid: 0 }) });
    expect(none.fields.moe).toMatchObject({ value: null, display: null, visible: false, source: 'Belum bisa dihitung (belum ada sampel)' });
  });

  test('data sampel profil: demografi pilihan tunggal ≤ 8 kategori', () => {
    expect(meth({ demographics: ['q-gender'] }).fields.sample_profile).toMatchObject({ value: true, visible: true });
    expect(meth({ demographics: ['q-prov'] }).fields.sample_profile.value).toBe(false);
    expect(isProfileEligible(QUESTIONS[4])).toBe(false); // skala 1–10 = 10 kategori
  });

  test('riwayat gelombang terlihat bila ≥ 2 baris', () => {
    const cfg = { waves: { history_max: 12, items: [{ survey_id: 'x', in_history: true }, { survey_id: 'y', in_history: false }] } };
    expect(waveHistoryRowCount(cfg)).toBe(2);
    expect(meth(cfg).fields.wave_history).toMatchObject({ value: true, visible: true, source: '2 baris riwayat gelombang' });
    expect(waveHistoryRowCount({ waves: { history_max: 1, items: [{}, {}] } })).toBe(1);
  });
});

describe('resolveMethodology — online', () => {
  test('ringkasan data, catatan desain, kontrol kualitas tanpa otomatis', () => {
    const m = meth({ mode: 'online' });
    const f = m.fields;
    expect(f.data_summary).toMatchObject({
      value: 'Survei online (WA blast): 1.230 responden di 3 provinsi, pada 16-19 November 2026.', visible: true,
    });
    expect(f.design_notes).toMatchObject({ visible: true, auto_kind: 'boilerplate' });
    expect(f.design_notes.display).toHaveLength(4);
    expect(f.quality_control).toMatchObject({ value: null, visible: false, auto_kind: 'none' });
    expect(f.moe.applicable).toBe(false);
    expect(f.population.applicable).toBe(false);
  });

  test('tanpa pertanyaan wilayah: bagian "di {p} provinsi" dihilangkan', () => {
    const m = meth({ mode: 'online' }, { stats: stats({ province: null }) });
    expect(m.fields.data_summary.value).toBe('Survei online (WA blast): 1.230 responden, pada 16-19 November 2026.');
    expect(m.fields.province_count).toMatchObject({ value: null, visible: false, source: 'Tidak ada pertanyaan wilayah' });
  });

  test('ringkasan mengikuti n & jumlah provinsi manual', () => {
    const m = meth({ mode: 'online', ...mf({ sample_size: { value: 1250 }, province_count: { value: 5 } }) });
    expect(m.fields.data_summary.value).toBe('Survei online (WA blast): 1.250 responden di 5 provinsi, pada 16-19 November 2026.');
  });
});

describe('Matriks peringatan (methodology §5.2)', () => {
  const has = (r, code) => codes(r.warnings).includes(code);

  test('W_NO_RESPONSES & W_SAMPLE_DIFF & I_TARGET & W_SAMPLE_SMALL', () => {
    expect(has(meth({}, { stats: stats({ n_valid: 0 }) }), 'W_NO_RESPONSES')).toBe(true);
    expect(has(meth(), 'W_NO_RESPONSES')).toBe(false);
    const diff = meth(mf({ sample_size: { value: 1250 } }));
    expect(diff.warnings.find((w) => w.code === 'W_SAMPLE_DIFF').message).toBe('Berbeda dari data saat ini (1.230 respons valid).');
    expect(has(meth(mf({ sample_size: { value: 1230 } })), 'W_SAMPLE_DIFF')).toBe(false);
    expect(meth().warnings.find((w) => w.code === 'I_TARGET')).toMatchObject({ level: 'info', message: 'Capaian 1.230 dari target 1.200 (102,5%).' });
    expect(has(meth({}, { stats: stats({ target: null }) }), 'I_TARGET')).toBe(false);
    expect(has(meth(mf({ sample_size: { value: 25 } })), 'W_SAMPLE_SMALL')).toBe(true);
    expect(has(meth({ mode: 'online', ...mf({ sample_size: { value: 25 } }) }), 'W_SAMPLE_SMALL')).toBe(false);
  });

  test('W_PERIOD_MISSING', () => {
    const r = meth({}, { stats: stats({ fieldwork: null, schedule: null }) });
    expect(r.period).toBeNull();
    expect(r.warnings.find((w) => w.code === 'W_PERIOD_MISSING')).toMatchObject({ path: 'methodology_fields.fieldwork_period' });
    expect(has(meth(), 'W_PERIOD_MISSING')).toBe(false);
  });

  test('periode dari jadwal bila belum ada respons', () => {
    const r = meth({}, { stats: stats({ n_valid: 0, fieldwork: { source: 'survey_dates', n: 0, start_date: '2026-11-16', end_date: '2026-11-19' } }) });
    expect(r.fields.fieldwork_period.source).toBe('Jadwal survei (belum ada respons)');
    expect(r.period.text_method).toBe('16-19 November 2026');
  });

  test('W_DATA_OUTSIDE_SCHEDULE (awal & akhir, toleransi 1 hari)', () => {
    const early = meth({}, { stats: stats({ fieldwork: { n: 1230, start_date: '2026-11-10', end_date: '2026-11-19' } }) });
    expect(early.warnings.find((w) => w.code === 'W_DATA_OUTSIDE_SCHEDULE').message)
      .toBe('Respons pertama tercatat 10 November 2026, sebelum jadwal mulai 16 November 2026. Mungkin data uji coba — kecualikan respons tersebut atau isi periode manual.');
    const late = meth({}, { stats: stats({ fieldwork: { n: 1230, start_date: '2026-11-16', end_date: '2026-11-22' } }) });
    expect(has(late, 'W_DATA_OUTSIDE_SCHEDULE')).toBe(true);
    const ok = meth({}, { stats: stats({ fieldwork: { n: 1230, start_date: '2026-11-15', end_date: '2026-11-20' } }) });
    expect(has(ok, 'W_DATA_OUTSIDE_SCHEDULE')).toBe(false);
    // Periode manual: jadwal tidak diperiksa, tetapi data di luar periode → W_PERIOD_DATA_OUTSIDE.
    const manual = meth(mf({ fieldwork_period: { value: { start: '2026-11-17', end: '2026-11-19' } } }));
    expect(has(manual, 'W_DATA_OUTSIDE_SCHEDULE')).toBe(false);
    expect(manual.warnings.find((w) => w.code === 'W_PERIOD_DATA_OUTSIDE').message)
      .toBe('Sebagian respons (16 November 2026–19 November 2026) berada di luar periode yang diisi.');
  });

  test('W_PERIOD_LONG & W_PERIOD_FUTURE', () => {
    expect(has(meth(mf({ fieldwork_period: { value: { start: '2026-09-01', end: '2026-11-19' } } })), 'W_PERIOD_LONG')).toBe(true);
    expect(has(meth(), 'W_PERIOD_LONG')).toBe(false);
    expect(has(meth({}, { now: new Date('2026-11-18T03:00:00Z') }), 'W_PERIOD_FUTURE')).toBe(true);
    expect(has(meth(), 'W_PERIOD_FUTURE')).toBe(false);
  });

  test('W_PROVINCE_DIFF, I_WEIGHTING_NOTE, I_OTHER_MODE_FIELDS', () => {
    expect(meth(mf({ province_count: { value: 4 } })).warnings.find((w) => w.code === 'W_PROVINCE_DIFF').message).toBe('Data mencatat 3 provinsi.');
    expect(has(meth(mf({ weighting_note: { value: 'Tidak dibobot.' } })), 'I_WEIGHTING_NOTE')).toBe(true);
    expect(has(meth(), 'I_WEIGHTING_NOTE')).toBe(false);
    const other = meth({ mode: 'online', ...mf({ moe: { value: 3 }, population: { hidden: true } }) });
    expect(other.warnings.find((w) => w.code === 'I_OTHER_MODE_FIELDS')).toMatchObject({ level: 'info', message: '2 isian dari mode lain disimpan tetapi tidak dipakai.' });
  });
});

describe('resolveCover', () => {
  const cover = (config, mode = 'tatap_muka', survey = SURVEY, period = meth(config).period) => resolveCover({ config, survey, mode, period });

  test('label mode otomatis per mode & tipe survei; label kosong = tanpa label', () => {
    expect(cover({}, 'online').mode_label).toBe('SURVEI ONLINE');
    expect(cover({}, 'tatap_muka').mode_label).toBe('SURVEI TATAP MUKA');
    expect(cover({}, 'tatap_muka', { ...SURVEY, type: 'nasional' }).mode_label).toBe('SURVEI NASIONAL');
    expect(cover({ cover: { mode_label: { value: '' } } }).mode_label).toBeNull();
  });

  test('judul dipecah dari judul survei; manual dikapitalkan; W_TITLE_LONG', () => {
    expect(cover({}).title_lines).toEqual(['CONTOH KEPUASAN', 'LAYANAN PUBLIK']);
    const manual = cover({ cover: { title_lines: { value: ['Kepuasan warga terhadap layanan publik', 'Kota Contoh'] } } });
    expect(manual.title_lines).toEqual(['KEPUASAN WARGA TERHADAP LAYANAN PUBLIK', 'KOTA CONTOH']);
    expect(manual.fields.title_lines.warnings[0]).toMatchObject({ code: 'W_TITLE_LONG', message: 'Baris judul panjang (38 karakter) — huruf akan dikecilkan.' });
    expect(cover({}, 'tatap_muka', { ...SURVEY, title: '' }).title_lines).toEqual(['LAPORAN SURVEI']);
  });

  test('periode otomatis → sampul & footer; manual → footer UPPER(teks); W_PERIOD_TEXT_YEAR', () => {
    const auto = cover({});
    expect(auto.period_heading).toBe('PERIODE SURVEI');
    expect(auto.period_text).toBe('16 - 19 NOVEMBER 2026');
    expect(auto.footer_text).toBe('PERIODE SURVEI: 16 – 19 NOVEMBER 2026');
    const manual = cover({ cover: { period_text: { value: 'November 2026' } } });
    expect(manual.period_text).toBe('NOVEMBER 2026');
    expect(manual.footer_text).toBe('PERIODE SURVEI: NOVEMBER 2026');
    expect(manual.fields.period_text.warnings).toEqual([]);
    const noYear = cover({ cover: { period_text: { value: 'Pertengahan November' } } });
    expect(noYear.fields.period_text.warnings[0]).toMatchObject({ code: 'W_PERIOD_TEXT_YEAR', message: 'Teks periode tidak memuat tahun 2026.' });
    const none = resolveCover({ config: {}, survey: SURVEY, mode: 'tatap_muka', period: null });
    expect(none.period_text).toBeNull();
    expect(none.footer_text).toBeNull();
  });

  test('klien & peta sampul', () => {
    expect(cover({}).client).toBeNull();
    expect(cover({ cover: { client: { value: 'Dinas Contoh' } } }).client).toBe('Dinas Contoh');
    expect(cover({}).map).toEqual({ mode: 'auto', codes: [], image: null });
    expect(cover({ cover: { map: { mode: 'provinsi', codes: ['32'], image: null } } }).map).toEqual({ mode: 'provinsi', codes: ['32'], image: null });
  });
});

describe('resolveReportConfig (ResolvedConfig §3.4)', () => {
  const resolve = (config, over = {}) => resolveReportConfig({
    config, survey: SURVEY, stats: stats(), questions: QUESTIONS, now: NOW, ...over,
  });

  test('bentuk tingkat atas; mode otomatis → W_MODE_DEFAULT; rahasia bawaan', () => {
    const r = resolve({});
    expect(Object.keys(r)).toEqual(['mode', 'period', 'wave_code', 'cover', 'footer_text', 'confidential', 'methodology', 'outline', 'questions', 'slides', 'warnings']);
    expect(r.mode).toEqual({ value: 'tatap_muka', is_auto: true });
    expect(r.warnings.find((w) => w.code === 'W_MODE_DEFAULT')).toMatchObject({ level: 'info', path: 'mode' });
    expect(r.confidential).toEqual({ enabled: true, text: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' });
    expect(r.cover.footer_text).toBeUndefined();
    expect(r.cover.warnings).toBeUndefined();
    expect(r.methodology.blocks).toBeUndefined();
    expect(r.footer_text).toBe('PERIODE SURVEI: 16 – 19 NOVEMBER 2026');
  });

  test('kode gelombang: current_code > saran WP1 > kode bulan dari periode', () => {
    expect(resolve({}).wave_code).toBe('Nov 26');
    expect(resolve({}, { suggestedWaveCode: 'Nov II 26' }).wave_code).toBe('Nov II 26');
    expect(resolve({ waves: { current_code: 'Gel. 3', items: [] } }, { suggestedWaveCode: 'Nov II 26' }).wave_code).toBe('Gel. 3');
    expect(resolve({}, { stats: stats({ fieldwork: null, schedule: null }) }).wave_code).toBeNull();
  });

  test('rahasia dinonaktifkan & teks khusus', () => {
    expect(resolve({ confidential: { enabled: false, text: 'RAHASIA' } }).confidential).toEqual({ enabled: false, text: 'RAHASIA' });
  });

  test('peringatan outline: W_GROUP_EMPTY, I_UNGROUPED, W_ALL_HIDDEN', () => {
    const r = resolve({
      section_groups: [{ id: 'g_aaaa11', title: 'Kosong', question_ids: [] }, { id: 'g_bbbb22', title: 'Isi', question_ids: ['q-puas'] }],
    });
    expect(r.warnings.find((w) => w.code === 'W_GROUP_EMPTY').message).toBe('Bagian "Kosong" kosong — tidak akan tampil.');
    expect(r.warnings.find((w) => w.code === 'I_UNGROUPED').message).toBe('6 pertanyaan belum masuk bagian — tampil di akhir sebagai "Hasil Lainnya".');
    const all = resolve({ questions: Object.fromEntries(QUESTIONS.map((q) => [q.id, { hidden: true }])) });
    expect(codes(all.warnings)).toContain('W_ALL_HIDDEN');
  });

  test('matriks sebagai demografi → W_PROFILE_MATRIX dan tidak dihitung di perkiraan slide profil', () => {
    const base = resolve({ demographics: ['q-gender', 'q-age', 'q-prov', 'q-puas'] });
    expect(codes(base.warnings)).not.toContain('W_PROFILE_MATRIX');
    const withMatrix = resolve({ demographics: ['q-gender', 'q-age', 'q-prov', 'q-puas', 'q-matrix'] });
    // Matriks tetap tercatat sebagai profil (editor menampilkannya di daftar demografi)…
    expect(withMatrix.outline.profile).toContain('q-matrix');
    // …tetapi tidak punya panel: tetap 1 slide profil (4 panel, bukan ⌈5/4⌉ = 2), dan slide hasilnya
    // hilang karena ia keluar dari bagian hasil → perkiraan = dasar − 1 (= jumlah slide deck sebenarnya).
    expect(withMatrix.slides.estimated_count).toBe(base.slides.estimated_count - 1);
    const w = withMatrix.warnings.find((x) => x.code === 'W_PROFILE_MATRIX');
    expect(w).toEqual({
      code: 'W_PROFILE_MATRIX',
      level: 'warning',
      message: 'Pertanyaan matriks "Penilaian aspek layanan" tidak bisa tampil di Profil Responden; keluarkan dari demografi agar tampil sebagai slide hasil.',
      path: 'demographics',
      context: { question_id: 'q-matrix' },
    });
    // Teks slide kustom dipakai (sama dengan buildReportModel → dedupe di pipeline).
    const custom = resolve({ demographics: ['q-matrix'], questions: { 'q-matrix': { question_text: 'Aspek layanan' } } });
    expect(custom.warnings.find((x) => x.code === 'W_PROFILE_MATRIX').message).toMatch(/^Pertanyaan matriks "Aspek layanan"/);
  });

  test('kesesuaian dengan fixture WP0 resolved.min.json (konfigurasi, statistik & narasi otomatis yang sama)', () => {
    const input = WP0_INPUT;
    const ctx = { questions: input.questions, surveyId: input.survey.id, now: new Date('2026-11-21T03:20:00Z') };
    const up = upgradeReportConfig(input.config, ctx);
    const pick = (k) => Object.fromEntries(Object.entries(input.auto).map(([id, a]) => [id, a[k]]));
    const r = resolveReportConfig({
      config: up.config,
      survey: input.survey,
      stats: WP0_STATS,
      questions: input.questions,
      autoNarratives: pick('narrative'),
      autoHashes: pick('narrative_hash'),
      autoHidden: pick('hidden'),
      suggestedWaveCode: input.suggested_wave_code,
      now: ctx.now,
    });
    expect(r).toEqual(WP0_RESOLVED);
  });
});
