import assert from 'node:assert/strict';
import test from 'node:test';
import * as voice from './voice.mjs';

test('a closed stream retries after a 503, delivers a fresh snapshot and stops on disconnect', t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const streams = [];
  class FakeStream {
    constructor(path) { assert.equal(path,'/events'); streams.push(this); }
    close() { this.closed = true; }
  }
  const snapshots = [];
  const stop = voice.watchSlideStream({EventSourceImpl:FakeStream, onSnapshot:s=>snapshots.push(s), onStatus:()=>{}});
  streams[0].onerror();
  assert.equal(streams[0].closed,true);
  t.mock.timers.tick(1000);
  assert.equal(streams.length,2);
  const frame = {revision:0, sessionId:'restarted', slide:null};
  streams[1].onmessage({data:JSON.stringify(frame)});
  assert.deepEqual(snapshots,[frame]);
  streams[1].onerror();
  stop();
  t.mock.timers.tick(120000);
  assert.equal(streams.length,2);
});

test('Studio positions both photos by slot, preserves their identities and embeds printable deck content', async () => {
  const {createDeck,createElement,validateDeck} = await import('./model.mjs');
  const png = createElement('image').src;
  const photo = (position,query) => ({position,query,url:png,alt:query,credit:'Test kitchen'});
  const slide = {title:'A burger comparison',body:'Compare the two patties.',images:[
    photo('right','McDonald’s Quarter Pounder'),photo('left','Regular cheeseburger')]};
  const render = state => voice.voiceSlide({revision:2,slide:state});
  const projected = render(slide);
  const left = projected.elements.find(e=>e.id==='voice-left-image');
  const right = projected.elements.find(e=>e.id==='voice-right-image');
  assert.equal(left.type,'image');
  assert.equal(right.type,'image');
  assert.ok(left.x+left.w < right.x);
  assert.equal(left.alt,'Regular cheeseburger');
  assert.equal(right.alt,'McDonald’s Quarter Pounder');
  assert.ok(projected.elements.some(e=>e.text==='McDonald’s Quarter Pounder' && e.x===right.x));
  assert.ok(projected.elements.some(e=>e.text==='Test kitchen' && e.x===left.x));
  assert.equal(validateDeck({...createDeck(),slides:[projected]}).slides[0].elements.find(e=>e.id===right.id).alt,right.alt);
  const waiting = render({...slide,images:[slide.images[0],{position:'left',query:'Regular cheeseburger'}]});
  assert.equal(waiting.elements.find(e=>e.type==='image').x,right.x);
  assert.equal(waiting.elements.filter(e=>e.type==='image').length,1);
});
