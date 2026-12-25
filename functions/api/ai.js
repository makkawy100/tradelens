/**
 * Cloudflare Pages Function: POST /api/ai
 * Keeps OPENROUTER_API_KEY secret on the server while proxying free-tier OpenRouter models.
 */

const ALLOWED_MODELS = new Set([
  'openrouter/free',
  'nvidia/nemotron-3-super-120b-a12b:free',
  'google/gemma-4-31b-it:free',
  'openai/gpt-oss-120b:free',
  'meta-llama/llama-3.3-70b-instruct:free',
  'qwen/qwen3-next-80b-a3b-instruct:free',
]);

const DEFAULT_MODELS = [...ALLOWED_MODELS];

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const apiKey = env.OPENROUTER_API_KEY;

  if (!apiKey) {
    return json({ code: 'NOT_CONFIGURED', error: 'OPENROUTER_API_KEY is not configured on the server.' }, 503);
  }

  let payload;
  try {
    payload = await request.json();
  } catch {
    return json({ error: 'Invalid JSON request body.' }, 400);
  }

  const messages = Array.isArray(payload?.messages) ? payload.messages : null;
  if (!messages || !messages.length || messages.length > 10) {
    return json({ error: 'Invalid messages array.' }, 400);
  }

  const sanitizedMessages = messages
    .filter((m) => m && (m.role === 'user' || m.role === 'system' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 6000) }));

  if (!sanitizedMessages.length) {
    return json({ error: 'No valid messages supplied.' }, 400);
  }

  const requestedModels = Array.isArray(payload?.models) ? payload.models : [];
  const models = [
    ...requestedModels.filter((id) => typeof id === 'string' && ALLOWED_MODELS.has(id)),
  ];
  if (!models.length) models.push(...DEFAULT_MODELS);

  const origin = new URL(request.url).origin;
  const errors = [];

  for (const model of models) {
    try {
      const upstream = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': origin,
          'X-Title': 'TradeLens Portfolio Tracker',
        },
        body: JSON.stringify({
          model,
          messages: sanitizedMessages,
          max_tokens: 900,
        }),
      });

      const data = await upstream.json().catch(() => null);
      if (!upstream.ok) {
        errors.push(`${model}: ${data?.error?.message || `HTTP ${upstream.status}`}`);
        continue;
      }

      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!content) {
        errors.push(`${model}: empty response`);
        continue;
      }

      return json({ content, model });
    } catch (err) {
      errors.push(`${model}: ${err?.message || 'network error'}`);
    }
  }

  return json({ error: errors.join(' | ') || 'All AI models failed.' }, 502);
}
