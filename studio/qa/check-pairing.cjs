// Real browser windows and origin isolation. Sample SSE responses are served
// by Playwright so this check never writes to an active presentation session.
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const {chromium} = require('playwright');
const local = 'http://127.0.0.1:43127';
const hosted = 'https://studio.example.invalid';
const src = path.join(__dirname,'..');
const fixture = `<!doctype html><button id="connect">Connect</button><button id="stop">Stop</button><span id="status"></span>
<script type="module">
import {hasVoicePairing,connectVoice} from './voice.mjs';
window.finalCue = null; window.commands=[]; window.framesSeen=[]; window.end=null;
function connect(resume) {
  window.end=connectVoice({resume,
    onSpeechReady:send => {window.finalCue = send;},
    onCommand:async (command,{resolvePhoto,isCurrent})=>{
      const photo=await resolvePhoto({position:'left',query:'bee'});
      if(!isCurrent()) throw Error('Expired edit');
      window.commands.push([command.id,photo.query]);
      return {status:'applied',message:'Applied in editor'};
    },
    onSnapshot:(snapshot,meta)=>window.framesSeen.push([snapshot,meta]),
    onStatus:m=>document.querySelector('#status').textContent=m,
    onDisconnect:()=>{window.end=null;}});
}
document.querySelector('#connect').onclick=()=>connect(false);
document.querySelector('#stop').onclick=()=>{window.end?.();window.end=null;};
if (hasVoicePairing()) connect(true);
window.loaded = true;
</script>`;

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {});
  try {
    const ctx = await browser.newContext();
    let frame = {revision:1,sessionId:'first',slide:{title:'Echoes'}};
    let online = true, requests = 0;
    await ctx.route(hosted+'/**', async route=>{
      const file=path.basename(new URL(route.request().url()).pathname);
      if (['voice.mjs','series.mjs','command-client.mjs'].includes(file)) {
        await route.fulfill({path:path.join(src,file),contentType:'text/javascript'});
      } else await route.fulfill({contentType:'text/html',body:fixture});
    });
    const operations = [];
    let queued;
    await ctx.route(local+'/**', async route=>{
      const url = new URL(route.request().url());
      if (url.pathname.startsWith('/api/studio/')) {
        const op=url.pathname.split('/').pop(), data=route.request().postDataJSON();
        operations.push({op,data});
        const answer = json=>route.fulfill({json});
        if (op==='hear') { assert.equal(data.token,'fixture-token'); assert.equal(data.sessionId,'first'); return answer({status:'applied'}); }
        if (op==='arm') return answer({token:'fixture-token',sessionId:'first'});
        assert.equal(data.token,'fixture-token');
        if (op==='poll') {
          const command=queued; queued=null;
          if (!command) await new Promise(resolve=>setTimeout(resolve,100));
          return answer({command:command || null}).catch(()=>{});
        }
        if (op==='photo') return answer({photo:{position:'left',query:'bee',status:'unavailable'}});
        return answer({ok:true});
      }
      if (url.pathname === '/events') {
        requests++;
        if (!online) return route.fulfill({status:503,body:'offline'});
        return route.fulfill({contentType:'text/event-stream',body:'data: '+JSON.stringify(frame)+'\n\n'});
      }
      const files = {'/studio-bridge':'companion/bridge.html','/studio-bridge.mjs':'companion/bridge.mjs','/studio/voice.mjs':'voice.mjs','/studio/command-client.mjs':'command-client.mjs','/studio/series.mjs':'series.mjs'};
      const file = files[url.pathname];
      if (!file) return route.fulfill({status:404,body:''});
      return route.fulfill({contentType:file.endsWith('mjs')?'text/javascript':'text/html',body:await fs.readFile(path.join(src,file))});
    });
    const editor = await ctx.newPage();
    await editor.goto(hosted);
    await editor.waitForFunction(()=>window.loaded);
    const open = editor.waitForEvent('popup');
    await editor.locator('#connect').click();
    const bridge = await open;
    await bridge.waitForFunction(()=>!document.querySelector('#allow').disabled);
    assert.equal(requests,0,'no local stream before consent');
    await bridge.locator('#allow').click();
    await editor.waitForFunction(()=>window.framesSeen.length===1);
    assert.equal(await editor.evaluate(()=>window.framesSeen[0][1].replay),false);
    assert.equal(operations.length,0,'read-only consent did not arm the editor');
    assert.equal(await editor.evaluate(()=>window.finalCue),null,'viewing consent alone cannot submit speech');
    await bridge.locator('#edit').click();
    await editor.waitForFunction(()=>typeof window.finalCue==='function');
    const result = await editor.evaluate(()=>window.finalCue('Add a slide'));
    assert.deepEqual(result,{status:'applied',message:'Cue applied.'});
    await editor.evaluate(()=>window.finalCue('Add a slide'));
    const speech = operations.filter(({op})=>op==='hear');
    assert.equal(speech.length,2);
    assert.notEqual(speech[0].data.id,speech[1].data.id,'a repeated phrase is a new utterance');
    queued={id:'test',tool:'edit_current_slide',args:{images:[{position:'left',query:'bee'}]},expiresAt:Date.now()+8000,sessionId:'first'};
    await editor.waitForFunction(()=>window.commands.length===1);
    await bridge.waitForFunction(()=>document.querySelector('#edit').textContent==='Stop voice editing');
    await assert.doesNotReject(async ()=>{
      for(let attempt=0;attempt<100;attempt++){
        if(operations.some(({op,data})=>op==='ack' && data.status==='applied' && data.message==='Applied in editor')) return;
        await new Promise(resolve=>setTimeout(resolve,20));
      }
      throw Error('Editor result was never acknowledged');
    });
    if (process.env.ONCUE_PAIR_SOAK_MS) {
      await new Promise(resolve=>setTimeout(resolve,Number(process.env.ONCUE_PAIR_SOAK_MS)));
      assert.equal(await editor.evaluate(()=>typeof window.end),'function');
      assert.equal(ctx.pages().length,2);
    }
    online=false;
    await editor.waitForFunction(()=>document.querySelector('#status').textContent.includes('Reconnecting'));
    const before=requests;
    await new Promise(resolve=>setTimeout(resolve,1600));
    assert.ok(requests>before,'503 retries even after the browser closes EventSource');
    online=true;
    frame={revision:0,sessionId:'second',slide:null};
    await editor.waitForFunction(()=>window.framesSeen.some(([s])=>s.revision===0));
    frame={revision:1,sessionId:'second',slide:{title:'New talk'}};
    await editor.waitForFunction(()=>window.framesSeen.at(-1)[0].slide?.title==='New talk');
    await editor.reload();
    await editor.waitForFunction(()=>window.framesSeen?.length===1);
    assert.equal(await editor.evaluate(()=>window.framesSeen[0][1].replay),true);
    assert.equal(ctx.pages().length,2,'reload reused the existing popup');
    await bridge.waitForFunction(()=>document.querySelector('#edit').textContent==='Allow voice editing' && !document.querySelector('#edit').disabled);
    assert.equal(operations.filter(({op})=>op==='arm').length,1,'refresh did not renew edit consent');
    assert.ok(operations.some(({op})=>op==='disarm'),'refresh released the old edit owner');
    assert.equal(await editor.evaluate(()=>window.finalCue),null,'refresh requires a new speech grant');
    // Opt in while this document owns the deck. Only a reload of this editor
    // may acquire a new lease while the original popup is still open.
    await bridge.locator('#edit').click();
    await editor.waitForFunction(()=>typeof window.finalCue==='function');
    await bridge.locator('#resume-editing').check({timeout:1500});
    await editor.reload();
    await editor.waitForFunction(()=>typeof window.finalCue==='function',{},{timeout:6000});
    assert.equal(ctx.pages().length,2);
    await editor.evaluate(()=>window.finalCue('Go to the next slide'));
    assert.equal(operations.filter(({op})=>op==='arm').length,3,'reload obtained a new owner using the explicit preference');
    await bridge.locator('#edit').click();
    await editor.waitForFunction(()=>!window.finalCue);
    assert.equal(await bridge.locator('#resume-editing').isChecked(),false,'Stop editing revoked the refresh preference');
    await editor.reload();
    await editor.waitForFunction(()=>window.framesSeen?.length===1);
    assert.equal(await editor.evaluate(()=>window.finalCue),null);
    await bridge.reload();
    await bridge.waitForFunction(()=>document.querySelector('#allow').disabled);
    frame={revision:2,sessionId:'second',slide:{title:'Popup reloaded'}};
    await editor.waitForFunction(()=>window.framesSeen.at(-1)[0].revision===2);
    // A bridge stop must revoke stored consent and prevent reconnection.
    await bridge.locator('#stop').click();
    await editor.waitForFunction(()=>window.end===null);
    await editor.reload();
    await editor.waitForFunction(()=>window.loaded);
    assert.equal(await editor.evaluate(()=>window.end),null);
    assert.equal(ctx.pages().length,1);
    // Confirm revocation from the editor is equivalent.
    const reopened=editor.waitForEvent('popup');
    await editor.locator('#connect').click();
    const again=await reopened;
    await again.locator('#allow').click();
    await editor.waitForFunction(()=>window.framesSeen.length===1);
    await editor.locator('#stop').click();
    await editor.reload();
    await editor.waitForFunction(()=>window.loaded);
    assert.deepEqual(await editor.evaluate(()=>window.framesSeen),[]);
    assert.equal(ctx.pages().length,1);
    console.log('PASS: consent, 503 recovery, session restart, both page reloads, replay and two-way disconnect.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
