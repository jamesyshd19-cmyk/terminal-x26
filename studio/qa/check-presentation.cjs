// Exercise the real editor and projector with deterministic transport callbacks.
const assert = require('node:assert/strict');
const {chromium} = require('playwright');

(async () => {
  const browser = await chromium.launch(process.env.CHROME_PATH ? {executablePath:process.env.CHROME_PATH} : {});
  try {
    const context = await browser.newContext();
    const page = await context.newPage();
    const url = process.env.STUDIO_TEST_URL || 'http://127.0.0.1:43127/studio/';
    await page.route('**/voice.mjs', async route => {
      const source = await (await route.fetch()).text();
      // Leave the product's snapshot-to-slide converter intact.
      const real = new URL('voice.mjs?presentation-test-original',route.request().url());
      await page.route(real.href, r => r.fulfill({contentType:'text/javascript',body:source}));
      await route.fulfill({contentType:'text/javascript',body:`
        export {voiceSlide} from ${JSON.stringify(real.href)};
        export const hasVoicePairing = () => sessionStorage.testConnection === 'true';
        export function connectVoice({onSnapshot,onStatus}) {
          sessionStorage.testConnection = 'true';
          window.publishFrame = onSnapshot;
          onStatus('Test slide service connected');
          return () => { delete sessionStorage.testConnection; };
        }
      `});
    });
    await page.goto(url);
    let sessionId = 'first-session';
    const cue = (revision,title,replay=false) => page.evaluate(([revision,title,replay,sessionId]) => {
      window.publishFrame({sessionId,revision,source:'voiceos',slide:title ? {title,body:'One example',marks:[]} : null},{replay});
    },[revision,title,replay,sessionId]);
    const displayed = () => page.locator('#show-canvas').innerText();
    await page.locator('#voice-connect').click();
    await cue(1,'First live cue');
    await page.locator('.thumb').first().click();
    await page.locator('#present').click();
    assert.match(await displayed(),/The listening/);
    await cue(2,'Second live cue');
    assert.match(await displayed(),/Second live cue/,'A new cue must reach the audience');
    await page.locator('#previous').click();
    const manuallyChosen = await displayed();
    await cue(3,'Third live cue');
    assert.equal(await displayed(),manuallyChosen);
    await page.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    await page.reload();
    await page.locator('#present').click();
    await cue(3,'Third live cue',true);
    assert.equal(await displayed(),manuallyChosen,'Reload must preserve manual navigation');
    await page.locator('#follow-voice').click();
    assert.match(await displayed(),/Third live cue/);
    await page.locator('#follow-voice').click();
    await cue(4,'Fourth live cue');
    assert.match(await displayed(),/Fourth live cue/,'Holding a slide pins its identity and still repaints edits to that slide');
    await page.locator('#follow-voice').click();
    assert.match(await displayed(),/Fourth live cue/);
    sessionId = 'restarted-session';
    await cue(0,null);
    assert.equal(await page.locator('.thumb').count(),4,'Restart must preserve the deck');
    assert.equal(await page.locator('#show-waiting').isVisible(),true);
    await cue(1,'New session');
    assert.match(await displayed(),/New session/);
    assert.equal(await page.locator('#show-voice-status').innerText(),'Test slide service connected');
    await page.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    // Hold IndexedDB.open in this page only, so the latest frame is displayed
    // but its deck transaction cannot start before the simulated page reload.
    await page.evaluate(() => { indexedDB.open = () => ({}); });
    await cue(2,'Save interrupted by reload');
    assert.match(await displayed(),/Save interrupted by reload/);
    assert.match(await page.locator('#save-status').innerText(),/Saving/);
    await page.reload();
    await page.locator('#present').click();
    await cue(2,'Save interrupted by reload',true);
    assert.match(await displayed(),/Save interrupted by reload/,'Delivered frame must be reapplied if the deck save was interrupted');
    await page.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    await page.locator('#exit-show').click();
    await page.locator('#stage .oc-slide-title').dblclick();
    await page.locator('#object-text').fill('My edited title');
    await page.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    await page.reload();
    await page.locator('#present').click();
    await cue(2,'Save interrupted by reload',true);
    assert.match(await displayed(),/My edited title/,'A durably applied frame must preserve manual edits on replay');
    // Before the second lookup completes, the presenter can already rearrange
    // the first photo. The second snapshot must retain that manual position.
    async function receivePhotos(revision,both,nativeId='burger-comparison') {
      await page.evaluate(async ({revision,both,nativeId}) => {
        const {createElement} = await import('./model.mjs');
        const url = createElement('image').src;
        window.publishFrame({sessionId:'photos',revision,slide:{
          slideId:nativeId,title:'Two cheeseburgers',body:'Compare the patties.',images:[
            {position:'left',query:'Regular cheeseburger',alt:'Regular cheeseburger',url},
            {position:'right',query:'McDonald’s Quarter Pounder',alt:'McDonald’s Quarter Pounder',url:both ? url : null}
          ]
        }},{replay:false});
      },{revision,both,nativeId});
    }
    await receivePhotos(1,false);
    await page.locator('#exit-show').click();
    const firstPhoto=page.locator('#stage [data-kind="image"]').first();
    await firstPhoto.click();
    const id=await firstPhoto.getAttribute('data-element-id');
    await page.locator('#geo-x').fill('66');
    await page.locator('#geo-x').press('Enter');
    await receivePhotos(2,true);
    assert.equal(await page.locator('#stage [data-kind="image"]').count(),2);
    assert.equal(await firstPhoto.getAttribute('data-element-id'),id);
    assert.equal(await page.locator('#geo-x').inputValue(),'66');
    await page.locator('#present').click();
    const photos=page.locator('#show-canvas img');
    assert.deepEqual(await photos.evaluateAll(nodes=>nodes.map(img=>img.alt)),['Regular cheeseburger','McDonald’s Quarter Pounder']);
    const boxes=await photos.evaluateAll(nodes=>nodes.map(n=>({left:n.getBoundingClientRect().left,right:n.getBoundingClientRect().right})));
    assert.ok(boxes[0].right < boxes[1].left);
    await page.locator('#exit-show').click();
    await page.locator('.thumb').last().click();
    await page.locator('#delete-slide').click();
    const remaining = await page.locator('.thumb').count();
    await receivePhotos(3,true);
    assert.equal(await page.locator('.thumb').count(),remaining,'A later revision of the deleted native slide stays deleted');
    await page.locator('#undo').click();
    assert.equal(await page.locator('.thumb').count(),remaining+1,'The late frame must not consume the deletion undo');
    await page.locator('.thumb').last().click();
    await page.locator('#delete-slide').click();
    await page.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    await page.reload();
    await receivePhotos(2,true);
    assert.equal(await page.locator('.thumb').count(),remaining,'Replay must leave a deleted voice slide deleted');
    await receivePhotos(3,true);
    assert.equal(await page.locator('.thumb').count(),remaining,'Tombstone survives refresh and a later revision');
    await receivePhotos(4,true,'new-burger-comparison');
    assert.equal(await page.locator('.thumb').count(),remaining+1,'A genuinely new voice slide remains deliverable');
    // A second Studio tab can edit the slide currently projected without
    // driving the projector's navigation or overwriting its unsaved edits.
    await page.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    await page.locator('.thumb').first().click();
    await page.locator('#present').click();
    await page.evaluate(() => document.exitFullscreen());
    assert.equal(await page.locator('#show').isVisible(),true,'A browser fullscreen exit must leave Present active');
    await page.locator('#show-fullscreen').click();
    assert.equal(await page.evaluate(()=>document.fullscreenElement?.id),'show');
    const editor = await context.newPage();
    await editor.goto(url);
    await editor.locator('.thumb').first().click();
    await editor.locator('#stage .oc-slide-title').dblclick();
    await editor.locator('#object-text').fill('Live edit from another tab');
    await editor.locator('#save-status').filter({hasText:'Saved on this device'}).waitFor();
    await page.locator('#show-canvas').getByText('Live edit from another tab',{exact:true}).waitFor({timeout:4000});
    await editor.locator('#move-down').evaluate(b=>b.click());
    await page.waitForFunction(()=>document.querySelector('#show-count').textContent.startsWith('2 /'));
    assert.match(await displayed(),/Live edit from another tab/,'Reordering must preserve the displayed slide ID');
    // An external save must never replace a local cue whose own save is
    // still in flight. Open a second observer to await that precise notification.
    if (await page.locator('#follow-voice').getAttribute('aria-pressed') === 'false') {
      await page.locator('#follow-voice').click();
    }
    await page.evaluate(() => {
      indexedDB.open = () => ({});
      const channel = new BroadcastChannel('oncue-studio-saves');
      window.externalSaveArrived = new Promise(resolve => {
        channel.onmessage = () => {channel.close(); resolve();};
      });
    });
    await cue(7,'Unsaved presenter cue');
    assert.match(await displayed(),/Unsaved presenter cue/);
    await editor.locator('#stage .oc-slide-title').dblclick();
    await editor.locator('#object-text').fill('A later edit from the other tab');
    await page.evaluate(()=>window.externalSaveArrived);
    assert.match(await displayed(),/Unsaved presenter cue/);
    assert.match(await page.locator('#save-status').innerText(),/Saving/);
    await editor.close();
    console.log('PASS same-slide repaint after hold, cross-tab edit and reordering during Present.');
    console.log('PASS two independently positioned and editable live images, including a manual move during loading.');
    console.log('PASS interrupted save replay, manual edits after replay, live presenter follow, manual override, refresh replay, resume, pause, restart and status.');
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1;});
