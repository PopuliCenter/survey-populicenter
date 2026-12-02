/**
 * Prefetch chunk rute per peran: TPD (surveyor) tidak mengunduh Editor Laporan
 * dsb. ROUTE_ROLES harus sama dengan <ProtectedRoute role> di App.jsx.
 */
import { describe, test, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { ROUTE_ROLES, prefetchKeysForRole, roleAllowed } from '../routePrefetch';

const APP = fs.readFileSync(path.resolve(__dirname, '../../App.jsx'), 'utf8');

/** { importerKey: roles[] } dari sumber App.jsx (lazy(importers.x) + <ProtectedRoute role=…><X />). */
function routeRolesFromApp() {
  const keyOf = {};
  for (const m of APP.matchAll(/const (\w+) = lazy\(importers\.(\w+)\)/g)) keyOf[m[1]] = m[2];
  const out = {};
  const re = /<ProtectedRoute role=(?:\{(\[[^\]]*\])\}|"([^"]+)")>\s*<(\w+)\s*\/>/g;
  for (const m of APP.matchAll(re)) {
    const roles = m[1] ? JSON.parse(m[1].replace(/'/g, '"')) : [m[2]];
    const key = keyOf[m[3]];
    if (key) out[key] = roles;
  }
  return out;
}

describe('routePrefetch', () => {
  test('ROUTE_ROLES sama dengan peran rute di App.jsx, untuk setiap importer', () => {
    const fromApp = routeRolesFromApp();
    const importerKeys = [...APP.matchAll(/^\s+(\w+): \(\) => import\('\.\/pages\//gm)].map((m) => m[1]);
    expect(importerKeys.length).toBeGreaterThan(10);
    expect(Object.keys(fromApp).sort()).toEqual([...importerKeys].sort());
    for (const k of importerKeys) expect([k, [...ROUTE_ROLES[k]].sort()]).toEqual([k, [...fromApp[k]].sort()]);
  });

  test('surveyor (TPD) tidak mengunduh Editor Laporan maupun halaman dasbor lain', () => {
    expect(prefetchKeysForRole('surveyor')).toEqual(['surveys', 'builder']);
  });

  test('pewarisan: partner lokal ≈ viewer, asisten supervisor ≈ supervisor', () => {
    const pl = prefetchKeysForRole('partner_lokal');
    expect(pl).toContain('reportEditor');
    expect(pl).toEqual(prefetchKeysForRole('viewer'));
    expect(pl).not.toContain('users');
    const as = prefetchKeysForRole('asisten_supervisor');
    expect(as).toEqual(prefetchKeysForRole('supervisor'));
    expect(as).toContain('reportEditor');
    expect(as).not.toContain('audit');
    expect(prefetchKeysForRole('admin')).toEqual(Object.keys(ROUTE_ROLES));
  });

  test('tanpa peran / peran tak dikenal / kunci tak terdaftar → tidak di-prefetch', () => {
    expect(prefetchKeysForRole(null)).toEqual([]);
    expect(prefetchKeysForRole('tamu')).toEqual([]);
    expect(prefetchKeysForRole('admin', ['dashboard', 'halamanBaru'])).toEqual(['dashboard']);
    expect(roleAllowed('viewer', undefined)).toBe(false);
  });
});
