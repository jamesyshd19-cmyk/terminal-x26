import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSession } from '../server/index.js';
import { routeOffline } from '../server/router.js';
import { validateArgs } from '../shared/contract.js';
import { comparisonSubjects } from '../shared/image-positions.js';

const burger = { topic: 'Compare a regular cheeseburger and a McDonald’s Quarter Pounder', headline: 'Two cheeseburgers', body: 'Compare the two patties.' };
const pair = [
  { position: 'left', query: 'regular cheeseburger' },
  { position: 'right', query: 'McDonald’s Quarter Pounder' }
];
const photo = key => ({url:'/media/'+key+'.jpg',alt:key,credit:'Test kitchen',sourceUrl:'https://example.org/'+key});
const settle = () => new Promise(resolve=>setImmediate(resolve));

test('positioned image requests validate unique positions and bounded image counts', () => {
  assert.deepEqual(validateArgs('show_slide',{...burger,images:pair}).args.images,pair);
  for (const images of [[pair[0],pair[0]], [{query:'x',position:'bottom'}], [{position:'left',query:''}], [], [...pair,pair[0]]]) {
    assert.equal(validateArgs('edit_current_slide',{images}).ok,false);
  }
});

test('both lookups run at once, resolve out of order, and only their requested positions change', async()=>{
  const pending = new Map();
  const s = createDefaultSession({findPhoto:q=>new Promise(resolve=>pending.set(q,resolve))});
  await s.dispatch({tool:'show_slide',args:{...burger,images:pair}});
  assert.equal(pending.size,2);
  pending.get(pair[1].query)(photo('quarter')); await settle();
  const right=s.snapshot().slide.images.find(i=>i.position==='right');
  assert.equal(right.url,photo('quarter').url);
  pending.get(pair[0].query)(null); await settle();
  assert.equal(s.snapshot().slide.images.find(i=>i.position==='left').status,'unavailable');
  assert.equal(s.snapshot().slide.images.find(i=>i.position==='right').url,right.url);
});

test('editing both sides uses slide context, preserves its text and ID, and late results respect undo',async()=>{
  const pending=new Map();
  const s=createDefaultSession({findPhoto:q=>new Promise(resolve=>pending.set(q,resolve))});
  await s.dispatch({tool:'show_slide',args:burger});
  const before=s.snapshot().slide;
  const routed=routeOffline('Can you add images on both sides?',s.snapshot());
  assert.equal(routed.tool,'edit_current_slide');
  assert.equal((await s.dispatch(routed)).status,'applied');
  assert.deepEqual(s.snapshot().slide.blocks,before.blocks);
  assert.equal(s.snapshot().slide.slideId,before.slideId);
  const [left,right]=s.snapshot().slide.images;
  assert.match(left.query,/regular cheeseburger/i);
  assert.match(right.query,/quarter pounder/i);
  await s.dispatch({tool:'edit_current_slide',args:{headline:'New headline',images:[{position:'right',query:'fries'}]}});
  pending.get(right.query)(photo('quarter')); await settle();
  assert.equal(s.snapshot().slide.images.find(i=>i.position==='right').query,'fries');
  await s.dispatch({tool:'undo'});
  assert.equal(s.snapshot().slide.images.find(i=>i.position==='right').url,photo('quarter').url);
  pending.get('fries')(photo('fries')); await settle();
  await s.dispatch({tool:'undo'});
  assert.deepEqual(s.snapshot().slide,before);
  pending.get(left.query)(photo('regular')); await settle();
  assert.deepEqual(s.snapshot().slide,before);
});

test('a spoken-style opening with explicit positions creates a new slide, and a follow-up is an edit', () => {
  const fresh = routeOffline('Show a slide with a regular cheeseburger on the left and a McDonald’s Quarter Pounder on the right');
  assert.equal(fresh.tool,'show_slide');
  assert.deepEqual(fresh.args.images,pair);
  const edit = routeOffline('Add a photo of a regular cheeseburger on the left, and a photo of a McDonald’s Quarter Pounder on the right');
  assert.deepEqual(edit,{tool:'edit_current_slide',args:{images:pair}});
  assert.deepEqual(comparisonSubjects({blocks:[{id:'headline',text:'A regular cheeseburger and a McDonald’s Quarter Pounder'}]}),pair);
});

test('an ambiguous image-only edit or an edit without a slide asks for clarification', async () => {
  const s=createDefaultSession({findPhoto:null});
  assert.equal((await s.dispatch({tool:'edit_current_slide',args:{image_layout:'both_sides'}})).status,'needs_clarification');
  await s.dispatch({tool:'show_slide',args:{topic:'Sound',headline:'Sound',body:'Sound travels in waves.'}});
  const before=s.snapshot();
  assert.equal((await s.dispatch({tool:'edit_current_slide',args:{image_layout:'both_sides'}})).status,'needs_clarification');
  assert.equal(s.snapshot().revision,before.revision);
  assert.deepEqual(s.snapshot().slide,before.slide);
});

test('adding a left photo to an existing single-photo slide keeps the original on the right', async () => {
  const s = createDefaultSession({findPhoto:async query => photo(query)});
  await s.dispatch({tool:'show_slide',args:{...burger,image_query:'original'}});
  await settle();
  assert.equal(s.snapshot().slide.image.url,'/media/original.jpg');
  await s.dispatch({tool:'edit_current_slide',args:{images:[pair[0]]}});
  await settle();
  assert.equal(s.snapshot().slide.images.find(slot=>slot.position==='right').url,'/media/original.jpg');
  await s.dispatch({tool:'undo'});
  assert.equal(s.snapshot().slide.image.url,'/media/original.jpg');
});

test('current slide comparison resolves the two burger subjects from natural wording without inferring an absent subject', () => {
  const blocks=[{id:'headline',text:'Why choose a custom cheeseburger?'}];
  assert.equal(comparisonSubjects({blocks}),null);
  assert.deepEqual(comparisonSubjects({blocks,topic:"why cheeseburgers are better than McDonald's Quarter Pounders"}),pair);
  assert.deepEqual(comparisonSubjects({blocks:[...blocks,{id:'body',text:"Compare toppings with McDonald’s Quarter Pounders."}]}),pair);
});

test('legacy add_image fills the unoccupied positioned slot and clarifies before looking up a third photo', async () => {
  const calls=[];
  const s=createDefaultSession({findPhoto:async q=>{calls.push(q);return photo(q);}});
  await s.dispatch({tool:'show_slide',args:{...burger,images:[pair[0]]}});
  await settle();
  assert.equal((await s.dispatch({tool:'add_image',args:{queries:[pair[1].query]}})).status,'applied');
  const both=s.snapshot();
  assert.deepEqual(both.slide.images.map(i=>[i.position,i.query]),pair.map(i=>[i.position,i.query]));
  assert.equal((await s.dispatch({tool:'add_image',args:{queries:['fries']}})).status,'needs_clarification');
  assert.deepEqual(calls,pair.map(i=>i.query));
  assert.equal(s.snapshot().revision,both.revision);
  await s.dispatch({tool:'undo'});
  assert.equal(s.snapshot().slide.images.length,1);
});

test('the hosted projector embeds legacy gallery photos and lays out all three in their original order', async () => {
  const { legacySnapshot } = await import('../server/index.js');
  const { voiceSlide } = await import('../studio/voice.mjs');
  const {findPhoto} = await import('../server/media.js');
  const source = await findPhoto('regular cheeseburger');
  const pics = [0,1,2].map(i=>({...source,alt:'Photo '+i}));
  const snapshot = legacySnapshot({sessionId:'session',revision:1,log:[],slide:{topic:'Food',kind:'lesson',images:pics,blocks:[{id:'headline',text:'Photos',marks:[]}]}});
  const rendered = voiceSlide(snapshot).elements.filter(e=>e.type==='image');
  assert.deepEqual(rendered.map(e=>e.id),['voice-gallery-0-image','voice-gallery-1-image','voice-gallery-2-image']);
  assert.ok(rendered[0].x + rendered[0].w <= rendered[1].x);
  assert.ok(rendered[1].x + rendered[1].w <= rendered[2].x);
  assert.ok(rendered.every(e=>e.src.startsWith('data:image/jpeg;base64,')));
});
