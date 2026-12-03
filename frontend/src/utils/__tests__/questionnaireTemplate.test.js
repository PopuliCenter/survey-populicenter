/**
 * questionnaireTemplate — template kuesioner: parser, contoh, panduan.
 *
 * Contoh di template dijalankan lewat parser DAN modul server yang asli
 * (portableSkipLogic, skipLogicEvaluator, randomizeOrderValidator), supaya
 * panduan tidak pernah menjanjikan sesuatu yang tidak diterima aplikasi.
 */
import { describe, test, expect } from 'vitest';
import { createRequire } from 'node:module';
import ExcelJS from 'exceljs';
import { COLUMNS, EXAMPLE_ROWS, HEADERS, OPERATORS, QUESTION_TYPES, answerCodeRows, buildTemplateWorkbook, questionsToRows, rowsToQuestions } from '../questionnaireTemplate';
import { parseCsvText, parseSpreadsheet } from '../spreadsheet';

const require = createRequire(import.meta.url);
const { fromPortable } = require('../../../../backend/src/utils/portableSkipLogic.js');
const { computeHiddenQuestions } = require('../../../../backend/src/utils/skipLogicEvaluator.js');
const { validateRandomizeOrderState } = require('../../../../backend/src/utils/randomizeOrderValidator.js');
const { validateSkipLogicNoCycles } = require('../../../../backend/src/utils/skipLogicValidator.js');

const toObjects = (rows) => rows.map((r, i) => ({ ...Object.fromEntries(HEADERS.map((h, j) => [h, r[j]])), __row: i + 2 }));
const one = (over) => rowsToQuestions([{ teks: 'X', ...over }]);
const ok = (rows) => {
  const { questions, errors } = rowsToQuestions(rows);
  expect(errors).toEqual([]);
  return questions;
};
/** Seperti di server: ID p1..pn, lalu hitung nomor yang tersembunyi untuk jawaban tertentu. */
const hiddenFor = (questions, answers) => {
  const ids = questions.map((_q, i) => `p${i + 1}`);
  const stored = questions.map((q, i) => {
    const r = fromPortable(q.skip_logic, i, ids);
    expect(r.error).toBeUndefined();
    return { ...q, id: ids[i], order_index: i, skip_logic: r.skipLogic };
  });
  expect(validateSkipLogicNoCycles(stored).valid).toBe(true);
  expect(validateRandomizeOrderState(stored)).toEqual({ valid: true });
  return [...computeHiddenQuestions(stored, answers)].sort();
};

describe('contoh di template', () => {
  test('sah di parser & aturan server; lompat bekerja seperti yang ditulis panduan', () => {
    const questions = ok(toObjects(EXAMPLE_ROWS));
    expect(questions).toHaveLength(EXAMPLE_ROWS.length);
    expect(hiddenFor(questions, { p5: '2' })).toEqual(['p6', 'p7']); // Tidak → P8
    expect(hiddenFor(questions, { p5: '1' })).toEqual([]);
    expect(questions[1].auto_fill).toEqual({ source: 'questionnaire_number_parity', odd_value: '1', even_value: '2' });
    expect(questions.filter((q) => q.randomize_order).map((q) => q.text)).toHaveLength(2);
  });

  test('memakai hampir semua tipe dan setiap kolom', () => {
    const used = new Set(ok(toObjects(EXAMPLE_ROWS)).map((q) => q.type));
    for (const t of ['unique_id', 'single_choice', 'multiple_choice', 'indonesia_region', 'numeric_scale', 'rating_scale', 'matrix', 'phone_number', 'long_text']) expect(used).toContain(t);
    HEADERS.forEach((h, i) => expect(EXAMPLE_ROWS.some((r) => r[i] !== ''), `kolom ${h}`).toBe(true));
    EXAMPLE_ROWS.forEach((r) => expect(r).toHaveLength(HEADERS.length));
  });
});

describe('rowsToQuestions — dasar', () => {
  test('template lama 4 kolom tetap diterima', () => {
    const q = ok([
      { teks: 'Apa jenis kelamin Anda?', tipe: 'single_choice', wajib: 'ya', opsi: 'Laki-laki|Perempuan' },
      { teks: 'Saran', tipe: 'long_text', wajib: 'tidak', opsi: '' },
    ]);
    expect(q[0]).toMatchObject({ is_required: true, options: [{ value: 'Laki-laki', label: 'Laki-laki' }, { value: 'Perempuan', label: 'Perempuan' }], skip_logic: null, randomize_order: false });
  });

  test('setiap nama, kode, dan alias tipe dikenali', () => {
    const opsi = { single_choice: 'a|b', multiple_choice: 'a|b', matrix: 'a|b' };
    for (const t of QUESTION_TYPES) {
      for (const name of [t.code, t.label, t.label.toUpperCase(), ...t.aliases]) {
        const { questions, errors } = one({ tipe: name, opsi: opsi[t.code] || '', baris: t.code === 'matrix' ? 'x' : '' });
        expect(errors, name).toEqual([]);
        expect(questions[0].type).toBe(t.code);
      }
    }
  });

  test.each([
    [{ tipe: 'Rating Scale' }, { min: 1, max: 5, display: 'numbers', labels: {} }],
    [{ tipe: 'Rating Scale', opsi: 'bintang|Buruk|Baik', min: '1', maks: '10' }, { min: 1, max: 10, display: 'stars', labels: { min: 'Buruk', max: 'Baik' } }],
    [{ tipe: 'Nomor Telepon' }, { min_length: 10, max_length: 13 }],
    [{ tipe: 'Skala Numerik', min: '17' }, { validation: { min_value: 17 } }],
    [{ tipe: 'Teks Pendek', maks: '50' }, { validation: { max_length: 50 } }],
    [{ tipe: 'Tanggal', min: '2026-01-01' }, { min_date: '2026-01-01', max_date: null }],
    [{ tipe: 'Wilayah Indonesia', opsi: 'Kabupaten' }, { depth: 'regency' }],
    [{ tipe: 'Matrix', opsi: 'Baik|Buruk', baris: 'A|B' }, { rows: ['A', 'B'], columns: ['Baik', 'Buruk'] }],
    [{ tipe: 'Upload Foto' }, null],
  ])('opsi %j', (row, expected) => expect(ok([{ teks: 'X', ...row }])[0].options).toEqual(expected));

  test.each([
    [{ tipe: 'ngawur' }, /tipe "ngawur" tidak dikenal/],
    [{ tipe: 'Pilihan Tunggal', opsi: 'a' }, /minimal 2 pilihan/],
    [{ tipe: 'Pilihan Tunggal', opsi: '1=Ya|Tidak' }, /sebagian opsi memakai kode/],
    [{ tipe: 'Pilihan Tunggal', opsi: '1=Ya|1=Tidak' }, /kode opsi "1" ditulis dua kali/],
    [{ tipe: 'Pilihan Tunggal', opsi: 'Ya|ya' }, /ditulis dua kali/],
    [{ tipe: 'Matrix', opsi: 'a|b' }, /butuh kolom "baris"/],
    [{ tipe: 'Teks Pendek', opsi: 'a|b' }, /"opsi" tidak dipakai/],
    [{ tipe: 'Waktu', min: '1' }, /tidak dipakai untuk tipe Waktu/],
    [{ tipe: 'Skala Numerik', min: '9', maks: '1' }, /tidak boleh lebih besar/],
    [{ tipe: 'Rating Scale', maks: '11' }, /paling besar 10/],
    [{ tipe: 'Tanggal', min: '31/12/2026' }, /2026-12-31/],
    [{ tipe: 'Tanggal', min: '2026-02-31' }, /2026-12-31/],
    [{ tipe: 'Teks Pendek', wajib: 'mungkin' }, /"wajib" harus ya atau tidak/],
    [{ tipe: 'Teks Pendek', lainnya: 'ya' }, /hanya untuk Pilihan/],
    [{ tipe: 'Pilihan Tunggal', opsi: '1=L|2=P', isi_otomatis: 'ganjil=X|genap=P' }, /isi_otomatis/],
    [{ tipe: 'Nomor Kuesioner', acak_urutan: 'ya' }, /tidak boleh acak_urutan/],
  ])('ditolak dengan sebab: %j', (row, message) => {
    const { errors } = one(row);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^Baris 2: /);
    expect(errors[0]).toMatch(message);
  });

  test('galat menyebut nomor baris di berkas, terurut', () => {
    const { errors } = rowsToQuestions([
      { teks: 'A', tipe: 'x', __row: 5 }, { teks: '', tipe: 'Waktu', __row: 9 },
    ]);
    expect(errors.map((e) => e.split(':')[0])).toEqual(['Baris 5', 'Baris 9']);
  });
});

describe('rowsToQuestions — lompat', () => {
  // P1 tunggal, P2 ganda, P3 angka, P4 teks, P5 (aturan diuji di sini), P6, P7
  const base = (lompat, over = {}) => [
    { teks: 'a', tipe: 'Pilihan Tunggal', opsi: '1=Ya|2=Tidak', lainnya: 'ya' },
    { teks: 'b', tipe: 'Pilihan Ganda', opsi: '1=TV|2=Koran|3=Makan dan minum' },
    { teks: 'c', tipe: 'Skala Numerik' },
    { teks: 'd', tipe: 'Teks Pendek' },
    { teks: 'e', tipe: 'Pilihan Tunggal', opsi: '1=Ya|2=Tidak|3=Bisa jadi', lainnya: 'ya', lompat, ...over },
    { teks: 'f', tipe: 'Waktu' },
    { teks: 'g', tipe: 'Waktu' },
  ];
  const skipped = (lompat, answers) => hiddenFor(ok(base(lompat)), answers).length === 1;

  test.each([
    ['Tidak -> P7', { p5: '2' }, true],
    ['tidak->7', { p5: '2' }, true],
    ['2 → p7', { p5: '1' }, false],
    ['Lainnya -> P7', { p5: '__other__:ABC' }, true],
    ['!= 1 -> P7', { p5: '2' }, true],
    ['1 -> P7; 2 -> P7', { p5: '2' }, true],
    ['1 -> P7\n3 -> P7', { p5: '3' }, true],
    ['P1 = Ya -> P7', { p1: '1' }, true],
    ['P2 mengandung Koran -> P7', { p2: ['1', '2'] }, true],
    ['P2 = Koran -> P7', { p2: ['1', '2'] }, false],
    ['P2 mengandung Makan dan minum -> P7', { p2: ['3'] }, true],
    ['P3 > 60 -> P7', { p3: '61' }, true],
    ['P3>60 -> P7', { p3: '60' }, false],
    ['P3 < 17,5 -> P7', { p3: '17' }, true],
    ['P4 = jakarta -> P7', { p4: 'JAKARTA' }, true],
    ['P4 terisi -> P7', { p4: 'X' }, true],
    ['P4 kosong -> P7', {}, true],
    ['P1 = 2 DAN P3 > 17 -> P7', { p1: '2', p3: '20' }, true],
    ['P1 = 2 DAN P3 > 17 -> P7', { p1: '2', p3: '10' }, false],
  ])('%s dengan %j → dilewati: %s', (rule, answers, expected) => expect(skipped(rule, answers)).toBe(expected));

  test.each([
    ['Tidak', /harus berbentuk syarat -> tujuan/],
    ['Tidak -> P99', /tujuan lompat P99 tidak ada/],
    ['Tidak -> P2', /harus di bawah/],
    ['Tidak -> selesai', /tidak ada tujuan "selesai"/],
    ['Mungkin -> P7', /Pilihan yang ada: Ya, Tidak, Bisa jadi/],
    ['P1 = Entah -> P7', /jawaban "Entah"/],
    ['P6 terisi -> P7', /letaknya di bawah/],
    ['P9 = 1 -> P7', /P9, tetapi nomor itu tidak ada/],
    ['P3 > banyak -> P7', /butuh angka/],
  ])('aturan salah "%s" ditolak', (rule, message) => {
    const { errors } = rowsToQuestions(base(rule));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(message);
  });

  test('setiap contoh operator di Codebook benar-benar diterima', () => {
    for (const [, example] of OPERATORS) {
      const rows = [
        { no: 'P1', teks: 'a', tipe: 'Waktu' },
        { no: 'P2', teks: 'b', tipe: 'Pilihan Tunggal', opsi: '1=Ya|2=Tidak' },
        { no: 'P3', teks: 'c', tipe: 'Pilihan Ganda', opsi: '1=A|2=B' },
        { no: 'P4', teks: 'd', tipe: 'Skala Numerik' },
        { no: 'P5', teks: 'e', tipe: 'Teks Pendek' },
        { no: 'P6', teks: 'f', tipe: 'Pilihan Tunggal', opsi: '1=Ya|2=Tidak', lompat: example },
        { no: 'P7', teks: 'g', tipe: 'Waktu' },
      ];
      expect(rowsToQuestions(rows).errors, example).toEqual([]);
    }
  });

  test('kode bebas (A1) dan angka Excel (3.0) bisa dirujuk; nomor kembar ditolak', () => {
    const q = ok([
      { no: 'A1', teks: 'a', tipe: 'Pilihan Tunggal', opsi: 'Ya|Tidak', lompat: 'Tidak -> b1' },
      { no: '', teks: 'b', tipe: 'Waktu' },
      { no: 'B1', teks: 'c', tipe: 'Waktu' },
    ]);
    expect(q[0].skip_logic[0].target_no).toBe(3);
    expect(rowsToQuestions([{ no: '1', teks: 'a', tipe: 'Waktu' }, { no: 'P1', teks: 'b', tipe: 'Waktu' }]).errors[0]).toMatch(/P1 dipakai dua kali/);
  });

  test('acak_urutan ditolak di sumber, tujuan, dan di antara lompatan; boleh di luarnya', () => {
    for (const i of [4, 5, 6]) {
      const rows = base('Tidak -> P7');
      rows[i].acak_urutan = 'ya';
      expect(rowsToQuestions(rows).errors, `baris ke-${i + 1}`).toHaveLength(1);
    }
    const rows = base('Tidak -> P7');
    rows[0].acak_urutan = 'ya';
    rows[1].acak_urutan = 'ya';
    expect(rowsToQuestions(rows).errors).toEqual([]);
  });
});

describe('berkas template', () => {
  test('xlsx: 4 sheet; sheet Kuesioner kosong, contoh tidak ikut terimpor', async () => {
    const buf = await buildTemplateWorkbook(ExcelJS).xlsx.writeBuffer();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buf);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Kuesioner', 'Contoh', 'Panduan', 'Codebook']);
    const form = wb.worksheets[0];
    expect(form.getRow(1).values.slice(1)).toEqual(HEADERS);
    expect(form.getCell('A1').note).toBeTruthy();
    expect(form.getColumn(HEADERS.indexOf('lompat') + 1).numFmt).toBe('@');
    const file = new File([buf], 't.xlsx');
    if (!file.arrayBuffer) file.arrayBuffer = async () => buf;
    expect(await parseSpreadsheet(file)).toEqual([]);

    const text = (name) => { const out = []; wb.getWorksheet(name).eachRow((r) => out.push(r.values.slice(1).join(' | '))); return out.join('\n'); };
    for (const c of COLUMNS) expect(text('Panduan')).toContain(c.guide);
    for (const t of QUESTION_TYPES) expect(text('Codebook')).toContain(`${t.label} | ${t.code}`);
  });

  test('daftar pilihan Excel tidak melewati batas 255 karakter', () => {
    expect(QUESTION_TYPES.map((t) => t.label).join(',').length).toBeLessThan(255);
    expect(QUESTION_TYPES.every((t) => !t.label.includes(','))).toBe(true);
  });

  test('contoh disalin ke sheet Kuesioner → terimpor utuh lewat berkas sungguhan', async () => {
    const wb = buildTemplateWorkbook(ExcelJS);
    EXAMPLE_ROWS.forEach((r) => wb.getWorksheet('Kuesioner').addRow(r));
    const buf = await wb.xlsx.writeBuffer();
    const file = new File([buf], 't.xlsx');
    file.arrayBuffer = async () => buf;
    const rows = await parseSpreadsheet(file);
    expect(rows[0].__row).toBe(2);
    expect(ok(rows)).toEqual(ok(toObjects(EXAMPLE_ROWS)));
  });
});

describe('parseCsvText', () => {
  test('CSV Excel Indonesia: titik koma, BOM, kutip berisi baris baru', () => {
    const rows = parseCsvText('﻿teks;tipe;opsi;lompat\r\n"Halo; ""dunia""\r\nbaris dua";Pilihan Tunggal;Ya|Tidak;"Tidak -> P2"\r\n;;;\r\nB;Waktu;;\r\n');
    expect(rows).toEqual([
      { __row: 2, teks: 'Halo; "dunia"\nbaris dua', tipe: 'Pilihan Tunggal', opsi: 'Ya|Tidak', lompat: 'Tidak -> P2' },
      { __row: 5, teks: 'B', tipe: 'Waktu', opsi: '', lompat: '' },
    ]);
  });

  test('koma dan tab tetap dikenali; berkas kosong → []', () => {
    expect(parseCsvText('teks,tipe\nA,Waktu')[0]).toMatchObject({ teks: 'A', tipe: 'Waktu' });
    expect(parseCsvText('teks\ttipe\nA, B\tWaktu')[0].teks).toBe('A, B');
    expect(parseCsvText('\n\n')).toEqual([]);
  });
});

describe('ekspor kuesioner survei → impor lagi', () => {
  const choice = (over = {}) => ({ text: 'Q', type: 'single_choice', is_required: true, options: [{ value: '1', label: 'Ya' }, { value: '2', label: 'Tidak' }], ...over });
  const jump = (target, ...conditions) => ({ conditions: conditions.map(([question_no, operator, value = '']) => ({ question_no, operator, value })), action: 'jump_to', target_no: target });
  const back = (questions) => {
    const { rows, lossy } = questionsToRows(questions);
    expect(lossy).toEqual([]);
    return ok(toObjects(rows));
  };

  test('contoh template: baris → pertanyaan → baris → pertanyaan tetap sama', () => {
    const first = ok(toObjects(EXAMPLE_ROWS));
    expect(back(first)).toEqual(first);
  });

  test('semua bentuk syarat lompat, acak, dan Lainnya kembali utuh', () => {
    const questions = [
      choice({ allow_other: true, randomize_options: true, randomize_order: true }),
      choice({ type: 'multiple_choice', options: [{ value: 'sangat_setuju_sekali', label: 'Sangat setuju' }, { value: 'b', label: 'B' }] }),
      { text: 'Usia', type: 'numeric_scale', options: { validation: { min_value: 17 } } },
      { text: 'Kota', type: 'short_text', options: null },
      choice({ allow_other: true, skip_logic: [
        jump(8, [5, 'equals', '2']), jump(8, [5, 'equals', '__other__']), jump(8, [5, 'not_equals', '1']),
        jump(7, [2, 'contains', 'b'], [3, 'greater_than', '60']), jump(7, [2, 'equals', 'sangat_setuju_sekali']),
        jump(7, [4, 'is_answered']), jump(7, [4, 'is_empty']), jump(7, [4, 'contains', 'JAKARTA']), jump(7, [3, 'less_than', '17.5']),
      ] }),
      choice({ type: 'multiple_choice', skip_logic: [jump(8, [6, 'contains', '1']), jump(8, [6, 'equals', '2'])] }),
      choice({ options: [{ value: 'Baik', label: 'Baik' }, { value: 'Buruk, sekali', label: 'Buruk, sekali' }], skip_logic: [jump(8, [7, 'equals', 'Buruk, sekali'])] }),
      { text: 'Akhir', type: 'time', options: null },
    ];
    const again = back(questions);
    questions.forEach((q, i) => expect(again[i].skip_logic, `P${i + 1}`).toEqual(q.skip_logic || null));
    expect(again[0]).toMatchObject({ allow_other: true, randomize_options: true, randomize_order: true });
    expect(again[1].options).toEqual(questions[1].options);
  });

  test.each([
    [{ type: 'rating_scale', options: { min: 1, max: 10, display: 'stars', labels: { max: 'Sangat baik' } } }],
    [{ type: 'rating_scale', options: null }],
    [{ type: 'matrix', options: { rows: ['A', 'B'], columns: ['Baik', 'Buruk'] } }],
    [{ type: 'date', options: { min_date: '2026-01-01', max_date: '' } }],
    [{ type: 'phone_number', options: { min_length: 9, max_length: 12 } }],
    [{ type: 'unique_id', options: null }],
    [{ type: 'indonesia_region', options: { depth: 'district' } }],
    [{ type: 'long_text', options: { validation: { max_length: 500 } } }],
    [{ type: 'photo', options: {} }],
  ])('tipe %j tidak kehilangan pengaturan', (q) => {
    const [again] = back([{ text: 'Baris 1\r\nbaris 2', is_required: false, ...q }]);
    if (q.options && q.type !== 'date' && q.type !== 'photo') expect(again.options).toEqual(q.options);
  });

  test('isian yang tak bisa ditulis di Excel disebut nomornya, sisanya tetap terbaca', () => {
    const { rows, lossy } = questionsToRows([
      choice(),
      choice({ options: [{ value: 'a', label: 'Ya | setuju' }, { value: 'b', label: 'Tidak' }] }),
      choice({ options: [{ value: 'kode berspasi', label: 'Ya' }, { value: 'x', label: 'Tidak' }] }),
      choice({ options: [{ value: 'A=B', label: 'A=B' }, { value: 'C', label: 'C' }] }),
      { text: 'R', type: 'rating_scale', options: null },
    ]);
    expect(lossy).toEqual(['P2', 'P3', 'P4']);
    expect(rowsToQuestions(toObjects(rows)).errors).toHaveLength(1); // hanya P4 (pilihan berisi "=")
  });

  test('xlsx ekspor: terisi, berisi Kode Jawaban, dan bisa dibaca impor', async () => {
    const questions = ok(toObjects(EXAMPLE_ROWS));
    const wb = buildTemplateWorkbook(ExcelJS, questions);
    expect(wb.worksheets.map((w) => w.name)).toEqual(['Kuesioner', 'Kode Jawaban', 'Panduan', 'Codebook']);
    const buf = await wb.xlsx.writeBuffer();
    const file = new File([buf], 't.xlsx');
    file.arrayBuffer = async () => buf;
    expect(ok(await parseSpreadsheet(file))).toEqual(questions);
    const codes = answerCodeRows(questions);
    expect(codes).toContainEqual(['P5', 'Apakah Anda memakai angkutan umum dalam sebulan terakhir?', 'Pilihan Tunggal', '1', 'Ya']);
    expect(codes).toContainEqual(['', '', '', '10', 'Sangat baik']);
    expect(codes).toContainEqual(['', '', '', '(teks isian)', 'Lainnya']);
  });
});
