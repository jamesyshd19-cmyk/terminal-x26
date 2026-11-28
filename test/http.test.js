import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startServer, createDefaultSession } from '../server/index.js';
import { routeOffline } from '../server/router.js';

let running;
let base;

before(async () => {
  const session = createDefaultSession({
    findPhoto: null, // tests never touch the network
    findStat: null,
    writeSlide: async ({ question, audience }) => ({
      headline: question,
      body: `In 1998, the ump made the call. Written for ${audience || 'everyone'}.`,
      example: 'An example.',
      writer: 'offline',
    }),
  });
  running = await startServer({ port: 0, session, route: async (text, ctx) => routeOffline(text, ctx) });
  base = `http://127.0.0.1:${running.port}`;
});

after(async () => {
  await running.close();
});

const post = (path, body, headers = {}) =>
  fetch(base + path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });

test('pages and static files are served', async () => {
  const snapshot = await (await fetch(`${base}/api/snapshot`)).json();
  assert.equal(snapshot.revision, 0);
  assert.equal((await fetch(`${base}/web/../package.json`)).status, 404);
  // an encoded slash survives URL normalisation; the server must refuse to leave web/
  assert.equal((await fetch(`${base}/web/..%2Fpackage.json`)).status, 403);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
});

test('an action reaches the snapshot and the event stream', async () => {
  const controller = new AbortController();
  const stream = await fetch(`${base}/api/events`, { signal: controller.signal });
  assert.match(stream.headers.get('content-type'), /text\/event-stream/);
  const reader = stream.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  const nextSnapshot = async () => {
    for (;;) {
      const end = buffer.indexOf('\n\n');
      if (end !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const data = frame.split('\n').find((l) => l.startsWith('data: '));
        if (data) return JSON.parse(data.slice(6));
        continue;
      }
      const { value, done } = await reader.read();
      if (done) throw new Error('stream ended');
      buffer += decoder.decode(value, { stream: true });
    }
  };
  assert.equal((await nextSnapshot()).revision, 0);

  const outcome = await (
    await post('/api/action', { actionId: 'h-1', tool: 'show_slide', args: { topic: 'What is marketing?', audience: 'kids' }, via: 'voice' })
  ).json();
  assert.equal(outcome.status, 'applied');
  assert.equal(outcome.revision, 1);

  const pushed = await nextSnapshot();
  assert.equal(pushed.revision, 1);
  assert.equal(pushed.slide.blocks[0].text, 'What is marketing?');
  assert.equal(pushed.log.at(-1).via, 'voice');
  controller.abort();

  // a refreshed window gets the same slide
  const snapshot = await (await fetch(`${base}/api/snapshot`)).json();
  assert.deepEqual(snapshot.slide, pushed.slide);
});

test('free-text cues are routed to tools', async () => {
  const hl = await (await post('/api/cue', { text: "highlight 'ump'" })).json();
  assert.equal(hl.routed.tool, 'format_text');
  assert.equal(hl.outcome.status, 'applied');
  const q = await (await post('/api/cue', { text: 'Oh, so what is the actual point of an MCP?' })).json();
  assert.equal(q.routed.tool, 'show_slide');
  assert.equal(q.outcome.status, 'applied');
  const snapshot = await (await fetch(`${base}/api/snapshot`)).json();
  assert.equal(snapshot.slide.blocks[0].text, 'Oh, so what is the actual point of an MCP?');
  assert.equal(snapshot.slide.audience, 'kids');
  assert.equal(snapshot.log.at(-1).text, 'Oh, so what is the actual point of an MCP?');
  assert.equal(snapshot.log.at(-1).via, 'typed');
});

test('bad requests are refused cleanly', async () => {
  // a malformed request path must not take the server down mid-talk
  const net = await import('node:net');
  const rawGet = (path, host) =>
    new Promise((resolve, reject) => {
      const socket = net.connect(running.port, '127.0.0.1', () =>
        socket.write(`GET ${path} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`),
      );
      let data = '';
      socket.on('data', (chunk) => (data += chunk));
      socket.on('end', () => resolve(data));
      socket.on('error', reject);
    });
  assert.match(await rawGet('//', '127.0.0.1'), /^HTTP\/1\.1 (400|404)/);
  assert.equal((await fetch(`${base}/api/snapshot`)).status, 200);
  // a foreign Host header (DNS rebinding) is refused
  assert.match(await rawGet('/api/snapshot', 'evil.example'), /^HTTP\/1\.1 403/);
  assert.equal((await post('/api/action', '{not json')).status, 400);
  assert.equal((await post('/api/cue', { text: '   ' })).status, 400);
  assert.equal((await post('/api/action', { tool: 'undo' }, { origin: 'https://evil.example' })).status, 403);
  const unknown = await (await post('/api/action', { actionId: 'h-9', tool: 'nope', args: {} })).json();
  assert.equal(unknown.status, 'failed');
  const big = await post('/api/cue', JSON.stringify({ text: 'x'.repeat(70 * 1024) })).catch(() => null);
  assert.ok(big === null || big.status === 413);
});

test('the mvp/ contract is accepted: arguments envelope, voice route, state and events', async () => {
  const shown = await (
    await post('/api/voiceos/action', {
      tool: 'show_slide',
      arguments: { title: 'How echoes travel', body: 'Sound bounces off a wall and comes back. The wall is far, so it arrives late.', example: 'Shout in a canyon.', audience: 'kids' },
      actionId: 'mvp-1',
    })
  ).json();
  assert.equal(shown.ok, true);
  assert.equal(shown.status, 'applied');
  assert.equal(shown.snapshot.slide.title, 'How echoes travel');
  assert.equal(shown.snapshot.source, 'voiceos');

  // supplied wording is used as written, not rewritten
  const snap = await (await fetch(`${base}/api/snapshot`)).json();
  assert.equal(snap.slide.writer, 'caller');
  assert.equal(snap.slide.blocks[1].text, 'Sound bounces off a wall and comes back. The wall is far, so it arrives late.');
  assert.equal(snap.log.at(-1).via, 'voice');

  const twice = await (await post('/api/voiceos/action', { tool: 'format_text', arguments: { phrase: 'wall', mark: 'bold' }, actionId: 'mvp-2' })).json();
  assert.equal(twice.ok, false);
  assert.equal(twice.status, 'needs_clarification');
  const second = await (
    await post('/api/voiceos/action', { tool: 'format_text', arguments: { phrase: 'wall', mark: 'bold', occurrence: 2 }, actionId: 'mvp-3' })
  ).json();
  assert.equal(second.ok, true);
  assert.deepEqual(second.snapshot.slide.marks, [{ field: 'body', start: 45, end: 49, mark: 'bold' }]);

  const state = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(state, second.snapshot);

  const controller = new AbortController();
  const events = await fetch(`${base}/events`, { signal: controller.signal });
  const { value } = await events.body.getReader().read();
  const first = new TextDecoder().decode(value);
  assert.match(first, /^retry: 1000\ndata: \{"revision"/);
  controller.abort();

  // browsers may not use the adapter route, and foreign Host headers are refused
  assert.equal((await post('/api/voiceos/action', { tool: 'undo', arguments: {}, actionId: 'mvp-4' }, { origin: base })).status, 403);
  const undo = await (await post('/api/action', { tool: 'undo', arguments: {}, actionId: 'mvp-5' }, { origin: base })).json();
  assert.equal(undo.ok, true);
  assert.deepEqual(undo.snapshot.slide.marks, []);
});

test('photo subjects are derived only from short concrete topics', async () => {
  const { photoSubject } = await import('../server/index.js');
  assert.equal(photoSubject('What is a lemonade stand?'), 'lemonade stand');
  assert.equal(photoSubject('Oh, so what is the actual point of an MCP?'), 'mcp');
  assert.equal(photoSubject('Tell me about the Golden Gate Bridge'), 'golden gate bridge');
  assert.equal(photoSubject('Why do so many startups fail in their first two years of trading?'), '');
  assert.equal(photoSubject(''), '');
});

test('MCP over HTTP: handshake, tool list, a tool call, notifications and errors', async () => {
  const rpc = async (body, headers = {}) => {
    const res = await post('/mcp', body, { accept: 'application/json, text/event-stream', ...headers });
    return { status: res.status, json: res.status === 200 || res.status === 400 || res.status === 403 ? await res.json() : null };
  };
  const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '0' } } });
  assert.equal(init.status, 200);
  assert.equal(init.json.result.protocolVersion, '2025-06-18');
  assert.ok(init.json.result.capabilities.tools);
  assert.equal((await rpc({ jsonrpc: '2.0', method: 'notifications/initialized' })).status, 202);

  const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.deepEqual(list.json.result.tools.map((t) => t.name), ['show_slide', 'edit_current_slide', 'format_text', 'spotlight', 'query_data', 'show_chart', 'show_diagram', 'set_style', 'adjust_slide', 'add_point', 'add_image', 'quick_stat', 'undo', 'resume', 'control_deck']);

  const call = await rpc({ jsonrpc: '2.0', id: 'c1', method: 'tools/call', params: { name: 'query_data', arguments: { metric: 'no-shows', groupBy: 'ticket type' } } });
  assert.equal(call.json.id, 'c1');
  assert.equal(call.json.result.isError, false);
  assert.match(call.json.result.content[0].text, /30% vs 10%/);
  const snap = await (await fetch(`${base}/api/snapshot`)).json();
  assert.equal(snap.slide.kind, 'comparison');
  assert.equal(snap.log.at(-1).via, 'voice');

  // adjust_slide changes how the slide looks without replacing it
  const adjusted = await rpc({ jsonrpc: '2.0', id: 'a1', method: 'tools/call', params: { name: 'adjust_slide', arguments: { background: 'blue', text_align: 'center' } } });
  assert.equal(adjusted.json.result.isError, false);
  assert.match(adjusted.json.result.content[0].text, /^Adjusted: /);
  const looked = await (await fetch(`${base}/api/snapshot`)).json();
  assert.deepEqual(looked.backdrop, { color: '#1d4ed8', ink: 'light' });
  assert.deepEqual(looked.slide.look, { align: { all: 'center' } });
  assert.equal(looked.slide.slideId, snap.slide.slideId);
  assert.equal(looked.revision, snap.revision + 1);
  const legacy = await (await fetch(`${base}/api/state`)).json();
  assert.deepEqual(legacy.backdrop, looked.backdrop);
  assert.deepEqual(legacy.slide.look, looked.slide.look);
  await rpc({ jsonrpc: '2.0', id: 'a2', method: 'tools/call', params: { name: 'adjust_slide', arguments: { reset: true } } });
  assert.equal((await (await fetch(`${base}/api/snapshot`)).json()).backdrop, null);

  const refuse = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'query_data', arguments: { filters: ['Monday'] } } });
  assert.equal(refuse.json.result.isError, false);
  assert.match(refuse.json.result.content[0].text, /Saturday/);

  assert.equal((await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).json.error.code, -32602);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 5, method: 'bogus/method' })).json.error.code, -32601);
  assert.equal((await rpc('{broken')).json.error.code, -32700);
  const batch = await rpc([{ jsonrpc: '2.0', id: 6, method: 'ping' }, { jsonrpc: '2.0', method: 'notifications/x' }, { jsonrpc: '2.0', id: 7, method: 'tools/list' }]);
  assert.deepEqual(batch.json.map((r) => r.id), [6, 7]);
  assert.equal((await rpc({ jsonrpc: '2.0', id: 8, method: 'ping' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await fetch(`${base}/mcp`)).status, 405);
});

test('hands-free: heard sentences act, hold quietly, add to the slide, and do not flip slides twice', async () => {
  const { startServer: start, createDefaultSession: makeSession } = await import('../server/index.js');
  const session = makeSession({
    findPhoto: async (q) => ({ url: `/media/${q.replace(/ /g, '-')}.jpg`, alt: q, credit: 'Photo: example.com', sourceUrl: 'https://example.com' }),
    findStat: async () => ({ value: '7.5', unit: 'hours a day', label: 'Teen screen time', year: '2025', headline: 'Screen time', sourceTitle: 'Example', sourceUrl: 'https://example.org/x' }),
    writeSlide: async () => ({ headline: 'unused', body: 'unused.', example: '', writer: 'offline' }),
  });
  const seen = [];
  // a scripted stand-in for the model: maps what was heard to a decision
  const hear = async (text, snapshot, extra) => {
    seen.push({ text, hadSlide: Boolean(snapshot.slide), recent: extra.recent.slice() });
    if (/hamburgers/.test(text)) return { tool: 'show_slide', args: { topic: 'how hamburgers beat cheeseburgers', headline: 'Why hamburgers beat cheeseburgers', body: 'Fans say a plain hamburger lets the beef speak. It is simpler and lighter.', image_queries: ['hamburger'] }, router: 'live' };
    if (/fries/.test(text)) return { tool: 'show_slide', args: { topic: 'fries', headline: 'Fries', body: 'Fries are fried potatoes.' }, router: 'live' };
    if (/statistic/.test(text)) return { tool: 'quick_stat', args: { question: text }, router: 'live' };
    if (/picture/.test(text)) return { tool: 'add_image', args: { queries: ['cheeseburger', 'grill'] }, router: 'live' };
    return { tool: null, hold: true, router: 'live' };
  };
  const live = await start({ port: 0, session, hear, slideCooldownMs: 60_000 });
  const say = async (text) => (await fetch(`http://127.0.0.1:${live.port}/api/hear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text }) })).json();
  try {
    const hello = await say('Good morning everyone.');
    assert.equal(hello.routed, null);
    assert.equal(hello.outcome.status, 'held');
    assert.equal(session.snapshot().slide, null);

    const burger = await say('And looking at this text here on how hamburgers beat cheeseburgers');
    assert.equal(burger.routed.tool, 'show_slide');
    assert.equal(burger.outcome.status, 'applied');
    await new Promise((resolve) => setTimeout(resolve, 20)); // the photo joins a moment later
    let snap = session.snapshot();
    assert.equal(snap.slide.blocks[0].text, 'Why hamburgers beat cheeseburgers');
    assert.equal(snap.slide.writer, 'caller');
    assert.deepEqual(snap.slide.images.map((i) => i.url), ['/media/hamburger.jpg']);
    assert.equal(snap.log.at(-1).via, 'mic');
    assert.equal(snap.log.at(-1).text, 'And looking at this text here on how hamburgers beat cheeseburgers');

    // a second new slide straight after the first is held
    const fries = await say('and fries are great too');
    assert.equal(fries.outcome.status, 'held');
    assert.equal(session.snapshot().slide.blocks[0].text, 'Why hamburgers beat cheeseburgers');

    // ...unless the sentence came from a held key, which is a deliberate cue
    const deliberate = await (await fetch(`http://127.0.0.1:${live.port}/api/hear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: 'and fries are great too', deliberate: true }) })).json();
    assert.equal(deliberate.outcome.status, 'applied');
    assert.equal(session.snapshot().slide.blocks[0].text, 'Fries');
    await session.dispatch({ actionId: 'undo-fries', tool: 'undo', args: {}, via: 'test' });

    // a figure and photos join the slide that is showing
    assert.match((await say('there is a statistic on how many burgers we eat')).outcome.message, /^Added to the slide: 7\.5 hours a day/);
    assert.match((await say('here is a picture of both')).outcome.message, /Added 2 photos/);
    snap = session.snapshot();
    assert.equal(snap.slide.kind, 'lesson');
    assert.equal(snap.slide.stat.value, '7.5');
    assert.equal(snap.slide.images.length, 3);

    // each sentence was routed with the earlier ones as context, in order
    assert.deepEqual(seen.at(-1).recent, ['and fries are great too', 'and fries are great too', 'there is a statistic on how many burgers we eat']);
    assert.equal((await fetch(`http://127.0.0.1:${live.port}/api/hear`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"text":"  "}' })).status, 400);
    assert.equal((await fetch(`http://127.0.0.1:${live.port}/api/hear`, { method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://evil.example' }, body: '{"text":"x y"}' })).status, 403);
  } finally {
    await live.close();
  }
});

test('a diagram that arrives from VoiceOS is redrawn first; other routes and other tools are not', async () => {
  const { startServer: start, createDefaultSession: makeSession } = await import('../server/index.js');
  const session = makeSession({ findPhoto: null, findStat: null, writeSlide: async () => ({ headline: 'h', body: 'b.', example: '', writer: 'offline' }) });
  const seen = [];
  const redrawDiagram = async (args, snapshot) => {
    seen.push({ args, hadSnapshot: typeof snapshot.revision === 'number' });
    return { title: 'How marketing works', kind: 'cycle', items: [{ label: 'Ask' }, { label: 'Make' }, { label: 'Tell' }, { label: 'Listen' }] };
  };
  const live = await start({ port: 0, session, redrawDiagram });
  const base = `http://127.0.0.1:${live.port}`;
  const call = (name, args) =>
    fetch(`${base}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }).then((r) => r.json());
  try {
    const draft = { title: 'How it works', kind: 'flow', items: [{ label: 'Ask' }, { label: 'Make' }] };
    const reply = await call('show_diagram', draft);
    assert.equal(reply.result.isError, false);
    assert.deepEqual(seen, [{ args: draft, hadSnapshot: true }]);
    let slide = session.snapshot().slide;
    assert.equal(slide.diagram.kind, 'cycle');
    assert.equal(slide.diagram.items.length, 4);
    assert.equal(session.snapshot().log.at(-1).via, 'voice');

    // another tool from VoiceOS is passed straight through
    await call('set_style', { style: 'midnight' });
    assert.equal(seen.length, 1);
    assert.equal(session.snapshot().style, 'midnight');

    // a diagram sent by a non-voice route is used as given
    await fetch(`${base}/api/action`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ actionId: 'typed-dg', tool: 'show_diagram', args: draft, via: 'typed' }) });
    assert.equal(seen.length, 1);
    assert.equal(session.snapshot().slide.diagram.kind, 'flow');
  } finally {
    await live.close();
  }
});

test('VoiceOS is told to change the slide and stay silent: instructions, the catch-all tool, and every tool result', async () => {
  const rpc = async (body) => (await post('/mcp', body)).json();
  const init = await rpc({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {} } });
  const text = init.result.instructions;
  assert.match(text, /^STAGE RULE/);
  assert.match(text, /Never answer in speech or text/);
  assert.match(text, /every turn must end with exactly one of these tool calls/);
  assert.match(text, /If you are unsure which tool fits, use show_slide/);
  assert.match(text, /say nothing and write nothing/);
  assert.doesNotMatch(text, /call no tool/);

  const list = await rpc({ jsonrpc: '2.0', id: 2, method: 'tools/list' });
  assert.match(list.result.tools.find((t) => t.name === 'show_slide').description, /^STAGE RULE: .*never answer in speech or text/);

  const done = await rpc({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'show_slide', arguments: { topic: 'what happened with tides', headline: 'What makes tides', body: 'The moon pulls on the sea. The water rises toward it.' } } });
  assert.match(done.result.content[0].text, /New slide: “What makes tides”/);
  assert.match(done.result.content[0].text, /Do not say or write anything in reply\.$/);
  const refused = await rpc({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'format_text', arguments: { phrase: 'volcano' } } });
  assert.match(refused.result.content[0].text, /not on this slide/);
  assert.match(refused.result.content[0].text, /Do not reply to the user/);
  assert.equal(refused.result.isError, false);
});
