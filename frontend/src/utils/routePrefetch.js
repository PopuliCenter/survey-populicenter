/**
 * routePrefetch.js — chunk rute mana yang di-prefetch saat idle, per peran.
 *
 * App.jsx mem-prefetch chunk halaman dasbor setelah login agar navigasi instan.
 * Hanya rute yang BOLEH dibuka peran itu yang diunduh: TPD (surveyor) di data
 * seluler tidak perlu mengunduh Editor Laporan, Audit Log, dsb.
 *
 * ROUTE_ROLES wajib sama dengan `<ProtectedRoute role={…}>` di App.jsx
 * (dijaga oleh utils/__tests__/routePrefetch.test.js).
 */

/** Pewarisan peran (sama dengan ProtectedRoute & backend roleAllowed). */
export const ROLE_INHERITS = Object.freeze({ partner_lokal: 'viewer', asisten_supervisor: 'supervisor' });

const STAFF = ['admin', 'supervisor', 'viewer'];
const MANAGERS = ['admin', 'supervisor'];

/** Kunci `importers` di App.jsx → peran yang diizinkan rutenya. */
export const ROUTE_ROLES = Object.freeze({
  dashboard: STAFF,
  users: MANAGERS,
  surveyors: MANAGERS,
  surveys: [...STAFF, 'surveyor'],
  builder: [...STAFF, 'surveyor'],
  responses: STAFF,
  responseDetail: STAFF,
  reports: STAFF,
  reportEditor: STAFF,
  map: STAFF,
  audit: ['admin'],
  cleanup: ['admin'],
  systemStatus: ['admin'],
  storage: ['admin'],
  randomSampling: MANAGERS,
  rtSelectionMonitor: MANAGERS,
});

/** True bila `role` (atau peran induknya) ada di `allowed`. */
export function roleAllowed(role, allowed) {
  if (!role || !Array.isArray(allowed)) return false;
  if (allowed.includes(role)) return true;
  const base = ROLE_INHERITS[role];
  return !!base && allowed.includes(base);
}

/**
 * Kunci importer yang di-prefetch untuk peran ini (urutan `keys` dipertahankan).
 * Kunci tanpa entri ROUTE_ROLES tidak di-prefetch (aman bila rute baru lupa didaftar).
 */
export function prefetchKeysForRole(role, keys = Object.keys(ROUTE_ROLES)) {
  return keys.filter((k) => roleAllowed(role, ROUTE_ROLES[k]));
}
