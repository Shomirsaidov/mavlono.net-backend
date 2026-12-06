const express = require('express');
const router = express.Router();
const supabase = require('../db');
const { requireUser } = require('../middlewares/userAuth');

// A private collection: every route works only on the signed-in user's own saved poems.
router.use(requireUser);

const toId = (v) => (/^\d+$/.test(String(v)) ? Number(v) : null);

// The whole collection, newest first.
router.get('/', async (req, res) => {
    const { data, error } = await supabase
        .from('saved_poems')
        .select('id, created_at, poem:poems(id, content, genre, tags, poet:poets(id, name, avatar))')
        .eq('user_id', req.userId)
        .order('created_at', { ascending: false })
        .limit(500);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ items: data.filter(r => r.poem) });
});

// Is this poem in my collection?
router.get('/status/:poemId', async (req, res) => {
    const poemId = toId(req.params.poemId);
    if (!poemId) return res.status(400).json({ error: 'Invalid poem' });
    const { data, error } = await supabase.from('saved_poems').select('id').eq('user_id', req.userId).eq('poem_id', poemId).limit(1);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ saved: data.length > 0 });
});

// Add (or keep) a poem in the collection.
router.put('/:poemId', async (req, res) => {
    const poemId = toId(req.params.poemId);
    if (!poemId) return res.status(400).json({ error: 'Invalid poem' });
    const { data: poem } = await supabase.from('poems').select('id').eq('id', poemId).maybeSingle();
    if (!poem) return res.status(404).json({ error: 'Poem not found' });
    const { error } = await supabase.from('saved_poems').upsert({ user_id: req.userId, poem_id: poemId }, { onConflict: 'user_id,poem_id', ignoreDuplicates: true });
    if (error) return res.status(500).json({ error: error.message });
    res.json({ saved: true });
});

router.delete('/:poemId', async (req, res) => {
    const poemId = toId(req.params.poemId);
    if (!poemId) return res.status(400).json({ error: 'Invalid poem' });
    const { error } = await supabase.from('saved_poems').delete().eq('user_id', req.userId).eq('poem_id', poemId);
    if (error) return res.status(500).json({ error: error.message });
    res.json({ saved: false });
});

module.exports = router;
