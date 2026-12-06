const jwt = require('jsonwebtoken');

const JWT_SECRET = process.env.JWT_SECRET || 'mavlono_secret_2026';

// Signed-in readers only. The user comes from the token, never from the request body.
function requireUser(req, res, next) {
    const token = (req.headers.authorization || '').split(' ')[1];
    try {
        req.userId = jwt.verify(token, JWT_SECRET).id;
        next();
    } catch (e) {
        res.status(401).json({ error: 'Login required' });
    }
}

module.exports = { requireUser };
