const jwt = require('jsonwebtoken');
const redis = require('../config/redis');
const { sessionRejection } = require('../utils/sessionRevocation');

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) {
  console.error('[FATAL] JWT_SECRET environment variable is not set. Server cannot start.');
  process.exit(1);
}

/**
 * authMiddleware - Verify JWT and attach user to req.user
 * Returns 401 for invalid/expired token
 */
async function authMiddleware(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'Sesi telah berakhir, silakan login kembali' });
    }

    const token = authHeader.split(' ')[1];

    if (!token) {
      return res.status(401).json({ error: 'Sesi telah berakhir, silakan login kembali' });
    }

    // Check if token is blacklisted
    const isBlacklisted = await redis.get(`blacklist:${token}`);
    if (isBlacklisted) {
      return res.status(401).json({ error: 'Sesi telah berakhir, silakan login kembali' });
    }

    // Verify JWT
    let decoded;
    try {
      decoded = jwt.verify(token, JWT_SECRET);
    } catch (err) {
      if (err.name === 'TokenExpiredError') {
        return res.status(401).json({ error: 'Sesi telah berakhir, silakan login kembali' });
      }
      return res.status(401).json({ error: 'Sesi telah berakhir, silakan login kembali' });
    }

    // M1: tolak bila akun dinonaktifkan/dihapus, atau token terbit SEBELUM
    // password diganti — meski token belum kedaluwarsa. Gagal-aman: Redis mati →
    // tak memblokir.
    const rejection = await sessionRejection(decoded);
    if (rejection === 'revoked') {
      return res.status(401).json({ error: 'Akun Anda tidak lagi aktif. Silakan login kembali.' });
    }
    if (rejection === 'stale') {
      return res.status(401).json({ error: 'Password akun ini sudah diganti. Silakan login kembali.' });
    }

    // Attach user payload to request
    req.user = {
      id: decoded.id,
      role: decoded.role,
      email: decoded.email,
    };

    next();
  } catch (error) {
    next(error);
  }
}

/**
 * Pewarisan role: role turunan mewarisi izin role dasarnya.
 *   - partner_lokal (PL)        → seperti viewer (lihat saja)
 *   - asisten_supervisor        → seperti supervisor (kecuali yang di-deny)
 */
const ROLE_INHERITS = {
  partner_lokal: 'viewer',
  asisten_supervisor: 'supervisor',
};

/**
 * roleAllowed - versi murni dari pemeriksaan requireRole (tanpa req/res), untuk
 * keputusan di dalam handler (mis. `can_edit`, body diabaikan bagi non-editor).
 * @param {string} role - role pengguna
 * @param {string | string[]} roles - role yang diizinkan
 * @param {{ deny?: string[] }} [options] - role yang ditolak walau mewarisi
 * @returns {boolean}
 */
function roleAllowed(role, roles, options = {}) {
  const allowedRoles = Array.isArray(roles) ? roles : [roles];
  const denied = (options && options.deny) || [];
  if (denied.includes(role)) return false;
  if (allowedRoles.includes(role)) return true;
  const base = ROLE_INHERITS[role];
  return Boolean(base && allowedRoles.includes(base));
}

/**
 * requireRole - Check req.user.role matches one of the allowed roles
 * (atau role dasarnya bila role turunan). Returns 403 for access denied.
 * @param {string | string[]} roles - Single role or array of allowed roles
 * @param {{ deny?: string[] }} [options] - role yang ditolak walau mewarisi
 *        (mis. asisten_supervisor pada rute manajemen survei).
 */
function requireRole(roles, options = {}) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ error: 'Sesi telah berakhir, silakan login kembali' });
    }

    const permitted = roleAllowed(req.user.role, roles, options);

    if (!permitted) {
      return res.status(403).json({ error: 'Anda tidak memiliki izin untuk mengakses resource ini' });
    }

    next();
  };
}

/**
 * isValidRole - Check if a string is one of the four valid role values
 * @param {string} roleStr - Role string to validate
 * @returns {boolean} true if roleStr is 'admin', 'supervisor', 'viewer', or 'surveyor'
 */
function isValidRole(roleStr) {
  return ['admin', 'supervisor', 'viewer', 'surveyor', 'partner_lokal', 'asisten_supervisor'].includes(roleStr);
}

module.exports = {
  authMiddleware,
  requireRole,
  roleAllowed,
  isValidRole,
};
