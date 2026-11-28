// One small wrapper around the OpenAI chat completions endpoint.
// The key is read from the environment and never logged.

const ENDPOINT = 'https://api.openai.com/v1/chat/completions';

export function hasKey(env = process.env) {
  return Boolean(env.OPENAI_API_KEY && env.OPENAI_API_KEY.trim());
}

/**
 * Slide wording and cue routing use the API only when explicitly switched on.
 * By default VoiceOS writes the wording and the key is kept for photos and
 * quick statistics, which is where the team wants the usage to go.
 */
export function textAiEnabled(env = process.env) {
  return hasKey(env) && String(env.ONCUE_AI_TEXT ?? '').trim().toLowerCase() === 'on';
}

export function modelName(env = process.env) {
  return (env.OPENAI_MODEL && env.OPENAI_MODEL.trim()) || 'gpt-4o-mini';
}

/**
 * @returns {Promise<object>} the first choice's message
 * @throws on missing key, timeout, HTTP error or malformed response
 */
export async function chat(body, { fetchImpl = globalThis.fetch, env = process.env, timeoutMs = 8000 } = {}) {
  if (!hasKey(env)) throw new Error('no OpenAI key configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const send = (payload) =>
      fetchImpl(env.OPENAI_BASE_URL?.trim() || ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${env.OPENAI_API_KEY.trim()}`,
        },
        body: JSON.stringify({ model: modelName(env), ...payload }),
        signal: controller.signal,
      });
    let response = await send(body);
    if (response.status === 400 && ('temperature' in body || 'max_tokens' in body)) {
      // Some newer models reject temperature and max_tokens; ask again without them.
      const { temperature, max_tokens, ...plain } = body;
      response = await send(plain);
    }
    if (!response.ok) {
      let detail = '';
      try {
        detail = (await response.json())?.error?.message ?? '';
      } catch {
        // ignore
      }
      throw new Error(`OpenAI returned ${response.status}${detail ? `: ${detail}` : ''}`);
    }
    const data = await response.json();
    const message = data?.choices?.[0]?.message;
    if (!message) throw new Error('OpenAI returned no message');
    return message;
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error(`OpenAI timed out after ${timeoutMs} ms`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
