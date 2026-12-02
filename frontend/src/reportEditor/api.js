/**
 * Pembungkus endpoint Laporan v2 (PLAN §4). Semua lewat services/api.js
 * (Bearer token, X-Device-Id, alih ke login saat 401) — komponen tidak
 * memanggil axios langsung.
 *
 * Setiap fungsi mengembalikan `response.data`, kecuali yang berlabel "→ response"
 * (unduhan biner: pemanggil butuh header Content-Disposition/X-Report-Warnings).
 * `opts.signal` (AbortController) diteruskan untuk pratinjau yang bisa dibatalkan.
 */
import api from '../services/api';

/** Batas waktu klien (ms). Bawaan axios aplikasi 30 dtk terlalu pendek untuk survei besar. */
export const REPORT_TIMEOUTS = Object.freeze({
  default: 30000,
  bundle: 90000,
  resolve: 30000,
  match: 60000,
  crosstabPreview: 60000,
  deckSpec: 90000,
  coverMap: 30000,
  upload: 60000,
  exportPptx: 180000,
});

const enc = encodeURIComponent;
const surveyPath = (id) => `/surveys/${enc(id)}`;
const reportPath = (id) => `/reports/surveys/${enc(id)}`;

function cfg(timeout, opts, extra) {
  const out = { timeout, ...(extra || {}) };
  if (opts && opts.signal) out.signal = opts.signal;
  return out;
}

const data = (p) => p.then((res) => res.data);

// #1 GET /surveys/:id/report-config → {...config, _meta}
export function getReportConfig(surveyId, opts) {
  return data(api.get(`${surveyPath(surveyId)}/report-config`, cfg(REPORT_TIMEOUTS.default, opts)));
}

// #2 PUT /surveys/:id/report-config — body v2 {version:2, base_rev, ...patch} (409/422 dilempar sebagai error axios)
export function saveReportConfig(surveyId, body, opts) {
  return data(api.put(`${surveyPath(surveyId)}/report-config`, body, cfg(REPORT_TIMEOUTS.default, opts)));
}

// #3 GET /surveys/:id/report-config/editor → bundle
export function getEditorBundle(surveyId, opts) {
  return data(api.get(`${surveyPath(surveyId)}/report-config/editor`, cfg(REPORT_TIMEOUTS.bundle, opts)));
}

// #4 POST /surveys/:id/report-config/resolve {config} → {resolved, errors, warnings}
export function resolveReportConfig(surveyId, config, opts) {
  return data(api.post(`${surveyPath(surveyId)}/report-config/resolve`, { config }, cfg(REPORT_TIMEOUTS.resolve, opts)));
}

// #5 GET /reports/surveys/:id/waves/candidates?q=&limit=
export function getWaveCandidates(surveyId, { q, limit } = {}, opts) {
  const params = {};
  if (q) params.q = q;
  if (limit) params.limit = limit;
  return data(api.get(`${reportPath(surveyId)}/waves/candidates`, cfg(REPORT_TIMEOUTS.default, opts, { params })));
}

// #6 POST /reports/surveys/:id/waves/match {waves?, question_map?} → MatchReport
export function matchWaves(surveyId, body = {}, opts) {
  return data(api.post(`${reportPath(surveyId)}/waves/match`, body, cfg(REPORT_TIMEOUTS.match, opts)));
}

// #7 GET /reports/surveys/:id/crosstab-sources
export function getCrosstabSources(surveyId, opts) {
  return data(api.get(`${reportPath(surveyId)}/crosstab-sources`, cfg(REPORT_TIMEOUTS.default, opts)));
}

// #8 POST /reports/surveys/:id/crosstab-preview {crosstabs?} → {total_n, breakdowns, tables, warnings}
export function previewCrosstabs(surveyId, body = {}, opts) {
  return data(api.post(`${reportPath(surveyId)}/crosstab-preview`, body, cfg(REPORT_TIMEOUTS.crosstabPreview, opts)));
}

// #9 POST /reports/surveys/:id/deck-spec {config?} → {deck, warnings, generated_ms}
export function getDeckSpec(surveyId, { config } = {}, opts) {
  const body = config === undefined ? {} : { config };
  return data(api.post(`${reportPath(surveyId)}/deck-spec`, body, cfg(REPORT_TIMEOUTS.deckSpec, opts)));
}

// #10 GET /reports/surveys/:id/cover-map?mode=&codes=32,33 — tanpa mode → peta konfigurasi tersimpan
export function getCoverMap(surveyId, { mode, codes } = {}, opts) {
  const params = {};
  if (mode) params.mode = mode;
  if (Array.isArray(codes) && codes.length) params.codes = codes.join(',');
  return data(api.get(`${reportPath(surveyId)}/cover-map`, cfg(REPORT_TIMEOUTS.coverMap, opts, { params })));
}

// #11 GET /reports/surveys/:id/cover-map/options → {provinces, regencies}
export function getCoverMapOptions(surveyId, opts) {
  return data(api.get(`${reportPath(surveyId)}/cover-map/options`, cfg(REPORT_TIMEOUTS.default, opts)));
}

// #12 POST /reports/surveys/:id/cover-image (multipart "image") → {image:{key,mime,w,h,bytes}}
export function uploadCoverImage(surveyId, file, opts) {
  const form = new FormData();
  form.append('image', file);
  return data(api.post(`${reportPath(surveyId)}/cover-image`, form, cfg(REPORT_TIMEOUTS.upload, opts)));
}

// #13 GET /reports/surveys/:id/cover-image?key= → Blob (gambar; pakai URL.createObjectURL)
export function getCoverImageBlob(surveyId, key, opts) {
  return data(api.get(`${reportPath(surveyId)}/cover-image`, cfg(REPORT_TIMEOUTS.default, opts, {
    params: { key },
    responseType: 'blob',
  })));
}

// #14 POST /reports/surveys/:id/export/pptx {question_ids?, narratives?, methodology?} → response (blob)
export function exportPptx(surveyId, body = {}, opts) {
  return api.post(`${reportPath(surveyId)}/export/pptx`, body, cfg(REPORT_TIMEOUTS.exportPptx, opts, { responseType: 'blob' }));
}

// #15 GET /public/report-assets/:name (watermark|dots|logo) → Blob
export function getReportAssetBlob(name, opts) {
  return data(api.get(`/public/report-assets/${enc(name)}`, cfg(REPORT_TIMEOUTS.default, opts, { responseType: 'blob' })));
}

/** Jumlah catatan (peringatan non-info: data, pengaturan, tata letak) dari header X-Report-Warnings (0 bila tak ada/tidak valid). */
export function reportWarningsCount(response) {
  const h = response && response.headers;
  const raw = h && (typeof h.get === 'function' ? h.get('x-report-warnings') : (h['x-report-warnings'] ?? h['X-Report-Warnings']));
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/** Permintaan dibatalkan (AbortController / supersede) — bukan galat yang perlu ditampilkan. */
export function isAbortError(err) {
  return !!err && (err.name === 'CanceledError' || err.name === 'AbortError' || err.code === 'ERR_CANCELED');
}

/**
 * Galat API → `{ status, code, message, details, current }` untuk UI:
 * 409 membawa `current` (konfigurasi terbaru), 422 membawa `details[{path,code,message}]`.
 */
export function apiError(err, fallback = 'Terjadi kesalahan. Coba lagi.') {
  const res = err && err.response;
  const body = res && res.data && typeof res.data === 'object' && !(typeof Blob !== 'undefined' && res.data instanceof Blob)
    ? res.data
    : {};
  return {
    status: res ? res.status : null,
    code: body.code || null,
    message: body.error || (err && !res && err.message) || fallback,
    details: Array.isArray(body.details) ? body.details : [],
    current: body.current || null,
  };
}
