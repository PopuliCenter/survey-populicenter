/**
 * State Editor Laporan (useReducer) + operasi susunan isi yang murni.
 *
 * `saved` = konfigurasi terakhir yang diakui server (tanpa _meta); `draft` = yang
 * sedang diubah. Simpan eksplisit (PLAN C2): badan PUT = buildPatch(saved, draft).
 * Pengguna tanpa hak ubah (`canEdit=false`) tidak bisa mengubah draft — semua
 * aksi pengubah diabaikan di sini, tidak hanya dinonaktifkan di UI.
 */
import { applyPatch, buildPatch, cloneJson, deepEqual, stripMeta } from './configPatch';
import { detailMessages, issuesToFieldMap } from './validate';
import { MIDDLE_BLOCKS } from '../contracts';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

export const initialState = Object.freeze({
  phase: 'loading', // 'loading' | 'ready' | 'error' | 'notfound'
  loadError: null,
  loadStatus: null,
  bundle: null,
  saved: null,
  draft: null,
  meta: null,
  canEdit: false,
  readOnlyReason: null,
  saving: false,
  sending: null,
  conflict: null,
  serverErrors: {},
  saveError: null,
  saveDetails: [],
  autoTexts: {},
  restore: null,
});

// ── Pembersih entri ──────────────────────────────────────────────────────────

/** Entri {value?, hidden?}: buang kunci kosong; entri tanpa isi → undefined. */
export function cleanEntry(entry) {
  if (!isPlainObject(entry)) return undefined;
  const out = {};
  if (entry.value !== undefined) out.value = entry.value;
  if (entry.hidden === true) out.hidden = true;
  return Object.keys(out).length ? out : undefined;
}

const QUESTION_DEFAULTS = { chart: 'auto', sort: 'auto', brackets: 'auto', trend: true };

/** Pengaturan pertanyaan tanpa nilai bawaan (bawaan tidak pernah disimpan). */
export function compactQuestion(settings) {
  if (!isPlainObject(settings)) return undefined;
  const out = {};
  for (const [k, v] of Object.entries(settings)) {
    if (v === undefined || v === null) continue;
    if (k in QUESTION_DEFAULTS && QUESTION_DEFAULTS[k] === v) continue;
    out[k] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

function setMapEntry(cfg, group, id, value) {
  const next = { ...cfg };
  const map = isPlainObject(next[group]) ? { ...next[group] } : {};
  if (value === undefined) delete map[id];
  else map[id] = value;
  if (Object.keys(map).length) next[group] = map;
  else delete next[group];
  return next;
}

function dropErrors(errors, test) {
  const keys = Object.keys(errors || {});
  if (!keys.some(test)) return errors;
  const out = {};
  for (const k of keys) if (!test(k)) out[k] = errors[k];
  return out;
}

// ── Susunan isi (profil, bagian, belum masuk bagian) ─────────────────────────

/** Id bagian baru: g_ + 8 karakter [a-z0-9] (server: /^g_[a-z0-9]{4,16}$/). */
export function newGroupId() {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let bytes;
  try {
    bytes = globalThis.crypto && globalThis.crypto.getRandomValues
      ? globalThis.crypto.getRandomValues(new Uint8Array(8))
      : null;
  } catch {
    bytes = null;
  }
  if (!bytes) bytes = Array.from({ length: 8 }, () => Math.floor(Math.random() * 256));
  let s = '';
  for (const b of bytes) s += chars[b % chars.length];
  return `g_${s}`;
}

/**
 * Susunan untuk UI dari draft: hanya id pertanyaan yang ada di survei, tiap
 * pertanyaan paling banyak sekali (profil menang, lalu bagian pertama).
 * `rest` = pertanyaan hasil yang belum masuk bagian, urut kuesioner.
 */
export function buildOutline(draft, questions) {
  const list = Array.isArray(questions) ? questions : [];
  const known = new Set(list.map((q) => q.id));
  const taken = new Set();
  const profile = [];
  for (const id of Array.isArray(draft && draft.demographics) ? draft.demographics : []) {
    if (known.has(id) && !taken.has(id)) {
      profile.push(id);
      taken.add(id);
    }
  }
  const groups = (Array.isArray(draft && draft.section_groups) ? draft.section_groups : [])
    .filter(isPlainObject)
    .map((g) => {
      const ids = [];
      for (const id of Array.isArray(g.question_ids) ? g.question_ids : []) {
        if (known.has(id) && !taken.has(id)) {
          ids.push(id);
          taken.add(id);
        }
      }
      return { ...g, question_ids: ids };
    });
  const rest = [...list]
    .sort((a, b) => (a.order_index ?? 0) - (b.order_index ?? 0))
    .map((q) => q.id)
    .filter((id) => !taken.has(id));
  return { profile, groups, rest };
}

function normGroup(g) {
  const out = { id: g.id, title: typeof g.title === 'string' ? g.title : '' };
  if (typeof g.subtitle === 'string' && g.subtitle.trim()) out.subtitle = g.subtitle;
  if (g.show_divider === false) out.show_divider = false;
  if (g.hidden === true) out.hidden = true;
  out.question_ids = Array.isArray(g.question_ids) ? [...g.question_ids] : [];
  return out;
}

/** Susunan → {demographics, section_groups} untuk draft (kosong = dihapus). */
export function outlineToConfig(outline) {
  return {
    demographics: outline.profile.length ? [...outline.profile] : undefined,
    section_groups: outline.groups.length ? outline.groups.map(normGroup) : undefined,
  };
}

/** Lokasi pertanyaan: { list: 'profile'|'rest'|groupId, index, size }. */
export function locateQuestion(outline, qid) {
  let i = outline.profile.indexOf(qid);
  if (i >= 0) return { list: 'profile', index: i, size: outline.profile.length };
  for (const g of outline.groups) {
    i = g.question_ids.indexOf(qid);
    if (i >= 0) return { list: g.id, index: i, size: g.question_ids.length };
  }
  i = outline.rest.indexOf(qid);
  if (i >= 0) return { list: 'rest', index: i, size: outline.rest.length };
  return null;
}

function swap(arr, i, j) {
  const out = [...arr];
  [out[i], out[j]] = [out[j], out[i]];
  return out;
}

/**
 * Geser pertanyaan satu langkah. Profil hanya di dalam profil. Di bagian,
 * naik dari posisi pertama pindah ke akhir bagian sebelumnya; turun dari
 * posisi terakhir pindah ke awal bagian berikutnya. "Belum masuk bagian"
 * mengikuti urutan kuesioner (tidak bisa digeser). Tak bisa → outline sama.
 */
export function moveQuestion(outline, qid, delta) {
  const pi = outline.profile.indexOf(qid);
  if (pi >= 0) {
    const j = pi + delta;
    if (j < 0 || j >= outline.profile.length) return outline;
    return { ...outline, profile: swap(outline.profile, pi, j) };
  }
  const gi = outline.groups.findIndex((g) => g.question_ids.includes(qid));
  if (gi < 0) return outline;
  const groups = outline.groups.map((g) => ({ ...g, question_ids: [...g.question_ids] }));
  const ids = groups[gi].question_ids;
  const i = ids.indexOf(qid);
  const j = i + delta;
  if (j >= 0 && j < ids.length) {
    groups[gi].question_ids = swap(ids, i, j);
  } else if (delta < 0 && gi > 0) {
    ids.splice(i, 1);
    groups[gi - 1].question_ids.push(qid);
  } else if (delta > 0 && gi < groups.length - 1) {
    ids.splice(i, 1);
    groups[gi + 1].question_ids.unshift(qid);
  } else {
    return outline;
  }
  return { ...outline, groups };
}

export function canMoveQuestion(outline, qid, delta) {
  return moveQuestion(outline, qid, delta) !== outline;
}

/** Pindahkan ke 'profile', 'rest', atau id bagian (ditaruh di akhir). */
export function moveQuestionTo(outline, qid, target) {
  if (target !== 'profile' && target !== 'rest' && !outline.groups.some((g) => g.id === target)) return outline;
  const profile = outline.profile.filter((id) => id !== qid);
  const groups = outline.groups.map((g) => ({ ...g, question_ids: g.question_ids.filter((id) => id !== qid) }));
  // `rest` diturunkan ulang oleh buildOutline (urut kuesioner); urutan di sini tak penting.
  const rest = outline.rest.filter((id) => id !== qid);
  if (target === 'profile') profile.push(qid);
  else if (target === 'rest') rest.push(qid);
  else groups.find((g) => g.id === target).question_ids.push(qid);
  return { profile, groups, rest };
}

export function moveGroup(outline, groupId, delta) {
  const i = outline.groups.findIndex((g) => g.id === groupId);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= outline.groups.length) return outline;
  return { ...outline, groups: swap(outline.groups, i, j) };
}

export function removeGroup(outline, groupId) {
  const g = outline.groups.find((x) => x.id === groupId);
  if (!g) return outline;
  return { ...outline, groups: outline.groups.filter((x) => x.id !== groupId), rest: [...outline.rest, ...g.question_ids] };
}

export function updateGroup(outline, groupId, patch) {
  return { ...outline, groups: outline.groups.map((g) => (g.id === groupId ? { ...g, ...patch } : g)) };
}

export function addGroup(outline, group) {
  return { ...outline, groups: [...outline.groups, { question_ids: [], ...group }] };
}

/**
 * Judul slide otomatis sebuah pertanyaan (cermin server, PLAN §3.4): profil →
 * "PROFIL RESPONDEN"; di bagian → nama bagian huruf kapital; belum masuk bagian →
 * "HASIL LAINNYA" (atau "HASIL SURVEI" bila belum ada bagian sama sekali).
 */
export function autoQuestionTitle(outline, qid) {
  if (outline.profile.includes(qid)) return 'PROFIL RESPONDEN';
  const g = outline.groups.find((x) => x.question_ids.includes(qid));
  if (g && typeof g.title === 'string' && g.title.trim()) return g.title.trim().toLocaleUpperCase('id-ID');
  return outline.groups.length ? 'HASIL LAINNYA' : 'HASIL SURVEI';
}

// ── Blok slide (slides.order / slides.enabled) ───────────────────────────────

/** Urutan blok tengah: entri dikenal & unik dari konfigurasi, lalu sisanya urutan bawaan. */
export function middleOrder(slides) {
  const raw = isPlainObject(slides) && Array.isArray(slides.order) ? slides.order : [];
  const out = [];
  for (const b of raw) if (MIDDLE_BLOCKS.includes(b) && !out.includes(b)) out.push(b);
  for (const b of MIDDLE_BLOCKS) if (!out.includes(b)) out.push(b);
  return out;
}

/** Urutan lengkap: sampul selalu pertama, penutup selalu terakhir. */
export function slideBlockOrder(slides) {
  return ['cover', ...middleOrder(slides), 'closing'];
}

/**
 * Nilai otomatis "tampil" per blok (PLAN §3.1): sampul, metodologi, hasil,
 * penutup selalu; profil bila ada pertanyaan demografi yang bisa dibuat grafik;
 * tabel silang bila ada minimal satu target dan satu kategori pembeda.
 */
export function autoBlockEnabled(block, draft, questions) {
  if (block === 'profile') {
    const known = new Set((Array.isArray(questions) ? questions : []).map((q) => q.id));
    const demo = Array.isArray(draft && draft.demographics) ? draft.demographics : [];
    return demo.some((id) => known.has(id));
  }
  if (block === 'crosstabs') {
    const ct = draft && isPlainObject(draft.crosstabs) ? draft.crosstabs : {};
    return Array.isArray(ct.targets) && ct.targets.length > 0 && Array.isArray(ct.breakdowns) && ct.breakdowns.length > 0;
  }
  return true;
}

const SLIDE_BLOCK_KEYS = ['cover', ...MIDDLE_BLOCKS, 'closing'];

/** slides tanpa nilai bawaan: order hanya bila beda dari bawaan, enabled hanya pilihan eksplisit. */
function compactSlides(order, enabled) {
  const out = {};
  if (order && order.join() !== MIDDLE_BLOCKS.join()) out.order = [...order];
  const en = {};
  for (const b of SLIDE_BLOCK_KEYS) if (typeof (enabled || {})[b] === 'boolean') en[b] = enabled[b];
  if (Object.keys(en).length) out.enabled = en;
  return Object.keys(out).length ? out : undefined;
}

/** Pilihan tri-state: true = Tampil, false = Sembunyikan, undefined = Otomatis. */
export function setBlockEnabled(slides, block, value) {
  const enabled = { ...(isPlainObject(slides) && isPlainObject(slides.enabled) ? slides.enabled : {}) };
  if (typeof value === 'boolean') enabled[block] = value;
  else delete enabled[block];
  return compactSlides(middleOrder(slides), enabled);
}

/** Geser blok tengah satu langkah; tak bisa → slides sama (dipadatkan). */
export function moveBlock(slides, block, delta) {
  const order = middleOrder(slides);
  const i = order.indexOf(block);
  const j = i + delta;
  if (i < 0 || j < 0 || j >= order.length) return compactSlides(order, slides && slides.enabled);
  return compactSlides(swap(order, i, j), slides && slides.enabled);
}

// ── Reducer ──────────────────────────────────────────────────────────────────

function readyFromBundle(bundle, restore) {
  const cfg = stripMeta(bundle && bundle.config);
  const meta = (bundle && bundle._meta) || {};
  const readOnlyReason = meta.read_only_reason || null;
  return {
    ...initialState,
    phase: 'ready',
    bundle,
    saved: cfg,
    draft: cfg,
    meta,
    canEdit: !!(bundle && bundle.permissions && bundle.permissions.can_edit) && !readOnlyReason,
    readOnlyReason,
    restore: restore || null,
  };
}

const MUTATIONS = new Set([
  'SET_KEY', 'SET_ENTRY', 'SET_COVER_MAP', 'SET_QUESTION', 'SET_NARRATIVE', 'SET_OUTLINE', 'RESTORE_DRAFT', 'DISCARD',
]);

/** CoverMapConfig untuk draft: otomatis (atau kosong) → undefined = entri dihapus. */
export function cleanCoverMap(map) {
  if (!isPlainObject(map) || !map.mode || map.mode === 'auto') return undefined;
  return {
    mode: map.mode,
    codes: Array.isArray(map.codes) ? map.codes.map(String) : [],
    image: isPlainObject(map.image) ? { ...map.image } : null,
  };
}

export function editorReducer(state, action) {
  if (MUTATIONS.has(action.type) && (!state.canEdit || state.phase !== 'ready')) return state;

  switch (action.type) {
    case 'LOAD_START':
      return { ...state, phase: 'loading', loadError: null, loadStatus: null };

    case 'LOAD_OK':
      return readyFromBundle(action.bundle, action.restore);

    case 'BUNDLE_REFRESH': {
      // Bundel dimuat ulang di latar setelah Simpan: matched_waves, waves_context,
      // current_wave, cover_map, auto.hidden/narasi otomatis jadi terkini. Draf,
      // versi tersimpan, dan hak ubah TIDAK disentuh (ketikan pengguna aman); bundel
      // yang lebih tua dari versi tersimpan (balapan dengan Simpan berikutnya) dibuang.
      if (state.phase !== 'ready' || !isPlainObject(action.bundle) || !isPlainObject(action.bundle.config)) return state;
      const rev = action.bundle.config.rev;
      const savedRev = state.saved && state.saved.rev;
      if (Number.isInteger(rev) && Number.isInteger(savedRev) && rev < savedRev) return state;
      return { ...state, bundle: action.bundle };
    }

    case 'LOAD_FAIL':
      return { ...state, phase: action.status === 404 ? 'notfound' : 'error', loadError: action.message || null, loadStatus: action.status ?? null };

    case 'SET_KEY': {
      const draft = { ...state.draft };
      if (action.value === undefined || action.value === null) delete draft[action.key];
      else draft[action.key] = cloneJson(action.value);
      return { ...state, draft, serverErrors: dropErrors(state.serverErrors, (k) => k === action.key || k.startsWith(`${action.key}.`)) };
    }

    case 'SET_ENTRY': {
      const draft = setMapEntry(state.draft, action.group, action.id, cleanEntry(cloneJson(action.entry)));
      const fid = `${action.group}.${action.id}`;
      return { ...state, draft, serverErrors: dropErrors(state.serverErrors, (k) => k === fid) };
    }

    case 'SET_COVER_MAP': {
      // cover.map BUKAN Entry {value?}: disimpan apa adanya sebagai satu entri peta `cover`.
      const draft = setMapEntry(state.draft, 'cover', 'map', cleanCoverMap(action.map));
      return { ...state, draft, serverErrors: dropErrors(state.serverErrors, (k) => k === 'cover.map') };
    }

    case 'SET_QUESTION': {
      const cur = isPlainObject(state.draft.questions) ? state.draft.questions[action.qid] : undefined;
      const merged = { ...(cur || {}), ...action.patch };
      const draft = setMapEntry(state.draft, 'questions', action.qid, compactQuestion(merged));
      return { ...state, draft, serverErrors: dropErrors(state.serverErrors, (k) => k.startsWith(`questions.${action.qid}`)) };
    }

    case 'SET_NARRATIVE': {
      const { key, text, basisHash } = action;
      let draft = state.draft;
      if (text === null || text === undefined) {
        draft = setMapEntry(draft, 'narratives', key, undefined);
        draft = setMapEntry(draft, 'narrative_meta', key, undefined);
      } else {
        draft = setMapEntry(draft, 'narratives', key, String(text));
        const curMeta = isPlainObject(draft.narrative_meta) ? draft.narrative_meta[key] : undefined;
        if (!basisHash) {
          draft = setMapEntry(draft, 'narrative_meta', key, undefined);
        } else if (!curMeta || curMeta.basis_hash !== basisHash) {
          draft = setMapEntry(draft, 'narrative_meta', key, { basis_hash: basisHash, edited_at: action.now || new Date().toISOString() });
        }
      }
      return { ...state, draft, serverErrors: dropErrors(state.serverErrors, (k) => k === `narratives.${key}`) };
    }

    case 'SET_OUTLINE': {
      const draft = { ...state.draft };
      for (const k of ['demographics', 'section_groups']) {
        if (!(k in action)) continue;
        if (action[k] === undefined || action[k] === null) delete draft[k];
        else draft[k] = cloneJson(action[k]);
      }
      return {
        ...state,
        draft,
        serverErrors: dropErrors(state.serverErrors, (k) => k === 'demographics' || k.startsWith('section_groups')),
      };
    }

    case 'DISCARD':
      return { ...state, draft: state.saved, serverErrors: {}, saveError: null, saveDetails: [] };

    case 'RESTORE_DRAFT':
      // Patch cermin diterapkan DI ATAS draf saat ini: perubahan yang dibuat selama
      // banner pemulihan tampil tetap ada (kunci yang sama → nilai cermin menang).
      if (!state.restore) return state;
      return { ...state, draft: applyPatch(state.draft, state.restore.patch), restore: null };

    case 'DISMISS_RESTORE':
      return { ...state, restore: null };

    case 'SAVE_START':
      return { ...state, saving: true, sending: state.draft, saveError: null, saveDetails: [] };

    case 'SAVE_OK': {
      const cfg = stripMeta(action.response);
      // Perubahan yang diketik selama permintaan berjalan tetap dipertahankan.
      const since = state.sending ? buildPatch(state.sending, state.draft) : {};
      return {
        ...state,
        saving: false,
        sending: null,
        saved: cfg,
        draft: applyPatch(cfg, since),
        meta: (action.response && action.response._meta) || state.meta,
        serverErrors: {},
        saveError: null,
        saveDetails: [],
        conflict: null,
      };
    }

    case 'SAVE_CONFLICT': {
      const current = action.current ? stripMeta(action.current) : null;
      return {
        ...state,
        saving: false,
        sending: null,
        conflict: {
          current,
          currentMeta: (action.current && action.current._meta) || null,
          myPatch: buildPatch(state.saved, state.draft),
        },
      };
    }

    case 'CONFLICT_APPLY': {
      if (!state.conflict || !state.conflict.current) return { ...state, conflict: null };
      const current = state.conflict.current;
      return { ...state, saved: current, draft: applyPatch(current, state.conflict.myPatch), conflict: null };
    }

    case 'CONFLICT_DISMISS':
      return { ...state, conflict: null };

    case 'SAVE_INVALID':
      return {
        ...state,
        saving: false,
        sending: null,
        serverErrors: issuesToFieldMap(action.details, state.draft),
        saveError: action.message || null,
        saveDetails: detailMessages(action.details),
      };

    case 'SAVE_FAIL':
      return {
        ...state,
        saving: false,
        sending: null,
        saveError: action.message || null,
        saveDetails: [],
        ...(action.readOnlyReason ? { canEdit: false, readOnlyReason: action.readOnlyReason } : {}),
      };

    case 'AUTO_TEXTS': {
      const next = { ...state.autoTexts };
      let changed = false;
      for (const [k, v] of Object.entries(action.map || {})) {
        if (!v || typeof v.text !== 'string') continue;
        if (!deepEqual(next[k], v)) {
          next[k] = { text: v.text, ...(v.hash ? { hash: v.hash } : {}) };
          changed = true;
        }
      }
      return changed ? { ...state, autoTexts: next } : state;
    }

    default:
      return state;
  }
}
