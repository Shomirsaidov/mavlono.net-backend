const express = require('express');
const router = express.Router();
const supabase = require('../db');
const visitsDb = require('../visitsDb');
const { issueAdminToken, requireAdmin, loginRateLimit } = require('../middlewares/adminAuth');
const { uploadToCloudinary, deleteFromCloudinary, publicIdFromUrl } = require('../utils/cloudinaryUtils');

// ---------- helpers ----------

const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const DATA_URL_RE = /^data:image\/(png|jpe?g|webp|gif);base64,/i;

const fail = (res, error, status = 500) => res.status(status).json({ error: error.message || String(error) });
const toId = (v) => (/^\d+$/.test(String(v)) ? Number(v) : null);
const clean = (v) => (typeof v === 'string' ? v.trim() : v);
// PostgREST `or()` filter strings break on these characters
const filterSafe = (v) => String(v).replace(/[,()*%\\]/g, ' ').trim();

// Turns an incoming avatar value into a stored URL. Returns undefined when unchanged.
//  - data:image/...  -> uploaded to Cloudinary
//  - http(s) URL     -> stored as is
//  - '' / null       -> cleared
async function resolveAvatar(avatar) {
    if (avatar === undefined) return undefined;
    if (!avatar) return null;
    if (DATA_URL_RE.test(avatar)) {
        const bytes = Math.ceil((avatar.length - avatar.indexOf(',') - 1) * 0.75);
        if (bytes > MAX_IMAGE_BYTES) throw Object.assign(new Error('Image is too large (max 6 MB)'), { status: 413 });
        const result = await uploadToCloudinary(avatar, {
            folder: 'mavlono/poets',
            transformation: [{ width: 800, height: 800, crop: 'limit', quality: 'auto', fetch_format: 'auto' }],
        });
        return result.url;
    }
    if (/^https?:\/\//i.test(avatar)) return avatar;
    throw Object.assign(new Error('Unsupported image format'), { status: 400 });
}

async function removeImage(url) {
    const id = publicIdFromUrl(url);
    if (!id) return;
    try { await deleteFromCloudinary(id); } catch (e) { console.error('Cloudinary delete failed:', e.message); }
}

// Deletes everything that hangs off the given poems, then the poems themselves.
async function deletePoemsByIds(ids) {
    if (!ids.length) return;
    for (const table of ['likes', 'comments']) {
        const { error } = await supabase.from(table).delete().in('poem_id', ids);
        if (error) throw error;
    }
    const { error: viewErr } = await supabase.from('views').delete().in('poem_id', ids);
    if (viewErr) throw viewErr;
    const { error } = await supabase.from('poems').delete().in('id', ids);
    if (error) throw error;
}

async function count(table, apply) {
    let q = supabase.from(table).select('id', { count: 'exact', head: true });
    if (apply) q = apply(q);
    const { count: n, error } = await q;
    if (error) throw error;
    return n || 0;
}

// ---------- auth ----------

router.post('/login', loginRateLimit, (req, res) => {
    if (!process.env.ADMIN_PASSWORD) return res.status(503).json({ error: 'Admin login is not configured' });
    const token = issueAdminToken(req.body && req.body.password);
    if (!token) return res.status(401).json({ error: 'Пароли нодуруст!' });
    res.json({ success: true, token });
});

// Everything below requires a valid admin token.
router.use(requireAdmin);

router.get('/verify', (req, res) => res.json({ ok: true }));

// ---------- dashboard ----------

router.get('/stats', async (req, res) => {
    try {
        const since = new Date(Date.now() - 13 * 24 * 3600 * 1000);
        since.setUTCHours(0, 0, 0, 0);

        const [poems, poets, users, comments, likes, views, viewRows, recentPoems, recentUsers, recentComments, poetRows] = await Promise.all([
            count('poems'), count('poets'), count('users'), count('comments'), count('likes'), count('views'),
            supabase.from('views').select('created_at').gte('created_at', since.toISOString()).limit(20000),
            supabase.from('poems').select('id, content, created_at, poet:poets(id, name)').order('created_at', { ascending: false }).limit(6),
            supabase.from('users').select('id, name, email, created_at').order('created_at', { ascending: false }).limit(6),
            supabase.from('comments').select('id, text, created_at, user:users(id, name), poem_id').order('created_at', { ascending: false }).limit(6),
            supabase.from('poets').select('id, name, avatar, poems(count)'),
        ]);

        // views per day for the last 14 days (zero-filled)
        const byDay = {};
        for (let i = 0; i < 14; i++) {
            const d = new Date(since.getTime() + i * 24 * 3600 * 1000).toISOString().slice(0, 10);
            byDay[d] = 0;
        }
        (viewRows.data || []).forEach(v => {
            const d = String(v.created_at).slice(0, 10);
            if (d in byDay) byDay[d] += 1;
        });

        const topPoets = (poetRows.data || [])
            .map(p => ({ id: p.id, name: p.name, avatar: p.avatar, poems_count: p.poems?.[0]?.count ?? 0 }))
            .sort((a, b) => b.poems_count - a.poems_count)
            .slice(0, 5);

        res.json({
            totals: { poems, poets, users, comments, likes, views },
            viewsByDay: Object.entries(byDay).map(([date, n]) => ({ date, views: n })),
            topPoets,
            recentPoems: recentPoems.data || [],
            recentUsers: recentUsers.data || [],
            recentComments: recentComments.data || [],
        });
    } catch (e) { fail(res, e); }
});

// ---------- visits ----------

router.get('/visits', async (req, res) => {
    if (!visitsDb) return fail(res, new Error('SUPABASE_SERVICE_KEY is not configured'), 503);
    const page = Math.max(1, parseInt(req.query.page, 10) || 1);
    const limit = 30;
    const from = (page - 1) * limit;
    let q = visitsDb.from('visits').select('*', { count: 'exact' });
    const search = req.query.q ? filterSafe(req.query.q) : '';
    if (search) q = q.or(['ip', 'country', 'city', 'path', 'visitor_id', 'user_agent'].map(c => `${c}.ilike.%${search}%`).join(','));
    const { data, error, count: total } = await q.order('created_at', { ascending: false }).range(from, from + limit - 1);
    if (error) return fail(res, error);
    res.json({ items: data, total: total || 0, page, pages: Math.max(1, Math.ceil((total || 0) / limit)) });
});

// ---------- poets ----------

router.get('/poets', async (req, res) => {
    const { data, error } = await supabase.from('poets').select('*, poems(count)').order('name');
    if (error) return fail(res, error);
    res.json(data.map(({ poems, ...p }) => ({ ...p, poems_count: poems?.[0]?.count ?? 0 })));
});

router.post('/poets', async (req, res) => {
    try {
        const name = clean(req.body.name);
        if (!name) return fail(res, new Error('Name is required'), 400);
        const avatar = await resolveAvatar(req.body.avatar);
        const { data, error } = await supabase
            .from('poets')
            .insert({
                name,
                category: clean(req.body.category) || null,
                lifetime: clean(req.body.lifetime) || null,
                bio: req.body.bio || null,
                avatar: avatar ?? null,
            })
            .select()
            .single();
        if (error) throw error;
        res.status(201).json(data);
    } catch (e) { fail(res, e, e.status || 500); }
});

router.patch('/poets/:id', async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return fail(res, new Error('Invalid id'), 400);
        const { data: existing, error: findErr } = await supabase.from('poets').select('avatar').eq('id', id).single();
        if (findErr) return fail(res, new Error('Poet not found'), 404);

        const update = {};
        if (req.body.name !== undefined) {
            update.name = clean(req.body.name);
            if (!update.name) return fail(res, new Error('Name is required'), 400);
        }
        if (req.body.category !== undefined) update.category = clean(req.body.category) || null;
        if (req.body.lifetime !== undefined) update.lifetime = clean(req.body.lifetime) || null;
        if (req.body.bio !== undefined) update.bio = req.body.bio || null;

        const avatar = await resolveAvatar(req.body.avatar);
        if (avatar !== undefined) update.avatar = avatar;

        const { data, error } = await supabase.from('poets').update(update).eq('id', id).select().single();
        if (error) throw error;
        if (avatar !== undefined && existing.avatar && existing.avatar !== avatar) await removeImage(existing.avatar);
        res.json(data);
    } catch (e) { fail(res, e, e.status || 500); }
});

// Deleting a poet that still has poems needs ?poems=delete (remove them) or ?poems=detach (keep, unassigned).
router.delete('/poets/:id', async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return fail(res, new Error('Invalid id'), 400);
        const { data: poet, error: findErr } = await supabase.from('poets').select('id, avatar').eq('id', id).single();
        if (findErr) return fail(res, new Error('Poet not found'), 404);

        const { data: poems, error: poemsErr } = await supabase.from('poems').select('id').eq('poet_id', id);
        if (poemsErr) throw poemsErr;
        const mode = req.query.poems;

        if (poems.length && !['delete', 'detach'].includes(mode)) {
            return res.status(409).json({ error: 'Poet still has poems', poems_count: poems.length });
        }
        if (poems.length && mode === 'delete') {
            await deletePoemsByIds(poems.map(p => p.id));
        } else if (poems.length) {
            const { error } = await supabase.from('poems').update({ poet_id: null }).eq('poet_id', id);
            if (error) throw error;
        }

        const { error: subErr } = await supabase.from('subscriptions').delete().eq('poet_id', id);
        if (subErr) throw subErr;
        const { error: viewErr } = await supabase.from('views').update({ poet_id: null }).eq('poet_id', id);
        if (viewErr) throw viewErr;

        const { error } = await supabase.from('poets').delete().eq('id', id);
        if (error) throw error;
        await removeImage(poet.avatar);
        res.json({ success: true, deleted_poems: mode === 'delete' ? poems.length : 0 });
    } catch (e) { fail(res, e); }
});

// ---------- poems ----------

const POEM_LIST_SELECT = `
    id, content, genre, tags, poet_id, user_id, created_at, updated_at,
    poet:poets (id, name, avatar),
    user:users (id, name),
    likes (count), views (count), comments (count)
`;

const flattenPoem = ({ likes, views, comments, ...p }) => ({
    ...p,
    likes_count: likes?.[0]?.count ?? 0,
    views_count: views?.[0]?.count ?? 0,
    comments_count: comments?.[0]?.count ?? 0,
});

router.get('/poems', async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const from = (page - 1) * limit;

        let q = supabase.from('poems').select(POEM_LIST_SELECT, { count: 'exact' });

        const search = req.query.q ? filterSafe(req.query.q) : '';
        if (search) {
            const conds = [`content.ilike.%${search}%`, `tags.ilike.%${search}%`, `genre.ilike.%${search}%`];
            if (/^\d+$/.test(search)) conds.push(`id.eq.${search}`);
            q = q.or(conds.join(','));
        }
        if (req.query.poet_id === 'none') q = q.is('poet_id', null);
        else if (toId(req.query.poet_id)) q = q.eq('poet_id', toId(req.query.poet_id));
        if (req.query.genre) q = q.eq('genre', req.query.genre);

        const sort = req.query.sort === 'oldest' ? { col: 'created_at', asc: true } : { col: 'created_at', asc: false };
        const { data, error, count: total } = await q.order(sort.col, { ascending: sort.asc }).order('id', { ascending: sort.asc }).range(from, from + limit - 1);
        if (error) throw error;

        res.json({ items: data.map(flattenPoem), total: total || 0, page, pages: Math.max(1, Math.ceil((total || 0) / limit)) });
    } catch (e) { fail(res, e); }
});

router.get('/poems/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return fail(res, new Error('Invalid id'), 400);
    const { data, error } = await supabase.from('poems').select(POEM_LIST_SELECT).eq('id', id).single();
    if (error) return fail(res, new Error('Poem not found'), 404);
    res.json(flattenPoem(data));
});

function poemPayload(body, { partial }) {
    const out = {};
    if (!partial || body.content !== undefined) {
        out.content = typeof body.content === 'string' ? body.content.trim() : '';
        if (!out.content) throw Object.assign(new Error('Poem text is required'), { status: 400 });
    }
    if (body.genre !== undefined) out.genre = clean(body.genre) || null;
    if (body.tags !== undefined) {
        out.tags = Array.isArray(body.tags) ? body.tags.join(',') : clean(body.tags);
        out.tags = out.tags ? out.tags.split(',').map(t => t.trim()).filter(Boolean).join(', ') : null;
    }
    if (body.poet_id !== undefined) {
        if (body.poet_id === null || body.poet_id === '') out.poet_id = null;
        else if (toId(body.poet_id)) out.poet_id = toId(body.poet_id);
        else throw Object.assign(new Error('Invalid poet'), { status: 400 });
    }
    return out;
}

router.post('/poems', async (req, res) => {
    try {
        const payload = poemPayload(req.body, { partial: false });
        const { data, error } = await supabase.from('poems').insert({ ...payload, user_id: null }).select().single();
        if (error) throw error;
        res.status(201).json(data);
    } catch (e) { fail(res, e, e.status || 500); }
});

router.patch('/poems/:id', async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return fail(res, new Error('Invalid id'), 400);
        const payload = poemPayload(req.body, { partial: true });
        const { data, error } = await supabase.from('poems').update({ ...payload, updated_at: new Date() }).eq('id', id).select().single();
        if (error) throw error;
        res.json(data);
    } catch (e) { fail(res, e, e.status || 500); }
});

router.delete('/poems/:id', async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return fail(res, new Error('Invalid id'), 400);
        await deletePoemsByIds([id]);
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

// Bulk delete: { ids: [1,2,3] }
router.post('/poems/bulk-delete', async (req, res) => {
    try {
        const ids = (Array.isArray(req.body.ids) ? req.body.ids : []).map(toId).filter(Boolean);
        if (!ids.length) return fail(res, new Error('No poems selected'), 400);
        if (ids.length > 200) return fail(res, new Error('Too many poems at once (max 200)'), 400);
        await deletePoemsByIds(ids);
        res.json({ success: true, deleted: ids.length });
    } catch (e) { fail(res, e); }
});

router.get('/genres', async (req, res) => {
    const { data, error } = await supabase.from('poems').select('genre').not('genre', 'is', null);
    if (error) return fail(res, error);
    res.json([...new Set(data.map(r => r.genre).filter(Boolean))].sort());
});

// ---------- comments ----------

router.get('/comments', async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const from = (page - 1) * limit;
        let q = supabase.from('comments').select('id, text, created_at, poem_id, user:users(id, name, email)', { count: 'exact' });
        const search = req.query.q ? filterSafe(req.query.q) : '';
        if (search) q = q.ilike('text', `%${search}%`);
        const { data, error, count: total } = await q.order('created_at', { ascending: false }).range(from, from + limit - 1);
        if (error) throw error;
        res.json({ items: data, total: total || 0, page, pages: Math.max(1, Math.ceil((total || 0) / limit)) });
    } catch (e) { fail(res, e); }
});

router.delete('/comments/:id', async (req, res) => {
    const id = toId(req.params.id);
    if (!id) return fail(res, new Error('Invalid id'), 400);
    const { error } = await supabase.from('comments').delete().eq('id', id);
    if (error) return fail(res, error);
    res.json({ success: true });
});

// ---------- users ----------

router.get('/users', async (req, res) => {
    try {
        const page = Math.max(1, parseInt(req.query.page, 10) || 1);
        const limit = Math.min(100, Math.max(1, parseInt(req.query.limit, 10) || 20));
        const from = (page - 1) * limit;
        let q = supabase.from('users').select('id, name, email, created_at, poems(count), comments(count), likes(count)', { count: 'exact' });
        const search = req.query.q ? filterSafe(req.query.q) : '';
        if (search) q = q.or(`name.ilike.%${search}%,email.ilike.%${search}%`);
        const { data, error, count: total } = await q.order('created_at', { ascending: false }).range(from, from + limit - 1);
        if (error) throw error;
        const items = data.map(({ poems, comments, likes, ...u }) => ({
            ...u,
            poems_count: poems?.[0]?.count ?? 0,
            comments_count: comments?.[0]?.count ?? 0,
            likes_count: likes?.[0]?.count ?? 0,
        }));
        res.json({ items, total: total || 0, page, pages: Math.max(1, Math.ceil((total || 0) / limit)) });
    } catch (e) { fail(res, e); }
});

// Removes the account and its likes/comments/subscriptions. Poems they wrote are kept (author cleared).
router.delete('/users/:id', async (req, res) => {
    try {
        const id = toId(req.params.id);
        if (!id) return fail(res, new Error('Invalid id'), 400);
        for (const table of ['likes', 'comments', 'subscriptions']) {
            const { error } = await supabase.from(table).delete().eq('user_id', id);
            if (error) throw error;
        }
        for (const table of ['poems', 'views']) {
            const { error } = await supabase.from(table).update({ user_id: null }).eq('user_id', id);
            if (error) throw error;
        }
        const { error } = await supabase.from('users').delete().eq('id', id);
        if (error) throw error;
        res.json({ success: true });
    } catch (e) { fail(res, e); }
});

module.exports = router;
