/**
 * crosstabUtils — fungsi murni tab Tabel Silang (PLAN §5 WP6): rentang usia
 * tumpang tindih, provinsi di dua wilayah, provinsi yang belum masuk wilayah,
 * pasangan & slide, saran otomatis yang tidak menimpa.
 */
import { describe, test, expect } from 'vitest';
import bundle from '../__fixtures__/bundle.json';
import sourcesRes from '../__fixtures__/crosstabSources.json';
import {
  ageBandIssues, breakdownTitle, comparableCrosstabs, copySchemeGroups, crosstabSlidesActive, crosstabsIsDefault,
  effectiveBreakdownIds, eligibleSources, eligibleTargets, groupValueIssues, kindsForType, memberOwner, moveIndex,
  newBreakdown, pairCount, parseAgeInput, parseCt, readCrosstabs, regionGroupIssues, selfPair, setMember,
  sourceOptions, suggestFromSources, switchBreakdownSource, toggleTargetBreakdown,
} from '../crosstab/crosstabUtils';

const cfg = bundle.config.crosstabs;
const provinces = sourcesRes.provinces;

describe('kelompok usia', () => {
  test('rentang tumpang tindih ditandai dengan nama kedua kelompok', () => {
    const { errors, overlaps } = ageBandIssues([
      { label: '17-25 tahun', min: 17, max: 25 },
      { label: '20-30 tahun', min: 20, max: 30 },
      { label: '31 ke atas', min: 31, max: null },
    ]);
    expect(errors).toEqual([]);
    expect(overlaps.map((o) => o.message)).toEqual(['Rentang usia tumpang tindih: 17-25 tahun dan 20-30 tahun']);
  });

  test('rentang terbuka (max kosong) ikut dicek; bawaan templat bersih', () => {
    expect(ageBandIssues([{ label: '56+', min: 56, max: null }, { label: '60-70', min: 60, max: 70 }]).overlaps).toHaveLength(1);
    expect(ageBandIssues(sourcesRes.default_age_bands)).toEqual({ errors: [], overlaps: [] });
  });

  test('rentang tidak valid & nama kosong', () => {
    const { errors } = ageBandIssues([{ label: 'Terbalik', min: 40, max: 30 }, { label: '', min: 10, max: 12 }, { label: 'Tua', min: 130, max: null }]);
    expect(errors.map((e) => e.message)).toEqual([
      'Rentang usia tidak valid: Terbalik',
      'Nama kelompok usia wajib diisi',
      'Rentang usia tidak valid: Tua',
    ]);
    expect(parseAgeInput('')).toBeNull();
    expect(parseAgeInput(' 25 ')).toBe(25);
    expect(Number.isNaN(parseAgeInput('2,5'))).toBe(true);
  });
});

describe('wilayah kustom', () => {
  test('provinsi di dua wilayah → galat', () => {
    const groups = [
      { label: 'Barat', note: null, provinces: ['ACEH', 'JAKARTA'] },
      { label: 'Timur', note: null, provinces: ['PAPUA', 'JAKARTA'] },
    ];
    const { errors } = regionGroupIssues(groups, provinces);
    expect(errors.map((e) => e.message)).toEqual(['Provinsi DKI Jakarta ada di dua wilayah']);
  });

  test('provinsi yang belum masuk wilayah mana pun didaftar', () => {
    const groups = copySchemeGroups(sourcesRes.region_schemes.populi4);
    expect(regionGroupIssues(groups, provinces)).toEqual({ errors: [], missing: [] });
    const fewer = groups.map((g, i) => (i === 3 ? { ...g, provinces: g.provinces.filter((p) => p !== 'BALI' && p !== 'PAPUA') } : g));
    expect(regionGroupIssues(fewer, provinces).missing).toEqual(['Bali', 'Papua']);
  });

  test('salinan skema prasetel tidak berbagi array dengan aslinya', () => {
    const copy = copySchemeGroups(sourcesRes.region_schemes.populi4);
    expect(copy).toHaveLength(4);
    expect(copy[1]).toEqual({ label: 'Jawa bagian barat', note: 'DKI Jakarta, Banten, Jawa Barat', provinces: ['JAKARTA', 'BANTEN', 'JAWA BARAT'] });
    copy[1].provinces.push('X');
    expect(sourcesRes.region_schemes.populi4.groups[1].provinces).not.toContain('X');
  });

  test('mencentang anggota yang sudah di kelompok lain memindahkannya', () => {
    const groups = [{ label: 'A', provinces: ['ACEH'] }, { label: 'B', provinces: [] }];
    const next = setMember(groups, 1, 'ACEH', true, 'provinces');
    expect(next).toEqual([{ label: 'A', provinces: [] }, { label: 'B', provinces: ['ACEH'] }]);
    expect(memberOwner(next, 'ACEH', 'provinces')).toBe(1);
    expect(setMember(next, 1, 'ACEH', false, 'provinces')[1].provinces).toEqual([]);
  });
});

describe('kelompok opsi', () => {
  const options = [{ key: '1', label: 'SD' }, { key: '2', label: 'SMP' }, { key: '3', label: 'SMA' }];

  test('opsi di dua kelompok → galat; opsi belum berkelompok didaftar', () => {
    const res = groupValueIssues([{ label: 'Rendah', values: ['1', '2'] }, { label: 'Menengah', values: ['2'] }], options);
    expect(res.errors.map((e) => e.message)).toEqual(["Opsi 'SMP' ada di dua kelompok"]);
    expect(res.ungrouped).toEqual(['SMA']);
    expect(groupValueIssues([{ label: '', values: [] }], options).errors[0].message).toBe('Nama kelompok wajib diisi');
  });

  test('opsi sumber: pilihan & skala penilaian', () => {
    const src = sourcesRes.sources.find((s) => s.question_id === 'q-gender');
    expect(sourceOptions(src)).toEqual([{ key: '1', label: 'Laki-laki' }, { key: '2', label: 'Perempuan' }]);
    expect(sourceOptions({ type: 'rating_scale', options: { min: 1, max: 3 } }).map((o) => o.key)).toEqual(['1', '2', '3']);
  });
});

describe('pasangan & slide', () => {
  test('null = semua kategori; mematikan lalu menyalakan lagi semua → null', () => {
    const t = cfg.targets[0];
    expect(effectiveBreakdownIds(t, cfg.breakdowns)).toEqual(['bd_gender']);
    const on = toggleTargetBreakdown(t, 'bd_age', true, cfg.breakdowns);
    expect(on.breakdown_ids).toBeNull();
    const off = toggleTargetBreakdown(on, 'bd_gender', false, cfg.breakdowns);
    expect(off.breakdown_ids).toEqual(['bd_age']);
  });

  test('jumlah slide: pasangan + pembatas; pasangan pertanyaan-sama tidak dihitung', () => {
    expect(pairCount(cfg)).toEqual({ pairs: 1, dividers: 1 });
    const more = {
      ...cfg,
      targets: [
        { ...cfg.targets[0], breakdown_ids: null },
        { question_id: 'q-gender', matrix_row: null, breakdown_ids: null, column_groups: null, title: null },
      ],
    };
    expect(selfPair(more.targets[1], cfg.breakdowns[0])).toBe(true);
    expect(pairCount(more)).toEqual({ pairs: 3, dividers: 2 });
    expect(pairCount({ ...more, show_dividers: false })).toEqual({ pairs: 3, dividers: 0 });
    expect(pairCount(undefined)).toEqual({ pairs: 0, dividers: 0 });
  });

  test('status blok slide: pilihan eksplisit menang, selain itu otomatis', () => {
    expect(crosstabSlidesActive({ crosstabs: cfg })).toEqual({ active: true, explicit: false });
    expect(crosstabSlidesActive({ crosstabs: cfg, slides: { enabled: { crosstabs: false } } })).toEqual({ active: false, explicit: true });
    expect(crosstabSlidesActive({ crosstabs: { breakdowns: cfg.breakdowns, targets: [] } }).active).toBe(false);
  });

  test('bawaan & bentuk banding', () => {
    expect(readCrosstabs(undefined)).toMatchObject({ low_n_threshold: 30, min_n_display: 0, mark_low_n: true, show_dividers: true });
    expect(crosstabsIsDefault(undefined)).toBe(true);
    expect(crosstabsIsDefault({ breakdowns: [], targets: [], show_dividers: true })).toBe(true);
    expect(crosstabsIsDefault(cfg)).toBe(false);
    expect(comparableCrosstabs({ targets: [{ question_id: 'q' }] }).targets[0])
      .toEqual({ question_id: 'q', matrix_row: null, breakdown_ids: null, column_groups: null, title: null });
  });

  test('judul slide & tautan dalam', () => {
    expect(breakdownTitle('Jenis Kelamin')).toBe('KATEGORI JENIS KELAMIN: INDIKATIF');
    expect(parseCt('q-puas|bd_gender')).toEqual({ qid: 'q-puas', bd: 'bd_gender' });
    expect(parseCt('q-puas')).toBeNull();
    expect(moveIndex(['a', 'b', 'c'], 0, 'down')).toEqual(['b', 'a', 'c']);
    expect(moveIndex(['a'], 0, 'up')).toEqual(['a']);
  });
});

describe('sumber & saran', () => {
  test('"Sarankan otomatis" tidak menimpa id yang ada & melewati pertanyaan terpakai', () => {
    const { next, added } = suggestFromSources(cfg, sourcesRes.sources);
    expect(added.map((b) => b.id)).toEqual(['bd_region']);
    expect(next.breakdowns.slice(0, 2)).toEqual(cfg.breakdowns);
    expect(next.breakdowns[2]).toEqual({
      id: 'bd_region',
      label: 'Wilayah',
      source: { kind: 'province_region', question_id: 'q-prov', scheme: 'populi4', groups: null },
    });
    const again = suggestFromSources(next, sourcesRes.sources);
    expect(again.added).toEqual([]);
    expect(again.next).toBe(next);
  });

  test('kategori baru dari sumber: saran dipakai bila id bebas; sumber umur → kelompok usia bawaan', () => {
    const gender = sourcesRes.sources.find((s) => s.question_id === 'q-gender');
    expect(newBreakdown(gender, { takenIds: new Set() })).toEqual({ id: 'bd_gender', label: 'Jenis Kelamin', source: gender.suggestion.source });
    const taken = newBreakdown(gender, { takenIds: new Set(['bd_gender']) });
    expect(taken.id).toMatch(/^bd_[a-z0-9]{5}$/);
    const age = newBreakdown({ question_id: 'q-umur', text: 'Berapa usia Anda?', type: 'numeric_scale', kinds: ['age_bands'], suggestion: null }, { takenIds: [] });
    expect(age.source).toEqual({ kind: 'age_bands', question_id: 'q-umur', bands: sourcesRes.default_age_bands });
    expect(age.label).toBe('Berapa usia Anda?');
  });

  test('ganti sumber kategori: nama otomatis ikut berganti, nama ketikan dipertahankan', () => {
    const gender = sourcesRes.sources.find((s) => s.question_id === 'q-gender');
    const prov = sourcesRes.sources.find((s) => s.question_id === 'q-prov');
    const puas = sourcesRes.sources.find((s) => s.question_id === 'q-puas');
    const bd = newBreakdown(gender, { takenIds: [] });
    const toProv = switchBreakdownSource(bd, gender, prov);
    expect(toProv).toMatchObject({ id: 'bd_gender', label: prov.suggestion.label, source: prov.suggestion.source });
    const toPuas = switchBreakdownSource(toProv, prov, puas);
    expect(toPuas.label).toBe('Seberapa puas Anda terhadap layanan publik di daerah Anda?');
    expect(toPuas.source).toEqual({ kind: 'question', question_id: 'q-puas', groups: null, rest_label: null });
    const custom = switchBreakdownSource({ ...bd, label: 'Gender responden' }, gender, prov);
    expect(custom.label).toBe('Gender responden');
    expect(custom.source.kind).toBe('province_region');
  });

  test('cadangan dari pertanyaan bundel bila crosstab-sources gagal', () => {
    const src = eligibleSources(null, bundle.questions);
    expect(src.map((s) => s.question_id)).toEqual(['q-gender', 'q-age', 'q-prov', 'q-puas', 'q-arah', 'q-rating']);
    expect(src.find((s) => s.question_id === 'q-prov').kinds).toEqual(['province_region']);
    const tg = eligibleTargets(null, bundle.questions);
    expect(tg.find((t) => t.question_id === 'q-matrix').matrix_rows).toEqual(['Kebersihan', 'Keamanan', 'Transportasi umum']);
    // baris matriks berupa objek → label (cermin backend matrixRows)
    const objRows = eligibleTargets(null, [{ id: 'm', text: 'M', type: 'matrix', options: { rows: [{ value: 'r1', label: 'Baris 1' }, { value: 'r2' }] } }]);
    expect(objRows[0].matrix_rows).toEqual(['Baris 1', 'r2']);
    expect(tg.some((t) => t.question_id === 'q-prov')).toBe(false);
    expect(kindsForType('single_choice')).toEqual(['question']);
    expect(eligibleSources(sourcesRes, [])).toHaveLength(sourcesRes.sources.length);
  });
});
