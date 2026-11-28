import { startServer, createDefaultSession } from '../server/index.js';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';

import assert from 'node:assert/strict';
import test from 'node:test';
import { createStudioCommands } from '../server/studio-commands.js';

const edit = id => ({tool:'edit_current_slide',actionId:id,args:{headline:'Revised'}});
function setup(t, options) {
  const bridge = createStudioCommands({sessionId:'session', ...options});
  t.after(() => bridge.close());
  return bridge;
}

test('one owner, one delivery and an authenticated matching acknowledgement', async t => {
  const bridge = setup(t), {token} = await bridge.request('arm', {});
  await assert.rejects(bridge.request('arm', {}), /already/);
  const waiting = bridge.request('poll', {token});
  const first = bridge.dispatch(edit('caller-id'));
  const retry = bridge.dispatch(edit('caller-id'));
  const {command} = await waiting;
  assert.equal(command.sessionId, 'session');
  assert.deepEqual(command.args, {headline:'Revised'});
  const collision = await bridge.dispatch({...edit('caller-id'),args:{headline:'Other'}});
  assert.equal(collision.status,'failed');
  await assert.rejects(bridge.request('ack', {token:'wrong',id:command.id,status:'applied',message:'Done'}));
  await assert.rejects(bridge.request('ack', {token,id:'old',status:'applied',message:'Done'}));
  assert.equal((await bridge.dispatch(edit('other'))).status,'failed');
  await bridge.request('ack',{token,id:command.id,status:'applied',message:'Updated slide 3.'});
  assert.deepEqual(await first, await retry);
  assert.equal((await first).message, 'Updated slide 3.');
  await bridge.request('disarm',{token});
  assert.deepEqual(await bridge.dispatch(edit('caller-id')), await first);
});

test('expiry and disarm report uncertain delivery, never replay to a new client', async t => {
  const bridge = setup(t,{ttlMs:35,pollMs:3});
  const {token} = await bridge.request('arm',{});
  const dispatch = bridge.dispatch(edit('slow'));
  const {command} = await bridge.request('poll',{token});
  assert.equal((await bridge.request('poll',{token})).command,null);
  assert.equal((await dispatch).status,'failed');
  await assert.rejects(bridge.request('ack',{token,id:command.id,status:'applied',message:'Late'}));
  const second=bridge.dispatch(edit('next'));
  await bridge.request('poll',{token});
  await bridge.request('disarm',{token});
  assert.equal((await second).status,'failed');
  const next=await bridge.request('arm',{});
  assert.notEqual(next.token,token);
  assert.equal((await bridge.request('poll',next)).command,null);
});

test('a photo lookup is bound to the delivered edit, explicit subject and position', async t => {
  const bridge = setup(t,{resolvePhoto:async(position,query)=>({position,query,status:'unavailable'})});
  const {token} = await bridge.request('arm',{});
  const args = {images:[{query:'regular cheeseburger',position:'left'}]};
  const pending = bridge.dispatch({tool:'edit_current_slide',args});
  const {command:{id}} = await bridge.request('poll',{token});
  const slot = {token,id,...args.images[0]};
  await assert.rejects(bridge.request('photo',{...slot,query:'unrelated'}));
  assert.equal((await bridge.request('photo',slot)).photo.status,'unavailable');
  await assert.rejects(bridge.request('photo',slot));
  await bridge.request('ack',{token,id,status:'needs_clarification',message:'Which photo?'});
  assert.equal((await pending).status,'needs_clarification');
});

async function runStdio(port, params) {
  const child = spawn(process.execPath,[fileURLToPath(new URL('../integrations/voiceos/server.js',import.meta.url))],
    {env:{...process.env,ONCUE_PORT:String(port)},stdio:['pipe','pipe','ignore']});
  const exit = once(child,'exit');
  let output = '';
  child.stdout.on('data',chunk=>{output+=chunk;});
  child.stdin.end(JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params})+'\n');
  assert.equal((await exit)[0],0);
  return JSON.parse(output).result;
}

test('MCP HTTP and stdio receive the Studio result while native actions remain responsive', async t => {
  const running = await startServer({port:0,session:createDefaultSession({findPhoto:null})});
  t.after(()=>running.close());
  const base = 'http://127.0.0.1:'+running.port;
  const post = async(path,body,headers={})=>fetch(base+path,{method:'POST',
    headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)});
  const call = async(path,body)=>(await post(path,body)).json();
  const request = (op,body)=>call('/api/studio/'+op,body);
  const params = {name:'control_deck',arguments:{action:'delete_slides',slides:[3,4]}};
  const rpc = {jsonrpc:'2.0',id:1,method:'tools/call',params};
  const noStudio = (await call('/mcp',rpc)).result;
  assert.equal(noStudio.isError,true);
  assert.match(noStudio.content[0].text,/Studio/);
  assert.equal((await post('/api/studio/arm',{},{origin:'https://example.org'})).status,403);
  assert.equal((await post('/api/studio/arm',{},{'content-type':'text/plain'})).status,415);
  const {token} = await request('arm',{});
  const foreign = await post('/mcp',rpc,{origin:'http://localhost:9999'});
  assert.equal((await foreign.json()).result.isError,true);
  for (const start of [()=>call('/mcp',rpc).then(resp=>resp.result),()=>runStdio(running.port,params)]) {
    const result = start();
    const {command} = await request('poll',{token});
    assert.deepEqual(command.args,params.arguments);
    const action = await call('/api/action',{tool:'show_slide',args:{topic:'Wave',headline:'Waves',body:'Water moves.'}});
    assert.equal(action.status,'applied');
    await request('ack',{id:command.id,token,status:'applied',message:'Deleted slides 3 and 4.'});
    assert.equal((await result).content[0].text,'Deleted slides 3 and 4.');
  }
  const before = running.session.snapshot();
  const result = call('/api/action',edit('manual'));
  const {command} = await request('poll',{token});
  await request('ack',{id:command.id,token,status:'failed',message:'The selected Studio slide changed.'});
  assert.equal((await result).ok,false);
  assert.deepEqual(running.session.snapshot(),before);

  const slots=[{position:'left',query:'regular cheeseburger'},{position:'right',query:'Quarter Pounder'}];
  const lookup=call('/api/action',{tool:'edit_current_slide',args:{images:slots}});
  const {command:imageEdit}=await request('poll',{token});
  const photos=await Promise.all(slots.map(slot=>request('photo',{token,id:imageEdit.id,...slot})));
  for (const [i,{photo}] of photos.entries()) {
    assert.equal(photo.position,slots[i].position);
    assert.equal(photo.status,'ready');
    assert.match(photo.url,/^data:image\/jpeg;base64,\/9j/);
  }
  await request('ack',{token,id:imageEdit.id,status:'applied',message:'Both photos placed.'});
  assert.equal((await lookup).ok,true);
  assert.equal((await call('/api/action',{tool:'control_deck',args:{action:'delete_slides',slides:[0]}})).status,'failed');
});


test('a delayed typed cue cannot cross a Studio connection change and edit the native slide', async t => {
  let routing, finish;
  const started = new Promise(resolve=>{routing=resolve;});
  const running = await startServer({port:0,session:createDefaultSession({findPhoto:null}),route:async()=>{
    routing();
    await new Promise(resolve=>{finish=resolve;});
    return {tool:'edit_current_slide',args:{headline:'Wrong target'}};
  }});
  t.after(()=>running.close());
  const post=async(path,body)=>(await fetch('http://127.0.0.1:'+running.port+path,{method:'POST',
    headers:{'content-type':'application/json'},body:JSON.stringify(body)})).json();
  await post('/api/action',{tool:'show_slide',args:{topic:'Lesson',headline:'Original',body:'Original.'}});
  const {token}=await post('/api/studio/arm',{});
  const before=running.session.snapshot();
  const cue=post('/api/cue',{text:'Change this headline'});
  await started;
  await post('/api/studio/disarm',{token});
  finish();
  assert.equal((await cue).outcome.status,'failed');
  assert.deepEqual(running.session.snapshot(),before);
});

test('final Studio speech needs the active lease, deduplicates utterance IDs and cancels stale routing', async t => {
  let calls=0, unblock;
  const session = createDefaultSession({findPhoto:null});
  const running = await startServer({port:0,session,hear:async text=>{
    calls++;
    if(text==='slow') await new Promise(r=>{unblock=r;});
    return {tool:'show_slide',args:{topic:'sound',headline:'Sound',body:'A vibration.'}};
  }});
  t.after(()=>running.close());
  const send=async(route,body)=>fetch('http://127.0.0.1:'+running.port+'/api/studio/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  const id=crypto.randomUUID();
  assert.equal((await send('hear',{text:'again',id})).status,403);
  const lease=await (await send('arm',{})).json();
  const cue={...lease,text:'again',id};
  assert.equal((await (await send('hear',cue)).json()).status,'applied');
  assert.equal((await (await send('hear',cue)).json()).status,'applied');
  assert.equal(calls,1);
  assert.equal((await send('hear',{...cue,text:'different'})).status,409);
  assert.equal((await (await send('hear',{...cue,id:crypto.randomUUID()})).json()).status,'held');
  assert.equal(calls,2);
  const slow=send('hear',{...cue,text:'slow',id:crypto.randomUUID()});
  for(let i=0;i<100 && !unblock;i++) await new Promise(r=>setTimeout(r,3));
  assert.ok(unblock);
  await send('disarm',lease);
  const revision=session.snapshot().revision;
  unblock();
  assert.equal((await slow).status,409);
  assert.equal(session.snapshot().revision,revision);
});
