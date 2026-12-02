/**
 * Patch konfigurasi laporan v2 — cermin kelas gabung PUT di server (PLAN §3.1).
 *
 *   REPLACE      : kunci di patch mengganti nilai tersimpan; null = hapus (bawaan).
 *   ENTRY_MERGE  : per entri — patch[k][id] mengganti satu entri; null = hapus
 *                  entri itu (= kembali otomatis). Entri lain tidak tersentuh.
 *   SERVER       : tidak pernah dikirim (version, rev, _meta, cermin lama, …).
 *
 * Badan PUT = { version: 2, base_rev, ...buildPatch(saved, draft) }. Setelah 409
 * klien menerapkan ulang patchnya di atas versi terbaru: applyPatch(current, patch).
 */
import { ENTRY_MERGE_KEYS, REPLACE_KEYS, SERVER_KEYS } from '../contracts';

const isPlainObject = (x) => x !== null && typeof x === 'object' && !Array.isArray(x);

/** Salin data JSON (konfigurasi selalu data JSON murni). */
export function cloneJson(x) {
  return x === undefined ? undefined : JSON.parse(JSON.stringify(x));
}

/**
 * JSON dengan kunci terurut — untuk membandingkan isi tanpa peduli urutan kunci.
 * Nilai undefined di objek dilewati (semantik JSON).
 */
export function stableStringify(x) {
  if (x === undefined) return undefined;
  if (x === null || typeof x !== 'object') return JSON.stringify(x);
  if (Array.isArray(x)) {
    return `[${x.map((v) => (v === undefined || typeof v === 'function' ? 'null' : stableStringify(v))).join(',')}]`;
  }
  const keys = Object.keys(x).filter((k) => x[k] !== undefined && typeof x[k] !== 'function').sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(x[k])}`).join(',')}}`;
}

export function deepEqual(a, b) {
  return stableStringify(a) === stableStringify(b);
}

const mapOf = (cfg, k) => (cfg && isPlainObject(cfg[k]) ? cfg[k] : {});

function entryIds(a, b) {
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].sort();
}

/**
 * Daftar perubahan draft terhadap versi tersimpan: kunci REPLACE ('mode',
 * 'section_groups', …) dan entri 'grup.id' ('methodology_fields.moe', 'narratives.q-5').
 */
export function diffKeys(saved, draft) {
  const out = [];
  for (const k of REPLACE_KEYS) {
    if (!deepEqual(saved ? saved[k] : undefined, draft ? draft[k] : undefined)) out.push(k);
  }
  for (const k of ENTRY_MERGE_KEYS) {
    const a = mapOf(saved, k);
    const b = mapOf(draft, k);
    for (const id of entryIds(a, b)) {
      if (!deepEqual(a[id], b[id])) out.push(`${k}.${id}`);
    }
  }
  return out;
}

/**
 * Jumlah perubahan yang dilihat pengguna: metadata narasi ikut narasinya, jadi
 * 'narrative_meta.q-5' tidak dihitung bila 'narratives.q-5' juga berubah.
 */
export function countChanges(keys) {
  const set = new Set(keys);
  return keys.filter((k) => !(k.startsWith('narrative_meta.') && set.has(`narratives.${k.slice('narrative_meta.'.length)}`))).length;
}

/** Patch minimal draft terhadap tersimpan (tanpa version/base_rev). `{}` bila sama. */
export function buildPatch(saved, draft) {
  const patch = {};
  for (const k of REPLACE_KEYS) {
    const a = saved ? saved[k] : undefined;
    const b = draft ? draft[k] : undefined;
    if (!deepEqual(a, b)) patch[k] = b === undefined ? null : cloneJson(b);
  }
  for (const k of ENTRY_MERGE_KEYS) {
    const a = mapOf(saved, k);
    const b = mapOf(draft, k);
    for (const id of entryIds(a, b)) {
      if (deepEqual(a[id], b[id])) continue;
      if (!patch[k]) patch[k] = {};
      patch[k][id] = b[id] === undefined ? null : cloneJson(b[id]);
    }
  }
  return patch;
}

export function isEmptyPatch(patch) {
  return !patch || Object.keys(patch).length === 0;
}

/**
 * Terapkan patch ke konfigurasi — semantik sama dengan server. Tidak mengubah
 * argumen. Kunci SERVER dan kunci tak dikenal diabaikan.
 */
export function applyPatch(config, patch) {
  const next = cloneJson(isPlainObject(config) ? config : {}) || {};
  if (!isPlainObject(patch)) return next;
  for (const [k, v] of Object.entries(patch)) {
    if (SERVER_KEYS.includes(k)) continue;
    if (REPLACE_KEYS.includes(k)) {
      if (v === null || v === undefined) delete next[k];
      else next[k] = cloneJson(v);
    } else if (ENTRY_MERGE_KEYS.includes(k)) {
      if (v === null) {
        delete next[k];
        continue;
      }
      if (!isPlainObject(v)) continue;
      const map = isPlainObject(next[k]) ? { ...next[k] } : {};
      for (const [id, entry] of Object.entries(v)) {
        if (entry === null || entry === undefined) delete map[id];
        else map[id] = cloneJson(entry);
      }
      if (Object.keys(map).length) next[k] = map;
      else delete next[k];
    }
  }
  return next;
}

/** Buang `_meta` dari respons GET/PUT → konfigurasi murni. */
export function stripMeta(response) {
  if (!isPlainObject(response)) return {};
  const { _meta, ...cfg } = response;
  return cfg;
}
