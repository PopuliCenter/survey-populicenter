/**
 * Reducer Editor Laporan, operasi susunan isi (profil/bagian), blok slide,
 * cermin draf lokal, dan paritas hash narasi dengan server.
 */
import { describe, test, expect, beforeEach } from 'vitest';
import fc from 'fast-check';
import bundleFixture from '../__fixtures__/bundle.json';
import {
  addGroup,
  autoBlockEnabled,
  autoQuestionTitle,
  buildOutline,
  canMoveQuestion,
  cleanCoverMap,
  compactQuestion,
  editorReducer,
  initialState,
  locateQuestion,
  middleOrder,
  moveBlock,
  moveGroup,
  moveQuestion,
  moveQuestionTo,
  newGroupId,
  outlineToConfig,
  removeGroup,
  setBlockEnabled,
  slideBlockOrder,
  updateGroup,
} from '../state/editorReducer';
import { buildPatch } from '../state/configPatch';
import { clearDraft, currentUserId, DRAFT_MAX_AGE_MS, DRAFT_PREFIX, draftKey, loadDraft, saveDraft } from '../state/draftStore';
import { narrativeHashAsync } from '../hooks/useReportEditor';
import { localStore } from '../../utils/safeStorage';

const clone = (x) => JSON.parse(JSON.stringify(x));
const loaded = (mutate) => {
  const b = clone(bundleFixture);
  if (mutate) mutate(b);
  return editorReducer(initialState, { type: 'LOAD_OK', bundle: b });
};
const Q = (ids) => ids.map((id, i) => ({ id, order_index: i, type: 'single_choice' }));

describe('LOAD_*', () => {
  test('LOAD_OK: draft = saved = config tanpa _meta; hak ubah dari bundel', () => {
    const s = loaded();
    expect(s.phase).toBe('ready');
    expect(s.saved).toEqual(s.draft);
    expect(s.saved._meta).toBeUndefined();
    expect(s.saved.rev).toBe(4);
    expect(s.canEdit).toBe(true);
  });

  test('read_only_reason (konfigurasi versi lebih baru) → tidak bisa mengubah', () => {
    const s = loaded((b) => { b._meta.read_only_reason = 'Konfigurasi dibuat oleh versi aplikasi yang lebih baru.'; });
    expect(s.canEdit).toBe(false);
    expect(s.readOnlyReason).toMatch(/versi aplikasi yang lebih baru/);
  });

  test('LOAD_FAIL: 404 → notfound, lainnya → error', () => {
    expect(editorReducer(initialState, { type: 'LOAD_FAIL', status: 404 }).phase).toBe('notfound');
    const e = editorReducer(initialState, { type: 'LOAD_FAIL', status: 500, message: 'Server sibuk' });
    expect(e.phase).toBe('error');
    expect(e.loadError).toBe('Server sibuk');
  });
});

describe('mutasi draft', () => {
  test('pengguna tanpa hak ubah: semua mutasi diabaikan', () => {
    const s = loaded((b) => { b.permissions.can_edit = false; });
    for (const a of [
      { type: 'SET_KEY', key: 'mode', value: 'online' },
      { type: 'SET_ENTRY', group: 'cover', id: 'client', entry: { value: 'X' } },
      { type: 'SET_QUESTION', qid: 'q-puas', patch: { hidden: true } },
      { type: 'SET_NARRATIVE', key: 'q-puas', text: 'X', basisHash: 'aaaaaaaaaaaa' },
      { type: 'DISCARD' },
    ]) {
      expect(editorReducer(s, a)).toBe(s);
    }
  });

  test('SET_ENTRY membuang entri kosong dan peta kosong', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'cover', id: 'client', entry: undefined });
    expect(s.draft.cover.client).toBeUndefined();
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'methodology_fields', id: 'weighting_note', entry: {} });
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'methodology_fields', id: 'extra_notes', entry: { value: undefined } });
    expect(s.draft.methodology_fields).toBeUndefined();
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'methodology_fields', id: 'moe', entry: { value: 2.9, hidden: false } });
    expect(s.draft.methodology_fields).toEqual({ moe: { value: 2.9 } });
  });

  test('SET_COVER_MAP: otomatis menghapus entri; pilihan lain disimpan lengkap', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_COVER_MAP', map: undefined });
    expect(s.draft.cover.map).toBeUndefined();
    s = editorReducer(s, { type: 'SET_COVER_MAP', map: { mode: 'kabkota', codes: [3201] } });
    expect(s.draft.cover.map).toEqual({ mode: 'kabkota', codes: ['3201'], image: null });
    expect(cleanCoverMap({ mode: 'auto' })).toBeUndefined();
    expect(buildPatch(s.saved, s.draft)).toEqual({ cover: { map: { mode: 'kabkota', codes: ['3201'], image: null } } });
  });

  test('SET_QUESTION memadatkan nilai bawaan; hidden tri-state tetap disimpan', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_QUESTION', qid: 'q-arah', patch: { chart: undefined } });
    expect(s.draft.questions['q-arah']).toBeUndefined();
    s = editorReducer(s, { type: 'SET_QUESTION', qid: 'q-puas', patch: { hidden: false, trend: true, brackets: 'auto', sort: 'value' } });
    expect(s.draft.questions['q-puas']).toEqual({ hidden: false, sort: 'value' });
    expect(compactQuestion({ chart: 'auto', trend: true })).toBeUndefined();
    expect(compactQuestion({ trend: false, brackets: 'hide' })).toEqual({ trend: false, brackets: 'hide' });
  });

  test('SET_NARRATIVE: otomatis → manual (basis_hash) → kembali otomatis', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_NARRATIVE', key: 'q-puas', text: 'Narasi saya', basisHash: 'e207ca115848', now: '2026-12-01T00:00:00.000Z' });
    expect(s.draft.narratives['q-puas']).toBe('Narasi saya');
    expect(s.draft.narrative_meta['q-puas']).toEqual({ basis_hash: 'e207ca115848', edited_at: '2026-12-01T00:00:00.000Z' });
    // Hash sama → metadata tidak berubah (edited_at tetap).
    s = editorReducer(s, { type: 'SET_NARRATIVE', key: 'q-puas', text: 'Narasi saya 2', basisHash: 'e207ca115848', now: '2026-12-02T00:00:00.000Z' });
    expect(s.draft.narrative_meta['q-puas'].edited_at).toBe('2026-12-01T00:00:00.000Z');
    // "Tetap pakai narasi saya" → hash baru.
    s = editorReducer(s, { type: 'SET_NARRATIVE', key: 'q-puas', text: 'Narasi saya 2', basisHash: 'ffffffffffff', now: '2026-12-03T00:00:00.000Z' });
    expect(s.draft.narrative_meta['q-puas']).toEqual({ basis_hash: 'ffffffffffff', edited_at: '2026-12-03T00:00:00.000Z' });
    s = editorReducer(s, { type: 'SET_NARRATIVE', key: 'q-puas', text: null });
    expect(s.draft.narratives['q-puas']).toBeUndefined();
    expect(s.draft.narrative_meta['q-puas']).toBeUndefined();
    expect(buildPatch(s.saved, s.draft)).toEqual({});
  });

  test('SET_NARRATIVE untuk kunci tabel silang (xt:)', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_NARRATIVE', key: 'xt:q-puas:bd_gender', text: 'Teks', basisHash: 'abcdefabcdef' });
    expect(buildPatch(s.saved, s.draft).narratives).toEqual({ 'xt:q-puas:bd_gender': 'Teks' });
  });

  test('DISCARD mengembalikan draft ke versi tersimpan', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_KEY', key: 'mode', value: 'tatap_muka' });
    s = editorReducer(s, { type: 'DISCARD' });
    expect(s.draft).toBe(s.saved);
  });
});

describe('simpan & konflik', () => {
  test('SAVE_OK: versi server diambil, ketikan selama permintaan tetap dipertahankan', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'cover', id: 'client', entry: { value: 'A' } });
    s = editorReducer(s, { type: 'SAVE_START' });
    expect(s.saving).toBe(true);
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'cover', id: 'period_text', entry: { value: 'NOVEMBER 2026' } });
    const response = { ...clone(s.sending), rev: 5, _meta: { changed: true } };
    s = editorReducer(s, { type: 'SAVE_OK', response });
    expect(s.saving).toBe(false);
    expect(s.saved.rev).toBe(5);
    expect(s.saved._meta).toBeUndefined();
    expect(s.meta).toEqual({ changed: true });
    expect(buildPatch(s.saved, s.draft)).toEqual({ cover: { period_text: { value: 'NOVEMBER 2026' } } });
  });

  test('SAVE_CONFLICT lalu CONFLICT_APPLY: draft = patch saya di atas versi terbaru', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'cover', id: 'client', entry: { value: 'Dinas Baru' } });
    s = editorReducer(s, { type: 'SAVE_START' });
    const current = { ...clone(s.saved), rev: 5, mode: 'tatap_muka', _meta: {} };
    s = editorReducer(s, { type: 'SAVE_CONFLICT', current });
    expect(s.conflict.myPatch).toEqual({ cover: { client: { value: 'Dinas Baru' } } });
    s = editorReducer(s, { type: 'CONFLICT_APPLY' });
    expect(s.conflict).toBeNull();
    expect(s.saved.rev).toBe(5);
    expect(s.draft.mode).toBe('tatap_muka');
    expect(s.draft.cover.client).toEqual({ value: 'Dinas Baru' });
  });

  test('SAVE_INVALID memetakan details[].path ke isian (indeks bagian → id bagian)', () => {
    let s = loaded();
    s = editorReducer(s, {
      type: 'SAVE_INVALID',
      message: 'Konfigurasi laporan tidak valid.',
      details: [
        { path: 'methodology_fields.moe.value', level: 'error', message: 'MoE salah' },
        { path: 'section_groups[0].title', level: 'error', message: 'Nama bagian wajib diisi.' },
        { path: 'questions.q-puas.chart', level: 'error', message: 'Grafik tidak tersedia' },
      ],
    });
    expect(s.serverErrors).toEqual({
      'methodology_fields.moe': 'MoE salah',
      'section_groups.g_layanan': 'Nama bagian wajib diisi.',
      'questions.q-puas.chart': 'Grafik tidak tersedia',
    });
    // Mengubah isian itu menghapus tanda galat server-nya.
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'methodology_fields', id: 'moe', entry: { value: 2.5 } });
    expect(s.serverErrors['methodology_fields.moe']).toBeUndefined();
    expect(s.serverErrors['questions.q-puas.chart']).toBe('Grafik tidak tersedia');
  });

  test('SAVE_INVALID menyimpan pesan details[] unik untuk banner; SAVE_START/DISCARD menghapusnya', () => {
    let s = loaded();
    s = editorReducer(s, {
      type: 'SAVE_INVALID',
      message: 'Konfigurasi laporan tidak valid.',
      details: [
        { path: 'waves.items[0].survey_id', level: 'error', message: 'Survei draf tidak bisa ditautkan' },
        { path: 'waves.items[2].survey_id', level: 'error', message: 'Survei draf tidak bisa ditautkan' },
        { path: 'crosstabs.targets[0].question_id', level: 'error', message: "Pertanyaan 'X' dipilih dua kali" },
        { path: 'x', level: 'error' },
      ],
    });
    expect(s.saveDetails).toEqual(['Survei draf tidak bisa ditautkan', "Pertanyaan 'X' dipilih dua kali"]);
    expect(s.serverErrors).toEqual({ 'waves.items': 'Survei draf tidak bisa ditautkan', 'crosstabs.targets': "Pertanyaan 'X' dipilih dua kali", x: 'Isian tidak valid.' });
    expect(editorReducer(s, { type: 'SAVE_START' }).saveDetails).toEqual([]);
    expect(editorReducer(s, { type: 'DISCARD' }).saveDetails).toEqual([]);
    expect(editorReducer(s, { type: 'SAVE_FAIL', message: 'x' }).saveDetails).toEqual([]);
  });

  test('BUNDLE_REFRESH: bundel baru dipakai, draf & versi tersimpan utuh; bundel lebih tua dibuang', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'SET_ENTRY', group: 'cover', id: 'client', entry: { value: 'Ketikan' } });
    const fresh = clone(bundleFixture);
    fresh.questions[0].matched_waves = 7;
    const next = editorReducer(s, { type: 'BUNDLE_REFRESH', bundle: fresh });
    expect(next.bundle).toBe(fresh);
    expect(next.draft).toBe(s.draft);
    expect(next.saved).toBe(s.saved);
    expect(next.canEdit).toBe(true);
    // balapan: Simpan berikutnya sudah rev 6, bundel rev 5 datang terlambat → dibuang
    const ahead = { ...s, saved: { ...s.saved, rev: 6 } };
    const late = clone(bundleFixture);
    late.config.rev = 5;
    expect(editorReducer(ahead, { type: 'BUNDLE_REFRESH', bundle: late })).toBe(ahead);
    // bundel rusak atau editor belum siap → diabaikan
    expect(editorReducer(s, { type: 'BUNDLE_REFRESH', bundle: { survey: {} } })).toBe(s);
    expect(editorReducer(initialState, { type: 'BUNDLE_REFRESH', bundle: fresh })).toBe(initialState);
  });

  test('RESTORE_DRAFT menerapkan patch cermin lokal; DISMISS_RESTORE membuangnya', () => {
    const b = clone(bundleFixture);
    let s = editorReducer(initialState, { type: 'LOAD_OK', bundle: b, restore: { base_rev: 4, saved_at: 1, patch: { mode: 'tatap_muka' } } });
    expect(s.restore).not.toBeNull();
    const restored = editorReducer(s, { type: 'RESTORE_DRAFT' });
    expect(restored.draft.mode).toBe('tatap_muka');
    expect(restored.restore).toBeNull();
    s = editorReducer(s, { type: 'DISMISS_RESTORE' });
    expect(s.restore).toBeNull();
    expect(s.draft.mode).toBe('online');
  });

  test('RESTORE_DRAFT di atas draf saat ini: suntingan selama banner tampil tidak hilang', () => {
    const b = clone(bundleFixture);
    const restore = { base_rev: 4, saved_at: 1, patch: { methodology_fields: { moe: { value: 2.9 } }, mode: 'tatap_muka' } };
    let s = editorReducer(initialState, { type: 'LOAD_OK', bundle: b, restore });
    s = editorReducer(s, { type: 'SET_KEY', key: 'confidential', value: { enabled: false } });
    s = editorReducer(s, { type: 'SET_KEY', key: 'mode', value: 'online' });
    s = editorReducer(s, { type: 'RESTORE_DRAFT' });
    expect(s.draft.confidential).toEqual({ enabled: false }); // suntingan selama banner tetap ada
    expect(s.draft.methodology_fields.moe).toEqual({ value: 2.9 }); // patch cermin diterapkan
    expect(s.draft.mode).toBe('tatap_muka'); // kunci yang sama → nilai cermin (pilihan "Pulihkan") menang
    expect(buildPatch(s.saved, s.draft)).toEqual({
      mode: 'tatap_muka', confidential: { enabled: false }, methodology_fields: { moe: { value: 2.9 } },
    });
  });

  test('AUTO_TEXTS menggabung teks otomatis; tanpa perubahan → state sama', () => {
    let s = loaded();
    s = editorReducer(s, { type: 'AUTO_TEXTS', map: { 'q-puas': { text: 'Baru', hash: 'abcdefabcdef' }, bad: null } });
    expect(s.autoTexts).toEqual({ 'q-puas': { text: 'Baru', hash: 'abcdefabcdef' } });
    expect(editorReducer(s, { type: 'AUTO_TEXTS', map: { 'q-puas': { text: 'Baru', hash: 'abcdefabcdef' } } })).toBe(s);
  });
});

describe('susunan isi', () => {
  const questions = Q(['d1', 'd2', 'a', 'b', 'c', 'e', 'f']);
  const draft = {
    demographics: ['d1', 'd2', 'gone'],
    section_groups: [
      { id: 'g_satu', title: 'Satu', question_ids: ['a', 'b', 'd1'] },
      { id: 'g_dua', title: 'Dua', subtitle: '', show_divider: false, question_ids: ['c', 'a'] },
    ],
  };
  const outline = buildOutline(draft, questions);

  test('buildOutline: id tak dikenal dibuang, tiap id sekali, sisanya urut kuesioner', () => {
    expect(outline.profile).toEqual(['d1', 'd2']);
    expect(outline.groups.map((g) => g.question_ids)).toEqual([['a', 'b'], ['c']]);
    expect(outline.rest).toEqual(['e', 'f']);
  });

  test('moveQuestion: tukar di dalam bagian; lintas batas bagian; ujung = tetap', () => {
    expect(moveQuestion(outline, 'a', 1).groups[0].question_ids).toEqual(['b', 'a']);
    const down = moveQuestion(outline, 'b', 1);
    expect(down.groups.map((g) => g.question_ids)).toEqual([['a'], ['b', 'c']]);
    const up = moveQuestion(outline, 'c', -1);
    expect(up.groups.map((g) => g.question_ids)).toEqual([['a', 'b', 'c'], []]);
    expect(moveQuestion(outline, 'a', -1)).toBe(outline);
    expect(moveQuestion(outline, 'c', 1)).toBe(outline);
    expect(canMoveQuestion(outline, 'a', -1)).toBe(false);
  });

  test('profil hanya bergeser di dalam profil; "belum masuk bagian" tidak bisa digeser', () => {
    expect(moveQuestion(outline, 'd1', 1).profile).toEqual(['d2', 'd1']);
    expect(moveQuestion(outline, 'd2', 1)).toBe(outline);
    expect(moveQuestion(outline, 'e', -1)).toBe(outline);
  });

  test('moveQuestionTo profil/bagian/sisa; locateQuestion', () => {
    const toProfile = moveQuestionTo(outline, 'e', 'profile');
    expect(toProfile.profile).toEqual(['d1', 'd2', 'e']);
    const toGroup = moveQuestionTo(outline, 'd1', 'g_dua');
    expect(toGroup.groups[1].question_ids).toEqual(['c', 'd1']);
    expect(locateQuestion(toGroup, 'd1')).toEqual({ list: 'g_dua', index: 1, size: 2 });
    expect(moveQuestionTo(outline, 'a', 'g_tidak_ada')).toBe(outline);
    expect(locateQuestion(outline, 'zzz')).toBeNull();
  });

  test('hapus bagian → pertanyaannya ke "belum masuk bagian"; outlineToConfig memadatkan', () => {
    const removed = removeGroup(outline, 'g_satu');
    const cfg = outlineToConfig(removed);
    expect(cfg.section_groups).toEqual([{ id: 'g_dua', title: 'Dua', show_divider: false, question_ids: ['c'] }]);
    expect(buildOutline({ ...draft, ...cfg }, questions).rest).toEqual(['a', 'b', 'e', 'f']);
    expect(outlineToConfig({ profile: [], groups: [], rest: ['a'] })).toEqual({ demographics: undefined, section_groups: undefined });
  });

  test('moveGroup / updateGroup / addGroup', () => {
    expect(moveGroup(outline, 'g_dua', -1).groups.map((g) => g.id)).toEqual(['g_dua', 'g_satu']);
    expect(moveGroup(outline, 'g_satu', -1)).toBe(outline);
    const upd = updateGroup(outline, 'g_satu', { hidden: true, subtitle: 'Sub' });
    expect(outlineToConfig(upd).section_groups[0]).toEqual({ id: 'g_satu', title: 'Satu', subtitle: 'Sub', hidden: true, question_ids: ['a', 'b'] });
    expect(addGroup(outline, { id: 'g_baru', title: 'Baru' }).groups[2]).toEqual({ id: 'g_baru', title: 'Baru', question_ids: [] });
  });

  test('autoQuestionTitle: profil / bagian (kapital) / sisa', () => {
    expect(autoQuestionTitle(outline, 'd1')).toBe('PROFIL RESPONDEN');
    expect(autoQuestionTitle(outline, 'a')).toBe('SATU');
    expect(autoQuestionTitle(outline, 'e')).toBe('HASIL LAINNYA');
    expect(autoQuestionTitle(buildOutline({}, questions), 'a')).toBe('HASIL SURVEI');
  });

  test('newGroupId: pola g_[a-z0-9]{8}, unik', () => {
    const ids = new Set(Array.from({ length: 1000 }, () => newGroupId()));
    expect(ids.size).toBe(1000);
    for (const id of ids) expect(id).toMatch(/^g_[a-z0-9]{8}$/);
  });

  test('properti: urutan aksi acak tetap menyimpan setiap pertanyaan tepat sekali', () => {
    const ids = questions.map((q) => q.id);
    const action = fc.oneof(
      fc.record({ k: fc.constant('move'), q: fc.constantFrom(...ids), d: fc.constantFrom(-1, 1) }),
      fc.record({ k: fc.constant('to'), q: fc.constantFrom(...ids), t: fc.constantFrom('profile', 'rest', 'g_satu', 'g_dua') }),
      fc.record({ k: fc.constant('del'), g: fc.constantFrom('g_satu', 'g_dua') }),
      fc.record({ k: fc.constant('mg'), g: fc.constantFrom('g_satu', 'g_dua'), d: fc.constantFrom(-1, 1) }),
    );
    fc.assert(fc.property(fc.array(action, { maxLength: 25 }), (actions) => {
      let cur = buildOutline(draft, questions);
      let d = { ...draft };
      for (const a of actions) {
        if (a.k === 'move') cur = moveQuestion(cur, a.q, a.d);
        else if (a.k === 'to') cur = moveQuestionTo(cur, a.q, a.t);
        else if (a.k === 'del') cur = removeGroup(cur, a.g);
        else cur = moveGroup(cur, a.g, a.d);
        d = { ...d, ...outlineToConfig(cur) };
        cur = buildOutline(d, questions);
      }
      const all = [...cur.profile, ...cur.groups.flatMap((g) => g.question_ids), ...cur.rest];
      return all.length === ids.length && new Set(all).size === ids.length;
    }), { numRuns: 200 });
  });
});

describe('blok slide', () => {
  test('middleOrder: entri dikenal & unik, sisanya urutan bawaan; sampul/penutup tetap di ujung', () => {
    expect(middleOrder({ order: ['results', 'results', 'province_map', 'methodology'] })).toEqual(['results', 'methodology', 'profile', 'crosstabs']);
    expect(slideBlockOrder(undefined)).toEqual(['cover', 'methodology', 'profile', 'results', 'crosstabs', 'closing']);
  });

  test('setBlockEnabled tri-state & pemadatan', () => {
    let slides = setBlockEnabled(undefined, 'profile', false);
    expect(slides).toEqual({ enabled: { profile: false } });
    slides = setBlockEnabled(slides, 'closing', true);
    expect(slides).toEqual({ enabled: { profile: false, closing: true } });
    slides = setBlockEnabled(slides, 'profile', undefined);
    slides = setBlockEnabled(slides, 'closing', undefined);
    expect(slides).toBeUndefined();
  });

  test('moveBlock menyimpan order hanya bila beda dari bawaan', () => {
    const moved = moveBlock(undefined, 'crosstabs', -1);
    expect(moved).toEqual({ order: ['methodology', 'profile', 'crosstabs', 'results'] });
    expect(moveBlock(moved, 'crosstabs', 1)).toBeUndefined();
    expect(moveBlock(undefined, 'methodology', -1)).toBeUndefined();
  });

  test('autoBlockEnabled: profil butuh demografi; tabel silang butuh target & kategori', () => {
    const qs = Q(['d1', 'a']);
    expect(autoBlockEnabled('cover', {}, qs)).toBe(true);
    expect(autoBlockEnabled('profile', { demographics: ['x'] }, qs)).toBe(false);
    expect(autoBlockEnabled('profile', { demographics: ['d1'] }, qs)).toBe(true);
    expect(autoBlockEnabled('crosstabs', { crosstabs: { targets: [{}], breakdowns: [] } }, qs)).toBe(false);
    expect(autoBlockEnabled('crosstabs', { crosstabs: { targets: [{}], breakdowns: [{}] } }, qs)).toBe(true);
  });
});

describe('cermin draf lokal (safeStorage)', () => {
  const SV = 'sv-cermin';
  beforeEach(() => clearDraft(SV));

  test('simpan, baca, hapus; patch kosong = hapus', () => {
    saveDraft(SV, { base_rev: 4, patch: { mode: 'online' } }, 1000);
    expect(loadDraft(SV, { now: 2000 })).toEqual({ base_rev: 4, saved_at: 1000, patch: { mode: 'online' } });
    saveDraft(SV, { base_rev: 4, patch: {} }, 3000);
    expect(loadDraft(SV, { now: 4000 })).toBeNull();
  });

  test('kunci per pengguna: cermin pengguna lain tidak terbaca', () => {
    const prevUser = localStore.getItem('user');
    try {
      localStore.setItem('user', JSON.stringify({ id: 'u-1', role: 'admin' }));
      expect(currentUserId()).toBe('u-1');
      expect(draftKey(SV)).toBe(`${DRAFT_PREFIX}u-1:${SV}`);
      saveDraft(SV, { base_rev: 4, patch: { mode: 'online' } }, 1000);
      expect(loadDraft(SV, { now: 2000 })).not.toBeNull();
      localStore.setItem('user', JSON.stringify({ id: 'u-2', role: 'admin' }));
      expect(loadDraft(SV, { now: 2000 })).toBeNull();
      expect(localStore.getItem(draftKey(SV, 'u-1'))).not.toBeNull();
      localStore.removeItem('user');
      expect(currentUserId()).toBe('anon');
      localStore.setItem('user', '{rusak');
      expect(currentUserId()).toBe('anon');
    } finally {
      localStore.removeItem(draftKey(SV, 'u-1'));
      if (prevUser === null) localStore.removeItem('user');
      else localStore.setItem('user', prevUser);
    }
  });

  test('lebih tua dari 7 hari atau rusak → dihapus diam-diam', () => {
    saveDraft(SV, { base_rev: 1, patch: { mode: 'online' } }, 0);
    expect(loadDraft(SV, { now: DRAFT_MAX_AGE_MS + 1 })).toBeNull();
    expect(localStore.getItem(draftKey(SV))).toBeNull();
    localStore.setItem(draftKey(SV), '{rusak');
    expect(loadDraft(SV)).toBeNull();
  });
});

describe('hash narasi = server (sha1 teks dinormalisasi spasi, 12 heks)', () => {
  test.each(bundleFixture.questions.map((q) => [q.id, q.auto.narrative, q.auto.narrative_hash]))(
    '%s',
    async (_id, text, hash) => {
      expect(await narrativeHashAsync(text)).toBe(hash);
      expect(await narrativeHashAsync(`  ${text.replace(/ /g, '\n ')}  `)).toBe(hash);
    },
  );
});
