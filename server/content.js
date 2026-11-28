// Writes the wording of a lesson slide. OpenAI writes it when a key is set;
// otherwise (or on any failure) a plain offline template is used so the
// audience never sees an empty or broken frame. No numbers or statistics are
// requested from the model: data slides are computed in data.js.

import { chat, hasKey } from './openai.js';

export const LIMITS = { headline: 70, body: 260, example: 160 };

const SYSTEM = `You write one slide for a live talk. The presenter has just said something out loud and the slide must appear on a projector for the audience.

Return a JSON object with exactly these string fields:
- "headline": at most 60 characters. The idea as a short title or question. No trailing period.
- "body": 2 or 3 short complete sentences, at most 240 characters in total. Explain the idea directly and correctly for the stated audience.
- "example": one concrete, everyday example or analogy, one sentence, at most 150 characters.

Rules:
- Match vocabulary, sentence length and examples to the audience. Children get simple words and familiar things; specialists get precise terms and no hand-holding. If no audience is given, write for curious adults who are new to the topic.
- If a focus is given (for example "example", "simpler", "more detail", "steps"), follow it.
- Be accurate. Do not invent statistics, dates, quotes or sources. Do not use numbers you are not certain of.
- Plain text only: no markdown, no emoji, no bullet characters, no quotation marks around the whole field.
- Do not repeat earlier slides listed under "Already shown"; build on them.`;

/** Collapse whitespace only; the presenter's words are kept as spoken. */
function clean(value) {
  return String(value ?? '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Remove markdown decoration a model may add, without touching "C#" or snake_case. */
function stripMarkdown(value) {
  return clean(value)
    .replace(/^#{1,6}\s+/, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|\s)([*_`])(\S(?:.*?\S)?)\2(?=\s|[.,;:!?]|$)/g, '$1$3');
}

/** Trim to a limit at a sentence end if possible, otherwise at a word. */
export function fitText(value, limit) {
  const text = stripMarkdown(value);
  if (text.length <= limit) return text;
  const head = text.slice(0, limit + 1);
  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('! '), head.lastIndexOf('? '));
  if (sentenceEnd >= limit * 0.5) return head.slice(0, sentenceEnd + 1).trim();
  const wordEnd = head.lastIndexOf(' ');
  const cut = (wordEnd > limit * 0.5 ? head.slice(0, wordEnd) : text.slice(0, limit - 1)).replace(/[\s,;:–-]+$/, '');
  return `${cut}…`;
}

function tidyQuestion(question) {
  let text = clean(question).replace(/^(oh|so|ok|okay|well|um|uh|and|now)[,\s]+/gi, '');
  text = text.replace(/^(oh|so|ok|okay|well|um|uh|and|now)[,\s]+/gi, '');
  if (!text) return 'Our next idea';
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export function offlineSlide({ question, audience }) {
  const headline = fitText(tidyQuestion(question), LIMITS.headline);
  const who = audience ? ` for ${clean(audience)}` : '';
  return {
    headline,
    body: fitText(
      `This is the question we are exploring${who}. Listen for the main idea first, then one example that makes it concrete.`,
      LIMITS.body,
    ),
    example: '',
    writer: 'offline',
  };
}

function userPrompt({ question, audience, focus, history }) {
  const lines = [`The presenter said: ${clean(question)}`];
  lines.push(`Audience: ${audience ? clean(audience) : 'not stated'}`);
  if (focus) lines.push(`Focus: ${clean(focus)}`);
  if (history?.length) lines.push(`Already shown: ${history.map(clean).join(' | ')}`);
  return lines.join('\n');
}

/**
 * @param {{question: string, audience?: string, focus?: string, history?: string[]}} input
 * @returns {Promise<{headline: string, body: string, example: string, writer: 'openai'|'offline', reason?: string}>}
 */
export async function writeSlide(input, { fetchImpl, env = process.env, timeoutMs = 8000 } = {}) {
  if (!hasKey(env)) return { ...offlineSlide(input), reason: 'no OpenAI key configured' };
  try {
    const message = await chat(
      {
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: userPrompt(input) },
        ],
        response_format: { type: 'json_object' },
        temperature: 0.5,
        max_tokens: 350,
      },
      { fetchImpl, env, timeoutMs },
    );
    const parsed = JSON.parse(message.content);
    const headline = fitText(parsed.headline, LIMITS.headline).replace(/\.$/, '');
    const body = fitText(parsed.body, LIMITS.body);
    const example = fitText(parsed.example, LIMITS.example);
    if (!headline || !body) throw new Error('the model left the headline or body empty');
    return { headline, body, example, writer: 'openai' };
  } catch (error) {
    const reason = String(error?.message ?? error);
    // Say why on the server console so a bad key or model name is not hidden by the fallback.
    console.error(`[oncue] slide writer fell back to the offline template: ${reason}`);
    return { ...offlineSlide(input), reason };
  }
}
