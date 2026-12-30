const express = require('express');
const router = express.Router();
const supabase = require('../db');
const { requireAdmin } = require('../middlewares/adminAuth');
const { requireUser } = require('../middlewares/userAuth');

// Metadata for filters
router.get('/filters/metadata', async (req, res) => {
    try {
        const { data: poets } = await supabase.from('poets').select('id, name').order('name');
        const { data: poems } = await supabase.from('poems').select('genre, tags');
        
        const genres = [...new Set(poems.map(p => p.genre).filter(Boolean))].sort();
        
        const tagCounts = {};
        poems.forEach(p => {
            if (p.tags) {
                p.tags.split(',').forEach(t => {
                    const tag = t.trim().toLowerCase();
                    if (tag) tagCounts[tag] = (tagCounts[tag] || 0) + 1;
                });
            }
        });
        const popularTags = Object.entries(tagCounts)
            .sort(([, a], [, b]) => b - a)
            .slice(0, 30)
            .map(([tag]) => tag);

        res.json({ poets, genres, tags: popularTags });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Random selection of poems for the landing page. Ids are cached briefly so each request
// only costs one small query; a fresh random sample is drawn on every call.
// Every poem's id and tags, cached for 10 minutes (used for random picks and recommendations).
let poemIndexCache = { at: 0, rows: [] };
async function poemIndex() {
    if (Date.now() - poemIndexCache.at < 10 * 60 * 1000 && poemIndexCache.rows.length) return poemIndexCache.rows;
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
            .from('poems')
            .select('id, tags')
            .not('poet_id', 'is', null)
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) throw error;
        rows.push(...data.map(r => ({ id: r.id, tags: splitTags(r.tags) })));
        if (data.length < pageSize) break;
    }
    poemIndexCache = { at: Date.now(), rows };
    return rows;
}
async function allPoemIds() {
    return (await poemIndex()).map(r => r.id);
}

const splitTags = (tags) => String(tags || '').split(',').map(t => t.trim().toLowerCase()).filter(Boolean);

const shuffle = (arr) => {
    for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
};

router.get('/random', async (req, res) => {
    try {
        const limit = Math.min(12, Math.max(1, parseInt(req.query.limit, 10) || 8));
        const ids = shuffle([...(await allPoemIds())]).slice(0, limit * 3); // oversample, then drop too-short ones
        if (!ids.length) return res.json([]);
        const { data, error } = await supabase
            .from('poems')
            .select('id, content, genre, poet:poets (id, name, avatar)')
            .in('id', ids);
        if (error) return res.status(500).json({ error: error.message });
        const lines = (c) => String(c || '').replace(/<br\s*\/?>/gi, '\n').split('\n').filter(l => l.trim()).length;
        const picked = shuffle(data.filter(p => p.poet && lines(p.content) >= 2)).slice(0, limit)
            .map(p => ({ ...p, content: String(p.content).slice(0, 400) }));
        res.json(picked);
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Home feed, newest first, loaded page by page as the reader scrolls.
// GET /api/poems/feed?offset=0&limit=10&poet_id=&genre=&tag=
// Filters run over every poem (not just the loaded page). Returns { items, total, nextOffset, hasMore }.
const FEED_SELECT = `
    *,
    poet:poets (id, name, category, avatar),
    likes (id, user_id)
`;
router.get('/feed', async (req, res) => {
    try {
        const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
        const limit = Math.min(30, Math.max(1, parseInt(req.query.limit, 10) || 10));
        const poetId = /^\d+$/.test(String(req.query.poet_id)) ? Number(req.query.poet_id) : null;
        const genre = typeof req.query.genre === 'string' && req.query.genre ? req.query.genre : null;
        const tag = typeof req.query.tag === 'string' && req.query.tag ? req.query.tag.trim().toLowerCase() : null;

        // Light rows for ordering and filtering; the full poems are fetched for one page only.
        const rows = [];
        const pageSize = 1000;
        for (let from = 0; ; from += pageSize) {
            let q = supabase.from('poems').select('id, tags, created_at');
            if (poetId) q = q.eq('poet_id', poetId);
            if (genre) q = q.eq('genre', genre);
            const { data, error } = await q
                .order('created_at', { ascending: false })
                .order('id', { ascending: false })
                .range(from, from + pageSize - 1);
            if (error) throw error;
            rows.push(...data);
            if (data.length < pageSize) break;
        }
        const matching = tag ? rows.filter(r => splitTags(r.tags).includes(tag)) : rows;
        const pageIds = matching.slice(offset, offset + limit).map(r => r.id);

        let items = [];
        if (pageIds.length) {
            const { data, error } = await supabase.from('poems').select(FEED_SELECT).in('id', pageIds);
            if (error) throw error;
            const byId = new Map(data.map(p => [p.id, p]));
            items = pageIds.map(id => byId.get(id)).filter(Boolean);
        }
        const nextOffset = offset + pageIds.length;
        res.json({ items, total: matching.length, nextOffset, hasMore: nextOffset < matching.length });
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Get recent poems
router.get('/recent', async (req, res) => {
    console.log('FETCHING RECENT POEMS');
    const { data: poems, error } = await supabase
        .from('poems')
        .select(`
            *,
            poet:poets (id, name, category, avatar, lifetime, bio),
            user:users (name, email),
            likes (id, user_id)
        `)
        .order('created_at', { ascending: false })
        .limit(30);
        
    if (error) {
        console.error('SUPABASE ERROR:', error);
        return res.status(500).json({ error: error.message });
    }
    
    // Convert to shuffled array to mimic the old implementation: 
    // "shuffle($allPoemsArray);"
    const shuffled = poems.sort(() => 0.5 - Math.random());
    res.json(shuffled);
});

// Get popular tags
router.get('/tags/popular', async (req, res) => {
    // Fetch only the tags column to minimize data transfer
    const { data, error } = await supabase
        .from('poems')
        .select('tags')
        .not('tags', 'is', null);

    if (error) return res.status(500).json({ error: error.message });

    const tagCounts = {};
    data.forEach(p => {
        if (p.tags) {
            p.tags.split(',').forEach(t => {
                const tag = t.trim().toLowerCase();
                if (tag) {
                    tagCounts[tag] = (tagCounts[tag] || 0) + 1;
                }
            });
        }
    });

    const popularTags = Object.entries(tagCounts)
        .sort(([, a], [, b]) => b - a)
        .slice(0, 15)
        .map(([tag]) => tag);

    res.json(popularTags);
});

// Search poems
router.get('/search', async (req, res) => {
    const query = req.query.query;
    if (!query) return res.status(400).json({ error: 'Query is required' });
    
    // First, find if this query matches any poet
    const { data: matchedPoets } = await supabase
        .from('poets')
        .select('id')
        .ilike('name', `%${query}%`);
        
    const poetIds = matchedPoets && matchedPoets.length ? matchedPoets.map(p => p.id) : [];

    // Construct search string for poems
    let orQuery = `content.ilike.%${query}%,tags.ilike.%${query}%,genre.ilike.%${query}%`;
    
    let dbQuery = supabase
        .from('poems')
        .select(`
            *,
            poet:poets (id, name, category, avatar, lifetime, bio),
            user:users (name, email),
            likes (id, user_id),
            views (id)
        `);
        
    // If poet names matched, use an 'or' combined with the poet_id, else just use the text search
    if (poetIds.length > 0) {
        const inValues = `(${poetIds.join(',')})`;
        dbQuery = dbQuery.or(`poet_id.in.${inValues},${orQuery}`);
    } else {
        dbQuery = dbQuery.or(orQuery);
    }

    const { data: poems, error } = await dbQuery.order('created_at', { ascending: false });

    if (error) return res.status(500).json({ error: error.message });
    res.json(poems);
});

// Category
router.get('/category', async (req, res) => {
    const query = req.query.query;
    const { data: poems, error } = await supabase
        .from('poems')
        .select(`
            *,
            poet:poets (id, name, category, avatar, lifetime, bio),
            user:users (name, email),
            likes (id, user_id)
        `)
        .ilike('genre', `%${query}%`)
        .order('id', { ascending: false });
        
    if (error) return res.status(500).json({ error: error.message });
    res.json(poems);
});

// Lightweight list of every poem (id, date, opening text) for the frontend's sitemap.xml
router.get('/sitemap/all', async (req, res) => {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
            .from('poems')
            .select('id, content, created_at')
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) return res.status(500).json({ error: error.message });
        // content is trimmed to the opening: the frontend only needs it to build the poem's URL slug
        rows.push(...data.map(p => ({ id: p.id, created_at: p.created_at, content: String(p.content || '').slice(0, 200) })));
        if (data.length < pageSize) break;
    }
    res.json(rows);
});

// Lightweight index of every poem (id, opening text, poet) so the catalog can render
// plain, crawlable links to each poem page. Must be declared before '/:id'.
router.get('/index/all', async (req, res) => {
    const rows = [];
    const pageSize = 1000;
    for (let from = 0; ; from += pageSize) {
        const { data, error } = await supabase
            .from('poems')
            .select('id, content, poet_id')
            .order('id', { ascending: true })
            .range(from, from + pageSize - 1);
        if (error) return res.status(500).json({ error: error.message });
        rows.push(...data.map(p => ({ id: p.id, poet_id: p.poet_id, content: String(p.content || '').slice(0, 200) })));
        if (data.length < pageSize) break;
    }
    res.json(rows);
});

// Recommendations for a poem: a random sample of poems sharing at least one tag with it,
// topped up with fully random poems. Poems in `exclude` (already shown) are skipped, so the
// list can keep growing as the reader scrolls. Returns { items, hasMore }.
const SIMILAR_BY_TAG = 6;
const SIMILAR_TOTAL = 10;
async function pickSimilar(poem, exclude) {
    const own = new Set(splitTags(poem.tags));
    const others = (await poemIndex()).filter(r => r.id !== poem.id && !exclude.has(r.id));
    const tagged = shuffle(others.filter(r => r.tags.some(t => own.has(t)))).slice(0, SIMILAR_BY_TAG).map(r => r.id);
    const picked = new Set(tagged);
    const random = shuffle(others.filter(r => !picked.has(r.id))).slice(0, SIMILAR_TOTAL - tagged.length).map(r => r.id);
    const order = [...tagged, ...random];
    if (!order.length) return { items: [], hasMore: false };

    const { data, error } = await supabase
        .from('poems')
        .select(`
            *,
            poet:poets (id, name, avatar),
            likes (id, user_id)
        `)
        .in('id', order);
    if (error) throw error;
    // Keep the tag matches first, then the random ones.
    const byId = new Map(data.map(p => [p.id, p]));
    return { items: order.map(id => byId.get(id)).filter(Boolean), hasMore: others.length > order.length };
}

// More recommendations for the poem page as the reader scrolls: { exclude: [ids already shown] }
router.post('/:id/similar', async (req, res) => {
    try {
        const id = /^\d+$/.test(String(req.params.id)) ? Number(req.params.id) : null;
        if (!id) return res.status(400).json({ error: 'Invalid poem' });
        const { data: poem } = await supabase.from('poems').select('id, tags').eq('id', id).maybeSingle();
        if (!poem) return res.status(404).json({ error: 'Poem not found' });
        const exclude = new Set((Array.isArray(req.body?.exclude) ? req.body.exclude : []).map(Number).filter(Number.isInteger));
        res.json(await pickSimilar(poem, exclude));
    } catch (e) {
        res.status(500).json({ error: e.message });
    }
});

// Get a poem by ID
router.get('/:id', async (req, res) => {
    const { data: poem, error } = await supabase
        .from('poems')
        .select(`
            *,
            poet:poets (id, name, category, avatar, lifetime, bio),
            user:users (id, name, email),
            comments (
                id,
                text,
                user:users(id, name)
            ),
            likes (id, user_id),
            views (id)
        `)
        .eq('id', req.params.id)
        .single();
        
    // PGRST116 = no row matched: answer 404 (not 500) so the frontend can serve a real 404 page
    if (error && error.code === 'PGRST116') return res.status(404).json({ error: 'Poem not found' });
    if (error) return res.status(500).json({ error: error.message });
    if (!poem) return res.status(404).json({ error: 'Poem not found' });
    
    // Registered views asynchronously.
    supabase.from('views').insert({
        user_id: null,
        poem_id: poem.id,
        poet_id: poem.poet_id
    }).then();
    
    let similars = [];
    try {
        similars = (await pickSimilar(poem, new Set())).items;
    } catch (e) {
        console.error('Similar poems failed:', e.message);
    }

    res.json({ poem, similars });
});

// Create poem. The adder is the signed-in user from the token, never a value from the body.
router.post('/', requireUser, async (req, res) => {
    const { content, poet_id, tags, genre } = req.body;
    
    const { data: poem, error } = await supabase
        .from('poems')
        .insert({
            content,
            poet_id,
            tags,
            genre,
            user_id: req.userId
        })
        .select()
        .single();
        
    if (error) return res.status(500).json({ error: error.message });
    res.status(201).json(poem);
});

// add/remove a like (toggle)
router.post('/:id/like', async (req, res) => {
    const { user_id = 1 } = req.body; 
    const poem_id = req.params.id;

    // Check if any likes exist for this user/poem pair (handle potential duplicates)
    const { data: existingLikes, error: findError } = await supabase
        .from('likes')
        .select('id')
        .eq('poem_id', poem_id)
        .eq('user_id', user_id);

    if (findError) return res.status(500).json({ error: findError.message });

    if (existingLikes && existingLikes.length > 0) {
        // Remove ALL existing likes for this user/poem to clean up and "unlike"
        const { error: delError } = await supabase
            .from('likes')
            .delete()
            .in('id', existingLikes.map(l => l.id));
        
        if (delError) return res.status(500).json({ error: delError.message });
        
        // Get new total count
        const { count } = await supabase
            .from('likes')
            .select('id', { count: 'exact', head: true })
            .eq('poem_id', poem_id);

        return res.json({ status: 'success', action: 'unliked', newCount: count || 0 });
    } else {
        // Add exactly one like
        const { error: insError } = await supabase
            .from('likes')
            .insert({ poem_id, user_id });
            
        if (insError) return res.status(500).json({ error: insError.message });

        // Get new total count
        const { count } = await supabase
            .from('likes')
            .select('id', { count: 'exact', head: true })
            .eq('poem_id', poem_id);

        return res.json({ status: 'success', action: 'liked', newCount: count || 0 });
    }
});

// add a comment
router.post('/:id/comment', async (req, res) => {
    const { user_id, text } = req.body;
    const { error } = await supabase
        .from('comments')
        .insert({ poem_id: req.params.id, user_id, text });
        
    if (error) return res.status(500).json({ error: error.message });
    res.json({ status: 'success' });
});

// Update a poem
router.patch('/:id', requireAdmin, async (req, res) => {
    const { content, genre, tags, poet_id } = req.body;
    const { data: poem, error } = await supabase
        .from('poems')
        .update({ content, genre, tags, poet_id, updated_at: new Date() })
        .eq('id', req.params.id)
        .select()
        .single();
        
    if (error) return res.status(500).json({ error: error.message });
    res.json(poem);
});

// Delete a poem
router.delete('/:id', requireAdmin, async (req, res) => {
    const { error } = await supabase
        .from('poems')
        .delete()
        .eq('id', req.params.id);
        
    if (error) return res.status(500).json({ error: error.message });
    res.json({ status: 'success', message: 'Шеър бомуваффақият нест карда шуд.' });
});

module.exports = router;
