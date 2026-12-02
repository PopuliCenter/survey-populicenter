/**
 * waveUtils — fungsi murni tab Gelombang (PLAN §5 WP6): urutan, kode otomatis,
 * kode ganda (kode boleh null), question_map manual, chip pencocokan.
 */
import { describe, test, expect } from 'vitest';
import matchReport from '../__fixtures__/matchReport.json';
import bundle from '../__fixtures__/bundle.json';
import {
  addLinkedItems, addManualItem, assignPrevOption, autoCodeMap, autoOptionGuess, buildOverrideValue,
  cellBucket, clearOverride, codeInput, comparableWaves, compatibleTypes, countOverridesForSurvey,
  duplicateCodes, effectiveCode, filterCounts, filterMatchRows, itemIssues, mappableOptions, matchChip,
  matchRequestWaves, moveItem, newestFirst, newId, parseLimit, pruneSurvey, readOverride, readWaves, removeItem, renumber,
  resetDuplicateCodes, setPrimaryPrevOption, settleValue, sortOldestFirst, suggestCodes, summarizeMatch,
  summaryText, toRoman, unmappedPrev, updateItem, wavePeriodText, wavesIsDefault, writeOverride,
} from '../waves/waveUtils';

const OKT = 'f1c2a3b4-0000-4000-8000-000000000003';
const NOV1 = 'f1c2a3b4-0000-4000-8000-000000000002';
const items = bundle.config.waves.items;
const ctx = new Map(bundle.waves_context.map((c) => [c.survey_id, c]));

describe('urutan gelombang', () => {
  test('lama → baru menurut order; tampilan terbaru di atas', () => {
    const shuffled = [items[2], items[0], items[1]];
    expect(sortOldestFirst(shuffled).map((it) => it.id)).toEqual(['w_ags25', 'w_okt26', 'w_novi26']);
    expect(newestFirst(shuffled).map((it) => it.id)).toEqual(['w_novi26', 'w_okt26', 'w_ags25']);
  });

  test('order hilang → indeks; renumber menulis 0..n-1', () => {
    const list = [{ id: 'a' }, { id: 'b', order: 5 }, { id: 'c', order: 1 }];
    expect(renumber(sortOldestFirst(list)).map((it) => [it.id, it.order])).toEqual([['a', 0], ['c', 1], ['b', 2]]);
  });

  test('↑ menjadikan lebih baru, ↓ lebih lama; batas ujung tidak berubah', () => {
    const up = moveItem(items, 'w_okt26', 'newer');
    expect(sortOldestFirst(up).map((it) => it.id)).toEqual(['w_ags25', 'w_novi26', 'w_okt26']);
    expect(up.map((it) => it.order)).toEqual([0, 1, 2]);
    const same = moveItem(items, 'w_novi26', 'newer');
    expect(sortOldestFirst(same).map((it) => it.id)).toEqual(['w_ags25', 'w_okt26', 'w_novi26']);
    const down = moveItem(items, 'w_novi26', 'older');
    expect(sortOldestFirst(down).map((it) => it.id)).toEqual(['w_ags25', 'w_novi26', 'w_okt26']);
  });

  test('menautkan kandidat: bentuk baris baru, urut tanggal, lewati yang sudah tertaut', () => {
    const next = addLinkedItems(items, [
      { survey_id: 'sv-b', fieldwork: { start_date: '2026-11-10' } },
      { survey_id: NOV1, fieldwork: { start_date: '2026-11-02' } },
      { survey_id: 'sv-a', fieldwork: { start_date: '2026-09-01' } },
    ]);
    expect(next).toHaveLength(5);
    const added = next.slice(3);
    expect(added.map((it) => it.survey_id)).toEqual(['sv-a', 'sv-b']);
    for (const it of added) {
      expect(it).toMatchObject({ code: null, in_charts: true, in_history: true });
      expect(it.id).toMatch(/^w_[a-z0-9]{5}$/);
    }
    expect(added.map((it) => it.order)).toEqual([3, 4]);
  });

  test('maksimal 24 gelombang', () => {
    const many = Array.from({ length: 23 }, (_, i) => ({ id: `w${i}`, survey_id: `s${i}`, order: i }));
    const next = addLinkedItems(many, [{ survey_id: 'x1' }, { survey_id: 'x2' }]);
    expect(next).toHaveLength(24);
    expect(addManualItem(next)).toHaveLength(24);
  });

  test('baris manual: paling lama, tanpa grafik, wajib berkode', () => {
    const next = addManualItem(items);
    expect(next[0]).toMatchObject({ survey_id: null, code: null, in_charts: false, in_history: true, order: 0 });
    expect(itemIssues(next[0])).toEqual(['Kode gelombang wajib diisi untuk baris manual']);
    expect(updateItem(next, next[0].id, { in_charts: true })[0].in_charts).toBe(false);
    expect(removeItem(next, next[0].id)).toHaveLength(3);
  });

  test('isian kode & batas', () => {
    expect(codeInput('  Nov   II 26 ')).toBe('Nov II 26');
    expect(codeInput('   ')).toBeNull();
    expect(codeInput('x'.repeat(30))).toHaveLength(20);
    expect(parseLimit('chart_max', '12')).toBe(8);
    expect(parseLimit('line_max', '1')).toBe(2);
    expect(parseLimit('history_max', 'abc')).toBeNull();
  });

  test('newId unik berformat prefix_xxxxx', () => {
    const ids = new Set(Array.from({ length: 500 }, () => newId('w')));
    expect(ids.size).toBeGreaterThan(495);
    for (const id of ids) expect(id).toMatch(/^w_[a-z0-9]{5}$/);
  });

  test('badan pencocokan: hanya baris tertaut, tanpa kode/periode/metode/id', () => {
    const draft = {
      current_code: 'Nov X 26',
      chart_max: 3,
      items: [
        ...items.map((it) => (it.id === 'w_okt26' ? { ...it, code: 'Okt 26', in_charts: false } : it)),
        { id: 'w_baru', survey_id: null, code: null, order: 9, in_charts: false, in_history: true },
      ],
    };
    expect(matchRequestWaves(draft)).toEqual({ items: [
      { survey_id: OKT, code: null, order: 0, in_charts: false },
      { survey_id: NOV1, code: null, order: 1, in_charts: true },
    ] });
    // kode/periode berubah → badan sama (tidak memicu pencocokan ulang)
    const edited = { ...draft, items: draft.items.map((it) => ({ ...it, code: 'Z', period_override: 'x' })) };
    expect(matchRequestWaves(edited)).toEqual(matchRequestWaves(draft));
    expect(matchRequestWaves(undefined)).toEqual({ items: [] });
  });

  test('periode baris tertaut gaya metodologi', () => {
    expect(wavePeriodText(ctx.get(OKT))).toBe('12-15 Oktober 2026');
    expect(wavePeriodText(null)).toBe('');
  });
});

describe('kode otomatis (cermin suggestWaveCodes)', () => {
  test('bulan sama → nomor romawi menurut tanggal mulai; tanggal kosong → tanpa saran', () => {
    const m = suggestCodes([
      { key: 'b', start_date: '2026-11-16' },
      { key: 'a', start_date: '2026-11-02' },
      { key: 'c', start_date: '2026-10-12' },
      { key: 'd', start_date: null },
    ]);
    expect(m.get('a')).toBe('Nov I 26');
    expect(m.get('b')).toBe('Nov II 26');
    expect(m.get('c')).toBe('Okt 26');
    expect(m.has('d')).toBe(false);
    expect(toRoman(4)).toBe('IV');
  });

  test('autoCodeMap dari fixture bundel sama dengan saran server', () => {
    const autos = autoCodeMap({ items, contextById: ctx, currentStart: '2026-11-16' });
    expect(autos.current).toBe('Nov II 26');
    expect(autos.byId).toEqual({ w_okt26: 'Okt 26', w_novi26: 'Nov I 26' });
    expect(effectiveCode(items[1], autos.byId.w_okt26)).toEqual({ code: 'Okt 26', auto: true });
    expect(effectiveCode(items[0], null)).toEqual({ code: 'Ags 25', auto: false });
  });

  test('gelombang baru di bulan yang sama mengubah nomor romawi; tanpa tanggal → saran server', () => {
    const extra = new Map(ctx);
    extra.set('sv-x', { survey_id: 'sv-x', exists: true, start_date: '2026-10-25', suggested_code: 'X' });
    extra.set('sv-y', { survey_id: 'sv-y', exists: true, start_date: null, suggested_code: 'Sep 26' });
    const list = addLinkedItems(items, [{ survey_id: 'sv-x' }, { survey_id: 'sv-y' }]);
    const autos = autoCodeMap({ items: list, contextById: extra, currentStart: '2026-11-16' });
    expect(autos.byId.w_okt26).toBe('Okt I 26');
    const ix = list.find((it) => it.survey_id === 'sv-x').id;
    const iy = list.find((it) => it.survey_id === 'sv-y').id;
    expect(autos.byId[ix]).toBe('Okt II 26');
    expect(autos.byId[iy]).toBe('Sep 26');
    expect(autoCodeMap({ items: [], contextById: new Map(), currentStart: null, currentFallback: 'Gel' }).current).toBe('Gel');
  });
});

describe('kode ganda (kode boleh null)', () => {
  const autos = { current: 'Nov II 26', byId: { w_okt26: 'Okt 26', w_novi26: 'Nov I 26' } };

  test('kode null tidak pernah bentrok', () => {
    expect(duplicateCodes({ waves: bundle.config.waves, autos })).toEqual({ explicit: [], withAuto: [] });
  });

  test('kode isian sama (abaikan huruf & spasi), termasuk kode survei ini', () => {
    const waves = {
      current_code: 'nov  ii 26',
      items: [
        { id: 'w1', survey_id: OKT, code: 'Nov II 26', order: 0 },
        { id: 'w2', survey_id: null, code: 'Ags 25', order: 1 },
        { id: 'w3', survey_id: NOV1, code: 'ags 25', order: 2 },
      ],
    };
    const res = duplicateCodes({ waves, autos: { current: 'Nov II 26', byId: {} } });
    expect(res.explicit).toEqual(['nov  ii 26', 'Ags 25']);
  });

  test('kode isian sama dengan kode otomatis gelombang lain → petunjuk', () => {
    const waves = { items: [{ id: 'm', survey_id: null, code: 'Okt 26', order: 0 }, { id: 'w_okt26', survey_id: OKT, code: null, order: 1 }] };
    const res = duplicateCodes({ waves, autos: { current: 'Nov II 26', byId: { w_okt26: 'Okt 26' } } });
    expect(res.explicit).toEqual([]);
    expect(res.withAuto).toEqual(['Okt 26']);
  });

  test('"Pakai kode otomatis" hanya mengosongkan kode tertaut & survei ini', () => {
    const waves = {
      current_code: 'Okt 26',
      items: [
        { id: 'w1', survey_id: OKT, code: 'Okt 26', order: 0 },
        { id: 'w2', survey_id: null, code: 'Okt 26', order: 1 },
      ],
    };
    const next = resetDuplicateCodes(waves, ['Okt 26']);
    expect(next.current_code).toBeNull();
    expect(next.items[0].code).toBeNull();
    expect(next.items[1].code).toBe('Okt 26');
  });
});

describe('nilai tersimpan & bawaan', () => {
  test('readWaves mengisi bawaan; wavesIsDefault', () => {
    expect(readWaves(undefined)).toMatchObject({ chart_max: 7, line_max: 12, history_max: 12, items: [] });
    expect(wavesIsDefault(undefined)).toBe(true);
    expect(wavesIsDefault({ chart_max: 7 })).toBe(true);
    expect(wavesIsDefault({ chart_max: 6 })).toBe(false);
  });

  test('settleValue: kembali sama dengan tersimpan → objek tersimpan; kosong tanpa tersimpan → null', () => {
    const saved = bundle.config.waves;
    const edited = { ...saved, items: moveItem(saved.items, 'w_okt26', 'newer') };
    const back = { ...edited, items: moveItem(edited.items, 'w_okt26', 'older') };
    expect(settleValue(back, saved, { read: comparableWaves })).toBe(saved);
    expect(settleValue(edited, saved, { read: comparableWaves })).toBe(edited);
    expect(settleValue({ current_code: null }, undefined, { read: comparableWaves, isEmpty: wavesIsDefault })).toBeNull();
  });
});

describe('question_map manual', () => {
  const qm = bundle.config.question_map;

  test('readOverride: string, null, objek, tidak ada', () => {
    expect(readOverride(qm, 'q-arah', OKT)).toMatchObject({ question_id: 'p2-arah', shorthand: true });
    expect(readOverride({ q: { s: null } }, 'q', 's')).toMatchObject({ question_id: null, shorthand: true });
    expect(readOverride({ q: { s: { question_id: 'p', options: { 1: ['2'] } } } }, 'q', 's'))
      .toEqual({ question_id: 'p', options: { 1: ['2'] }, rows: {}, shorthand: false });
    expect(readOverride(qm, 'q-puas', OKT)).toBeUndefined();
  });

  test('tulis, hapus (baris kosong ikut hilang), pangkas per survei', () => {
    const w = writeOverride(qm, 'q-puas', NOV1, 'p1-puas');
    expect(w['q-puas']).toEqual({ [NOV1]: 'p1-puas' });
    expect(clearOverride(w, 'q-puas', NOV1)['q-puas']).toBeUndefined();
    expect(clearOverride(qm, 'q-arah', OKT)).toEqual({});
    expect(countOverridesForSurvey(w, OKT)).toBe(1);
    expect(pruneSurvey(w, OKT)).toEqual({ 'q-puas': { [NOV1]: 'p1-puas' } });
  });

  test('nilai laci: tanpa padanan → null; opsi tak disentuh → string; diubah → objek', () => {
    expect(buildOverrideValue({ questionId: null })).toBeNull();
    expect(buildOverrideValue({ questionId: 'p2-puas', options: { 1: ['1'] }, touched: false })).toBe('p2-puas');
    expect(buildOverrideValue({ questionId: 'p2-puas', options: { 1: ['2'], 2: [] }, touched: true }))
      .toEqual({ question_id: 'p2-puas', options: { 1: ['2'], 2: [] }, rows: {} });
  });

  test('pemetaan opsi: satu opsi lama satu tujuan; tebakan label; belum dipetakan', () => {
    const cur = [{ key: '1', label: 'Sangat puas' }, { key: '2', label: 'Puas' }, { key: '9', label: 'Tidak tahu' }];
    const prev = [{ key: 'a', label: 'sangat  PUAS' }, { key: 'b', label: 'Puas.' }, { key: 'c', label: 'Ragu' }];
    const guess = autoOptionGuess(cur, prev);
    expect(guess).toEqual({ 1: ['a'], 2: ['b'], 9: [] });
    expect(unmappedPrev(guess, prev).map((p) => p.key)).toEqual(['c']);
    const moved = assignPrevOption(guess, '9', 'b', true);
    expect(moved).toEqual({ 1: ['a'], 2: [], 9: ['b'] });
    const primary = setPrimaryPrevOption({ 1: ['a', 'x'], 2: ['b'] }, '1', 'b');
    expect(primary).toEqual({ 1: ['b', 'x'], 2: [] });
    expect(setPrimaryPrevOption({ 1: ['a', 'x'] }, '1', '')).toEqual({ 1: [] });
  });

  test('opsi yang bisa dipetakan: pilihan & skala; matriks/wilayah tidak', () => {
    const q = bundle.questions.find((x) => x.id === 'q-puas');
    expect(mappableOptions(q).map((o) => o.key)).toEqual(['1', '2', '3', '4', '8']);
    expect(mappableOptions(bundle.questions.find((x) => x.id === 'q-rating'))).toHaveLength(10);
    expect(mappableOptions(bundle.questions.find((x) => x.id === 'q-matrix'))).toEqual([]);
  });

  test('jenis yang boleh dipadankan manual', () => {
    expect(compatibleTypes('single_choice', 'rating_scale')).toBe(true);
    expect(compatibleTypes('single_choice', 'multiple_choice')).toBe(false);
    expect(compatibleTypes('matrix', 'matrix')).toBe(true);
  });
});

describe('chip & saringan pencocokan', () => {
  test('teks chip per status (data §6.1)', () => {
    expect(matchChip({ status: 'auto', score: 0.97 }).label).toBe('Cocok 97%');
    expect(matchChip({ status: 'review', score: 0.72 })).toMatchObject({ label: 'Perlu dicek 72%', tone: 'warning' });
    expect(matchChip({ status: 'none' }).label).toBe('Tidak ditemukan');
    expect(matchChip({ status: 'manual' }).label).toBe('Dikonfirmasi');
    expect(matchChip({ status: 'excluded' })).toMatchObject({ label: 'Dikecualikan', struck: true });
    expect(matchChip({ status: 'invalid' })).toMatchObject({ label: 'Rujukan rusak', tone: 'negative' });
    expect(cellBucket({ status: 'invalid' })).toBe('review');
  });

  test('ringkasan & saringan dari fixture MatchReport', () => {
    const sum = summarizeMatch(matchReport);
    expect(sum).toEqual({ auto: 8, review: 0, none: 5, manual: 1 });
    expect(summaryText(sum)).toBe('Ringkasan: 8 cocok · 0 perlu dicek · 5 tidak ditemukan · 1 manual');
    expect(filterMatchRows(matchReport.questions, 'manual').map((q) => q.question_id)).toEqual(['q-arah']);
    expect(filterMatchRows(matchReport.questions, 'none').map((q) => q.question_id)).toEqual(['q-prov', 'q-rating', 'q-matrix']);
    expect(filterCounts(matchReport.questions)).toEqual({ all: 7, review: 0, none: 3, manual: 1 });
  });
});
