import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TOOLS } from '../shared/contract.js';
import { routeHeard, worthRouting, liveModel } from '../server/live.js';

const env = { OPENAI_API_KEY: 'test-key' };
const lesson = { slide: { kind: 'lesson', blocks: [{ id: 'body', text: 'In 1998, the ump made the call.' }], images: [] }, audience: 'fans' };
const reply = (output) => async () => new Response(JSON.stringify({ status: 'completed', output }), { status: 200 });

test('filler is held without a model call', async () => {
  assert.equal(worthRouting(''), false);
  assert.equal(worthRouting('um'), false);
  assert.equal(worthRouting('undo.'), true);
  assert.equal(worthRouting('what is marketing'), true);
  let called = false;
  const held = await routeHeard('um', lesson, { env, fetchImpl: async () => { called = true; } });
  assert.deepEqual(held, { tool: null, hold: true, router: 'filter' });
  assert.equal(called, false);
});

test('a function call from the model becomes the action; no call is a hold', async () => {
  let body;
  const act = await routeHeard('and looking at this text here on how hamburgers beat cheeseburgers', lesson, {
    env,
    recent: ['good morning'],
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      return reply([{ type: 'function_call', name: 'show_slide', arguments: '{"headline":"H","body":"B."}' }])();
    },
  });
  assert.equal(act.tool, 'show_slide');
  assert.equal(act.args.topic, 'and looking at this text here on how hamburgers beat cheeseburgers');
  assert.equal(act.router, 'live');
  assert.equal(body.model, liveModel(env));
  assert.equal(body.service_tier, undefined);
  assert.deepEqual(body.tools.map(t => t.name), TOOLS.map(t => t.name));
  assert.equal(body.tools[0].type, 'function');
  assert.match(body.input, /the ump made the call/);
  assert.match(body.input, /Audience: fans/);
  assert.match(body.input, /"good morning"/);

  const hold = await routeHeard('so imagine it is a hot day', lesson, { env, fetchImpl: reply([{ type: 'message', content: [{ type: 'output_text', text: 'hold' }] }]) });
  assert.equal(hold.tool, null);
  assert.equal(hold.hold, true);
  const unknown = await routeHeard('do a thing', lesson, { env, fetchImpl: reply([{ type: 'function_call', name: 'web_search', arguments: '{}' }]) });
  assert.equal(unknown.tool, null);
});

test('without a key or when the model fails, only clear commands act', async () => {
  const fail = async () => new Response('{"error":{"message":"down"}}', { status: 500 });
  assert.equal((await routeHeard('undo that', lesson, { env, fetchImpl: fail })).tool, 'undo');
  assert.equal((await routeHeard('highlight ump', lesson, { env: {} })).tool, 'format_text');
  // a spoken question cannot become a real slide without a writer, so it is held
  assert.deepEqual(await routeHeard('what is marketing anyway', lesson, { env: {} }), { tool: null, hold: true, router: 'offline' });
});

test('a diagram is redrawn by the stronger model on the fastest tier; its failure keeps the quick draft', async () => {
  const calls = [];
  const draft = { title: 'How it works', kind: 'flow', items: [{ label: 'Ask' }, { label: 'Make' }] };
  const better = { title: 'How marketing works', kind: 'flow', items: [{ label: 'Ask people', detail: 'What they want' }, { label: 'Make it' }, { label: 'Tell them' }] };
  const fetchImpl = (sol) => async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.model === 'gpt-6.2-sol') return sol(body);
    return new Response(JSON.stringify({ output: [{ type: 'function_call', name: 'show_diagram', arguments: JSON.stringify(draft) }] }), { status: 200 });
  };
  const ok = () => new Response(JSON.stringify({ output: [{ type: 'function_call', name: 'show_diagram', arguments: JSON.stringify({ ...better, question: 'ignored' }) }] }), { status: 200 });

  const drawn = await routeHeard('first you ask people then you make it then you tell them', lesson, { env, fetchImpl: fetchImpl(ok) });
  assert.equal(drawn.tool, 'show_diagram');
  assert.deepEqual(drawn.args, better);
  assert.equal(drawn.router, 'live+gpt-6.2-sol:ultrafast');
  const sol = calls.find((c) => c.model === 'gpt-6.2-sol');
  assert.equal(sol.service_tier, 'ultrafast');
  assert.equal(sol.tools.length, 1);
  assert.deepEqual(sol.tool_choice, { type: 'function', name: 'show_diagram' });
  assert.match(sol.input, /first you ask people/);
  assert.match(sol.input, /"title":"How it works"/);
  assert.equal(calls[0].model, liveModel(env), 'the quick model still decides first');

  // a tier the account lacks steps down
  calls.length = 0;
  const stepped = await routeHeard('first a then b then c', lesson, {
    env,
    fetchImpl: fetchImpl((body) => (body.service_tier === 'ultrafast' ? new Response('{"error":{"message":"no tier"}}', { status: 400 }) : ok())),
  });
  assert.equal(stepped.router, 'live+gpt-6.2-sol:fast');

  // failure, or an unusable answer: the quick draft is used, so a diagram still appears
  for (const bad of [
    () => new Response('{"error":{"message":"down"}}', { status: 500 }),
    () => new Response(JSON.stringify({ output: [{ type: 'message', content: [] }] }), { status: 200 }),
    () => new Response(JSON.stringify({ output: [{ type: 'function_call', name: 'show_diagram', arguments: '{"title":"x","items":[{"label":"one"}]}' }] }), { status: 200 }),
  ]) {
    const fallback = await routeHeard('first a then b', lesson, { env, fetchImpl: fetchImpl(bad) });
    assert.deepEqual(fallback.args, draft);
    assert.equal(fallback.router, 'live');
  }
});

test('clear spoken edits to the slide on screen run without a model round trip', async () => {
  let calls = 0;
  for (const [phrase, tool] of [
    ['Change the title to AMD and NVIDIA.', 'edit_current_slide'],
    ['Go to slide three.', 'control_deck'],
  ]) {
    const routed = await routeHeard(phrase, lesson, {env, fetchImpl: async () => {
      calls++;
      return reply([{type:'message',content:[{type:'output_text',text:'hold'}]}])();
    }});
    assert.equal(routed.tool,tool);
  }
  assert.equal(calls,0);
});
