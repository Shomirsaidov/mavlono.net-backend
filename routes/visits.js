const express = require('express');
const router = express.Router();
const db = require('../visitsDb');

const cut = (v, max = 300) => (typeof v === 'string' && v ? v.slice(0, max) : null);

// At most 60 logged visits per IP per 10 minutes, so the table can't be flooded.
const hits = new Map();
setInterval(() => hits.clear(), 10 * 60 * 1000).unref();

function clientIp(req) {
    const forwarded = String(req.headers['x-forwarded-for'] || '').split(',')[0].trim();
    return req.headers['cf-connecting-ip'] || forwarded || req.socket.remoteAddress || '';
}

// Approximate (city-level) location from the IP address. The second service is a
// fallback: free lookups sometimes refuse requests from shared hosting addresses.
const GEO_SERVICES = [
    {
        url: (ip) => `https://ipwho.is/${ip}`,
        read: (g) => g.success && { country: g.country, region: g.region, city: g.city, isp: g.connection?.isp },
    },
    {
        url: (ip) => `https://get.geojs.io/v1/ip/geo/${ip}.json`,
        read: (g) => g.country && { country: g.country, region: g.region, city: g.city, isp: g.organization_name },
    },
];

async function locate(ip) {
    for (const service of GEO_SERVICES) {
        try {
            const res = await fetch(service.url(encodeURIComponent(ip)), { signal: AbortSignal.timeout(3000) });
            const found = service.read(await res.json());
            if (found) return found;
            console.error('Location lookup refused:', new URL(service.url('x')).host, res.status);
        } catch (e) {
            console.error('Location lookup failed:', new URL(service.url('x')).host, e.message);
        }
    }
    return {};
}

router.post('/', async (req, res) => {
    // Answer immediately; the visitor never waits for the logging.
    res.status(204).end();
    if (!db) return;

    const ip = clientIp(req);
    const n = (hits.get(ip) || 0) + 1;
    hits.set(ip, n);
    if (n > 60) return;

    try {
        const b = req.body || {};
        const { error } = await db.from('visits').insert({
            ip: cut(ip, 64),
            ...(await locate(ip)),
            user_agent: cut(req.headers['user-agent'], 500),
            visitor_id: cut(b.visitorId, 64),
            path: cut(b.path),
            referrer: cut(b.referrer),
            language: cut(b.language, 32),
            timezone: cut(b.timezone, 64),
            screen: cut(b.screen, 32),
        });
        if (error) console.error('Visit log failed:', error.message);
    } catch (e) {
        console.error('Visit log failed:', e.message);
    }
});

module.exports = router;
