import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createSession } from '../server/session.js';
import { loadDataset } from '../server/data.js';
import { startServer, createDefaultSession } from '../server/index.js';

const dataset = loadDataset(fileURLToPath(new URL('../fixtures/attendance.csv', import.meta.url)));

const BODY = 'Marketing means learning what people want and helping them discover something they might like. It is how a good idea finds the people who need it.';
const photo = (n) => ({ url: `/media/p${n}`, alt: `photo ${n}`, credit: 'Photo: example.org', sourceUrl: `https://example.org/${n}` });

/** A session with a lesson slide (s-1) on screen, carrying `photos` pictures. */
async function lesson(photos = 0) {
  let n = 0;
  const asked = [];
  const session = createSession({
    dataset,
    writeSlide: async ({ question }) => {
      asked.push(question);
      return { headline: question === 'marketing' ? 'What is marketing?' : question, body: BODY, example: 'A sign by the soccer field.', writer: 'openai' };
    },
  });
  const act = (tool, args = {}) => session.dispatch({ actionId: `t-${++n}`, tool, args, via: 'test' });
  await act('show_slide', { topic: 'marketing' });
  for (let i = 1; i <= photos; i += 1) await session.attachImage('s-1', photo(i));
  return { session, act, asked };
}

const frozen = (session) => {
  const snap = session.snapshot();
  return JSON.stringify([snap.slide, snap.backdrop, snap.revision]);
};

test('show_slide given "change the background to white" changes the background and makes no slide', async () => {
  const { session, act, asked } = await lesson();
  const before = session.snapshot();
  const outcome = await act('show_slide', {
    topic: 'Change the background to white',
    headline: 'Change the background to white',
    body: 'To change the background to white, open the design menu and pick a white fill.',
  });
  assert.equal(outcome.status, 'applied');
  assert.match(outcome.message, /^Adjusted: /);
  const after = session.snapshot();
  assert.equal(after.slide.slideId, before.slide.slideId);
  assert.equal(after.slide.blocks[0].text, 'What is marketing?');
  assert.deepEqual(after.backdrop, { color: '#ffffff', ink: 'dark' });
  assert.equal(after.revision, before.revision + 1);
  assert.deepEqual(asked, ['marketing']); // the slide writer was never asked about backgrounds

  assert.equal((await act('undo')).status, 'applied');
  assert.equal(session.snapshot().backdrop, null);
  assert.equal(session.snapshot().slide.slideId, 's-1');
});

test('the command is caught whether it arrives as the topic or only as the headline', async () => {
  const { session, act } = await lesson();
  await act('show_slide', { headline: 'Make the background blue.', body: 'Blue backgrounds are calm.' });
  assert.equal(session.snapshot().slide.slideId, 's-1');
  assert.deepEqual(session.snapshot().backdrop, { color: '#1d4ed8', ink: 'light' });
  await act('show_slide', { topic: 'can you make the background a picture of mountains' });
  assert.equal(session.snapshot().slide.slideId, 's-1');
});

test('"make an arrow" asks what to point at and changes nothing', async () => {
  const { session, act, asked } = await lesson();
  const before = frozen(session);
  const outcome = await act('show_slide', { topic: 'make an arrow' });
  assert.equal(outcome.status, 'needs_clarification');
  assert.match(outcome.message, /change to the slide, not a new topic/);
  assert.match(outcome.message, /arrow/);
  assert.equal(frozen(session), before);
  assert.deepEqual(asked, ['marketing']);

  const font = await act('show_slide', { topic: 'change the font', headline: 'Change the font', body: 'Fonts set the tone.' });
  assert.equal(font.status, 'needs_clarification');
  assert.match(font.message, /not a new topic/);
  assert.equal(frozen(session), before);
});

test('"move the image to the center and make it bigger" changes the picture on the same slide', async () => {
  const { session, act } = await lesson(1);
  const before = session.snapshot();
  const outcome = await act('show_slide', { topic: 'move the image to the center and make it bigger' });
  assert.equal(outcome.status, 'applied');
  const after = session.snapshot();
  assert.equal(after.slide.slideId, 's-1');
  assert.equal(after.slide.look.image.position, 'center');
  assert.ok(after.slide.look.image.size);
  assert.equal(after.revision, before.revision + 1);
  await act('undo');
  assert.equal('look' in session.snapshot().slide, false);
});

test('when adjust_slide cannot do it, its own clarification comes back and there is still no new slide', async () => {
  const { session, act } = await lesson(0);
  const before = frozen(session);
  const outcome = await act('show_slide', { topic: 'make it bigger' });
  assert.equal(outcome.status, 'needs_clarification');
  assert.match(outcome.message, /no picture/i);
  assert.equal(frozen(session), before);
});

test('a genuine headline that starts with a verb is kept when the topic is a real question', async () => {
  const { session, act } = await lesson();
  const outcome = await act('show_slide', { topic: 'how do brands grow', headline: 'Make it bigger', body: 'Growing brands reach more people each year.' });
  assert.equal(outcome.status, 'applied');
  assert.equal(session.snapshot().slide.slideId, 's-2');
  assert.equal(session.snapshot().backdrop, null);
});

test('real topics that mention arrows or colours are still new slides', async () => {
  const { session, act } = await lesson();
  assert.equal((await act('show_slide', { topic: 'how arrows are made' })).status, 'applied');
  assert.equal(session.snapshot().slide.slideId, 's-2');
  assert.equal(session.snapshot().slide.blocks[0].text, 'how arrows are made');
  assert.equal((await act('show_slide', { topic: 'why do leaves change colour' })).status, 'applied');
  assert.equal(session.snapshot().slide.slideId, 's-3');
  assert.equal(session.snapshot().backdrop, null);
});

test('over MCP and from the page microphone, the white-background command changes the backdrop and creates no slide', async () => {
  const session = createDefaultSession({
    findPhoto: null,
    findStat: null,
    writeSlide: async ({ question }) => ({ headline: question, body: BODY, example: '', writer: 'offline' }),
  });
  // a router that (wrongly) sends everything to show_slide, as VoiceOS's agent sometimes does
  const live = await startServer({ port: 0, session, hear: async (text) => ({ tool: 'show_slide', args: { topic: text }, router: 'test' }) });
  const base = `http://127.0.0.1:${live.port}`;
  const json = (path, body) => fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json());
  const call = (name, args) => json('/mcp', { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } });
  const snapshot = async () => (await fetch(`${base}/api/snapshot`)).json();
  try {
    await call('show_slide', { topic: 'What is marketing?', headline: 'What is marketing?', body: BODY });
    const before = await snapshot();
    assert.equal(before.slide.slideId, 's-1');

    const res = await call('show_slide', { topic: 'Change the background to white', headline: 'Change the background to white', body: 'To change the background to white, pick a white fill.' });
    assert.equal(res.result.isError, false);
    assert.match(res.result.content[0].text, /^Adjusted: /);
    const after = await snapshot();
    assert.equal(after.slide.slideId, 's-1');
    assert.equal(after.slide.blocks[0].text, 'What is marketing?');
    assert.deepEqual(after.backdrop, { color: '#ffffff', ink: 'dark' });
    assert.equal(after.revision, before.revision + 1);

    const arrow = await call('show_slide', { topic: 'Make an arrow', headline: 'Making arrows', body: 'Arrows are made from wood.' });
    assert.match(arrow.result.content[0].text, /change to the slide, not a new topic/);
    assert.equal((await snapshot()).revision, after.revision);

    // the page microphone reaches show_slide through the same session
    const heard = await json('/api/hear', { text: 'set the background to dark green', deliberate: true });
    assert.equal(heard.outcome.status, 'applied');
    const last = await snapshot();
    assert.equal(last.slide.slideId, 's-1');
    assert.ok(last.backdrop.color && last.backdrop.color !== '#ffffff');
  } finally {
    await live.close();
  }
});
