import test from 'node:test';
import assert from 'node:assert/strict';
import { createHandsFree, muteKey } from './hands-free.mjs';

const tick = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };

function harness({permission='prompt', saved={}, userAgent='Chrome', getUserMedia, supported=true, autoStart=true} = {}) {
  let time = 0, nextTimer = 0;
  const timers = new Map(), made = [], states = [], values = new Map(Object.entries(saved));
  const calls = {media:0, stopped:0};
  class Recognition {
    constructor() { made.push(this); this.starts = this.stops = this.aborts = 0; }
    start() { this.starts++; if (autoStart) this.onstart(); }
    stop() { this.stops++; }
    abort() { this.aborts++; }
  }
  const doc = Object.assign(new EventTarget(),{visibilityState:'visible'});
  const win = new EventTarget();
  const status = Object.assign(new EventTarget(),{state:permission});
  const navigator = {
    userAgent, language:'en-CA', permissions:{query:async () => status},
    mediaDevices:{getUserMedia:async options => {
      calls.media++;
      if (getUserMedia) return getUserMedia(options);
      return {getTracks:() => [{stop:() => calls.stopped++}]};
    }}
  };
  const mic = createHandsFree({
    Recognition:supported ? Recognition : undefined, window:win, document:doc, navigator,
    storage:{getItem:k => values.get(k) ?? null,setItem:(k,v) => values.set(k,v),removeItem:k => values.delete(k)},
    setTimeout:(fn,ms) => { timers.set(++nextTimer,{fn,at:time+ms}); return nextTimer; },
    clearTimeout:id => timers.delete(id), now:() => time, onState:s => states.push(s)
  });
  async function advance(ms) {
    const end = time + ms;
    for (;;) {
      const due = [...timers].filter(([,t]) => t.at <= end).sort((a,b) => a[1].at-b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      time = due[1].at;
      due[1].fn();
      await tick();
    }
    time = end;
  }
  return {mic,made,states,values,calls,doc,win,advance,status,
    state:() => states.at(-1), last:() => made.at(-1),
    visibility(value) { doc.visibilityState = value; doc.dispatchEvent(new Event('visibilitychange')); }};
}
const results = (...items) => ({results:items.map(([transcript,isFinal]) => Object.assign([{transcript}],{isFinal}))});
const sent = () => { const list = []; return {list,send:text => { list.push(text); }}; };

test('unpaired tab asks for permission, releases the stream and never captures', async () => {
  const h = harness();
  h.mic.start();
  await tick();
  assert.equal(h.calls.media,1);
  assert.equal(h.calls.stopped,1);
  assert.equal(h.made.length,0);
  assert.equal(h.state().state,'waiting');
  assert.match(h.state().message,/Connect voice/);
});

test('pairing starts listening without a click and repeats of the sender are ignored', async () => {
  const h = harness({permission:'granted'}), {send} = sent();
  h.mic.setSender(send);
  h.mic.setSender(send);
  h.mic.start();
  assert.equal(h.calls.media,0);
  assert.equal(h.made.length,1);
  assert.equal(h.last().starts,1);
  assert.equal(h.last().continuous,true);
  assert.equal(h.state().state,'listening');
});

test('only final text is sent, once per result', async () => {
  const h = harness(), {list,send} = sent();
  h.mic.setSender(send);
  h.last().onresult(results(['hello',false]));
  assert.deepEqual(list,[]);
  h.last().onresult(results([' hello there ',true]));
  h.last().onresult(results(['hello there',true],['next',false]));
  h.last().onresult(results(['hello there',true],['next one',true],['  ',true]));
  await tick();
  assert.deepEqual(list,['hello there','next one']);
});

test('a pause stops recognition to finish the utterance, then listening resumes', async () => {
  const h = harness(), {list,send} = sent();
  h.mic.setSender(send);
  const first = h.last();
  first.onresult(results(['show revenue',false]));
  await h.advance(800);
  first.onresult(results(['show revenue',false]));   // unchanged repeats do not postpone it
  await h.advance(300);
  assert.equal(first.stops,1);
  first.onresult(results(['show revenue',true]));
  first.onend();
  await h.advance(200);
  assert.deepEqual(list,['show revenue']);
  assert.equal(h.made.length,2);
});

test('a stop that never ends is abandoned without sending interim text', async () => {
  const h = harness(), {list,send} = sent();
  h.mic.setSender(send);
  const first = h.last();
  first.onresult(results(['half a thought',false]));
  await h.advance(4100);
  assert.equal(first.aborts,1);
  assert.match(h.state().message,/say it again/);
  await h.advance(300);
  assert.equal(h.made.length,2);
  first.onresult(results(['half a thought',true]));
  assert.deepEqual(list,[]);
});

test('losing or replacing pairing discards speech in progress', async () => {
  const h = harness(), one = sent(), two = sent();
  h.mic.setSender(one.send);
  const first = h.last();
  first.onresult(results(['stale',false]));
  h.mic.setSender(null);
  assert.equal(first.aborts,1);
  assert.match(h.state().message,/wasn’t sent/);
  first.onresult(results(['stale',true]));
  h.mic.setSender(two.send);
  await tick();
  first.onresult(results(['stale',true]));
  first.onend();
  const second = h.last();
  h.mic.setSender(one.send);
  second.onresult(results(['also stale',true]));
  await tick();
  assert.deepEqual([...one.list,...two.list],[]);
});

test('mute persists, aborts capture, and survives reload without a permission prompt', async () => {
  const h = harness(), {list,send} = sent();
  h.mic.setSender(send);
  const first = h.last();
  h.mic.toggle();
  assert.equal(first.aborts,1);
  assert.equal(h.values.get(muteKey),'1');
  first.onresult(results(['private',true]));
  first.onend();
  await h.advance(60000);
  assert.equal(h.made.length,1);
  assert.deepEqual(list,[]);

  const reloaded = harness({saved:{[muteKey]:'1'}});
  reloaded.mic.start();
  await tick();
  reloaded.mic.setSender(send);
  assert.equal(reloaded.calls.media,0);
  assert.equal(reloaded.made.length,0);
  assert.equal(reloaded.state().state,'muted');
  reloaded.mic.toggle();
  assert.equal(reloaded.made.length,1);
  assert.equal(reloaded.values.has(muteKey),false);
});

test('muting in another tab also mutes this one', () => {
  const h = harness();
  h.mic.setSender(() => {});
  h.values.set(muteKey,'1');
  h.win.dispatchEvent(Object.assign(new Event('storage'),{key:muteKey}));
  assert.equal(h.last().aborts,1);
  assert.equal(h.state().state,'muted');
});

test('hidden and unloaded pages do not capture; returning starts one recognition', async () => {
  const h = harness();
  h.mic.setSender(() => {});
  h.visibility('hidden');
  assert.equal(h.last().aborts,1);
  await h.advance(60000);
  assert.equal(h.made.length,1);
  h.visibility('visible');
  h.visibility('visible');
  assert.equal(h.made.length,2);
  h.win.dispatchEvent(new Event('pagehide'));
  assert.equal(h.last().aborts,1);
  h.win.dispatchEvent(new Event('pageshow'));
  assert.equal(h.made.length,3);
});

test('a tab opened in the background waits to be visible before asking', async () => {
  const h = harness();
  h.doc.visibilityState = 'hidden';
  h.mic.start();
  await tick();
  assert.equal(h.calls.media,0);
  h.visibility('visible');
  await tick();
  assert.equal(h.calls.media,1);
});

test('a refusal that still allows prompting offers one click, started synchronously', async () => {
  const h = harness();
  h.mic.setSender(() => {});
  h.last().onerror({error:'not-allowed'});
  h.last().onend();
  await tick();
  await h.advance(60000);
  assert.equal(h.made.length,1);
  assert.equal(h.state().state,'gesture');
  assert.equal(h.state().label,'Enable mic');
  h.mic.toggle();
  assert.equal(h.made.length,2);
  assert.equal(h.state().state,'listening');
  assert.equal(h.values.has(muteKey),false);
});

test('denied permission is reported without a restart loop, then recovers when granted', async () => {
  const h = harness({permission:'denied'});
  h.mic.setSender(() => {});
  await tick();
  h.last().onerror({error:'not-allowed'});
  h.last().onend();
  await tick();
  await h.advance(60000);
  assert.equal(h.made.length,1);
  assert.equal(h.state().state,'blocked');
  h.status.state = 'granted';
  h.status.dispatchEvent(new Event('change'));
  assert.equal(h.made.length,2);
});

test('a start that waits for a gesture shows the fallback', async () => {
  const h = harness({autoStart:false});
  h.mic.setSender(() => {});
  assert.equal(h.state().state,'starting');
  await h.advance(4000);
  assert.equal(h.state().state,'gesture');
  h.mic.toggle();
  assert.equal(h.made[0].aborts,1);
  assert.equal(h.made.length,2);
});

test('a refused early permission request offers a click before pairing', async () => {
  let allow = false;
  const h = harness({getUserMedia:async () => {
    if (!allow) throw Object.assign(new Error(),{name:'NotAllowedError'});
    return {getTracks:() => []};
  }});
  h.mic.start();
  await tick();
  assert.equal(h.state().state,'gesture');
  allow = true;
  h.mic.toggle();
  await tick();
  assert.equal(h.state().state,'waiting');
  assert.equal(h.made.length,0);
});

test('repeated service errors back off', async () => {
  const h = harness();
  h.mic.setSender(() => {});
  const fail = () => { h.last().onerror({error:'network'}); h.last().onend(); };
  fail();
  await h.advance(499);
  assert.equal(h.made.length,1);
  await h.advance(1);
  assert.equal(h.made.length,2);
  fail();
  assert.equal(h.state().state,'retrying');
  await h.advance(999);
  assert.equal(h.made.length,2);
  await h.advance(1);
  assert.equal(h.made.length,3);
});

test('ordinary silence restarts quickly', async () => {
  const h = harness();
  h.mic.setSender(() => {});
  for (let i = 0; i < 4; i++) {
    await h.advance(8000);
    h.last().onerror({error:'no-speech'});
    h.last().onend();
    await h.advance(200);
  }
  assert.equal(h.made.length,5);
});

test('send failures are shown for rejected, false and failed results', async () => {
  for (const send of [async () => { throw new Error('Pairing expired.'); },async () => false,
    async () => ({ok:false}),() => ({status:'failed',message:'Engine unavailable.'})]) {
    const h = harness();
    h.mic.setSender(send);
    h.last().onresult(results(['hello',true]));
    await tick();
    assert.match(h.state().message,/didn’t go through/);
    assert.equal(h.made.length,1);
  }
});

test('held and unclear replies are not reported as changes', async () => {
  for (const [result,shown] of [[{status:'held'},/no slide change/],
    [{status:'needs_clarification',message:'Try a more specific cue.'},/more specific/]]) {
    const h = harness();
    h.mic.setSender(async () => result);
    h.last().onresult(results(['hello',true]));
    await tick();
    assert.match(h.state().message,shown);
  }
});

test('Android uses one utterance per session', () => {
  const h = harness({userAgent:'Mozilla/5.0 (Linux; Android 15) Chrome'});
  h.mic.setSender(() => {});
  assert.equal(h.last().continuous,false);
});

test('unsupported browsers are explained and never ask for the microphone', async () => {
  const h = harness({supported:false});
  h.mic.start();
  h.mic.setSender(() => {});
  h.mic.toggle();
  await tick();
  assert.equal(h.state().state,'unsupported');
  assert.equal(h.calls.media,0);
  assert.equal(h.values.size,0);
});

test('destroy aborts and detaches', async () => {
  const h = harness();
  h.mic.setSender(() => {});
  h.mic.destroy();
  assert.equal(h.last().aborts,1);
  h.visibility('visible');
  await h.advance(60000);
  assert.equal(h.made.length,1);
});
