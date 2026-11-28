import { test } from 'node:test';
import assert from 'node:assert/strict';
import { writeSlide, offlineSlide, fitText, LIMITS } from '../server/content.js';

const env = { OPENAI_API_KEY: 'test-key', OPENAI_MODEL: 'test-model' };
const reply = (content, status = 200) => async () =>
  new Response(JSON.stringify(status === 200 ? { choices: [{ message: { content } }] } : { error: { message: 'nope' } }), {
    status,
    headers: { 'content-type': 'application/json' },
  });

test('valid JSON from the model becomes the slide', async () => {
  let sent;
  const slide = await writeSlide(
    { question: 'what is marketing?', audience: 'fourth graders', focus: 'example', history: ['Earlier'] },
    {
      env,
      fetchImpl: async (url, init) => {
        sent = { url, init, body: JSON.parse(init.body) };
        return reply(JSON.stringify({ headline: 'What is marketing?', body: 'It is helping people find things. It works.', example: 'A lemonade sign.' }))();
      },
    },
  );
  assert.deepEqual(slide, {
    headline: 'What is marketing?',
    body: 'It is helping people find things. It works.',
    example: 'A lemonade sign.',
    writer: 'openai',
  });
  assert.equal(sent.body.model, 'test-model');
  assert.equal(sent.init.headers.authorization, 'Bearer test-key');
  const user = sent.body.messages[1].content;
  assert.match(user, /fourth graders/);
  assert.match(user, /Focus: example/);
  assert.match(user, /Already shown: Earlier/);
});

test('no key: offline template and no network call', async () => {
  let called = false;
  const slide = await writeSlide(
    { question: 'oh, so what is the actual point of an MCP?', audience: 'engineers' },
    { env: {}, fetchImpl: async () => { called = true; } },
  );
  assert.equal(called, false);
  assert.equal(slide.writer, 'offline');
  assert.equal(slide.headline, 'What is the actual point of an MCP?');
  assert.match(slide.body, /engineers/);
});

for (const [name, fetchImpl] of [
  ['non-JSON content', reply('Sure! Here is your slide')],
  ['HTTP 500', reply('', 500)],
  ['empty fields', reply(JSON.stringify({ headline: '', body: '' }))],
  ['network error', async () => { throw new TypeError('fetch failed'); }],
  ['timeout', (url, init) => new Promise((_, reject) => init.signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' }))))],
]) {
  test(`${name}: falls back to the offline slide, never empty`, async () => {
    const slide = await writeSlide({ question: 'why is the sky blue?' }, { env, fetchImpl, timeoutMs: 30 });
    assert.equal(slide.writer, 'offline');
    assert.ok(slide.headline.length > 0 && slide.body.length > 0);
    assert.ok(slide.reason);
  });
}

test('over-long model output is trimmed to the limits and markdown is stripped', async () => {
  const slide = await writeSlide(
    { question: 'q' },
    {
      env,
      fetchImpl: reply(
        JSON.stringify({
          headline: `**${'Very long headline words '.repeat(8)}**`,
          body: 'First sentence is fine. '.repeat(30),
          example: 'x'.repeat(400),
        }),
      ),
    },
  );
  assert.equal(slide.writer, 'openai');
  assert.ok(slide.headline.length <= LIMITS.headline, slide.headline);
  assert.ok(slide.body.length <= LIMITS.body);
  assert.ok(slide.example.length <= LIMITS.example);
  assert.ok(!slide.headline.includes('*'));
  assert.match(slide.body, /\.$/);
});

test('fitText and offlineSlide edge cases', () => {
  assert.equal(fitText('short', 10), 'short');
  assert.ok(fitText('one two three four five six', 12).length <= 12);
  assert.equal(offlineSlide({ question: '' }).headline, 'Our next idea');
  assert.ok(offlineSlide({ question: 'w'.repeat(300) }).headline.length <= LIMITS.headline);
});

test('topics keep their symbols; only markdown decoration from the model is removed', async () => {
  assert.equal(offlineSlide({ question: 'What is C#?' }).headline, 'What is C#?');
  assert.equal(offlineSlide({ question: 'why use snake_case names' }).headline, 'Why use snake_case names');
  let sent;
  const slide = await writeSlide(
    { question: 'What is C#?' },
    {
      env,
      fetchImpl: async (url, init) => {
        sent = JSON.parse(init.body).messages[1].content;
        return reply(JSON.stringify({ headline: '## **What is C#?**', body: 'C# is a *typed* language. In it 5 * 3 = 15 and my_var is a name.', example: 'Use `Console.WriteLine` to print.' }))();
      },
    },
  );
  assert.match(sent, /What is C#\?/);
  assert.equal(slide.headline, 'What is C#?');
  assert.equal(slide.body, 'C# is a typed language. In it 5 * 3 = 15 and my_var is a name.');
  assert.equal(slide.example, 'Use Console.WriteLine to print.');
});

test('a model that rejects temperature and max_tokens is retried without them', async () => {
  const bodies = [];
  const slide = await writeSlide(
    { question: 'q' },
    {
      env,
      fetchImpl: async (url, init) => {
        const body = JSON.parse(init.body);
        bodies.push(body);
        if ('temperature' in body || 'max_tokens' in body) return reply('', 400)();
        return reply(JSON.stringify({ headline: 'H', body: 'A body sentence.', example: 'E' }))();
      },
    },
  );
  assert.equal(slide.writer, 'openai');
  assert.equal(bodies.length, 2);
  assert.ok(!('temperature' in bodies[1]) && !('max_tokens' in bodies[1]));
  assert.ok(bodies[1].response_format);
});
