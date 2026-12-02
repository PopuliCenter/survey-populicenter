/**
 * Unit tests untuk pewarisan role di requireRole:
 *   - partner_lokal mewarisi viewer
 *   - asisten_supervisor mewarisi supervisor (kecuali bila di-deny)
 */

process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-key';

jest.mock('../../src/config/redis', () => ({ get: jest.fn(), call: jest.fn() }));

const { requireRole, roleAllowed, isValidRole } = require('../../src/middleware/auth');
const { REPORT_READ_ROLES, REPORT_EDIT_ROLES } = require('../../src/utils/report/contracts');

function run(mw, role) {
  const req = { user: role ? { role } : null };
  const result = { status: 200, nexted: false };
  const res = {
    status(s) { result.status = s; return this; },
    json(b) { result.body = b; return this; },
  };
  mw(req, res, () => { result.nexted = true; });
  return result;
}

describe('requireRole — pewarisan & deny', () => {
  test('partner_lokal diizinkan di rute viewer', () => {
    const r = run(requireRole(['admin', 'supervisor', 'viewer']), 'partner_lokal');
    expect(r.nexted).toBe(true);
  });

  test('partner_lokal DITOLAK di rute tanpa viewer (admin/supervisor saja)', () => {
    const r = run(requireRole(['admin', 'supervisor']), 'partner_lokal');
    expect(r.nexted).toBe(false);
    expect(r.status).toBe(403);
  });

  test('asisten_supervisor diizinkan di rute supervisor', () => {
    const r = run(requireRole(['admin', 'supervisor']), 'asisten_supervisor');
    expect(r.nexted).toBe(true);
  });

  test('asisten_supervisor DITOLAK saat di-deny (rute manajemen survei)', () => {
    const r = run(requireRole(['admin', 'supervisor'], { deny: ['asisten_supervisor'] }), 'asisten_supervisor');
    expect(r.nexted).toBe(false);
    expect(r.status).toBe(403);
  });

  test('asisten_supervisor DITOLAK di rute viewer-only (tidak mewarisi viewer)', () => {
    const r = run(requireRole(['viewer']), 'asisten_supervisor');
    expect(r.nexted).toBe(false);
  });

  test('role normal tetap berfungsi (supervisor di rute supervisor)', () => {
    expect(run(requireRole(['admin', 'supervisor']), 'supervisor').nexted).toBe(true);
    expect(run(requireRole(['admin']), 'supervisor').nexted).toBe(false);
  });

  test('tanpa user → 401', () => {
    const r = run(requireRole(['admin']), null);
    expect(r.status).toBe(401);
  });

  test('isValidRole mengakui role baru', () => {
    expect(isValidRole('partner_lokal')).toBe(true);
    expect(isValidRole('asisten_supervisor')).toBe(true);
    expect(isValidRole('bukan_role')).toBe(false);
  });
});

describe('roleAllowed — versi murni requireRole (tabel kebenaran)', () => {
  const ROLES = ['admin', 'supervisor', 'asisten_supervisor', 'viewer', 'partner_lokal', 'surveyor', 'bukan_role', undefined];

  test.each([
    // [role, READ (admin,supervisor,viewer), EDIT (admin,supervisor)]
    ['admin', true, true],
    ['supervisor', true, true],
    ['asisten_supervisor', true, true],
    ['viewer', true, false],
    ['partner_lokal', true, false],
    ['surveyor', false, false],
    ['bukan_role', false, false],
    [undefined, false, false],
  ])('%s: baca laporan %s, ubah laporan %s', (role, read, edit) => {
    expect(roleAllowed(role, REPORT_READ_ROLES)).toBe(read);
    expect(roleAllowed(role, REPORT_EDIT_ROLES)).toBe(edit);
  });

  test('deny menolak role walau mewarisi atau tercantum langsung', () => {
    expect(roleAllowed('asisten_supervisor', ['admin', 'supervisor'], { deny: ['asisten_supervisor'] })).toBe(false);
    expect(roleAllowed('supervisor', ['admin', 'supervisor'], { deny: ['supervisor'] })).toBe(false);
    expect(roleAllowed('supervisor', ['admin', 'supervisor'], { deny: ['asisten_supervisor'] })).toBe(true);
  });

  test('roles berupa string tunggal', () => {
    expect(roleAllowed('viewer', 'viewer')).toBe(true);
    expect(roleAllowed('partner_lokal', 'viewer')).toBe(true);
    expect(roleAllowed('asisten_supervisor', 'viewer')).toBe(false);
  });

  test('requireRole dan roleAllowed selalu sepakat', () => {
    const sets = [['admin'], ['admin', 'supervisor'], ['viewer'], [...REPORT_READ_ROLES], ['surveyor']];
    for (const roles of sets) {
      for (const deny of [[], ['asisten_supervisor']]) {
        for (const role of ROLES) {
          const r = run(requireRole(roles, { deny }), role);
          if (role === undefined) continue; // tanpa user → 401 (bukan keputusan peran)
          expect(r.nexted).toBe(roleAllowed(role, roles, { deny }));
        }
      }
    }
  });
});
