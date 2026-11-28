import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createSession } from '../server/session.js';
import { loadDataset } from '../server/data.js';

const dataset = loadDataset(fileURLToPath(new URL('../fixtures/attendance.csv', import.meta.url)));

const UMP = {
  headline: 'The 1998 call',
  body: 'In 1998, the ump made the call.',
  example: 'A jump ball is decided by the umpire.',
  writer: 'openai',
};

function make(writeSlide = async () => UMP) {
  let n = 0;
  const session = createSession({ dataset, writeSlide });
  const act = (tool, args = {}, extra = {}) =>
    session.dispatch({ actionId: `t-${++n}`, tool, args, via: 'test', ...extra });
  return { session, act };
}

const marksOf = (session, id) => session.snapshot().slide.blocks.find((b) => b.id === id).marks;

test('starts empty', () => {
  const { session } = make();
  const snap = session.snapshot();
  assert.equal(snap.revision, 0);
  assert.equal(snap.slide, null);
  assert.equal(snap.canUndo, false);
  assert.equal(snap.canResume, false);
  assert.ok(snap.dataset.fields.metrics.includes('no_show_rate'));
});

test('PRD sequence: highlight ump, bold 1998, undo leaves only the highlight', async () => {
  const { session, act } = make();
  assert.equal((await act('show_slide', { topic: 'the call', audience: 'fans' })).status, 'applied');
  assert.equal((await act('format_text', { phrase: 'ump', mark: 'highlight' })).status, 'applied');
  assert.deepEqual(marksOf(session, 'body'), [{ start: 13, end: 16, kind: 'highlight' }]);
  // "1998" is in the body and the headline; the body match is used, not refused
  assert.equal((await act('format_text', { phrase: '1998', mark: 'bold' })).status, 'applied');
  assert.deepEqual(marksOf(session, 'body'), [
    { start: 3, end: 7, kind: 'bold' },
    { start: 13, end: 16, kind: 'highlight' },
  ]);
  assert.deepEqual(marksOf(session, 'headline'), []);
  const undone = await act('undo');
  assert.equal(undone.status, 'applied');
  assert.equal(undone.revision, 4);
  assert.deepEqual(marksOf(session, 'body'), [{ start: 13, end: 16, kind: 'highlight' }]);
  assert.equal((await act('format_text', { phrase: 'ump', mark: 'highlight', operation: 'clear' })).status, 'applied');
  assert.deepEqual(marksOf(session, 'body'), []);
});

test('"ump" never matches inside jump or umpire', async () => {
  const { session, act } = make();
  await act('show_slide', { topic: 't' });
  await act('format_text', { phrase: 'ump' });
  assert.deepEqual(marksOf(session, 'example'), []);
});

test('missing and ambiguous phrases leave the frame alone', async () => {
  const { session, act } = make(async () => ({
    headline: 'Calls',
    body: 'The call was the call of the year.',
    example: '',
    writer: 'openai',
  }));
  await act('show_slide', { topic: 't' });
  const before = session.snapshot();
  const missing = await act('format_text', { phrase: 'referee' });
  assert.equal(missing.status, 'needs_clarification');
  const twice = await act('format_text', { phrase: 'call' });
  assert.equal(twice.status, 'needs_clarification');
  assert.match(twice.message, /2 times/);
  const after = session.snapshot();
  assert.equal(after.revision, before.revision);
  assert.deepEqual(after.slide, before.slide);
  // a longer phrase resolves it, and so does saying which one
  assert.equal((await act('format_text', { phrase: 'call of the year' })).status, 'applied');
  assert.equal((await act('format_text', { phrase: 'call', mark: 'bold', occurrence: 1 })).status, 'applied');
  assert.deepEqual(marksOf(session, 'body').find((m) => m.kind === 'bold'), { start: 4, end: 8, kind: 'bold' });
  assert.equal((await act('format_text', { phrase: 'call', occurrence: 5 })).status, 'needs_clarification');
});

test('formatting with no slide asks for one', async () => {
  const { act } = make();
  assert.equal((await act('format_text', { phrase: 'x' })).status, 'needs_clarification');
  assert.equal((await act('spotlight', { move: 'next' })).status, 'needs_clarification');
  assert.equal((await act('undo')).status, 'needs_clarification');
  assert.equal((await act('resume')).status, 'needs_clarification');
});

test('duplicate actionId applies once; stale revision is rejected', async () => {
  const { session } = make();
  const first = await session.dispatch({ actionId: 'same', tool: 'show_slide', args: { topic: 'a' }, via: 'voice' });
  const again = await session.dispatch({ actionId: 'same', tool: 'show_slide', args: { topic: 'a' }, via: 'voice' });
  assert.deepEqual(again, first);
  assert.equal(session.snapshot().revision, 1);
  assert.equal(session.snapshot().log.length, 1);
  const stale = await session.dispatch({
    actionId: 'late',
    tool: 'format_text',
    args: { phrase: 'ump' },
    expectedRevision: 0,
    via: 'voice',
  });
  assert.equal(stale.status, 'stale');
  assert.deepEqual(marksOf(session, 'body'), []);
});

test('invalid arguments and unknown tools fail without changing anything', async () => {
  const { session, act } = make();
  assert.equal((await act('show_slide', {})).status, 'failed');
  assert.equal((await act('launch_rocket', {})).status, 'failed');
  assert.equal(session.snapshot().revision, 0);
  assert.equal(session.snapshot().log.length, 2);
});

test('spotlight walks sentences and clears', async () => {
  const { session, act } = make(async () => ({
    headline: 'Three',
    body: 'One idea. Two ideas! Three ideas?',
    example: '',
    writer: 'openai',
  }));
  await act('show_slide', { topic: 't' });
  assert.equal((await act('spotlight', { move: 'start' })).status, 'applied');
  assert.deepEqual(session.snapshot().slide.spotlight, { blockId: 'body', sentence: 0, range: { start: 0, end: 9 } });
  await act('spotlight', { move: 'next' });
  await act('spotlight', { move: 'next' });
  assert.equal(session.snapshot().slide.spotlight.sentence, 2);
  assert.deepEqual(session.snapshot().slide.spotlight.range, { start: 21, end: 33 });
  const past = await act('spotlight', { move: 'next' });
  assert.equal(past.status, 'needs_clarification');
  assert.equal(session.snapshot().slide.spotlight.sentence, 2);
  await act('spotlight', { move: 'previous' });
  assert.equal(session.snapshot().slide.spotlight.sentence, 1);
  // marks and spotlight coexist
  await act('format_text', { phrase: 'Two' });
  assert.equal(session.snapshot().slide.spotlight.sentence, 1);
  await act('spotlight', { move: 'clear' });
  assert.equal(session.snapshot().slide.spotlight, null);
  assert.equal(marksOf(session, 'body').length, 1);
  assert.equal((await act('spotlight', { move: 'clear' })).status, 'needs_clarification');
});

test('chart, filter revision, undo, then resume restores the marked lesson', async () => {
  const { session, act } = make();
  await act('show_slide', { topic: 'the call', audience: 'fans' });
  await act('format_text', { phrase: 'ump' });
  const lesson = session.snapshot().slide;

  const chart = await act('query_data', { metric: 'no-shows', groupBy: 'ticket type' });
  assert.equal(chart.status, 'applied');
  let snap = session.snapshot();
  assert.equal(snap.slide.kind, 'comparison');
  assert.equal(snap.canResume, true);
  assert.deepEqual(snap.slide.chart.domain, [0, 100]);
  assert.deepEqual(
    snap.slide.chart.bars.map((b) => [b.label, b.value, b.numerator, b.denominator]),
    [['Free', 30, 45, 150], ['Paid', 10, 10, 100]],
  );
  assert.match(snap.slide.source, /attendance\.csv/);
  const chartId = snap.slide.slideId;

  // follow-up: only a filter; metric and grouping carry over, same slide revised
  assert.equal((await act('query_data', { filters: ['Saturday'] })).status, 'applied');
  snap = session.snapshot();
  assert.equal(snap.slide.slideId, chartId);
  assert.deepEqual(snap.slide.chart.domain, [0, 100]);
  assert.deepEqual(
    snap.slide.chart.bars.map((b) => [b.label, b.value, b.numerator, b.denominator]),
    [['Free', 40, 40, 100], ['Paid', 10, 8, 80]],
  );
  assert.match(snap.slide.source, /Saturday/);

  // an unknown filter leaves the chart alone
  const before = session.snapshot();
  const bad = await act('query_data', { filters: ['Monday'] });
  assert.equal(bad.status, 'needs_clarification');
  assert.match(bad.message, /Saturday/);
  assert.deepEqual(session.snapshot().slide, before.slide);

  await act('undo');
  assert.equal(session.snapshot().slide.chart.bars[0].value, 30);

  const back = await act('resume');
  assert.equal(back.status, 'applied');
  snap = session.snapshot();
  assert.deepEqual(snap.slide, lesson);
  assert.equal(snap.canResume, false);
  assert.equal(snap.audience, 'fans');
  assert.equal((await act('resume')).status, 'needs_clarification');

  // undo of resume returns to the chart with the bookmark again
  await act('undo');
  assert.equal(session.snapshot().slide.kind, 'comparison');
  assert.equal(session.snapshot().canResume, true);
});

test('Sunday is a tie', async () => {
  const { session, act } = make();
  await act('query_data', { metric: 'no show rate', filters: ['Sunday'] });
  const { slide } = session.snapshot();
  assert.deepEqual(slide.chart.bars.map((b) => b.value), [10, 10]);
  assert.match(slide.blocks[0].text, /tie/i);
});

test('audience carries over and a new lesson clears the bookmark', async () => {
  const seen = [];
  const { session, act } = make(async (input) => {
    seen.push(input);
    return { headline: `H${seen.length}`, body: 'Body text here.', example: 'Ex.', writer: 'offline' };
  });
  await act('show_slide', { topic: 'marketing', audience: 'fourth graders' });
  await act('show_slide', { topic: 'an example', focus: 'example' });
  assert.equal(seen[1].audience, 'fourth graders');
  assert.equal(seen[1].focus, 'example');
  assert.deepEqual(seen[1].history, ['H1']);
  assert.equal(session.snapshot().slide.writer, 'offline');
  await act('query_data', { metric: 'registrations' });
  assert.equal(session.snapshot().canResume, true);
  await act('show_slide', { topic: 'next point' });
  assert.equal(session.snapshot().canResume, false);
  assert.equal(session.snapshot().slide.slideId, 's-4');
});

test('a writer failure keeps the current frame', async () => {
  let fail = false;
  const { session, act } = make(async () => {
    if (fail) throw new Error('boom');
    return UMP;
  });
  await act('show_slide', { topic: 'a' });
  fail = true;
  const out = await act('show_slide', { topic: 'b' });
  assert.equal(out.status, 'failed');
  assert.equal(session.snapshot().revision, 1);
  assert.equal(session.snapshot().slide.blocks[0].text, 'The 1998 call');
});

test('cues that arrive while a slide is being written apply in order', async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const { session } = make(async () => {
    await gate;
    return UMP;
  });
  const order = [];
  const a = session
    .dispatch({ actionId: 'a', tool: 'show_slide', args: { topic: 'x' }, via: 'voice' })
    .then((o) => order.push(['a', o.status, o.revision]));
  const b = session
    .dispatch({ actionId: 'b', tool: 'format_text', args: { phrase: 'ump' }, via: 'voice' })
    .then((o) => order.push(['b', o.status, o.revision]));
  release();
  await Promise.all([a, b]);
  assert.deepEqual(order, [['a', 'applied', 1], ['b', 'applied', 2]]);
  assert.deepEqual(marksOf(session, 'body'), [{ start: 13, end: 16, kind: 'highlight' }]);
});

test('subscribers get every outcome, including refusals', async () => {
  const { session, act } = make();
  const seen = [];
  const off = session.subscribe((snap) => seen.push([snap.revision, snap.log.at(-1).status]));
  await act('show_slide', { topic: 'a' });
  await act('format_text', { phrase: 'nothing here' });
  off();
  await act('undo');
  assert.deepEqual(seen, [[1, 'applied'], [1, 'needs_clarification']]);
});

test('occurrence 1 is the same match as no occurrence; clear without a mark removes both kinds', async () => {
  const writer = async () => ({ headline: 'What is marketing?', body: 'Good marketing helps people.', example: '', writer: 'openai' });
  const a = make(writer);
  await a.act('show_slide', { topic: 't' });
  await a.act('format_text', { phrase: 'marketing' });
  const b = make(writer);
  await b.act('show_slide', { topic: 't' });
  await b.act('format_text', { phrase: 'marketing', occurrence: 1 });
  assert.deepEqual(marksOf(a.session, 'body'), [{ start: 5, end: 14, kind: 'highlight' }]);
  assert.deepEqual(marksOf(b.session, 'body'), marksOf(a.session, 'body'));
  assert.deepEqual(marksOf(b.session, 'headline'), []);
  // the headline one is reachable as the second
  await b.act('format_text', { phrase: 'marketing', mark: 'bold', occurrence: 2 });
  assert.deepEqual(marksOf(b.session, 'headline'), [{ start: 8, end: 17, kind: 'bold' }]);

  await a.act('format_text', { phrase: 'marketing', mark: 'bold' });
  assert.equal(marksOf(a.session, 'body').length, 2);
  const cleared = await a.act('format_text', { phrase: 'marketing', operation: 'clear' });
  assert.equal(cleared.status, 'applied');
  assert.deepEqual(marksOf(a.session, 'body'), []);
  assert.equal((await a.act('format_text', { phrase: 'marketing', operation: 'clear' })).status, 'needs_clarification');
});

test('an undone lesson slide is not reported to the writer as already shown', async () => {
  const seen = [];
  const { act } = make(async (input) => {
    seen.push(input.history.slice());
    return { headline: `H${seen.length}`, body: 'Body here.', example: '', writer: 'openai' };
  });
  await act('show_slide', { topic: 'a' });
  await act('show_slide', { topic: 'b' });
  await act('undo');
  await act('query_data', { metric: 'registrations' });
  await act('resume');
  await act('undo');
  await act('show_slide', { topic: 'c' });
  assert.deepEqual(seen, [[], ['H1'], ['H1']]);
});

test('wording supplied with the cue is used as written, trimmed to fit, and the writer is not called', async () => {
  let called = 0;
  const { session, act } = make(async () => {
    called += 1;
    return UMP;
  });
  const out = await act('show_slide', {
    topic: 'so what is the actual point of an MCP?',
    headline: 'What is the point of an MCP?',
    body: 'An MCP lets an AI assistant use your tools. ' + 'It is a shared plug shape. '.repeat(20),
    example: 'Like a USB port: one socket, many devices.',
    audience: 'new developers',
  });
  assert.equal(out.status, 'applied');
  assert.equal(called, 0);
  const { slide } = session.snapshot();
  assert.equal(slide.writer, 'caller');
  assert.equal(slide.blocks[0].text, 'What is the point of an MCP?');
  assert.ok(slide.blocks[1].text.length <= 260);
  assert.match(slide.blocks[1].text, /^An MCP lets an AI assistant use your tools\./);
  assert.match(slide.blocks[1].text, /\.$/);
  assert.equal(slide.blocks[2].text, 'Like a USB port: one socket, many devices.');
  assert.equal(slide.audience, 'new developers');
});

test('a photo joins the slide without adding an undo step, and survives undo, charts and resume', async () => {
  const asked = [];
  const session = createSession({
    dataset,
    writeSlide: async () => UMP,
    onLessonSlide: (info) => asked.push(info),
  });
  let n = 0;
  const act = (tool, args = {}) => session.dispatch({ actionId: `p-${++n}`, tool, args, via: 'test' });
  await act('show_slide', { topic: 'the call', headline: 'The 1998 call', body: 'In 1998, the ump made the call.', image_query: 'baseball umpire' });
  assert.deepEqual(asked, [{ slideId: 's-1', queries: ['baseball umpire'], topic: 'the call', headline: 'The 1998 call' }]);
  assert.equal(session.snapshot().slide.image, null);
  assert.deepEqual(session.snapshot().slide.images, []);

  await act('format_text', { phrase: 'ump' });
  const photo = { url: '/media/abc.jpg', alt: 'An umpire', credit: 'Photo: example.com', sourceUrl: 'https://example.com/p' };
  assert.equal(await session.attachImage('s-1', photo), true);
  let snap = session.snapshot();
  assert.equal(snap.revision, 3);
  assert.deepEqual(snap.slide.image, photo);
  assert.deepEqual(snap.slide.images, [photo]);
  assert.equal(snap.slide.blocks[1].marks.length, 1, 'the highlight made meanwhile is kept');

  // undo removes the highlight, not the photo
  await act('undo');
  snap = session.snapshot();
  assert.deepEqual(snap.slide.blocks[1].marks, []);
  assert.deepEqual(snap.slide.image, photo);

  // a detour and back keeps it
  await act('query_data', { metric: 'registrations' });
  assert.equal(session.snapshot().slide.image, null);
  await act('resume');
  assert.deepEqual(session.snapshot().slide.image, photo);

  // a photo that arrives after the presenter has moved on changes nothing on screen
  await act('show_slide', { topic: 'next', headline: 'Next', body: 'Another slide here.' });
  const before = session.snapshot().revision;
  assert.equal(await session.attachImage('s-1', { ...photo, url: '/media/late.jpg' }), true);
  assert.equal(session.snapshot().revision, before);
  assert.equal(session.snapshot().slide.image, null);
  assert.equal(await session.attachImage('s-99', photo), false);
  assert.equal(await session.attachImage('s-3', null), false);
});

test('quick_stat shows a sourced figure, refuses an unsourced one, and returns to the lesson', async () => {
  let answer = { value: '41.8', unit: 'million people', label: 'Estimated population of Canada', year: '2026', headline: 'How many people live in Canada?', sourceTitle: 'Statistics Canada', sourceUrl: 'https://www150.statcan.gc.ca/n1/daily.htm' };
  const session = createSession({ dataset, writeSlide: async () => UMP, findStat: async () => answer });
  let n = 0;
  const act = (tool, args = {}) => session.dispatch({ actionId: `q-${++n}`, tool, args, via: 'test' });
  await act('show_slide', { topic: 't' });
  const out = await act('quick_stat', { question: 'how many people live in Canada?', placement: 'new' });
  assert.equal(out.status, 'applied');
  let { slide } = session.snapshot();
  assert.equal(slide.kind, 'stat');
  assert.deepEqual(slide.stat, { value: '41.8', unit: 'million people', label: 'Estimated population of Canada', year: '2026' });
  assert.match(slide.source, /Statistics Canada · www150\.statcan\.gc\.ca/);
  assert.equal(slide.writer, 'web');
  assert.equal(session.snapshot().canResume, true);

  const before = session.snapshot();
  answer = { ...answer, sourceUrl: '' };
  assert.equal((await act('quick_stat', { question: 'x', placement: 'new' })).status, 'needs_clarification');
  answer = { value: '', message: 'I could not find a page that clearly states that number.' };
  const none = await act('quick_stat', { question: 'x' });
  assert.equal(none.status, 'needs_clarification');
  assert.match(none.message, /could not find/);
  assert.deepEqual(session.snapshot().slide, before.slide);

  assert.equal((await act('resume')).status, 'applied');
  assert.equal(session.snapshot().slide.kind, 'lesson');

  // without a key the tool explains itself and changes nothing
  const bare = createSession({ dataset, writeSlide: async () => UMP });
  const refused = await bare.dispatch({ actionId: 'z', tool: 'quick_stat', args: { question: 'x' }, via: 'test' });
  assert.equal(refused.status, 'needs_clarification');
  assert.match(refused.message, /API key/);
});

test('"add a statistic" puts the figure on the lesson slide that is showing, and undo removes it', async () => {
  const answer = { value: '7.5', unit: 'hours a day', label: 'Average teen screen time', year: '2025', headline: 'Teen screen time', sourceTitle: 'Common Sense Media', sourceUrl: 'https://www.commonsensemedia.org/research/x' };
  const session = createSession({ dataset, writeSlide: async () => UMP, findStat: async () => answer });
  let n = 0;
  const act = (tool, args = {}) => session.dispatch({ actionId: `as-${++n}`, tool, args, via: 'mic' });
  await act('show_slide', { topic: 't' });
  await act('format_text', { phrase: 'ump' });
  const out = await act('quick_stat', { question: 'add a statistic on teen screen time' });
  assert.equal(out.status, 'applied');
  assert.match(out.message, /^Added to the slide: 7\.5 hours a day/);
  let { slide } = session.snapshot();
  assert.equal(slide.kind, 'lesson');
  assert.equal(slide.slideId, 's-1');
  assert.deepEqual(slide.stat, { value: '7.5', unit: 'hours a day', label: 'Average teen screen time', year: '2025' });
  assert.match(slide.source, /Common Sense Media · commonsensemedia\.org/);
  assert.equal(slide.blocks[1].marks.length, 1, 'text and marks are untouched');
  assert.equal(session.snapshot().canResume, false, 'no detour was made');
  assert.equal(session.snapshot().log.at(-1).via, 'mic');
  await act('undo');
  slide = session.snapshot().slide;
  assert.equal(slide.stat, null);
  assert.equal(slide.source, null);
  // on a chart there is no lesson slide to add to, so it becomes its own slide
  await act('query_data', { metric: 'registrations' });
  await act('quick_stat', { question: 'x' });
  assert.equal(session.snapshot().slide.kind, 'stat');
});

test('add_image adds up to three photos to the current slide as one undoable step', async () => {
  const asked = [];
  const findPhoto = async (query) => {
    asked.push(query);
    return query === 'nothing' ? null : { url: `/media/${query.replace(/ /g, '-')}.jpg`, alt: query, credit: 'Photo: example.com', sourceUrl: 'https://example.com' };
  };
  const session = createSession({ dataset, writeSlide: async () => UMP, findPhoto });
  let n = 0;
  const act = (tool, args = {}) => session.dispatch({ actionId: `ai-${++n}`, tool, args, via: 'voice' });
  assert.equal((await act('add_image', { queries: ['umpire'] })).status, 'needs_clarification');
  await act('show_slide', { topic: 't' });
  const three = await act('add_image', { queries: ['baseball umpire', 'baseball stadium', 'scoreboard'] });
  assert.equal(three.status, 'applied');
  assert.match(three.message, /Added 3 photos/);
  let { slide } = session.snapshot();
  assert.deepEqual(slide.images.map((i) => i.url), ['/media/baseball-umpire.jpg', '/media/baseball-stadium.jpg', '/media/scoreboard.jpg']);
  assert.equal(slide.image.url, '/media/baseball-umpire.jpg');
  // full: a fourth is refused and nothing changes
  const full = await act('add_image', { queries: ['bat'] });
  assert.equal(full.status, 'needs_clarification');
  assert.equal(session.snapshot().slide.images.length, 3);
  // one undo removes the whole request
  await act('undo');
  assert.deepEqual(session.snapshot().slide.images, []);
  // partly found, and only as many as fit
  const part = await act('add_image', { queries: ['nothing', 'glove'] });
  assert.match(part.message, /Added 1 photo to the slide \(1 could not be found\)/);
  assert.equal((await act('add_image', { queries: ['nothing'] })).status, 'needs_clarification');
  // a string list and the comma form are accepted
  await act('add_image', { queries: 'ball, cap, mitt' });
  assert.equal(session.snapshot().slide.images.length, 3);
  // photos cannot go on a chart
  await act('query_data', { metric: 'registrations' });
  assert.equal((await act('add_image', { queries: ['x y'] })).status, 'needs_clarification');
});

test('add_point pulls what the presenter said onto the slide as short lines', async () => {
  const { session, act } = make(async () => ({ headline: 'Why hamburgers beat cheeseburgers', body: 'Fans say the beef flavour comes through.', example: 'A plain burger at a summer barbecue.', writer: 'openai' }));
  assert.equal((await act('add_point', { text: 'It is simpler' })).status, 'needs_clarification');
  await act('show_slide', { topic: 't' });
  const first = await act('add_point', { text: '- It is simpler.' });
  assert.equal(first.status, 'applied');
  assert.match(first.message, /Added to the slide: “It is simpler”/);
  await act('add_point', { text: 'Costs less to make' });
  let ids = session.snapshot().slide.blocks.map((b) => b.id);
  assert.deepEqual(ids, ['headline', 'body', 'point-1', 'point-2', 'example']);
  assert.equal(session.snapshot().slide.blocks[2].text, 'It is simpler');
  // the same point said again is not added twice
  const again = await act('add_point', { text: 'it is simpler' });
  assert.equal(again.status, 'applied');
  assert.equal(session.snapshot().slide.blocks.length, 5);
  // words in a point can be emphasised like any other text on the slide
  assert.equal((await act('format_text', { phrase: 'simpler' })).status, 'applied');
  assert.deepEqual(session.snapshot().slide.blocks[2].marks, [{ start: 6, end: 13, kind: 'highlight' }]);
  // each point is its own undo step
  await act('undo');
  await act('undo');
  assert.deepEqual(session.snapshot().slide.blocks.map((b) => b.id), ['headline', 'body', 'point-1', 'example']);
  // four at most
  await act('add_point', { text: 'Two' });
  await act('add_point', { text: 'Three' });
  await act('add_point', { text: 'Four' });
  const full = await act('add_point', { text: 'Five' });
  assert.equal(full.status, 'needs_clarification');
  assert.equal(session.snapshot().slide.blocks.filter((b) => b.id.startsWith('point-')).length, 4);
  // not on a chart
  await act('query_data', { metric: 'registrations' });
  assert.equal((await act('add_point', { text: 'A point' })).status, 'needs_clarification');
  assert.equal((await act('add_point', { text: '  ' })).status, 'failed');
});

test('set_style changes the look of the whole presentation, keeps the content, and can be undone', async () => {
  const { session, act } = make();
  assert.equal(session.snapshot().style, 'paper');
  // a style can be chosen before any slide exists
  assert.equal((await act('set_style', { style: 'midnight' })).message, 'Style: Midnight.');
  assert.equal(session.snapshot().style, 'midnight');
  assert.equal(session.snapshot().slide, null);
  await act('show_slide', { topic: 't' });
  await act('format_text', { phrase: 'ump' });
  const before = session.snapshot().slide;
  // a describing word works, and the slide is untouched
  assert.equal((await act('set_style', { style: 'Elegant' })).message, 'Style: Editorial.');
  assert.equal(session.snapshot().style, 'editorial');
  assert.deepEqual(session.snapshot().slide, before);
  assert.equal((await act('set_style', { style: 'editorial' })).message, 'Already using the Editorial style.');
  // "next" walks the list and wraps round
  await act('set_style', { style: 'next' });
  assert.equal(session.snapshot().style, 'fresh');
  await act('set_style', { style: 'next' });
  await act('set_style', { style: 'next' });
  assert.equal(session.snapshot().style, 'paper');
  // undo restores the previous look, not the slide
  await act('undo');
  assert.equal(session.snapshot().style, 'sunset');
  assert.deepEqual(session.snapshot().slide, before);
  // the style carries over to new slides and charts
  await act('query_data', { metric: 'registrations' });
  assert.equal(session.snapshot().style, 'sunset');
  assert.equal((await act('set_style', { style: 'sparkly' })).status, 'failed');
  assert.equal((await act('set_style', {})).status, 'failed');
});

test('show_diagram draws an idea, redraws the same slide when extended, and grows from spoken points', async () => {
  const { session, act } = make();
  await act('show_slide', { topic: 't' });
  const drawn = await act('show_diagram', {
    title: 'How marketing works.',
    kind: 'flow',
    items: [{ label: 'Ask people', detail: 'Find out what they want' }, 'Make it', { label: '' }, { label: 'Tell them', group: 7 }],
  });
  assert.equal(drawn.status, 'applied');
  assert.match(drawn.message, /^Diagram: “How marketing works” \(flow, 3 parts\)/);
  let { slide } = session.snapshot();
  assert.equal(slide.kind, 'diagram');
  assert.equal(slide.slideId, 's-2');
  assert.equal(slide.blocks[0].text, 'How marketing works');
  assert.deepEqual(slide.diagram, {
    kind: 'flow',
    items: [{ label: 'Ask people', detail: 'Find out what they want' }, { label: 'Make it' }, { label: 'Tell them' }],
    steps: ['Ask people', 'Make it', 'Tell them'], // mirrored for views that only know the base flow
  });
  assert.equal(session.snapshot().canResume, false, 'a diagram is part of the talk, not a detour');

  // the presenter adds a step: the same slide is redrawn
  await act('add_point', { text: 'Listen to feedback' });
  slide = session.snapshot().slide;
  assert.equal(slide.slideId, 's-2');
  assert.deepEqual(slide.diagram.items.map((i) => i.label), ['Ask people', 'Make it', 'Tell them', 'Listen to feedback']);
  assert.equal((await act('add_point', { text: 'make it' })).message, 'That is already in the diagram.');
  const again = await act('show_diagram', { title: 'How marketing works', kind: 'cycle', items: ['Ask', 'Make', 'Tell', 'Listen'], center: 'Marketing' });
  assert.match(again.message, /^Diagram updated/);
  slide = session.snapshot().slide;
  assert.equal(slide.slideId, 's-2');
  assert.equal(slide.diagram.kind, 'cycle');
  assert.equal(slide.diagram.center, 'Marketing');
  await act('undo');
  assert.equal(session.snapshot().slide.diagram.kind, 'flow');

  // versus keeps its two sides; hub gets a centre; six parts at most
  await act('show_slide', { topic: 't2' });
  await act('show_diagram', { title: 'Renting versus buying', kind: 'versus', groups: ['Renting', 'Buying'], items: [{ label: 'Flexible', group: 1 }, { label: 'Builds equity', group: 2 }] });
  slide = session.snapshot().slide;
  assert.equal(slide.slideId, 's-4');
  assert.deepEqual(slide.diagram.groups, ['Renting', 'Buying']);
  assert.deepEqual(slide.diagram.items, [{ label: 'Flexible', group: 1 }, { label: 'Builds equity', group: 2 }]);
  await act('show_slide', { topic: 't3' });
  await act('show_diagram', { title: 'The four Ps', kind: 'hub', items: ['Product', 'Price', 'Place', 'Promotion', 'a', 'b', 'c', 'd'] });
  slide = session.snapshot().slide;
  assert.equal(slide.diagram.center, 'The four Ps');
  assert.equal(slide.diagram.items.length, 6);
  assert.equal((await act('add_point', { text: 'One more' })).status, 'needs_clarification');

  assert.equal((await act('show_diagram', { title: 'x', kind: 'flow', items: ['only one'] })).status, 'failed');
  assert.equal((await act('show_diagram', { title: 'x', kind: 'spiral', items: ['a', 'b'] })).status, 'failed');
  assert.equal((await act('show_diagram', { kind: 'flow', items: ['a', 'b'] })).status, 'failed');

  // the base tool's own shape (a titled list of steps) still draws its plain flow, and grows the same way
  await act('show_slide', { topic: 't4' });
  const base = await act('show_diagram', { title: 'Making tea', steps: ['Boil water', 'Add tea', 'Pour'] });
  assert.equal(base.status, 'applied');
  slide = session.snapshot().slide;
  assert.equal(slide.kind, 'diagram');
  assert.equal(slide.diagram.kind, undefined);
  assert.deepEqual(slide.diagram.steps, ['Boil water', 'Add tea', 'Pour']);
  await act('add_point', { text: 'Drink' });
  assert.deepEqual(session.snapshot().slide.diagram.steps, ['Boil water', 'Add tea', 'Pour', 'Drink']);
  // a list of steps given with a non-flow kind becomes a shaped diagram
  await act('show_diagram', { title: 'The loop', kind: 'cycle', steps: ['Plan', 'Do', 'Check'] });
  assert.equal(session.snapshot().slide.diagram.kind, 'cycle');
  assert.deepEqual(session.snapshot().slide.diagram.items.map((i) => i.label), ['Plan', 'Do', 'Check']);
});

test('a lookup is announced the moment it starts, and cleared when it lands or fails', async () => {
  let release;
  let answer = { value: '41.8', unit: 'million people', label: 'Population of Canada', year: '2026', headline: 'People in Canada', sourceTitle: 'Statistics Canada', sourceUrl: 'https://www150.statcan.gc.ca/x' };
  const findStat = () => new Promise((resolve) => { release = () => resolve(answer); });
  const photoGates = []; // both photos are searched for at the same time
  const findPhoto = (query) => new Promise((resolve) => { photoGates.push(() => resolve({ url: `/media/${query}.jpg`, alt: query, credit: 'Photo: x', sourceUrl: 'https://x.example' })); });
  const session = createSession({ dataset, writeSlide: async () => UMP, findStat, findPhoto });
  const seen = [];
  session.subscribe((snap) => seen.push({ pending: snap.pending, revision: snap.revision, kind: snap.slide?.kind ?? null }));
  let n = 0;
  const act = (tool, args = {}) => session.dispatch({ actionId: `pd-${++n}`, tool, args, via: 'voice' });
  const tick = () => new Promise((resolve) => setTimeout(resolve, 5));

  // no slide yet: the figure will be its own slide, so the title goes up first
  const first = act('quick_stat', { question: 'Add a statistic on how many people live in Canada?' });
  await tick();
  assert.deepEqual(session.snapshot().pending, { tool: 'quick_stat', target: 'new', what: 'stat', label: 'How many people live in Canada' });
  assert.equal(session.snapshot().slide, null);
  assert.equal(session.snapshot().revision, 0, 'announcing a lookup is not a revision');
  release();
  assert.equal((await first).status, 'applied');
  assert.equal(session.snapshot().pending, null);
  assert.equal(session.snapshot().slide.kind, 'stat');
  assert.deepEqual(seen.map((s) => Boolean(s.pending)), [true, false]);

  // on a lesson slide the figure joins it: a placeholder on that slide
  await act('show_slide', { topic: 't' });
  const second = act('quick_stat', { question: 'how tall is the CN Tower' });
  await tick();
  assert.equal(session.snapshot().pending.target, 'slide');
  assert.equal(session.snapshot().slide.kind, 'lesson');
  release();
  await second;
  assert.equal(session.snapshot().pending, null);

  // photos: how many are on their way
  const third = act('add_image', { queries: ['a', 'b'] });
  await tick();
  assert.deepEqual(session.snapshot().pending, { tool: 'add_image', target: 'slide', what: 'photos', label: '', count: 2 });
  assert.equal(photoGates.length, 2);
  for (const open of photoGates) open();
  await third;
  assert.equal(session.snapshot().slide.images.length, 2);
  assert.equal(session.snapshot().pending, null);

  // a lookup that finds nothing also clears, and leaves the slide alone
  answer = { value: '', message: 'I could not find a page that clearly states that number.' };
  const before = session.snapshot().slide;
  const fourth = act('quick_stat', { question: 'x y z' });
  await tick();
  assert.ok(session.snapshot().pending);
  release();
  assert.equal((await fourth).status, 'needs_clarification');
  assert.equal(session.snapshot().pending, null);
  assert.deepEqual(session.snapshot().slide, before);

  // quick tools never announce anything
  await act('format_text', { phrase: 'ump' });
  await act('show_diagram', { title: 'T', kind: 'flow', items: ['a', 'b'] });
  assert.equal(seen.filter((s) => s.pending).length, 4);
});
