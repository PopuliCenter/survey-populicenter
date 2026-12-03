/**
 * exportFile.js — susun ekspor data mentah (xlsx/csv) tanpa memuat semua jawaban.
 *
 * Dulu seluruh respons + jawaban + teks & opsi pertanyaan dimuat sekaligus lewat
 * Sequelize. Pada 1.340 respons × 233 pertanyaan heap worker (536 MB) habis dan
 * job menggantung selamanya; beberapa ekspor serentak mematikan proses web.
 * Sekarang: daftar id dulu, lalu jawaban dibaca per potongan dan langsung ditulis.
 *
 * Judul kolom dan isi sel TIDAK berubah — dipakai klien untuk SPSS.
 */
const ExcelJS = require('exceljs');
const { once } = require('events');
const { stringify } = require('csv-stringify');
const { Op } = require('sequelize');
const { Response, Answer, User } = require('../models');

const CHUNK_SIZE = 50;

// Di atas ini ekspor dikerjakan worker agar proses web tetap melayani TPD.
const SYNC_MAX_RESPONSES = 1000;
const SYNC_MAX_CELLS = 50000;

const isLargeExport = (responseCount, questionCount) =>
  responseCount > SYNC_MAX_RESPONSES || responseCount * questionCount > SYNC_MAX_CELLS;

/**
 * Build export data structure from responses and questions
 */
function buildExportData(responses, questions) {
  const metaHeaders = [
    'ID Responden',
    'Nomor Kuesioner',
    'Nama Surveyor',
    'Email Surveyor',
    'Tanggal Pengisian',
    'Waktu Mulai',
    'Waktu Selesai',
    'Durasi (detik)',
    'Latitude',
    'Longitude',
    'Geo Status',
  ];

  // Dynamic question headers
  // For matrix questions: one column per row with header "{question.text} - {rowName}"
  // For indonesia_region: one column per level (Provinsi, Kab/Kota, Kecamatan, Desa/Kelurahan)
  const questionHeaders = [];
  for (const q of questions) {
    if (q.type === 'matrix' && q.options && Array.isArray(q.options.rows)) {
      for (const row of q.options.rows) {
        questionHeaders.push(`${q.text} - ${row}`);
      }
    } else if (q.type === 'indonesia_region') {
      const depth = (q.options && q.options.depth) || 'village';
      questionHeaders.push(`${q.text} - Provinsi`);
      if (depth === 'regency' || depth === 'district' || depth === 'village') {
        questionHeaders.push(`${q.text} - Kabupaten/Kota`);
      }
      if (depth === 'district' || depth === 'village') {
        questionHeaders.push(`${q.text} - Kecamatan`);
      }
      if (depth === 'village') {
        questionHeaders.push(`${q.text} - Desa/Kelurahan`);
      }
    } else {
      questionHeaders.push(q.text);
    }
  }
  const headers = [...metaHeaders, ...questionHeaders];

  const rows = responses.map((r) => {
    const answerMap = {};
    for (const a of r.answers || []) {
      if (a.question_id) {
        answerMap[a.question_id] = a;
      }
    }

    const metaValues = [
      r.id,
      r.questionnaire_number,
      r.surveyor ? r.surveyor.name : '',
      r.surveyor ? r.surveyor.email : '',
      r.created_at ? r.created_at.toISOString() : '',
      r.start_time ? r.start_time.toISOString() : '',
      r.end_time ? r.end_time.toISOString() : '',
      r.duration_seconds !== null && r.duration_seconds !== undefined ? r.duration_seconds : '',
      r.latitude !== null && r.latitude !== undefined ? parseFloat(r.latitude) : '',
      r.longitude !== null && r.longitude !== undefined ? parseFloat(r.longitude) : '',
      r.geo_status || '',
    ];

    const questionValues = [];
    for (const q of questions) {
      const answer = answerMap[q.id];

      if (q.type === 'matrix' && q.options && Array.isArray(q.options.rows)) {
        // Matrix: one value per row
        const json = answer && answer.answer_json ? answer.answer_json : {};
        for (const row of q.options.rows) {
          questionValues.push(json[row] || '');
        }
      } else if (q.type === 'indonesia_region') {
        // Wilayah Indonesia: satu kolom per tingkat wilayah sesuai depth
        const depth = (q.options && q.options.depth) || 'village';
        const v = (answer && answer.answer_json) ? answer.answer_json : {};
        questionValues.push(v.province_name || '');
        if (depth === 'regency' || depth === 'district' || depth === 'village') {
          questionValues.push(v.regency_name || '');
        }
        if (depth === 'district' || depth === 'village') {
          questionValues.push(v.district_name || '');
        }
        if (depth === 'village') {
          questionValues.push(v.village_name || '');
        }
      } else if (!answer) {
        questionValues.push('');
      } else if (q.type === 'photo') {
        questionValues.push(answer.photo_path || '');
      } else if (answer.answer_json !== null && answer.answer_json !== undefined) {
        questionValues.push(
          Array.isArray(answer.answer_json)
            ? answer.answer_json.map((v) => (typeof v === 'string' && v.startsWith('__other__:')) ? v.replace('__other__:', '') : v).join(', ')
            : JSON.stringify(answer.answer_json)
        );
      } else {
        questionValues.push(
          answer.answer_value !== null && answer.answer_value !== undefined
            ? (answer.answer_value.startsWith && answer.answer_value.startsWith('__other__:')
                ? answer.answer_value.replace('__other__:', '')
                : answer.answer_value)
            : ''
        );
      }
    }

    return [...metaValues, ...questionValues];
  });

  return { headers, rows };
}

/** Baris ekspor per potongan, urut waktu masuk. */
async function* exportRowChunks(whereClause, questions) {
  const list = await Response.findAll({
    where: whereClause,
    attributes: ['id'],
    order: [['created_at', 'ASC'], ['id', 'ASC']],
    raw: true,
  });
  const ids = list.map((r) => r.id);

  for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
    const part = ids.slice(i, i + CHUNK_SIZE);
    const found = await Response.findAll({
      where: { id: { [Op.in]: part } },
      attributes: [
        'id', 'questionnaire_number', 'surveyor_id', 'start_time', 'end_time',
        'duration_seconds', 'latitude', 'longitude', 'geo_status', 'created_at',
      ],
      include: [
        { model: User, as: 'surveyor', attributes: ['id', 'name', 'email'] },
        { model: Answer, as: 'answers', attributes: ['id', 'question_id', 'answer_value', 'answer_json', 'photo_path'] },
      ],
    });
    const byId = new Map(found.map((r) => [r.id, r]));
    // Respons yang dihapus di tengah ekspor dilewati.
    yield buildExportData(part.map((id) => byId.get(id)).filter(Boolean), questions).rows;
  }
}

/** Tulis xlsx ke stream (respons HTTP atau berkas), selesai saat stream ditutup. */
async function writeXlsx(stream, whereClause, questions) {
  const { headers } = buildExportData([], questions);
  const workbook = new ExcelJS.stream.xlsx.WorkbookWriter({ stream, useStyles: true, useSharedStrings: true });
  const worksheet = workbook.addWorksheet('Laporan');

  // Lebar kolom harus ditetapkan sebelum baris pertama ditulis, jadi dihitung
  // dari judul + potongan pertama.
  const start = (rows) => {
    worksheet.columns = headers.map((h, idx) => {
      const longest = rows.reduce((max, row) => Math.max(max, row[idx] ? String(row[idx]).length : 0), (h || '').length);
      return { width: Math.min(longest + 2, 60) };
    });
    const headerRow = worksheet.addRow(headers);
    headerRow.font = { bold: true };
    headerRow.commit();
  };

  let started = false;
  for await (const rows of exportRowChunks(whereClause, questions)) {
    if (stream.destroyed) return; // klien menutup unduhan
    if (!started) { start(rows); started = true; }
    for (const row of rows) worksheet.addRow(row).commit();
  }
  if (!started) start([]);
  worksheet.commit();
  const closed = once(stream, 'close');
  closed.catch(() => {});
  await Promise.race([workbook.commit(), closed]);
}

/** Tulis csv ke stream, menunggu bila penerima lambat. mapCell: pengaman sel opsional. */
async function writeCsv(stream, whereClause, questions, { mapCell } = {}) {
  const cells = (row) => (mapCell ? row.map(mapCell) : row);
  const stringifier = stringify({ header: false });
  const failed = new Promise((_, reject) => {
    stringifier.on('error', reject);
    stream.on('error', reject);
  });
  failed.catch(() => {});
  const finished = once(stream, 'finish');
  finished.catch(() => {});
  stringifier.pipe(stream);

  stringifier.write(cells(buildExportData([], questions).headers));
  for await (const rows of exportRowChunks(whereClause, questions)) {
    if (stream.destroyed) return;
    let ready = true;
    for (const row of rows) ready = stringifier.write(cells(row));
    if (!ready) await Promise.race([once(stringifier, 'drain'), once(stream, 'close'), failed]);
  }
  stringifier.end();
  await Promise.race([finished, once(stream, 'close'), failed]);
}

module.exports = { buildExportData, writeXlsx, writeCsv, isLargeExport, exportRowChunks, CHUNK_SIZE };
