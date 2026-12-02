/**
 * Fungsi murni tab Gelombang (PLAN §5 WP6; bentuk data = data §1, C20/C30).
 *
 * `waves.items[]` diurutkan `order` naik = lama → baru; survei ini selalu
 * gelombang terbaru dan tidak ada di daftar. `code: null` = kode otomatis
 * (server: suggestWaveCodes atas survei ini + gelombang tertaut). Baris manual
 * (`survey_id: null`) wajib berkode dan tidak pernah tampil di grafik.
 *
 * `question_map` hanya menyimpan keputusan MANUAL:
 *   question_map[curQid][surveyId] = "<prevQid>"            (padanan dikonfirmasi, opsi otomatis)
 *                                  | null                    (tidak ada padanan)
 *                                  | {question_id, options, rows}
 */
import { formatPeriod, fmtCount, toJakartaYmd, waveCodeFor } from '../format';
import { METHOD_LABELS } from '../contracts';
import { stableStringify } from '../hooks/useDeckPreview';

// ── Kelas UI bersama tab Gelombang & Tabel Silang (sistem desain) ──────────────
// Warna hanya lewat token palet (mode malam ikut); satu tombol utama per layar —
// di tab ini tidak ada tombol utama (Simpan ada di SaveBar), kecuali di dialog.
// Kartu memakai overflow-x-clip: tooltip IconButton (absolut, tanpa bungkus) di
// tepi kanan tidak boleh melebarkan <main> di layar 375 px (audit sistem desain).
export const UI = Object.freeze({
  card: 'bg-white rounded-xl shadow p-4 sm:p-5 flex flex-col gap-4 min-w-0 overflow-x-clip',
  h2: 'text-base font-semibold text-gray-800',
  h3: 'text-sm font-semibold text-gray-800',
  muted: 'text-sm text-gray-600',
  small: 'text-xs text-gray-600',
  tiny: 'text-2xs text-gray-500',
  label: 'text-sm font-medium text-gray-800',
  input: 'w-full min-w-0 border border-gray-300 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-400 disabled:bg-gray-50 disabled:text-gray-600',
  inputSm: 'min-w-0 border border-gray-300 rounded-lg px-2 py-1.5 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-primary-400 disabled:bg-gray-50 disabled:text-gray-600',
  invalid: 'border-red-500 focus:ring-red-300',
  checkbox: 'w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-400',
  btn: 'inline-flex items-center justify-center gap-1.5 px-3 py-1.5 text-sm font-medium text-gray-800 bg-white border border-gray-300 hover:bg-gray-50 rounded-lg focus:outline-none focus:ring-2 focus:ring-gray-300 disabled:opacity-50 disabled:cursor-not-allowed',
  primary: 'inline-flex items-center justify-center px-4 py-2 text-sm font-semibold text-white bg-primary-600 hover:bg-primary-700 disabled:bg-gray-400 disabled:cursor-not-allowed rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-300',
  link: 'rounded text-sm font-medium text-primary-700 hover:underline focus:outline-none focus:ring-2 focus:ring-primary-300 disabled:opacity-50 disabled:no-underline',
  chip: 'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium focus:outline-none focus:ring-2 focus:ring-primary-300 disabled:opacity-50 disabled:cursor-not-allowed',
  chipOn: 'border-primary-600 bg-primary-50 text-primary-800',
  chipOff: 'border-gray-300 bg-white text-gray-700 hover:bg-gray-50',
  error: 'text-xs font-medium text-red-700',
  hint: 'rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800',
  badge: 'inline-flex items-center rounded-full border border-gray-200 bg-gray-50 px-2 py-0.5 text-2xs font-medium text-gray-700',
});

// ── Teks (Indonesia) ──────────────────────────────────────────────────────────
export const WAVES_COPY = Object.freeze({
  currentTitle: 'Gelombang survei ini',
  codeLabel: 'Kode gelombang survei ini',
  codeHelp: 'Format: Bln [I/II] TT, mis. "Nov II 26". Dipakai sebagai nama seri di grafik dan di tabel riwayat.',
  auto: 'Otomatis',
  manual: 'Diubah manual',
  autoFrom: (code) => `Otomatis: ${code} (dari bulan periode lapangan)`,
  noAuto: 'Belum ada tanggal lapangan; isi kode manual bila perlu.',
  resetAuto: (code) => `Kembali ke otomatis${code ? ` (${code})` : ''}`,
  mode: (label) => `Mode: ${label}`,
  modeLink: 'atur di tab Sampul & Umum',
  linkedTitle: (k) => `Gelombang sebelumnya (${k})`,
  add: 'Tautkan survei sebelumnya',
  addManual: 'Tambah baris riwayat manual',
  empty: 'Belum ada gelombang sebelumnya. Tautkan survei gelombang lalu agar grafik menampilkan tren: gelombang lama berwarna abu-abu, gelombang ini oranye.',
  emptyViewer: 'Belum ada gelombang sebelumnya yang ditautkan.',
  remove: 'Lepas gelombang',
  removeTitle: (code) => `Lepas gelombang '${code}'?`,
  removeBody: (k) => `${k} padanan yang Anda pilih manual akan hilang.`,
  manualRow: '(baris manual)',
  deleted: 'Survei sudah dihapus',
  draft: 'Survei draf — tidak dipakai',
  zero: '0 respons',
  periodPlaceholder: 'mis. 1-7 Oktober 2025',
  dupError: (codes) => `Kode gelombang ${codes.map((c) => `'${c}'`).join(', ')} dipakai dua kali.`,
  dupAuto: (codes) => `Kode ${codes.map((c) => `'${c}'`).join(', ')} sama dengan kode otomatis gelombang lain; nama seri di grafik akan kembar.`,
  dupFix: 'Pakai kode otomatis',
  limitsTitle: 'Batas tampilan',
  maxItems: (n) => `Maksimal ${n} gelombang.`,
  matchTitle: 'Pencocokan pertanyaan',
  matchIntro: 'Pertanyaan dicocokkan otomatis dari teks pertanyaan dan label opsi. Kecocokan di bawah 85% tidak dipakai di grafik sampai Anda konfirmasi.',
  matching: 'Mencocokkan pertanyaan…',
  matchFail: (msg) => `Pencocokan otomatis gagal: ${msg}.`,
  retry: 'Coba lagi',
  noMatchWaves: 'Tautkan survei sebelumnya untuk melihat pencocokan pertanyaan.',
  hiddenChip: 'Disembunyikan',
});

// ── Batas & bawaan (data §1.1) ────────────────────────────────────────────────
export const MAX_WAVE_ITEMS = 24;
export const WAVE_CODE_MAX = 20;
export const PERIOD_MAX = 60;
export const WAVE_LIMITS = Object.freeze({
  chart_max: { min: 1, max: 8, def: 7, label: 'Maks. gelombang di grafik batang' },
  line_max: { min: 2, max: 24, def: 12, label: 'Maks. gelombang di grafik garis' },
  history_max: { min: 1, max: 24, def: 12, label: 'Maks. baris di tabel riwayat' },
});
export const DEFAULT_WAVES = Object.freeze({ current_code: null, chart_max: 7, line_max: 12, history_max: 12, items: [] });
export const ID_RE = /^[A-Za-z0-9_-]{1,40}$/;

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);

/** `prefix_` + 5 karakter base36 acak (data §2.3). */
export function newId(prefix = 'id') {
  let rand = '';
  while (rand.length < 5) rand += Math.random().toString(36).slice(2);
  return `${prefix}_${rand.slice(0, 5)}`;
}

/** newId yang belum dipakai (`taken`: Set/array id). */
export function uniqueId(prefix, taken) {
  const set = taken instanceof Set ? taken : new Set(taken || []);
  let id = newId(prefix);
  for (let i = 0; i < 100 && set.has(id); i += 1) id = newId(prefix);
  return id;
}

/** Konfigurasi gelombang dengan bawaan terisi (tanpa mengubah masukan). */
export function readWaves(waves) {
  const w = isObj(waves) ? waves : {};
  return { ...DEFAULT_WAVES, ...w, items: Array.isArray(w.items) ? w.items.filter(Boolean) : [] };
}

/**
 * Nilai yang dikirim ke setKey: bila hasilnya sama (secara isi) dengan nilai
 * tersimpan, kirim objek tersimpan apa adanya agar SaveBar tidak menghitung
 * perubahan semu; bila kosong dan tersimpan pun tidak ada → null (hapus kunci).
 */
export function settleValue(next, savedRaw, { read = (x) => x, isEmpty = () => false } = {}) {
  if (savedRaw !== undefined && savedRaw !== null && stableStringify(read(next)) === stableStringify(read(savedRaw))) return savedRaw;
  if ((savedRaw === undefined || savedRaw === null) && isEmpty(next)) return null;
  return next;
}

/** Waves sama dengan bawaan (tanpa baris, tanpa kode, batas bawaan). */
export function wavesIsDefault(waves) {
  const w = readWaves(waves);
  return !w.items.length && !w.current_code
    && w.chart_max === DEFAULT_WAVES.chart_max && w.line_max === DEFAULT_WAVES.line_max && w.history_max === DEFAULT_WAVES.history_max;
}

/** Baris gelombang dengan semua kunci terisi (bentuk banding). */
function fullItem(it) {
  return {
    id: it.id,
    survey_id: it.survey_id || null,
    code: it.code || null,
    order: it.order,
    in_charts: it.survey_id ? it.in_charts !== false : false,
    in_history: it.in_history !== false,
    period_override: it.period_override || null,
    mode_override: it.mode_override || null,
  };
}

/** Bentuk banding waves (bawaan terisi, baris lengkap & berurutan). */
export function comparableWaves(waves) {
  const w = readWaves(waves);
  return { ...w, current_code: w.current_code || null, items: renumber(sortOldestFirst(w.items)).map(fullItem) };
}

const ord = (it, i) => (typeof it.order === 'number' && Number.isFinite(it.order) ? it.order : i);

/** Lama → baru (urutan `order`, stabil). */
export function sortOldestFirst(items) {
  return (items || [])
    .map((it, i) => ({ it, k: ord(it, i), i }))
    .sort((a, b) => a.k - b.k || a.i - b.i)
    .map((x) => x.it);
}

/** Tulis ulang `order` = 0..n-1 (hanya membuat objek baru bila berubah). */
export function renumber(oldestFirst) {
  return oldestFirst.map((it, i) => (it.order === i ? it : { ...it, order: i }));
}

/** Urutan tampilan tabel: TERBARU di atas (data §6.1). */
export function newestFirst(items) {
  return sortOldestFirst(items).slice().reverse();
}

/** Geser satu baris: 'newer' (↑ di tabel) atau 'older' (↓). */
export function moveItem(items, id, direction) {
  const list = sortOldestFirst(items);
  const i = list.findIndex((it) => it.id === id);
  if (i < 0) return renumber(list);
  const j = direction === 'newer' ? i + 1 : i - 1;
  if (j < 0 || j >= list.length) return renumber(list);
  const next = list.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return renumber(next);
}

function fieldworkStart(c) {
  return (c && ((c.fieldwork && c.fieldwork.start_date) || c.start_date)) || '';
}

/**
 * Tautkan kandidat (dari GET /waves/candidates) sebagai gelombang baru:
 * `{id, survey_id, code: null, order: max+1, in_charts: true, in_history: true}`.
 * Beberapa sekaligus ditambahkan menurut tanggal mulai (lama dulu). Survei yang
 * sudah tertaut dilewati; total dibatasi MAX_WAVE_ITEMS.
 */
export function addLinkedItems(items, candidates) {
  const list = sortOldestFirst(items);
  const linked = new Set(list.map((it) => it.survey_id).filter(Boolean));
  const taken = new Set(list.map((it) => it.id));
  const fresh = (candidates || [])
    .filter((c) => c && c.survey_id && !linked.has(c.survey_id))
    .slice()
    .sort((a, b) => String(fieldworkStart(a)).localeCompare(String(fieldworkStart(b))));
  let order = list.reduce((m, it, i) => Math.max(m, ord(it, i)), -1);
  const out = list.slice();
  for (const c of fresh) {
    if (out.length >= MAX_WAVE_ITEMS) break;
    order += 1;
    const id = uniqueId('w', taken);
    taken.add(id);
    linked.add(c.survey_id);
    out.push({ id, survey_id: c.survey_id, code: null, order, in_charts: true, in_history: true, period_override: null, mode_override: null });
  }
  return renumber(sortOldestFirst(out));
}

/** Baris riwayat manual (survei di luar aplikasi): paling lama, kode wajib diisi. */
export function addManualItem(items) {
  const list = sortOldestFirst(items);
  if (list.length >= MAX_WAVE_ITEMS) return renumber(list);
  const id = uniqueId('w', list.map((it) => it.id));
  const row = { id, survey_id: null, code: null, order: -1, in_charts: false, in_history: true, period_override: null, mode_override: null };
  return renumber([row, ...list]);
}

export function removeItem(items, id) {
  return renumber(sortOldestFirst(items).filter((it) => it.id !== id));
}

/** Ubah satu baris; baris manual selalu `in_charts: false`. */
export function updateItem(items, id, patch) {
  return sortOldestFirst(items).map((it) => {
    if (it.id !== id) return it;
    const next = { ...it, ...patch };
    if (!next.survey_id) next.in_charts = false;
    return next;
  });
}

/** Teks ketikan kode → nilai tersimpan: kosong = null (otomatis). */
export function codeInput(text) {
  const t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  return t ? t.slice(0, WAVE_CODE_MAX) : null;
}

/** Kunci banding kode: tanpa beda huruf besar/kecil & spasi ganda. */
export function codeKey(code) {
  return String(code == null ? '' : code).replace(/\s+/g, ' ').trim().toLocaleLowerCase('id-ID');
}

/** Angka batas (chart_max…) → int dalam rentang; tidak valid → null. */
export function parseLimit(key, raw) {
  const spec = WAVE_LIMITS[key];
  const n = Number.parseInt(String(raw).trim(), 10);
  if (!spec || !Number.isFinite(n)) return null;
  return Math.min(spec.max, Math.max(spec.min, n));
}

// ── Kode otomatis (cermin backend format.suggestWaveCodes, data §3.8) ─────────

const ROMAN = [[10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];

export function toRoman(n) {
  let out = '';
  let rest = n;
  for (const [v, s] of ROMAN) {
    while (rest >= v) {
      out += s;
      rest -= v;
    }
  }
  return out;
}

/**
 * `[{key, start_date}]` → Map key → "Nov 26", atau "Nov I 26"/"Nov II 26" bila ≥ 2
 * gelombang di bulan yang sama (urut tanggal mulai). Tanggal kosong → tanpa saran.
 */
export function suggestCodes(entries) {
  const out = new Map();
  const groups = new Map();
  (Array.isArray(entries) ? entries : []).forEach((w, idx) => {
    if (!w) return;
    const day = toJakartaYmd(w.start_date);
    if (!day) return;
    const base = waveCodeFor(day);
    if (!groups.has(base)) groups.set(base, []);
    groups.get(base).push({ key: w.key, day, idx });
  });
  for (const [base, list] of groups) {
    if (list.length === 1) {
      out.set(list[0].key, base);
      continue;
    }
    list.sort((p, q) => (p.day < q.day ? -1 : p.day > q.day ? 1 : p.idx - q.idx));
    const [mon, yy] = base.split(' ');
    list.forEach((w, i) => out.set(w.key, `${mon} ${toRoman(i + 1)} ${yy}`));
  }
  return out;
}

const CURRENT_KEY = '__current__';

function ctxOf(contextById, sid) {
  if (!contextById || !sid) return null;
  return (typeof contextById.get === 'function' ? contextById.get(sid) : contextById[sid]) || null;
}

/**
 * Kode otomatis survei ini & setiap baris tertaut, dihitung di klien dari tanggal
 * (sama dengan yang dipakai server saat menyusun laporan) sehingga langsung
 * mengikuti gelombang yang baru ditautkan. Tanpa tanggal → saran server.
 * @returns {{ current: string|null, byId: Record<string, string|null> }}
 */
export function autoCodeMap({ items, contextById, currentStart, currentFallback = null }) {
  const linked = (items || []).filter((it) => it && it.survey_id);
  const entries = [{ key: CURRENT_KEY, start_date: currentStart || null }];
  for (const it of linked) {
    const ctx = ctxOf(contextById, it.survey_id);
    if (ctx && ctx.exists !== false) entries.push({ key: it.id, start_date: ctx.start_date || null });
  }
  const codes = suggestCodes(entries);
  const byId = {};
  for (const it of linked) {
    const ctx = ctxOf(contextById, it.survey_id);
    byId[it.id] = codes.get(it.id) || (ctx && ctx.suggested_code) || null;
  }
  return { current: codes.get(CURRENT_KEY) || currentFallback || null, byId };
}

/** Kode efektif satu baris: isian → kodenya; tertaut tanpa isian → kode otomatis. */
export function effectiveCode(item, autoCode) {
  if (item && item.code) return { code: item.code, auto: false };
  if (item && item.survey_id) return { code: autoCode || null, auto: true };
  return { code: null, auto: false };
}

/**
 * Kode ganda. `explicit` = bentrok antar kode yang DIISI (termasuk kode survei
 * ini) → server menolak (422). `withAuto` = kode isian yang sama dengan kode
 * otomatis gelombang lain → petunjuk saja. Kode null tidak pernah bentrok.
 * @param {{ waves: object, autos: {current: string|null, byId: object} }} p
 */
export function duplicateCodes({ waves, autos }) {
  const w = readWaves(waves);
  const explicit = new Map();
  const add = (code) => {
    if (!code) return;
    const k = codeKey(code);
    const prev = explicit.get(k);
    explicit.set(k, { code: prev ? prev.code : code, n: (prev ? prev.n : 0) + 1 });
  };
  add(w.current_code);
  for (const it of w.items) add(it.code);
  const dupExplicit = [...explicit.values()].filter((x) => x.n > 1).map((x) => x.code);

  const a = autos || { current: null, byId: {} };
  const autoList = [];
  if (!w.current_code && a.current) autoList.push(a.current);
  for (const it of w.items) {
    if (it.code || !it.survey_id) continue;
    const code = a.byId && a.byId[it.id];
    if (code) autoList.push(code);
  }
  const withAuto = [];
  for (const code of autoList) {
    const hit = explicit.get(codeKey(code));
    if (hit && !withAuto.includes(hit.code)) withAuto.push(hit.code);
  }
  return { explicit: dupExplicit, withAuto };
}

/**
 * "Pakai kode otomatis": kode isian yang bentrok pada survei ini & baris
 * tertaut dikembalikan ke otomatis (null). Baris manual wajib berkode, jadi
 * tidak disentuh.
 */
export function resetDuplicateCodes(waves, codes) {
  const keys = new Set((codes || []).map(codeKey));
  const w = isObj(waves) ? waves : {};
  const next = { ...w };
  if (w.current_code && keys.has(codeKey(w.current_code))) next.current_code = null;
  if (Array.isArray(w.items)) {
    next.items = w.items.map((it) => (it && it.survey_id && it.code && keys.has(codeKey(it.code)) ? { ...it, code: null } : it));
  }
  return next;
}

/**
 * `waves` untuk badan POST /waves/match. Pencocokan hanya memakai baris TERTAUT
 * (survey_id, urutan, in_charts); kode, periode & metode tidak berpengaruh. Server
 * menormalisasi badan secara ketat (422), jadi baris manual yang kodenya belum
 * diisi atau kode ganda yang sedang diketik akan menggagalkan pencocokan tanpa
 * alasan — maka hanya bagian yang relevan yang dikirim (label kode tetap dihitung
 * di klien). Hasilnya stabil selama hanya kode/periode/metode/batas yang berubah,
 * sehingga mengetik kode tidak memicu pencocokan ulang. id baris tidak dikirim
 * (server memberi id sementara); kunci question_map memakai survey_id.
 */
export function matchRequestWaves(waves) {
  const w = readWaves(waves);
  const items = sortOldestFirst(w.items)
    .filter((it) => it && it.survey_id)
    .map((it, i) => ({ survey_id: it.survey_id, code: null, order: i, in_charts: it.in_charts !== false }));
  return { items };
}

/** Pesan galat per baris (cermin validasi server). */
export function itemIssues(item) {
  const out = [];
  if (!item) return out;
  if (!item.survey_id && !item.code) out.push('Kode gelombang wajib diisi untuk baris manual');
  if (item.code && String(item.code).length > WAVE_CODE_MAX) out.push(`Kode gelombang maksimal ${WAVE_CODE_MAX} karakter`);
  if (item.period_override && String(item.period_override).length > PERIOD_MAX) out.push(`Periode maksimal ${PERIOD_MAX} karakter`);
  return out;
}

/** Teks periode baris tertaut (gaya metodologi "16-19 November 2026"). */
export function wavePeriodText(ctx) {
  if (!ctx) return '';
  return formatPeriod({ start: ctx.start_date, end: ctx.end_date }, 'method') || '';
}

/** 'online' → "Survei Online"; lainnya → "Survei Tatap Muka" (mode kosong = tatap muka, C24). */
export function methodLabel(mode) {
  return METHOD_LABELS[mode] || METHOD_LABELS.tatap_muka;
}

/** Kandidat GET /waves/candidates → bentuk waves_context bundel. */
export function candidateToContext(c) {
  return {
    survey_id: c.survey_id,
    exists: true,
    title: c.title || '',
    status: c.status || null,
    start_date: (c.fieldwork && c.fieldwork.start_date) || null,
    end_date: (c.fieldwork && c.fieldwork.end_date) || null,
    n: typeof c.response_count === 'number' ? c.response_count : null,
    mode: c.mode || null,
    suggested_code: c.suggested_code || null,
  };
}

export const STATUS_LABELS = Object.freeze({ active: 'Aktif', inactive: 'Selesai', draft: 'Draf' });

export function countText(n) {
  return typeof n === 'number' ? `n = ${fmtCount(n)}` : '';
}

// ── Pencocokan (MatchReport, data §4.5) ───────────────────────────────────────

/** Status sel → kelompok filter. */
export function cellBucket(cell) {
  const s = cell && cell.status;
  if (s === 'auto') return 'auto';
  if (s === 'review' || s === 'invalid') return 'review';
  if (s === 'manual' || s === 'excluded') return 'manual';
  return 'none';
}

const pct = (x) => (typeof x === 'number' && Number.isFinite(x) ? Math.round(x * 100) : null);

/** Skor 0..1 → "97%" (kosong bila tak ada). */
export function scoreText(score) {
  const p = pct(score);
  return p === null ? '' : `${p}%`;
}

/** Chip status sel (data §6.1). tone = nada StatusDot. */
export function matchChip(cell) {
  const s = cell && cell.status;
  const p = pct(cell && cell.score);
  switch (s) {
    case 'auto': return { label: p === null ? 'Cocok' : `Cocok ${p}%`, tone: 'positive', status: s };
    case 'review': return { label: p === null ? 'Perlu dicek' : `Perlu dicek ${p}%`, tone: 'warning', status: s };
    case 'manual': return { label: 'Dikonfirmasi', tone: 'positive', status: s };
    case 'excluded': return { label: 'Dikecualikan', tone: 'neutral', status: s, struck: true };
    case 'invalid': return { label: 'Rujukan rusak', tone: 'negative', status: s };
    default: return { label: 'Tidak ditemukan', tone: 'neutral', status: 'none' };
  }
}

/** Ada opsi gelombang lalu yang tak berpadanan (titik kuning di sel). */
export function hasUnmatchedOptions(cell) {
  const u = cell && cell.options && cell.options.unmatchedPrev;
  return Array.isArray(u) && u.length > 0;
}

export const MATCH_FILTERS = Object.freeze([
  { id: 'all', label: 'Semua' },
  { id: 'review', label: 'Perlu dicek' },
  { id: 'none', label: 'Tidak ditemukan' },
  { id: 'manual', label: 'Manual' },
]);

/** Ringkasan semua sel: {auto, review, none, manual}. */
export function summarizeMatch(report) {
  const out = { auto: 0, review: 0, none: 0, manual: 0 };
  for (const q of (report && report.questions) || []) {
    for (const cell of Object.values((q && q.cells) || {})) out[cellBucket(cell)] += 1;
  }
  return out;
}

export function summaryText(sum) {
  const parts = [`${sum.auto} cocok`, `${sum.review} perlu dicek`, `${sum.none} tidak ditemukan`];
  if (sum.manual > 0) parts.push(`${sum.manual} manual`);
  return `Ringkasan: ${parts.join(' · ')}`;
}

/** Baris yang punya setidaknya satu sel di kelompok `filter`. */
export function filterMatchRows(questions, filter, waveIds) {
  const list = Array.isArray(questions) ? questions : [];
  if (!filter || filter === 'all') return list;
  return list.filter((q) => (waveIds || Object.keys(q.cells || {})).some((sid) => {
    const cell = q.cells && q.cells[sid];
    return cell && cellBucket(cell) === filter;
  }));
}

/** Jumlah baris per filter (untuk label "Perlu dicek (3)"). */
export function filterCounts(questions, waveIds) {
  const out = {};
  for (const f of MATCH_FILTERS) out[f.id] = filterMatchRows(questions, f.id, waveIds).length;
  return out;
}

// ── question_map ──────────────────────────────────────────────────────────────

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

/** Entri manual (dinormalisasi) atau undefined bila otomatis. */
export function readOverride(questionMap, qid, sid) {
  const row = questionMap && questionMap[qid];
  if (!row || !own(row, sid)) return undefined;
  const v = row[sid];
  if (v === null) return { question_id: null, options: {}, rows: {}, shorthand: true };
  if (typeof v === 'string') return { question_id: v, options: {}, rows: {}, shorthand: true };
  if (isObj(v)) {
    return {
      question_id: v.question_id ?? null,
      options: isObj(v.options) ? v.options : {},
      rows: isObj(v.rows) ? v.rows : {},
      shorthand: false,
    };
  }
  return undefined;
}

/** Tulis entri manual (string | null | objek) → peta baru. */
export function writeOverride(questionMap, qid, sid, value) {
  const map = { ...(questionMap || {}) };
  map[qid] = { ...(map[qid] || {}), [sid]: value };
  return map;
}

/** "Kembalikan ke otomatis": hapus entri; baris kosong ikut dihapus. */
export function clearOverride(questionMap, qid, sid) {
  const map = { ...(questionMap || {}) };
  if (!map[qid] || !own(map[qid], sid)) return map;
  const row = { ...map[qid] };
  delete row[sid];
  if (Object.keys(row).length) map[qid] = row;
  else delete map[qid];
  return map;
}

/** Hapus semua entri untuk satu survei (saat gelombangnya dilepas). */
export function pruneSurvey(questionMap, sid) {
  let map = questionMap || {};
  for (const qid of Object.keys(map)) map = clearOverride(map, qid, sid);
  return map;
}

export function countOverridesForSurvey(questionMap, sid) {
  return Object.values(questionMap || {}).filter((row) => row && own(row, sid)).length;
}

/**
 * Nilai yang diterapkan laci pencocokan ke draf (data §6.1, tombol "Terapkan"):
 * tidak ada padanan → null; opsi tidak disentuh → string pendek; selain itu objek.
 */
export function buildOverrideValue({ questionId, options, touched }) {
  if (!questionId) return null;
  if (!touched) return questionId;
  const clean = {};
  for (const [k, v] of Object.entries(options || {})) clean[k] = Array.isArray(v) ? v.map(String) : [];
  return { question_id: questionId, options: clean, rows: {} };
}

// ── Keluarga jenis & opsi ─────────────────────────────────────────────────────

const FAMILY = { single_choice: 'single', rating_scale: 'scale', numeric_scale: 'scale', multiple_choice: 'multi', matrix: 'matrix', indonesia_region: 'region' };
const MANUAL_COMPATIBLE = new Set(['single', 'scale']);

export function familyOf(type) {
  return FAMILY[type] || null;
}

/** Jenis boleh dipadankan manual: keluarga sama, atau tunggal ↔ skala (data §3.5). */
export function compatibleTypes(curType, prevType) {
  const a = familyOf(curType);
  const b = familyOf(prevType);
  if (!a || !b) return false;
  return a === b || (MANUAL_COMPATIBLE.has(a) && MANUAL_COMPATIBLE.has(b));
}

/** Opsi pilihan {key,label}; jenis tanpa daftar opsi → []. */
export function choiceOptions(question) {
  const opts = question && Array.isArray(question.options) ? question.options : [];
  return opts
    .filter((o) => o && o.value !== undefined && o.value !== null)
    .map((o) => ({ key: String(o.value), label: String(o.label ?? o.value) }));
}

/**
 * Opsi yang bisa dipetakan manual: pilihan → opsinya; skala penilaian → angka
 * min..max (label skala bila ada). Jenis lain (matriks, wilayah, angka) → []
 * — dipadankan otomatis oleh server.
 */
export function mappableOptions(question) {
  if (!question) return [];
  if (question.type === 'single_choice' || question.type === 'multiple_choice') return choiceOptions(question);
  if (question.type === 'rating_scale' && isObj(question.options)) {
    const { min, max } = question.options;
    if (!Number.isInteger(min) || !Number.isInteger(max) || max < min || max - min > 100) return [];
    const labels = isObj(question.options.labels) || Array.isArray(question.options.labels) ? question.options.labels : {};
    const out = [];
    for (let i = min; i <= max; i += 1) {
      const lab = labels[i] ?? labels[String(i)];
      out.push({ key: String(i), label: lab ? `${i} — ${lab}` : String(i) });
    }
    return out;
  }
  return [];
}

export function normLabel(s) {
  return String(s == null ? '' : s)
    .toLocaleLowerCase('id-ID')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Tebakan padanan opsi di klien: label sama (abaikan huruf/tanda baca). */
export function autoOptionGuess(curOptions, prevOptions) {
  const byNorm = new Map();
  for (const p of prevOptions || []) {
    const k = normLabel(p.label);
    if (k && !byNorm.has(k)) byNorm.set(k, p.key);
  }
  const used = new Set();
  const out = {};
  for (const c of curOptions || []) {
    const hit = byNorm.get(normLabel(c.label));
    out[c.key] = hit && !used.has(hit) ? [hit] : [];
    if (hit) used.add(hit);
  }
  return out;
}

/** Kunci opsi gelombang lalu yang belum dipetakan ke opsi mana pun. */
export function unmappedPrev(mapping, prevOptions) {
  const used = new Set(Object.values(mapping || {}).flat());
  return (prevOptions || []).filter((p) => !used.has(p.key));
}

/** Tetapkan/lepas satu opsi lama ke opsi sekarang (opsi lama maksimal satu tujuan). */
export function assignPrevOption(mapping, curKey, prevKey, on) {
  const next = {};
  for (const [k, v] of Object.entries(mapping || {})) next[k] = (v || []).filter((p) => p !== prevKey);
  if (on) next[curKey] = [...(next[curKey] || []), prevKey];
  return next;
}

/**
 * Ganti padanan utama satu opsi sekarang (pilihan tunggal di tabel opsi).
 * Padanan tambahan (banyak-ke-satu dari server, mis. DK + RF → DK/RF) dipertahankan;
 * memilih "— tidak ada —" mengosongkan opsi itu. Opsi lama selalu maksimal satu tujuan.
 */
export function setPrimaryPrevOption(mapping, curKey, prevKey) {
  const cur = (mapping && mapping[curKey]) || [];
  const extras = cur.slice(1).filter((p) => p !== prevKey);
  const cleared = assignPrevOption(mapping, curKey, prevKey || '', false);
  return { ...cleared, [curKey]: prevKey ? [prevKey, ...extras] : [] };
}

/** Nilai query string saat ini (tautan dalam ?q= / ?ct=); aman di luar peramban. */
export function readDeepLink(name) {
  try {
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}
