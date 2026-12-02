const jwt = require('jsonwebtoken');
const crypto = require('crypto');

const ADMIN_TOKEN_TTL = '12h';

function secret() {
    const s = process.env.JWT_SECRET;
    if (!s) throw new Error('JWT_SECRET is not configured');
    return s;
}

function safeEqual(a, b) {
    const ha = crypto.createHash('sha256').update(String(a)).digest();
    const hb = crypto.createHash('sha256').update(String(b)).digest();
    return crypto.timingSafeEqual(ha, hb);
}

// Verifies the shared admin password and returns a signed, expiring admin token.
function issueAdminToken(password) {
    const adminPass = process.env.ADMIN_PASSWORD;
    if (!adminPass) return null; // admin login disabled until configured
    if (typeof password !== 'string' || !safeEqual(password, adminPass)) return null;
    return jwt.sign({ role: 'admin' }, secret(), { expiresIn: ADMIN_TOKEN_TTL });
}

// Express middleware: only requests carrying a valid admin token pass.
function requireAdmin(req, res, next) {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) return res.status(401).json({ error: 'Authentication required' });
    try {
        const payload = jwt.verify(token, secret());
        if (payload.role !== 'admin') return res.status(403).json({ error: 'Admin access required' });
        req.admin = payload;
        next();
    } catch (e) {
        res.status(401).json({ error: 'Session expired. Please sign in again.' });
    }
}

// Minimal in-memory brute-force guard for the login endpoint (per IP).
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function loginRateLimit(req, res, next) {
    const now = Date.now();
    const key = req.ip;
    const entry = attempts.get(key);
    if (entry && now - entry.start < WINDOW_MS && entry.count >= MAX_ATTEMPTS) {
        return res.status(429).json({ error: 'Too many attempts. Try again later.' });
    }
    res.on('finish', () => {
        const e = attempts.get(key);
        if (res.statusCode === 401) {
            if (!e || now - e.start >= WINDOW_MS) attempts.set(key, { start: now, count: 1 });
            else e.count += 1;
        } else if (res.statusCode === 200) {
            attempts.delete(key);
        }
    });
    next();
}

module.exports = { issueAdminToken, requireAdmin, loginRateLimit };
