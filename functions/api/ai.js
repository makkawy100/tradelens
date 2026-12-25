/**
 * Cloudflare Pages Function: POST /api/ai
 * Proxies active free-tier OpenRouter models using server-side env.OPENROUTER_API_KEY.
 */

const ALLOWED_MODELS = [
  'openrouter/free',
  'google/gemma-4-26b-a4b-it:free',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'nvidia/nemotron-3.5-super-vl:free',
];
const ALLOWED_SET = new Set(ALLOWED_MODELS);

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const apiKey = env.OPENROUTER_API_KEY;
  if (!apiKey) {
    return json({ code: 'NOT_CONFIGURED', error: 'AI service is not configured.' }, 503);
  }
  const len = Number(request.headers.get('content-length') || 0);
  if (len > 32768) return json({ error: 'Payload too large.' }, 413);

  let payload;
  try { payload = await request.json(); } catch { return json({ error: 'Invalid JSON request body.' }, 400); }

  const messages = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!messages || !messages.length || messages.length > 10) return json({ error: 'Invalid messages array.' }, 400);

  const clean = messages
    .filter((m) => m && ['user', 'system', 'assistant'].includes(m.role) && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));
  if (!clean.length) return json({ error: 'No valid messages supplied.' }, 400);

  const requested = Array.isArray(payload?.models) ? payload.models : [];
  const candidates = [];
  for (const id of [...requested, ...ALLOWED_MODELS]) {
    if (typeof id === 'string' && ALLOWED_SET.has(id) && !candidates.includes(id)) candidates.push(id);
  }
  // Try openrouter/free twice (different backend model selected per call)
  if (!candidates.includes('openrouter/free')) candidates.unshift('openrouter/free');
  candidates.push('openrouter/free');

  const origin = new URL(request.url).origin;
  let sawRateLimit = false;
  const errors = [];

  for (const model of candidates) {
    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': origin,
          'X-Title': 'TradeLens',
        },
        body: JSON.stringify({ model, messages: clean, max_tokens: 2000 }),
      });
      if (upstream.status === 429) sawRateLimit = true;
      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        errors.push(`${model}: ${data?.error?.message || `HTTP ${upstream.status}`}`);
        continue;
      }
      const msg = data?.choices?.[0]?.message;
      const content = (typeof msg?.content === 'string' ? msg.content : '').trim();
      if (content) return json({ content, model: data?.model || model });
      errors.push(`${model}: empty content`);
    } catch (err) {
      errors.push(`${model}: ${err?.message || 'network error'}`);
    }
  }

  console.error(JSON.stringify({ event: 'ai_error', sawRateLimit, errors }));
  if (sawRateLimit && errors.length) {
    return json({ error: 'AI free-tier rate limit reached. Please wait a minute and try again.' }, 429);
  }
  return json({ error: 'AI service temporarily unavailable. Please try again.' }, 502);
}
