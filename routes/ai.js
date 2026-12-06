const express = require('express');
const router = express.Router();

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY;
const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5-5';
// Generous ceiling so an explanation is never cut off mid-sentence.
const MAX_TOKENS = 16000;

const SYSTEM = 'answer only in tajik language. i will send you tajik poems and dont even try to conitnue them or to guess the author, the only thing you have to do is to tell how you understand each line of the poem and the idea of this specific provided piece in general';
const SYSTEM_EXCERPT = `${SYSTEM}. The user may also highlight one fragment of the poem. In that case explain ONLY the highlighted fragment, in depth. Use the rest of the poem purely as context, so the meaning of the fragment fits the poem it comes from, but do not explain the other parts of the poem.`;

// The reply is streamed as plain text. The last character tells the browser how it ended:
//   END_OK        finished normally
//   END_TRUNCATED the model reached its length limit
// A stream that ends without either marker was interrupted.
const END_OK = '\u0003';
const END_TRUNCATED = '\u0002';

router.post('/send', async (req, res) => {
    const text = (v) => (typeof v === 'string' ? v.trim() : '');
    const query = text(req.body.query);
    const excerpt = text(req.body.excerpt);

    if (!query) return res.status(400).json({ error: 'Query is required.' });
    if (query.length > 20000 || excerpt.length > 3000) return res.status(413).json({ error: 'Text is too long.' });

    const content = excerpt
        ? `Ин шеъри пурра аст (танҳо барои фаҳмидани контекст):\n\n${query}\n\nЛутфан танҳо ин порчаро шарҳ диҳед:\n\n«${excerpt}»`
        : `Лутфан ин шеърро шарҳ диҳед:\n\n${query}`;

    const controller = new AbortController();
    res.on('close', () => controller.abort());

    try {
        const upstream = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            signal: controller.signal,
            headers: {
                'x-api-key': ANTHROPIC_API_KEY,
                'anthropic-version': '2023-06-01',
                'Content-Type': 'application/json',
            },
            body: JSON.stringify({
                model: MODEL,
                max_tokens: MAX_TOKENS,
                stream: true,
                system: excerpt ? SYSTEM_EXCERPT : SYSTEM,
                messages: [{ role: 'user', content }],
            }),
        });

        if (!upstream.ok) {
            const errData = await upstream.json().catch(() => ({}));
            console.error('Anthropic API error:', errData);
            return res.status(502).json({ error: 'Failed to interpret poem using Claude.' });
        }

        res.status(200);
        res.set({ 'Content-Type': 'text/plain; charset=utf-8', 'X-Accel-Buffering': 'no' });
        res.flushHeaders();

        const decoder = new TextDecoder();
        let buffer = '';
        let stopReason = null;
        let failed = false;

        const handle = (line) => {
            if (!line.startsWith('data:')) return;
            let event;
            try { event = JSON.parse(line.slice(5)); } catch (e) { return; }
            if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') res.write(event.delta.text);
            else if (event.type === 'message_delta' && event.delta?.stop_reason) stopReason = event.delta.stop_reason;
            else if (event.type === 'error') { failed = true; console.error('Anthropic stream error:', event.error); }
        };

        for await (const chunk of upstream.body) {
            buffer += decoder.decode(chunk, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop();
            lines.forEach(handle);
        }
        if (buffer) handle(buffer);

        if (!failed) res.write(stopReason === 'max_tokens' ? END_TRUNCATED : END_OK);
        res.end();
    } catch (error) {
        if (controller.signal.aborted) return; // the visitor left
        console.error('AI Interpretation Error:', error);
        if (!res.headersSent) res.status(500).json({ error: 'Failed to interpret poem using Claude.' });
        else res.end();
    }
});

module.exports = router;
