/**
 * WP1 — suggestBreakdowns (data §5.3): saran kategori pembanding. Murni.
 */
'use strict';

const { suggestBreakdowns, suggestEducationGroups, isProvinceList } = require('../../../../src/utils/report/data/suggestBreakdowns');

const opt = (v, l) => ({ value: String(v), label: l });
const QS = [
  { id: 'q-nama', text: 'Nama responden', type: 'short_text', order_index: 0 },
  { id: 'q-kota', text: 'Tinggal di perkotaan atau perdesaan?', type: 'single_choice', order_index: 1, options: [opt(1, 'Kota'), opt(2, 'Desa')] },
  { id: 'q-sex', text: 'Responden', type: 'single_choice', order_index: 2, options: [opt(1, 'Laki-laki'), opt(2, 'Perempuan')] },
  { id: 'q-umur', text: 'Berapa umur Anda?', type: 'numeric_scale', order_index: 3, options: {} },
  { id: 'q-prov', text: 'Provinsi domisili', type: 'single_choice', order_index: 4, options: [opt(1, 'DKI Jakarta'), opt(2, 'Jawa Barat'), opt(3, 'Bali'), opt(4, 'D.I. Yogyakarta'), opt(5, 'Lainnya')] },
  {
    id: 'q-edu', text: 'Pendidikan terakhir', type: 'single_choice', order_index: 5,
    options: [opt(1, 'Tidak tamat SD'), opt(2, 'SD/sederajat'), opt(3, 'SMP'), opt(4, 'SMA/SMK'), opt(5, 'D3'), opt(6, 'S1'), opt(9, 'Tidak menjawab')],
  },
  { id: 'q-agama', text: 'Agama', type: 'single_choice', order_index: 6, options: [opt(1, 'Islam'), opt(2, 'Kristen')] },
  { id: 'q-partai', text: 'Partai pilihan', type: 'single_choice', order_index: 7, options: [opt(1, 'Partai A'), opt(2, 'Partai B')] },
  { id: 'q-jk2', text: 'Jenis kelamin pasangan', type: 'single_choice', order_index: 8, options: [opt(1, 'Laki-laki'), opt(2, 'Perempuan')] },
];

describe('suggestBreakdowns', () => {
  test('aturan data §5.3, satu saran per id, urut tabel aturan', () => {
    const out = suggestBreakdowns(QS);
    expect(out.map((s) => [s.id, s.question_id, s.source.kind])).toEqual([
      ['bd_gender', 'q-sex', 'question'],
      ['bd_region', 'q-prov', 'province_region'],
      ['bd_age', 'q-umur', 'age_bands'],
      ['bd_edu', 'q-edu', 'question'],
      ['bd_religion', 'q-agama', 'question'],
      ['bd_party', 'q-partai', 'question'],
      ['bd_urban', 'q-kota', 'question'],
    ]);
    expect(out[1].source).toEqual({ kind: 'province_region', question_id: 'q-prov', scheme: 'populi4', groups: null });
    expect(out[2].source.bands).toHaveLength(5);
  });

  test('pertanyaan di demographics diperiksa lebih dulu', () => {
    const out = suggestBreakdowns(QS, { demographics: ['q-jk2'] });
    expect(out.find((s) => s.id === 'bd_gender').question_id).toBe('q-jk2');
  });

  test('kelompok pendidikan: DK/RF dilewati, null bila < 2 kelompok', () => {
    expect(suggestEducationGroups(QS[5].options)).toEqual([
      { label: 'SD ke bawah', values: ['1', '2'] },
      { label: 'SMP', values: ['3'] },
      { label: 'SMA', values: ['4'] },
      { label: 'Akademi/Diploma/Perguruan Tinggi', values: ['5', '6'] },
    ]);
    expect(suggestEducationGroups([opt(1, 'SMA')])).toBeNull();
  });

  test('daftar provinsi: ≥ 80% label dikenali', () => {
    expect(isProvinceList(QS[4])).toBe(true); // 4 dari 5 = 80%
    expect(isProvinceList({ options: [opt(1, 'Aceh'), opt(2, 'Bali'), opt(3, 'Papua'), opt(4, 'Luar negeri')] })).toBe(false); // 75%
    expect(isProvinceList({ options: [opt(1, 'Aceh'), opt(2, 'Papua')] })).toBe(true);
  });
});
