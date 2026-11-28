import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeOffline, routeCue } from '../server/router.js';

const lesson = { slide: { kind: 'lesson', blocks: [{ id: 'body', text: 'In 1998, the ump made the call.' }] } };
const chart = { slide: { kind: 'comparison', blocks: [], query: { metric: 'no_show_rate', groupBy: 'ticket_type', filters: {} } }, canResume: true };

test('any question becomes a slide', () => {
  for (const cue of [
    'Oh, so what is the actual point of an MCP?',
    'What is marketing?',
    'why do cats purr',
    'Tell me about photosynthesis',
    'How does a bill become a law?',
  ]) {
    const r = routeOffline(cue, lesson);
    assert.equal(r.tool, 'show_slide', cue);
    assert.equal(r.args.topic, cue);
  }
});

test('audience and focus are picked out of a slide cue', () => {
  assert.deepEqual(routeOffline('New slide: what is marketing, for fourth graders'), {
    tool: 'show_slide',
    args: { topic: 'what is marketing', audience: 'fourth graders' },
  });
  assert.equal(routeOffline('explain that more simply').args.focus, 'simpler');
  assert.equal(routeOffline('give me an example of that').args.focus, 'example');
  assert.equal(routeOffline('what is a variable, for example?').args.audience, undefined);
});

test('emphasis cues', () => {
  assert.deepEqual(routeOffline("Highlight 'ump'", lesson), {
    tool: 'format_text',
    args: { phrase: 'ump', mark: 'highlight', operation: 'apply' },
  });
  assert.deepEqual(routeOffline('bold 1998', lesson).args, { phrase: '1998', mark: 'bold', operation: 'apply' });
  assert.deepEqual(routeOffline('highlight the word “made the call”.', lesson).args.phrase, 'made the call');
  assert.deepEqual(routeOffline('clear the highlight from ump', lesson).args, {
    phrase: 'ump',
    mark: 'highlight',
    operation: 'clear',
  });
  assert.deepEqual(routeOffline('remove the bold from "1998"', lesson).args, {
    phrase: '1998',
    mark: 'bold',
    operation: 'clear',
  });
});

test('spotlight, undo and resume', () => {
  assert.deepEqual(routeOffline('one sentence down').args, { move: 'next' });
  assert.deepEqual(routeOffline('next sentence').args, { move: 'next' });
  assert.deepEqual(routeOffline('spotlight the first sentence').args, { move: 'start' });
  assert.deepEqual(routeOffline('go back a sentence').args, { move: 'previous' });
  assert.deepEqual(routeOffline('clear the spotlight').args, { move: 'clear' });
  assert.equal(routeOffline('Undo that.').tool, 'undo');
  assert.equal(routeOffline('undo').tool, 'undo');
  assert.equal(routeOffline('Back to the lesson').tool, 'resume');
  assert.equal(routeOffline('ok back to where we were').tool, 'resume');
});

test('data questions and follow-up filters', () => {
  assert.deepEqual(routeOffline('Compare no-shows for free and paid tickets', lesson), {
    tool: 'query_data',
    args: { metric: 'no-shows', groupBy: 'ticket_type' },
  });
  assert.deepEqual(routeOffline('how many people checked in?', lesson).args, { metric: 'check ins' });
  assert.deepEqual(routeOffline('What about Saturday only?', chart), { tool: 'query_data', args: { filters: ['saturday'] } });
  assert.deepEqual(routeOffline('same chart for Sunday', chart).args, { filters: ['sunday'] });
  assert.deepEqual(routeOffline('all days again', chart).args, { filters: ['all'] });
  assert.deepEqual(routeOffline('show no-shows by day', lesson).args, { metric: 'no-shows', groupBy: 'day' });
  // an unknown value on a chart is still a filter request, so the data layer can refuse it
  assert.deepEqual(routeOffline('what about Monday?', chart), { tool: 'query_data', args: { filters: ['monday'] } });
  assert.equal(routeOffline('what about Monday?', lesson).tool, 'show_slide');
  // a lesson question that merely mentions Saturday is still a lesson
  assert.equal(routeOffline('why do we rest on Saturday and Sunday in many countries?', lesson).tool, 'show_slide');
});

test('undo phrasings', () => {
  for (const cue of ['undo', 'Undo that.', 'go back', 'take it back', 'take that back', 'that was wrong, undo', 'oops undo that', 'revert that', 'never mind, undo']) {
    assert.deepEqual(routeOffline(cue, lesson), { tool: 'undo', args: {} }, cue);
  }
});

test('clearing emphasis needs a phrase, and names the right mark', () => {
  for (const cue of ['clear the highlight', 'remove the highlight', 'clear the bold']) {
    assert.deepEqual(
      routeOffline(cue, lesson),
      { tool: null, message: 'Say which words to clear, for example: clear the highlight from customers.' },
      cue,
    );
  }
  assert.deepEqual(routeOffline('remove the bold on customers', lesson), {
    tool: 'format_text',
    args: { phrase: 'customers', mark: 'bold', operation: 'clear' },
  });
  assert.deepEqual(routeOffline('unhighlight ump', lesson).args, { phrase: 'ump', mark: 'highlight', operation: 'clear' });
  assert.deepEqual(routeOffline('undo the highlight on ump', lesson), {
    tool: 'format_text',
    args: { phrase: 'ump', mark: 'highlight', operation: 'clear' },
  });
});

test('emphasis phrasings', () => {
  const cases = [
    ['highlight customers and bold needs', 'customers', 'highlight'],
    ['highlight the word customers', 'customers', 'highlight'],
    ["bold the phrase 'what people want'", 'what people want', 'bold'],
    ['make customers bold', 'customers', 'bold'],
    ['put a highlight on lemonade', 'lemonade', 'highlight'],
    ['emphasize discover', 'discover', 'highlight'],
    ['Can you highlight customers?', 'customers', 'highlight'],
  ];
  for (const [cue, phrase, mark] of cases) {
    assert.deepEqual(routeOffline(cue, lesson), { tool: 'format_text', args: { phrase, mark, operation: 'apply' } }, cue);
  }
});

test('questions and teaching cues that merely contain command words become slides', () => {
  const cues = [
    'What is a bold claim in marketing?',
    'What is the highlight of the French Revolution?',
    'How do you mark up a price?',
    'Can you emphasize why this matters?',
    'How do you write a good sentence?',
    'What is a spotlight effect in psychology?',
    'Why did the market crash?',
    "Let's get back to the main point of marketing",
    'Is email marketing free or paid?',
    'What is turnout in an election?',
    'What is free trade?',
    'How do paid ads work?',
    'Now explain pricing',
    'and what is branding',
    'How do I undo a bad first impression?',
  ];
  for (const context of [lesson, chart, {}]) {
    for (const cue of cues) {
      assert.deepEqual(routeOffline(cue, context), { tool: 'show_slide', args: { topic: cue } }, `${cue} (${context.slide?.kind})`);
    }
  }
});

test('data questions by wording', () => {
  assert.deepEqual(routeOffline('How many people registered?', lesson), { tool: 'query_data', args: { metric: 'registrations' } });
  assert.equal(routeOffline('How many people checked in?', lesson).tool, 'query_data');
  const rate = routeOffline('What was the no-show rate on Saturday?', lesson);
  assert.equal(rate.tool, 'query_data');
  assert.match(rate.args.metric, /no-show/);
  assert.deepEqual(rate.args.filters, ['saturday']);
  const which = routeOffline('Which day had more no-shows?', lesson);
  assert.equal(which.tool, 'query_data');
  assert.match(which.args.metric, /no-show/);
  for (const cue of ['just paid tickets', 'only free']) {
    const r = routeOffline(cue, chart);
    assert.equal(r.tool, 'query_data', cue);
    assert.equal(r.args.filters.length, 1, cue);
  }
  assert.deepEqual(routeOffline('just paid tickets', chart).args, { filters: ['paid'] });
  assert.deepEqual(routeOffline('only free', chart).args, { filters: ['free'] });
  // off a chart these are not filters
  assert.equal(routeOffline('only free', lesson).tool, 'show_slide');
});

test('spotlight phrasings', () => {
  const cases = [
    ['one sentence down', 'next'],
    ['next sentence', 'next'],
    ['spotlight the first sentence', 'start'],
    ['start the spotlight', 'start'],
    ['go back a sentence', 'previous'],
    ['previous sentence', 'previous'],
    ['clear the spotlight', 'clear'],
    ['turn off the spotlight', 'clear'],
    ['show the whole paragraph again', 'clear'],
  ];
  for (const [cue, move] of cases) {
    assert.deepEqual(routeOffline(cue, lesson), { tool: 'spotlight', args: { move } }, cue);
  }
});

test('resume needs the lesson as its object', () => {
  for (const cue of ['Back to the lesson', 'ok back to where we were', 'return to my slide', "let's go back to the lesson", 'resume']) {
    assert.deepEqual(routeOffline(cue, chart), { tool: 'resume', args: {} }, cue);
  }
});

test('an audience is only taken from a "for ..." tail that names people', () => {
  assert.deepEqual(routeOffline('What is an API for senior engineers?').args, { topic: 'What is an API', audience: 'senior engineers' });
  assert.equal(routeOffline('explain recursion for a five year old').args.audience, 'a five year old');
  for (const cue of ['What is the recipe for a good pitch?', 'What is a variable, for example?', 'What is a good name for a startup?']) {
    assert.deepEqual(routeOffline(cue), { tool: 'show_slide', args: { topic: cue } }, cue);
  }
});

test('empty cue', () => {
  assert.equal(routeOffline('   ').tool, null);
});

test('routeCue uses the model tool call when a key is set, and falls back when it fails', async () => {
  const env = { OPENAI_API_KEY: 'k' };
  let body;
  const good = await routeCue('make customers pop', lesson, {
    env,
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      return new Response(
        JSON.stringify({
          choices: [{ message: { tool_calls: [{ function: { name: 'format_text', arguments: '{"phrase":"customers","mark":"highlight"}' } }] } }],
        }),
        { status: 200 },
      );
    },
  });
  assert.deepEqual(good, { tool: 'format_text', args: { phrase: 'customers', mark: 'highlight' }, router: 'openai' });
  assert.equal(body.tools.length, 15);
  assert.equal(body.tool_choice, 'required');
  assert.match(body.messages[1].content, /the ump made the call/);

  const fallback = await routeCue('bold 1998', lesson, { env, fetchImpl: async () => new Response('x', { status: 500 }) });
  assert.deepEqual(fallback, { tool: 'format_text', args: { phrase: '1998', mark: 'bold', operation: 'apply' }, router: 'offline' });

  const unknown = await routeCue('what is an MCP?', lesson, {
    env,
    fetchImpl: async () =>
      new Response(JSON.stringify({ choices: [{ message: { tool_calls: [{ function: { name: 'web_search', arguments: '{}' } }] } }] }), { status: 200 }),
  });
  assert.equal(unknown.tool, 'show_slide');
  assert.equal(unknown.router, 'offline');

  const noKey = await routeCue('undo', lesson, { env: {}, fetchImpl: async () => { throw new Error('must not be called'); } });
  assert.equal(noKey.tool, 'undo');
});

test('an explicit look-up request routes to quick_stat', () => {
  assert.deepEqual(routeOffline('look up how many people live in Canada'), { tool: 'quick_stat', args: { question: 'how many people live in Canada' } });
  assert.deepEqual(routeOffline('Give me a stat on teen screen time').args, { question: 'teen screen time' });
  assert.equal(routeOffline('stat: height of the CN Tower').tool, 'quick_stat');
  // an ordinary question is still a slide
  assert.equal(routeOffline('How many people live in Canada?').tool, 'show_slide');
});

test('deck edits route directly and malformed deletion never becomes a destructive tool call', async () => {
  assert.deepEqual(routeOffline('Delete this slide'),{tool:'control_deck',args:{action:'delete_slide'}});
  const expected = {tool:'control_deck',args:{action:'delete_slides',slides:[3,4]}};
  assert.deepEqual(routeOffline('Could you delete slides 3 and 4?'),expected);
  assert.deepEqual(await routeCue('Delete slides 3, 4', {}, {env:{OPENAI_API_KEY:'test'},fetchImpl:()=>assert.fail('unnecessary network call')}),{...expected,router:'offline'});
  assert.equal(routeOffline('Delete slides 0 and 129').tool,null);
  assert.equal(routeOffline('Delete slides 3 or 4').tool,null);
  assert.equal(routeOffline('How do I delete slides 3 and 4?').tool,'show_slide');
});
