import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createSession } from '../server/session.js';
import { loadDataset } from '../server/data.js';
import { validateArgs } from '../shared/contract.js';

const dataset = loadDataset(fileURLToPath(new URL('../fixtures/attendance.csv', import.meta.url)));

const BODY = 'Marketing means learning what people want and helping them discover something they might like. It is how a good idea finds the people who need it.';
const LESSON = { headline: 'What is marketing?', body: BODY, example: 'A sign by the soccer field that says Cold lemonade here.', writer: 'openai' };
const photo = (n) => ({ url: `/media/p${n}`, alt: `photo ${n}`, credit: 'Photo: example.org', sourceUrl: `https://example.org/${n}` });

function make(options = {}) {
  let n = 0;
  const session = createSession({ dataset, writeSlide: async () => LESSON, ...options });
  const act = (tool, args = {}) => session.dispatch({ actionId: `t-${++n}`, tool, args, via: 'test' });
  return { session, act };
}

/** A lesson slide with `photos` pictures on it. */
async function lesson(photos = 0, options = {}) {
  const made = make(options);
  await made.act('show_slide', { topic: 'marketing' });
  for (let i = 1; i <= photos; i += 1) await made.session.attachImage('s-1', photo(i));
  return made;
}

const look = (session) => session.snapshot().slide.look;
const frozen = (session) => {
  const snap = session.snapshot();
  return JSON.stringify([snap.slide, snap.backdrop, snap.revision]);
};

test('a new slide has no look and no backdrop', async () => {
  const { session } = await lesson();
  assert.equal('look' in session.snapshot().slide, false);
  assert.equal(session.snapshot().backdrop, null);
});

test('each argument alone', async () => {
  const { session, act } = await lesson(1);
  assert.equal((await act('adjust_slide', { background: 'blue' })).status, 'applied');
  assert.deepEqual(session.snapshot().backdrop, { color: '#1d4ed8', ink: 'light' });
  assert.equal((await act('adjust_slide', { text_align: 'center' })).status, 'applied');
  assert.deepEqual(look(session), { align: { all: 'center' } });
  assert.equal((await act('adjust_slide', { text_position: 'middle' })).status, 'applied');
  assert.equal(look(session).vertical, 'middle');
  assert.equal((await act('adjust_slide', { image_position: 'left' })).status, 'applied');
  assert.deepEqual(look(session).image, { position: 'left' });
  assert.equal((await act('adjust_slide', { image_size: 'large' })).status, 'applied');
  assert.deepEqual(look(session).image, { position: 'left', size: 'large' });
  assert.equal((await act('adjust_slide', { focus: 'people who need it' })).status, 'applied');
  const { start, end } = look(session).focus;
  assert.equal(look(session).focus.blockId, 'body');
  assert.equal(BODY.slice(start, end), 'people who need it');
  // back to the defaults removes each key again
  await act('adjust_slide', { text_align: 'left' });
  await act('adjust_slide', { text_position: 'top' });
  await act('adjust_slide', { image_size: 'medium' });
  await act('adjust_slide', { focus: 'none' });
  assert.deepEqual(look(session), { image: { position: 'left' } });
  await act('adjust_slide', { background: 'default' });
  assert.equal(session.snapshot().backdrop, null);
});

test('text alignment per part, and by a phrase on the slide', async () => {
  const { session, act } = await lesson();
  await act('adjust_slide', { text_align: 'center', text_part: 'title' });
  assert.deepEqual(look(session).align, { headline: 'center' });
  await act('adjust_slide', { text_align: 'right', text_part: 'Cold lemonade' });
  assert.deepEqual(look(session).align, { headline: 'center', example: 'right' });
  await act('adjust_slide', { text_align: 'center', text_part: 'helping them discover' });
  assert.equal(look(session).align.body, 'center');
  await act('add_point', { text: 'People need to know you exist' });
  await act('adjust_slide', { text_align: 'right', text_part: 'know you exist' });
  assert.equal(look(session).align.points, 'right');
  // aligning everything replaces the per-part choices
  await act('adjust_slide', { text_align: 'center' });
  assert.deepEqual(look(session).align, { all: 'center' });
  await act('adjust_slide', { text_align: 'left', text_part: 'headline' });
  assert.deepEqual(look(session).align, { all: 'center', headline: 'left' });
  await act('adjust_slide', { text_align: 'center', text_part: 'headline' });
  assert.deepEqual(look(session).align, { all: 'center' });

  const before = frozen(session);
  const missing = await act('adjust_slide', { text_align: 'center', text_part: 'the referee' });
  assert.equal(missing.status, 'needs_clarification');
  assert.match(missing.message, /“the referee” is not on this slide/);
  assert.equal(frozen(session), before);
});

test('several changes in one call are one revision and one undo', async () => {
  const { session, act } = await lesson(1);
  const start = session.snapshot().revision;
  const done = await act('adjust_slide', { image_position: 'center', image_size: 'bigger', background: 'navy', text_align: 'center', focus: 'discover' });
  assert.equal(done.status, 'applied');
  assert.equal(done.revision, start + 1);
  assert.deepEqual(look(session).image, { position: 'center', size: 'large' });
  assert.equal(session.snapshot().backdrop.ink, 'light');
  assert.match(done.message, /^Adjusted: /);
  await act('undo');
  assert.equal('look' in session.snapshot().slide, false);
  assert.equal(session.snapshot().backdrop, null);
});

test('bigger and smaller move one step and stop at the ends', async () => {
  const { session, act } = await lesson(1);
  await act('adjust_slide', { image_size: 'bigger' });
  assert.equal(look(session).image.size, 'large');
  const revision = session.snapshot().revision;
  const top = await act('adjust_slide', { image_size: 'bigger' });
  assert.equal(top.status, 'applied');
  assert.match(top.message, /already as large as it goes/);
  assert.equal(top.revision, revision);
  await act('adjust_slide', { image_size: 'smaller' });
  assert.equal('look' in session.snapshot().slide, false); // medium again
  await act('adjust_slide', { image_size: 'smaller' });
  assert.equal(look(session).image.size, 'small');
  const bottom = await act('adjust_slide', { image_size: 'smaller', image_position: 'left' });
  assert.match(bottom.message, /already as small as it goes/);
  assert.deepEqual(look(session).image, { size: 'small', position: 'left' }); // the move still happened
});

test('one photo of several can be resized on its own', async () => {
  const { session, act } = await lesson(3);
  await act('adjust_slide', { image_size: 'bigger', image_which: 2 });
  assert.deepEqual(look(session).image, { each: { 2: 'large' } });
  await act('adjust_slide', { image_size: 'small' });
  assert.deepEqual(look(session).image, { each: { 2: 'large' }, size: 'small' });
  await act('adjust_slide', { image_size: 'medium', image_which: 2 });
  assert.deepEqual(look(session).image, { size: 'small' });
  const { session: two, act: actTwo } = await lesson(2);
  const before = frozen(two);
  const out = await actTwo('adjust_slide', { image_size: 'large', image_which: 3 });
  assert.equal(out.status, 'needs_clarification');
  assert.match(out.message, /2 pictures/);
  assert.equal(frozen(two), before);
});

test('focus: exact range, ambiguous, missing and clear', async () => {
  const { session, act } = await lesson(1);
  await act('adjust_slide', { focus: '"people who need it."' });
  assert.deepEqual(look(session).focus, { blockId: 'body', start: BODY.indexOf('people who need it'), end: BODY.indexOf('people who need it') + 18 });
  let before = frozen(session);
  const twice = await act('adjust_slide', { focus: 'people' });
  assert.equal(twice.status, 'needs_clarification');
  assert.match(twice.message, /“people” appears 2 times/);
  const missing = await act('adjust_slide', { focus: 'volcano' });
  assert.equal(missing.status, 'needs_clarification');
  assert.match(missing.message, /“volcano” is not on this slide\. Say the exact words shown\./);
  assert.equal(frozen(session), before);
  // the headline is searched last
  await act('adjust_slide', { focus: 'What is marketing' });
  assert.equal(look(session).focus.blockId, 'headline');
  for (const word of ['none', 'clear', 'off']) {
    await act('adjust_slide', { focus: 'discover' });
    assert.equal((await act('adjust_slide', { focus: word })).status, 'applied');
    assert.equal('look' in session.snapshot().slide, false);
  }
  before = frozen(session);
  const again = await act('adjust_slide', { focus: 'none' });
  assert.equal(again.status, 'applied');
  assert.equal(again.message, 'That is already how the slide looks.');
  assert.equal(frozen(session), before);
});

test('the background can be set before any slide, stays for the next slide, and is undone like the style', async () => {
  const { session, act } = make();
  const first = await act('adjust_slide', { background: 'dark green' });
  assert.equal(first.status, 'applied');
  assert.equal(first.revision, 1);
  assert.equal(session.snapshot().slide, null);
  const green = session.snapshot().backdrop;
  assert.equal(green.ink, 'light');
  await act('show_slide', { topic: 'marketing' });
  assert.deepEqual(session.snapshot().backdrop, green);
  await act('adjust_slide', { background: '#FFE000' });
  assert.deepEqual(session.snapshot().backdrop, { color: '#ffe000', ink: 'dark' });
  await act('show_slide', { topic: 'brands' });
  assert.equal(session.snapshot().backdrop.color, '#ffe000');
  await act('undo'); // the second slide
  await act('undo'); // the yellow
  assert.deepEqual(session.snapshot().backdrop, green);
  await act('undo'); // the first slide
  await act('undo'); // the green
  assert.equal(session.snapshot().backdrop, null);
  // layout needs a slide
  const none = await act('adjust_slide', { text_align: 'center' });
  assert.equal(none.status, 'needs_clarification');
  const unknown = await act('adjust_slide', { background: 'sparkly' });
  assert.equal(unknown.status, 'needs_clarification');
  assert.equal(unknown.message, 'I do not know that colour. Try blue, dark green, black, or a hex code.');
  assert.equal(session.snapshot().backdrop, null);
});

test('a background photo: found, not found, no finder', async () => {
  const asked = [];
  const pendingSeen = [];
  const found = await lesson(0, { findPhoto: async (query) => { asked.push(query); return query === 'nothing' ? null : { ...photo(9), ms: 12, extra: 'dropped' }; } });
  found.session.subscribe((snap) => { if (snap.pending) pendingSeen.push(snap.pending); });
  const done = await found.act('adjust_slide', { background_image: 'a picture of mountains at sunset' });
  assert.equal(done.status, 'applied');
  assert.deepEqual(asked, ['mountains at sunset']);
  assert.deepEqual(found.session.snapshot().backdrop, { image: { url: '/media/p9', alt: 'photo 9', credit: 'Photo: example.org', sourceUrl: 'https://example.org/9' }, ink: 'light' });
  assert.deepEqual(pendingSeen, [{ tool: 'adjust_slide', target: 'slide', what: 'backdrop', label: '' }]);
  assert.equal(found.session.snapshot().pending, null);
  // the same photo again changes nothing
  const revision = found.session.snapshot().revision;
  assert.equal((await found.act('adjust_slide', { background_image: 'mountains at sunset' })).revision, revision);
  // a colour replaces the photo
  await found.act('adjust_slide', { background: 'black' });
  assert.equal(found.session.snapshot().backdrop.image, undefined);
  let before = frozen(found.session);
  const missing = await found.act('adjust_slide', { background_image: 'nothing', text_align: 'center' });
  assert.equal(missing.status, 'needs_clarification');
  assert.match(missing.message, /could not find a photo of “nothing”/);
  assert.equal(frozen(found.session), before);

  const thrown = await lesson(0, { findPhoto: async () => { throw new Error('network'); } });
  before = frozen(thrown.session);
  assert.equal((await thrown.act('adjust_slide', { background_image: 'mountains' })).status, 'needs_clarification');
  assert.equal(frozen(thrown.session), before);

  const none = await lesson(0);
  before = frozen(none.session);
  const out = await none.act('adjust_slide', { background_image: 'mountains' });
  assert.equal(out.status, 'needs_clarification');
  assert.match(out.message, /Photo search is not available/);
  assert.equal(frozen(none.session), before);
});

test('reset removes every adjustment on the slide and the background', async () => {
  const { session, act } = await lesson(1);
  await act('adjust_slide', { background: 'blue', text_align: 'center', text_position: 'bottom', image_position: 'top', focus: 'discover' });
  const revision = session.snapshot().revision;
  const done = await act('adjust_slide', { reset: true });
  assert.equal(done.status, 'applied');
  assert.equal(done.revision, revision + 1);
  assert.equal('look' in session.snapshot().slide, false);
  assert.equal(session.snapshot().backdrop, null);
  const again = await act('adjust_slide', { reset: true });
  assert.equal(again.message, 'That is already how the slide looks.');
  assert.equal(again.revision, revision + 1);
  await act('undo');
  assert.equal(look(session).vertical, 'bottom');
  assert.equal(session.snapshot().backdrop.color, '#1d4ed8');
});

test('a call that changes nothing makes no new revision', async () => {
  const { session, act } = await lesson(1);
  await act('adjust_slide', { text_align: 'center', background: 'blue', image_position: 'left' });
  const before = frozen(session);
  for (const args of [{ text_align: 'center' }, { background: 'Blue' }, { image_position: 'left' }, { text_align: 'center', background: '#1d4ed8', image_size: 'medium' }, { text_position: 'top' }]) {
    const out = await act('adjust_slide', args);
    assert.equal(out.status, 'applied');
    assert.equal(out.message, 'That is already how the slide looks.');
    assert.equal(frozen(session), before);
  }
  assert.equal(session.snapshot().canUndo, true);
});

test('every refusal leaves the slide, the backdrop and the revision untouched', async () => {
  const { session, act } = await lesson(0);
  await act('adjust_slide', { background: 'teal', text_align: 'center' });
  const before = frozen(session);
  const refusals = [
    { image_position: 'left' }, // no picture yet
    { image_size: 'bigger', text_align: 'right' },
    { focus: 'volcano', background: 'red' },
    { focus: 'people', text_position: 'bottom' },
    { background: 'sparkly', text_align: 'left' },
    { text_align: 'right', text_part: 'points' }, // no points on the slide
    { text_align: 'right', text_part: 'not on the slide' },
    { background_image: 'mountains', text_align: 'left' }, // no photo finder
  ];
  for (const args of refusals) {
    const out = await act('adjust_slide', args);
    assert.equal(out.status, 'needs_clarification', JSON.stringify(args));
    assert.equal(frozen(session), before, JSON.stringify(args));
  }
});

test('charts, diagrams and big figures: background and a centred title, nothing else', async () => {
  const { session, act } = await lesson(1);
  await act('query_data', { metric: 'no-shows', groupBy: 'ticket type' });
  assert.equal((await act('adjust_slide', { background: 'navy', text_align: 'center' })).status, 'applied');
  assert.deepEqual(look(session), { align: { all: 'center' } });
  assert.equal((await act('adjust_slide', { text_align: 'left', text_part: 'headline' })).status, 'applied');
  let before = frozen(session);
  for (const args of [{ text_position: 'middle' }, { image_position: 'left' }, { image_size: 'bigger' }, { text_align: 'center', text_part: 'body' }, { focus: 'lemonade' }]) {
    assert.equal((await act('adjust_slide', args)).status, 'needs_clarification', JSON.stringify(args));
    assert.equal(frozen(session), before);
  }
  // a revised chart keeps its look
  await act('adjust_slide', { text_align: 'center' });
  await act('query_data', { filters: ['Saturday'] });
  assert.deepEqual(look(session), { align: { all: 'center' } });
  await act('show_diagram', { title: 'How it works', kind: 'flow', items: ['Ask', 'Make', 'Tell'] });
  assert.equal('look' in session.snapshot().slide, false);
  await act('adjust_slide', { text_align: 'center', text_part: 'title' });
  await act('show_diagram', { title: 'How it works', kind: 'flow', items: ['Ask', 'Make', 'Tell', 'Listen'] });
  assert.deepEqual(look(session), { align: { headline: 'center' } });
  before = frozen(session);
  assert.equal((await act('adjust_slide', { image_position: 'center' })).status, 'needs_clarification');
  assert.equal(frozen(session), before);
});

test('pinned left and right pictures can be resized but not moved', async () => {
  const requests = [];
  const { session, act } = make({ onLessonSlide: (request) => requests.push(request) });
  await act('show_slide', { topic: 'burgers', headline: 'Burgers', body: 'Two burgers.', images: [{ position: 'left', query: 'hamburger' }, { position: 'right', query: 'cheeseburger' }] });
  let before = frozen(session);
  assert.equal((await act('adjust_slide', { image_size: 'large' })).status, 'needs_clarification'); // not arrived yet
  assert.equal(frozen(session), before);
  for (const request of requests) await session.attachImage(request.slideId, photo(request.position === 'left' ? 1 : 2), request);
  before = frozen(session);
  const moved = await act('adjust_slide', { image_position: 'center' });
  assert.equal(moved.status, 'needs_clarification');
  assert.match(moved.message, /pinned left and right/);
  assert.equal(frozen(session), before);
  assert.equal((await act('adjust_slide', { image_size: 'large', image_which: 2 })).status, 'applied');
  assert.deepEqual(look(session), { image: { size: 'large' } });
  assert.deepEqual(session.snapshot().slide.images.map((image) => image.position), ['left', 'right']);
});

test('the look survives other edits, a late photo, and a detour to a chart', async () => {
  const { session, act } = await lesson(1);
  await act('adjust_slide', { text_align: 'center', image_position: 'center', image_size: 'large', focus: 'discover' });
  const wanted = structuredClone(look(session));
  await act('format_text', { phrase: 'good idea' });
  assert.deepEqual(look(session), wanted);
  await act('add_point', { text: 'People need to know you exist' });
  await act('spotlight', { move: 'start' });
  assert.deepEqual(look(session), wanted);
  assert.equal(await session.attachImage('s-1', photo(2)), true);
  assert.deepEqual(look(session), wanted);
  assert.equal(session.snapshot().slide.images.length, 2);
  await act('query_data', { metric: 'no-shows', groupBy: 'ticket type' });
  assert.equal('look' in session.snapshot().slide, false);
  // a photo that arrives during the detour still reaches the saved lesson
  await session.attachImage('s-1', photo(3));
  await act('resume');
  assert.deepEqual(look(session), wanted);
  assert.equal(session.snapshot().slide.images.length, 3);
  // undo of a later edit keeps it too
  await act('format_text', { phrase: 'discover', mark: 'bold' });
  await act('undo');
  assert.deepEqual(look(session), wanted);
  // a new slide starts clean
  await act('show_slide', { topic: 'brands' });
  assert.equal('look' in session.snapshot().slide, false);
});

test('arguments that cannot be understood fail validation', async () => {
  const { session, act } = await lesson(1);
  const before = frozen(session);
  for (const args of [{}, { text_align: 'diagonal' }, { text_position: 'sideways' }, { image_position: 'behind' }, { image_size: 'gigantic-ish' }, { image_size: 'large', image_which: 7 }, { image_which: 2 }, { text_part: 'headline' }, { reset: false }, { background: '', focus: '  ' }, { background_image: 'a picture of' }]) {
    const out = await act('adjust_slide', args);
    assert.equal(out.status, 'failed', JSON.stringify(args));
    assert.equal(frozen(session), before);
  }
});

test('validation normalises what a voice model sends', () => {
  const ok = (args) => validateArgs('adjust_slide', args).args;
  assert.deepEqual(ok({ text_align: 'Centre', text_position: 'center', text_part: 'The Title' }), { text_align: 'center', text_position: 'middle', text_part: 'headline' });
  assert.deepEqual(ok({ image_position: 'middle', image_size: 'larger', image_which: '2' }), { image_position: 'center', image_size: 'bigger', image_which: 2 });
  assert.deepEqual(ok({ background: 'None' }), { background: 'default' });
  assert.deepEqual(ok({ background: 'a picture of mountains' }), { background_image: 'mountains' });
  assert.deepEqual(ok({ background: 'blue', background_image: 'the ocean at night' }), { background_image: 'the ocean at night' });
  assert.deepEqual(ok({ focus: 'Unblur' }), { focus: 'none' });
  assert.deepEqual(ok({ focus: 'people who need it', background: null, text_align: '', reset: false }), { focus: 'people who need it' });
  assert.deepEqual(ok({ reset: true }), { reset: true });
  assert.deepEqual(ok({ text_align: 'right', text_part: 'people who need it' }), { text_align: 'right', text_part: 'people who need it' });
});

test('an arrow points at a phrase, the title or the picture, and can be removed', async () => {
  const { session, act } = await lesson(1);
  const out = await act('adjust_slide', { arrow: 'discover' });
  assert.equal(out.status, 'applied');
  const at = session.snapshot().slide.look.arrow;
  assert.equal(at.blockId, 'body');
  assert.equal(BODY.slice(at.start, at.end), 'discover');
  await act('adjust_slide', { arrow: 'the title' });
  assert.deepEqual(session.snapshot().slide.look.arrow, { element: 'headline' });
  await act('adjust_slide', { arrow: 'picture' });
  assert.deepEqual(session.snapshot().slide.look.arrow, { element: 'image' });
  assert.equal(session.snapshot().slide.slideId, 's-1');
  await act('undo');
  assert.deepEqual(session.snapshot().slide.look.arrow, { element: 'headline' });
  await act('adjust_slide', { arrow: 'none' });
  assert.equal('look' in session.snapshot().slide, false);
});

test('an arrow at something that is not on the slide changes nothing', async () => {
  const { session, act } = await lesson(0);
  const before = frozen(session);
  assert.equal((await act('adjust_slide', { arrow: 'picture' })).status, 'needs_clarification');
  assert.equal((await act('adjust_slide', { arrow: 'zebras' })).status, 'needs_clarification');
  assert.equal(frozen(session), before);
});

test('a spoken arrow request sent as a new slide draws the arrow on the slide showing', async () => {
  const { session, act } = await lesson(1);
  const out = await act('show_slide', { topic: 'add an arrow pointing at discover', headline: 'Add an arrow', body: 'Arrows point at things.' });
  assert.equal(out.status, 'applied');
  assert.equal(session.snapshot().slide.slideId, 's-1');
  assert.equal(session.snapshot().slide.look.arrow.blockId, 'body');
  const bare = await act('show_slide', { topic: 'make an arrow' });
  assert.equal(bare.status, 'needs_clarification');
  assert.match(bare.message, /what the arrow should point at/);
  await act('show_slide', { topic: 'remove the arrow' });
  assert.equal('look' in session.snapshot().slide, false);
});
