/**
 * Pembantu tes model laporan (WP4). Data SINTETIS saja (repo publik):
 * "Survei Contoh", "Partai A–G", n = 1.230.
 */
'use strict';

const path = require('path');

const FIXTURES = path.join(__dirname, '..', '..', '..', 'fixtures', 'report');
const SURVEY_ID = 'f1c2a3b4-0000-4000-8000-000000000001';

/** Salinan dalam fixture WP0 (aman diubah per tes). */
function fixture(name) {
  return JSON.parse(JSON.stringify(require(path.join(FIXTURES, name))));
}

/**
 * MultiWave sintetis.
 *   categories: [[key, label, tag?, polarity?], ...] (urutan tampilan)
 *   series:     [{ code, values, n?, current? }, ...] lama → baru (terakhir = gelombang ini)
 */
function mw({
  id = 'q-x', type = 'single_choice', text = 'Pertanyaan contoh?', order_mode = 'value',
  categories = [], series = [], likert = null, average = null, too_many_categories = false,
} = {}) {
  return {
    question_id: id,
    type,
    text,
    order_mode,
    multi: type === 'multiple_choice',
    empty: false,
    too_many_categories,
    mixed_modes: false,
    categories: categories.map(([key, label, tag = null, polarity = null]) => ({ key, label, tag, polarity })),
    series: series.map((s, i, arr) => ({
      wave_code: s.code,
      survey_id: s.sid || `f1c2a3b4-0000-4000-8000-00000000010${i}`,
      is_current: s.current === undefined ? i === arr.length - 1 : s.current,
      mode: 'online',
      n: s.n === undefined ? 1230 : s.n,
      values: s.values,
      counts: s.values.map((v) => (v === null ? null : Math.round(v * 12.3))),
      match: null,
    })),
    likert,
    average,
    warnings: [],
  };
}

/** ResolvedQuestion minimal. */
function rq(id, over = {}) {
  return {
    id,
    type: 'single_choice',
    role: 'result',
    group_id: 'g_1',
    hidden: false,
    hidden_is_auto: true,
    title: 'HASIL SURVEI',
    title_is_auto: true,
    question_text: `Teks ${id}`,
    question_text_is_auto: true,
    chart: 'auto',
    sort: 'auto',
    trend: true,
    brackets: 'auto',
    narrative: null,
    narrative_is_auto: true,
    auto_narrative: '',
    auto_narrative_hash: '000000000000',
    narrative_stale: false,
    ...over,
  };
}

/** ResolvedConfig minimal di sekitar daftar pertanyaan hasil. */
function resolvedFor({
  questions = {}, profile = [], groups = null, order = ['cover', 'methodology', 'profile', 'results', 'crosstabs', 'closing'],
  enabled = {}, mode = 'online',
} = {}) {
  const resultIds = Object.keys(questions).filter((k) => !profile.includes(k));
  return {
    mode: { value: mode, is_auto: false },
    period: null,
    wave_code: 'Nov II 26',
    cover: {
      fields: {},
      mode_label: 'SURVEI ONLINE',
      title_lines: ['CONTOH KEPUASAN'],
      client: null,
      period_heading: 'PERIODE SURVEI',
      period_text: null,
      map: { mode: 'auto' },
    },
    footer_text: null,
    confidential: { enabled: true, text: 'CONFIDENTIAL - TIDAK UNTUK PUBLIKASI' },
    methodology: { title: 'METODE SURVEI', fields: {} },
    outline: {
      profile,
      groups: groups || [{
        id: 'g_1', title: 'Hasil Survei', subtitle: null, show_divider: true, hidden: false, implicit: false, question_ids: resultIds,
      }],
    },
    questions,
    slides: {
      order,
      enabled: {
        cover: true, methodology: true, profile: true, results: true, crosstabs: true, closing: true, ...enabled,
      },
      estimated_count: 0,
    },
    warnings: [],
  };
}

// ── Gambar sintetis kecil (unggah sampul) ────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

/** PNG RGB w × h yang sah (semua piksel hitam). */
function pngBuffer(w = 2, h = 2) {
  const zlib = require('zlib');
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // kedalaman bit
  ihdr[9] = 2; // RGB
  const raw = Buffer.alloc((w * 3 + 1) * h);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Kerangka JPEG (SOI, APP0 JFIF, SOF0 w × h, EOI) — cukup untuk image-size. */
function jpegBuffer(w = 2, h = 2) {
  const app0 = Buffer.from([0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00]);
  const sof = Buffer.from([0xff, 0xc0, 0x00, 0x11, 0x08, h >> 8, h & 255, w >> 8, w & 255, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01]);
  return Buffer.concat([Buffer.from([0xff, 0xd8]), app0, sof, Buffer.from([0xff, 0xd9])]);
}

/** GIF 2 × 3 minimal (format yang DITOLAK). */
function gifBuffer() {
  return Buffer.concat([Buffer.from('GIF89a', 'ascii'), Buffer.from([2, 0, 3, 0, 0, 0, 0, 0x3b])]);
}

module.exports = {
  FIXTURES, SURVEY_ID, fixture, mw, rq, resolvedFor, pngBuffer, jpegBuffer, gifBuffer,
};
