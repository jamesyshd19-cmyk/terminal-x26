import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import test from 'node:test';
import { createDefaultSession, startServer } from '../server/index.js';

async function freePort() {
  const socket = createServer().listen(0, '127.0.0.1');
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function launch(t, studioPort, sessionPort) {
  const child = spawn(process.execPath, [fileURLToPath(new URL('./start.mjs', import.meta.url))], {
    env: { ...process.env, ONCUE_STUDIO_PORT: String(studioPort), ONCUE_PORT: String(sessionPort), ONCUE_COMPAT: 'off' },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  const exit = once(child, 'exit');
  t.after(async () => { child.kill(); await exit; });
  let log = '';
  child.stdout.on('data', chunk => { log += chunk; });
  child.stderr.on('data', chunk => { log += chunk; });
  const studio = 'http://127.0.0.1:' + studioPort;
  for (let i = 0; i < 80; i++) {
    if (child.exitCode !== null) assert.fail(log);
    if (await fetch(studio + '/studio/').then(res => res.ok, () => false)) return { studio, child, exit };
    await delay(50);
  }
  assert.fail('Studio did not start. ' + log);
}

async function firstFrame(studio) {
  const stop = new AbortController();
  const response = await fetch(studio + '/events', { signal: AbortSignal.any([stop.signal, AbortSignal.timeout(2000)]) });
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let data = '';
  try {
    while (!data.includes('\n\n')) {
      const { value, done } = await reader.read();
      if (done) throw Error('Missing snapshot');
      data += value;
    }
    return JSON.parse(data.split('\n').find(line => line.startsWith('data: ')).slice(6));
  } finally { stop.abort(); }
}

test('launcher starts the seven-tool session on the adapter port and relays its snapshot', async t => {
  const studioPort = await freePort(), sessionPort = await freePort();
  const { studio } = await launch(t, studioPort, sessionPort);
  const api = 'http://127.0.0.1:' + sessionPort;
  const native = await (await fetch(api + '/api/snapshot')).json();
  const initial = await firstFrame(studio);
  assert.equal(initial.revision, 0);
  assert.equal(initial.sessionId, native.sessionId);
  assert.deepEqual(Object.keys(initial).sort(), ['revision', 'sessionId', 'slide', 'source']);
  const result = await (await fetch(api + '/api/action', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tool:'query_data', actionId:'port-check', via:'voice', args: { metric:'no_show_rate', groupBy:'ticket_type' } })
  })).json();
  assert.equal(result.status, 'applied');
  const changed = await firstFrame(studio);
  assert.equal(changed.sessionId, initial.sessionId);
  assert.equal(changed.source, 'voiceos');
  assert.match(changed.slide.body, /30%/);
});

test('launcher preserves external sessions and forwards a new session identity after restart', async t => {
  const studioPort = await freePort(), sessionPort = await freePort();
  const run = () => startServer({ port: sessionPort, session: createDefaultSession({ findPhoto: null, findStat: null }) });
  let running = await run();
  t.after(() => running.close());
  const { studio, child, exit } = await launch(t, studioPort, sessionPort);
  const before = await firstFrame(studio);
  assert.equal(before.sessionId, running.session.snapshot().sessionId);
  await running.close();
  assert.equal((await fetch(studio + '/events')).status, 503);
  running = await run();
  const after = await firstFrame(studio);
  assert.notEqual(after.sessionId, before.sessionId);
  child.kill(); await exit;
  assert.equal((await fetch('http://127.0.0.1:' + sessionPort + '/api/state')).status, 200);
});

test('Studio projects a sourced statistic and moves the reading highlight without removing manual highlights', async t => {
  const session = createDefaultSession({ findPhoto: null, findStat: async () => ({
    value: '42', unit: 'samples', label: 'Synthetic sample count', year: '2026',
    headline: 'Rehearsal data', sourceTitle: 'Fixture source', sourceUrl: 'https://example.org/fixture'
  }) });
  const running = await startServer({ port: 0, session });
  t.after(() => running.close());
  const { studio } = await launch(t, await freePort(), running.port);
  let id = 0;
  async function apply(tool, args) {
    assert.equal((await session.dispatch({ actionId:String(++id), tool, args, via:'voice' })).status, 'applied');
    return (await firstFrame(studio)).slide;
  }
  const body = 'Sound travels. An echo returns.';
  await apply('show_slide', { topic:'echoes', headline:'Echoes', body, example:'Clapping in a hall.' });
  const formatted = await apply('format_text', { phrase:'echo', mark:'highlight' });
  const first = await apply('spotlight', { move:'start' });
  const marked = slide => slide.marks.map(m => slide.body.slice(m.start,m.end));
  assert.deepEqual(marked(first), ['echo', 'Sound travels.']);
  const second = await apply('spotlight', { move:'next' });
  assert.deepEqual(marked(second), ['echo', 'An echo returns.']);
  assert.deepEqual((await apply('spotlight', { move:'clear' })).marks, formatted.marks);
  const stat = await apply('quick_stat', { question:'How many samples?' });
  assert.match(stat.body, /Sound travels/);
  assert.match(stat.body, /42 samples/);
  assert.match(stat.body, /Synthetic sample count/);
  assert.match(stat.body, /2026/);
  assert.match(stat.example, /Fixture source/);
  assert.match(stat.example, /https:\/\/example\.org\/fixture/);
});

test('companion proxies owner-scoped deck commands and rejects cross-origin arming',async t=>{
  const sessionPort=await freePort();
  const {studio}=await launch(t,await freePort(),sessionPort);
  const send=(url,data,origin)=>fetch(url,{method:'POST',headers:{'content-type':'application/json',origin},body:JSON.stringify(data)});
  const request=(name,data)=>send(studio+'/api/studio/'+name,data,studio).then(res=>res.json());
  assert.equal((await send(studio+'/api/studio/arm',{},'http://localhost:9999')).status,403);
  const {token,sessionId}=await request('arm',{});
  assert.ok(token);
  const pending=send('http://127.0.0.1:'+sessionPort+'/api/action',
    {tool:'control_deck',args:{action:'select_slide',slide:2}},'http://127.0.0.1:'+sessionPort).then(res=>res.json());
  const {command}=await request('poll',{token});
  assert.equal(command.sessionId,sessionId);
  assert.equal(command.args.slide,2);
  assert.equal((await request('ack',{token,id:command.id,status:'applied',message:'Slide 2 selected.'})).ok,true);
  assert.equal((await pending).message,'Slide 2 selected.');
  assert.equal((await request('disarm',{token})).ok,true);
});

test('hands-free final travels through the companion and waits for the presented deck edit', async t=>{
  const engine=await startServer({port:0,session:createDefaultSession({findPhoto:null}),
    hear:async text=>({tool:'edit_current_slide',args:{headline:text}})});
  t.after(()=>engine.close());
  const {studio}=await launch(t,await freePort(),engine.port);
  const post=(method,data,origin=studio)=>fetch(studio+'/api/studio/'+method,{method:'POST',
    headers:{'content-type':'application/json',origin},body:JSON.stringify(data)});
  const lease=await (await post('arm',{})).json();
  const cue={...lease,id:crypto.randomUUID(),text:'Processor comparison'};
  assert.equal((await post('hear',cue,'https://other.example')).status,403);
  const pending=post('hear',cue);
  const {command}=await (await post('poll',{token:lease.token})).json();
  assert.equal(command.tool,'edit_current_slide');
  assert.equal(command.args.headline,cue.text);
  await post('ack',{token:lease.token,id:command.id,status:'applied',message:'Studio changed the heading.'});
  assert.deepEqual(await (await pending).json(),{status:'applied'});
});
