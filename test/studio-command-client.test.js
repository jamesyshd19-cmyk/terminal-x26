import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {createCommandOwner} from '../studio/command-client.mjs';

function deferred() {
  let resolve, reject;
  const promise = new Promise((yes,no)=>{resolve=yes;reject=no;});
  return {resolve,reject,promise};
}
const command = (overrides={}) => ({tool:'control_deck', args:{action:'delete_slides',slides:[3,4]}, id:'cmd1',sessionId:'session',expiresAt:Date.now()+8000,...overrides});

function fixture(onCommand) {
  const requests = [];
  const owner = createCommandOwner({onCommand,onState:()=>{},request:(route,body)=>{
    const next = deferred();
    requests.push({route,body,...next});
    return next.promise;
  }});
  return {owner,requests};
}

test('read-only owner never polls; a pending arm is released if disconnected before the reply', async () => {
  const {owner,requests} = fixture(assert.fail);
  await tick();
  assert.deepEqual(requests,[]);
  owner.arm();
  owner.stop();
  requests[0].resolve({token:'local-only',sessionId:'session'});
  await tick();
  assert.deepEqual(requests.map(x=>x.route),['arm','disarm']);
});

test('acknowledges the editor result, rejects stale or unknown operations and invalidates pending callbacks on stop', async () => {
  const result = deferred();
  let context, calls = 0;
  const {owner,requests} = fixture((cmd,ctx)=>{calls++;context=ctx;return result.promise;});
  owner.arm();
  requests[0].resolve({token:'tok',sessionId:'session'});
  await tick();
  for (const invalid of [{expiresAt:Date.now()-1},{tool:'arbitrary'},{sessionId:'previous'}]) {
    requests.at(-1).resolve({command:command(invalid)});
    await tick();
    assert.equal(calls,0);
    assert.equal(requests.at(-1).body.status,'failed');
    requests.at(-1).resolve({});
    await tick();
  }
  requests.at(-1).resolve({command:command({id:'valid'})});
  await tick();
  assert.equal(context.isCurrent(),true);
  assert.equal(requests.at(-1).route,'poll');
  result.resolve({status:'needs_clarification',message:'Choose a slide.'});
  await tick();
  assert.deepEqual(requests.at(-1).body,{token:'tok',id:'valid',status:'needs_clarification',message:'Choose a slide.'});
  owner.stop();
  assert.equal(context.isCurrent(),false);
});

test('a busy owner may arm again after fresh consent', async () => {
  const {owner,requests} = fixture(assert.fail);
  owner.arm(); requests[0].reject(new Error('Another Studio is connected.'));
  await tick(); owner.arm();
  requests[1].resolve({token:'new',sessionId:'session'});
  await tick();
  assert.deepEqual(requests.map(x=>x.route),['arm','arm','poll']);
  owner.stop();
});

function browser(t,origin) {
  const listeners = new Map(), storage = new Map(), messages = [];
  const popup = {closed:false,close(){this.closed=true;},postMessage:(data,target)=>messages.push({data,target})};
  const window = {open:()=>popup,confirm:()=>false,
    addEventListener:(key,fn)=>listeners.set(key,fn),removeEventListener:(key,fn)=>{if (listeners.get(key)===fn) listeners.delete(key);}};
  for (const [key,value] of Object.entries({window,location:{origin},
    sessionStorage:{getItem:key=>storage.get(key)??null,setItem:(k,v)=>storage.set(k,v),removeItem:key=>storage.delete(key)},
    EventSource:class { close() {} }})) {
    const prior = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{value,configurable:true});
    t.after(()=>{if(prior) Object.defineProperty(globalThis,key,prior); else delete globalThis[key];});
  }
  return {window,popup,listeners,storage,messages};
}

test('declining local editing keeps live reception and automatic resume cannot acquire the owner', async t => {
  const {connectVoice,localOrigin} = await import('../studio/voice.mjs');
  const {window,storage} = browser(t,localOrigin);
  const post = t.mock.method(globalThis,'fetch');
  const confirm = t.mock.method(window,'confirm');
  const options = {onSnapshot:()=>{},onStatus:()=>{},onCommand:assert.fail};
  const stop = connectVoice(options);
  assert.equal(confirm.mock.callCount(),1);
  assert.equal(storage.get('oncue.voice.pair.v2'),'local');
  const restored = connectVoice({...options,resume:true});
  assert.equal(confirm.mock.callCount(),1);
  assert.equal(post.mock.callCount(),0);
  stop();restored();
  assert.equal(post.mock.callCount(),0);
});

test('hosted editing requires approval for this document, verifies sender and sends the actual result', async t => {
  const {connectVoice,hostedOrigin,localOrigin,messageType} = await import('../studio/voice.mjs');
  let stop;
  t.after(()=>stop?.());
  const {popup,listeners,messages,window} = browser(t,hostedOrigin);
  let nonce, runs = 0;
  window.open = url => { nonce = url.split('#')[1]; return popup; };
  stop = connectVoice({onSnapshot:()=>{},onStatus:()=>{},onCommand:async (cmd,{isCurrent,resolvePhoto})=>{
    runs++;
    const photo = await resolvePhoto({position:'left',query:'bee'});
    assert.equal(photo.status,'unavailable');
    assert.equal(isCurrent(),true);
    return {status:'failed',message:'No matching photo.'};
  }});
  let clientId;
  const dispatch = (action,extra={},event={}) => listeners.get('message')({
    origin:localOrigin,source:popup,data:{type:messageType,nonce,clientId,action,...extra},...event});
  dispatch('ready');
  clientId = messages.at(-1).data.clientId;
  const cmd = command({tool:'edit_current_slide'});
  dispatch('editing',{sessionId:'session'});
  dispatch('accepted');
  dispatch('command',{command:cmd});
  assert.equal(runs,0);
  for (const [extra,event] of [[{clientId:'old'},{}],[{nonce:'wrong'},{}],[{},{source:{}}],[{},{origin:hostedOrigin}]]) {
    dispatch('editing',{sessionId:'session',...extra},event);
    dispatch('command',{command:cmd});
    assert.equal(runs,0);
  }
  dispatch('editing',{sessionId:'session'});
  dispatch('command',{command:cmd});
  assert.equal(runs,1);
  assert.equal(messages.at(-1).data.action,'request-photo');
  dispatch('photo',{id:cmd.id,position:'left',photo:{position:'left',query:'bee',status:'unavailable'}});
  await tick();
  const ack = messages.at(-1);
  assert.equal(ack.target,localOrigin);
  assert.deepEqual(ack.data.result,{status:'failed',message:'No matching photo.'});
  dispatch('command',{command:cmd});
  listeners.get('pagehide')();
  listeners.get('pageshow')();
  dispatch('command',{command:command({id:'fresh'})});
  assert.equal(runs,1);
});

test('rearming on an opted-in refresh waits until the preceding owner releases its lease', async () => {
  const {owner,requests} = fixture(assert.fail);
  owner.arm();
  requests[0].resolve({token:'first',sessionId:'native'});
  await tick();
  owner.stop();
  const disarm = requests.at(-1);
  assert.equal(disarm.route,'disarm');
  owner.arm();
  await tick();
  assert.equal(requests.filter(r=>r.route==='arm').length,1);
  disarm.resolve({ok:true});
  await tick();
  assert.equal(requests.at(-1).route,'arm');
  owner.stop();
  requests.at(-1).resolve({token:'second',sessionId:'native'});
  await tick();
  assert.equal(requests.at(-1).route,'disarm');
});
