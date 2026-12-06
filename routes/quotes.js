const express = require('express');
const jwt = require('jsonwebtoken');
const router = express.Router();
const supabase = require('../db');

const JWT_SECRET = process.env.JWT_SECRET || 'mavlono_secret_2026';
const MAX_LEN = 1500;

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

const squash = (s) => String(s).replace(/\s+/g, ' ').trim();

// Save a highlighted piece of a poem: { poem_id, text }
router.post('/', requireUser, async (req, res) => {
    const poemId = Number(req.body.poem_id);
    const text = typeof req.body.text === 'string'
        ? req.body.text.split('\n').map(l => l.trim()).filter(Boolean).join('\n')
        : '';
    if (!Number.isInteger(poemId) || poemId < 1 || !text) return res.status(400).json({ error: 'poem_id and text are required' });
    if (text.length > MAX_LEN) return res.status(413).json({ error: 'Quote is too long' });

    const { data: poem } = await supabase.from('poems').select('content').eq('id', poemId).maybeSingle();
    if (!poem) return res.status(404).json({ error: 'Poem not found' });
    // Only real pieces of the poem can be saved.
    if (!squash(poem.content).includes(squash(text))) return res.status(400).json({ error: 'Quote is not part of this poem' });

    const { data: existing } = await supabase.from('quotes').select('id').eq('user_id', req.userId).eq('poem_id', poemId).eq('text', text).limit(1);
    if (existing?.length) return res.json({ id: existing[0].id, duplicate: true });

    const { data, error } = await supabase.from('quotes').insert({ user_id: req.userId, poem_id: poemId, text }).select('id').single();
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json({ id: data.id });
});

router.delete('/:id', requireUser, async (req, res) => {
    const { error } = await supabase.from('quotes').delete().eq('id', req.params.id).eq('user_id', req.userId);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ success: true });
});

module.exports = router;
