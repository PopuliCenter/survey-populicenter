/**
 * Patch konfigurasi v2 — kelas gabung REPLACE / ENTRY_MERGE / SERVER (PLAN §3.1)
 * harus sama dengan server, karena 409 diselesaikan dengan applyPatch(current, patchSaya).
 */
import { describe, test, expect } from 'vitest';
import fc from 'fast-check';
import bundle from '../__fixtures__/bundle.json';
import {
  applyPatch,
  buildPatch,
  cloneJson,
  countChanges,
  deepEqual,
  diffKeys,
  isEmptyPatch,
  stableStringify,
  stripMeta,
} from '../state/configPatch';
import { ENTRY_MERGE_KEYS, REPLACE_KEYS, SERVER_KEYS } from '../contracts';

const saved = stripMeta(bundle.config);

describe('stableStringify / deepEqual', () => {
  test('urutan kunci tidak berpengaruh; undefined dilewati seperti JSON', () => {
    expect(stableStringify({ b: 1, a: { d: [1, { y: 2, x: 1 }], c: undefined } })).toBe('{"a":{"d":[1,{"x":1,"y":2}]},"b":1}');
    expect(deepEqual({ a: 1, b: [1, 2] }, { b: [1, 2], a: 1 })).toBe(true);
    expect(deepEqual({ a: [1, 2] }, { a: [2, 1] })).toBe(false);
    expect(stableStringify(undefined)).toBeUndefined();
  });
});

describe('buildPatch / diffKeys', () => {
  test('tidak ada perubahan → patch kosong', () => {
    expect(buildPatch(saved, cloneJson(saved))).toEqual({});
    expect(isEmptyPatch(buildPatch(saved, cloneJson(saved)))).toBe(true);
    expect(diffKeys(saved, cloneJson(saved))).toEqual([]);
  });

  test('ubah satu entri → hanya entri itu', () => {
    const draft = cloneJson(saved);
    draft.methodology_fields.moe = { value: 2.9 };
    expect(buildPatch(saved, draft)).toEqual({ methodology_fields: { moe: { value: 2.9 } } });
    expect(diffKeys(saved, draft)).toEqual(['methodology_fields.moe']);
  });

  test('hapus entri (kembali otomatis) → null', () => {
    const draft = cloneJson(saved);
    delete draft.cover.client;
    expect(buildPatch(saved, draft)).toEqual({ cover: { client: null } });
  });

  test('peta entri dihapus seluruhnya → null per entri (server tetap per entri)', () => {
    const draft = cloneJson(saved);
    delete draft.narratives;
    delete draft.narrative_meta;
    expect(buildPatch(saved, draft)).toEqual({
      narratives: { 'q-rating': null },
      narrative_meta: { 'q-rating': null },
    });
  });

  test('kunci REPLACE diganti utuh; kunci REPLACE dihapus → null', () => {
    const draft = cloneJson(saved);
    draft.section_groups[0].title = 'Layanan';
    delete draft.mode;
    const patch = buildPatch(saved, draft);
    expect(patch.section_groups).toEqual(draft.section_groups);
    expect(patch.mode).toBeNull();
    expect(Object.keys(patch).sort()).toEqual(['mode', 'section_groups']);
  });

  test('kunci SERVER dan tak dikenal tidak pernah masuk patch', () => {
    const draft = cloneJson(saved);
    draft.rev = 99;
    draft.sections = { x: 'y' };
    draft.methodology = 'teks lama';
    draft.unknown_key = 1;
    expect(buildPatch(saved, draft)).toEqual({});
  });

  test('countChanges: metadata narasi dihitung bersama narasinya', () => {
    expect(countChanges(['narratives.q-5', 'narrative_meta.q-5', 'mode'])).toBe(2);
    expect(countChanges(['narrative_meta.q-5'])).toBe(1);
  });
});

describe('applyPatch (semantik server)', () => {
  test('REPLACE null menghapus; ENTRY_MERGE null per entri menghapus; peta kosong dibuang', () => {
    const next = applyPatch(saved, {
      mode: null,
      cover: { client: null, period_text: { value: 'NOVEMBER 2026' } },
      narratives: { 'q-rating': null },
    });
    expect(next.mode).toBeUndefined();
    expect(next.cover.client).toBeUndefined();
    expect(next.cover.period_text).toEqual({ value: 'NOVEMBER 2026' });
    expect(next.cover.map).toEqual(saved.cover.map);
    expect(next.narratives).toBeUndefined();
  });

  test('peta ENTRY_MERGE = null menghapus seluruh peta', () => {
    expect(applyPatch(saved, { questions: null }).questions).toBeUndefined();
  });

  test('kunci SERVER & tak dikenal diabaikan; masukan tidak dimutasi', () => {
    const before = JSON.stringify(saved);
    const next = applyPatch(saved, { rev: 100, version: 3, _meta: {}, sections: {}, foo: 1, methodology_fields: 'bukan objek' });
    expect(next).toEqual(saved);
    expect(JSON.stringify(saved)).toBe(before);
  });

  test('menerapkan patch saya di atas versi terbaru mempertahankan perubahan orang lain', () => {
    const current = applyPatch(saved, { cover: { period_text: { value: 'NOVEMBER 2026' } }, rev: 5 });
    const mine = buildPatch(saved, applyPatch(saved, { cover: { client: { value: 'Dinas Baru' } } }));
    const merged = applyPatch(current, mine);
    expect(merged.cover.period_text).toEqual({ value: 'NOVEMBER 2026' });
    expect(merged.cover.client).toEqual({ value: 'Dinas Baru' });
  });

  test('stripMeta membuang _meta', () => {
    expect(stripMeta({ a: 1, _meta: { x: 1 } })).toEqual({ a: 1 });
    expect(stripMeta(null)).toEqual({});
  });
});

describe('properti: applyPatch(saved, buildPatch(saved, draft)) = draft', () => {
  const entry = fc.oneof(
    fc.record({ value: fc.oneof(fc.string(), fc.integer(), fc.array(fc.string(), { maxLength: 3 })) }, { requiredKeys: [] }),
    fc.constant({ hidden: true }),
  );
  const entryMap = fc.dictionary(fc.constantFrom('a', 'b', 'c', 'd'), entry, { maxKeys: 4 });
  const config = fc.record({
    mode: fc.constantFrom('online', 'tatap_muka'),
    confidential: fc.record({ enabled: fc.constant(false) }, { requiredKeys: [] }),
    demographics: fc.array(fc.constantFrom('q1', 'q2', 'q3'), { maxLength: 3 }),
    cover: entryMap,
    methodology_fields: entryMap,
    questions: fc.dictionary(fc.constantFrom('q1', 'q2'), fc.record({ hidden: fc.boolean() }), { maxKeys: 2 }),
    narratives: fc.dictionary(fc.constantFrom('q1', 'xt:q1:bd_a'), fc.string({ minLength: 1 }), { maxKeys: 2 }),
  }, { requiredKeys: [] });
  const stripServer = (c) => {
    const out = {};
    for (const [k, v] of Object.entries(c)) {
      if (SERVER_KEYS.includes(k)) continue;
      if (ENTRY_MERGE_KEYS.includes(k) && v && Object.keys(v).length === 0) continue;
      if (REPLACE_KEYS.includes(k) || ENTRY_MERGE_KEYS.includes(k)) out[k] = v;
    }
    return out;
  };

  test('patch minimal selalu bisa diterapkan ulang', () => {
    fc.assert(fc.property(config, config, (a, b) => {
      const result = applyPatch(a, buildPatch(a, b));
      return deepEqual(stripServer(result), stripServer(b));
    }), { numRuns: 300 });
  });
});
