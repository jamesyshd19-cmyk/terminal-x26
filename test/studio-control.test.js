import test from 'node:test';
import assert from 'node:assert/strict';
import { DeckStore, createDeck, createSlide, createElement } from '../studio/model.mjs';
import { executeDeckCommand, editSelectedSlide } from '../studio/deck-commands.mjs';
import { validateControlDeck } from '../shared/studio-control.js';

function editor() {
  const deck = createDeck();
  deck.slides.push(createSlide());
  const store = new DeckStore(deck);
  const state = {slideId:deck.slides[0].id, selectedId:null};
  return {store, view:() => state, select:(slideId,selectedId) => Object.assign(state,{slideId,selectedId}), refresh(){}};
}
test('delete validates every original number and creates exactly one history entry', () => {
  const app = editor(), before = app.store.deck;
  assert.equal(executeDeckCommand(app,{action:'delete_slides',slides:[3,9]}).status,'needs_clarification');
  assert.equal(app.store.deck,before);
  assert.equal(executeDeckCommand(app,{action:'delete_slides',slides:[3,4]}).status,'applied');
  assert.deepEqual(app.store.deck.slides,before.slides.slice(0,2));
  assert.equal(app.store.undo(),true);
  assert.deepEqual(app.store.deck,before);
  assert.equal(app.store.canUndo,false);
});
test('irrelevant fields, duplicate indices and prototype names are rejected', () => {
  for(const args of [{action:'undo',slide:1},{action:'delete_slides',slides:[3,3]},{action:'toString'},{action:'select_slide',slide:0}]) {
    assert.equal(validateControlDeck(args).ok,false);
  }
});

test('element formatting and slide moves use the same validated deck history', () => {
  const app = editor(), run = args => executeDeckCommand(app,args);
  assert.equal(run({action:'add_slide',layout:'blank'}).status,'applied');
  assert.equal(run({action:'insert_text',text:'hello'}).status,'applied');
  const edit = {action:'edit_element',text:'edited',font_size:44,bold:true,fill:'#abc',x:10,y:20,w:400,h:120};
  assert.equal(run(edit).status,'applied');
  const edited = app.store.deck.slides[1].elements[0];
  assert.deepEqual([edited.color,edited.bold,edited.fontSize,edited.text,edited.x,edited.y,edited.w,edited.h],['#abc',true,44,'edited',10,20,400,120]);
  const before = app.store.deck;
  assert.equal(run({...edit,x:940}).status,'needs_clarification');
  assert.equal(app.store.deck,before);
  assert.equal(run({action:'insert_shape',shape:'ellipse'}).status,'applied');
  assert.equal(run({action:'move_layer',layer:'backward'}).status,'applied');
  assert.equal(app.store.deck.slides[1].elements[0].type,'ellipse');
  assert.equal(run({action:'edit_element',text:'wrong type'}).status,'needs_clarification');
  assert.equal(run({action:'select_element',element:2}).status,'applied');
  assert.equal(run({action:'delete_element'}).status,'applied');
  assert.equal(run({action:'undo'}).status,'applied');
  assert.equal(run({action:'redo'}).status,'applied');
  const originalSlideId = app.view().slideId;
  assert.equal(run({action:'move_slide',to:5}).status,'applied');
  assert.equal(app.store.deck.slides[4].id,originalSlideId);
  assert.equal(run({action:'duplicate_slide'}).status,'applied');
  assert.notEqual(app.store.deck.slides[5].id,originalSlideId);
  assert.equal(run({action:'rename_deck',title:'New deck'}).status,'applied');
  assert.equal(run({action:'set_theme',theme:'moss'}).status,'applied');
  assert.equal(app.store.deck.title,'New deck');
  assert.equal(app.store.deck.slides[5].theme,'moss');
});

const slot = request => ({...request,status:'ready',alt:request.query,url:createElement('image').src});
test('implicit photo pair comes from selected manual slide and repeated requests preserve IDs', async () => {
  const app = editor();
  const original = app.store.deck.slides[1];
  app.select(original.id,null);
  app.store.change(deck => {deck.slides[1].elements.find(e => e.role === 'title').text = 'Compare burgers and fries';});
  const before = app.store.deck, calls = [];
  const context = {isCurrent:() => true,resolvePhoto:async req => { calls.push(req); return slot(req); }};
  const edit = await editSelectedSlide(app,{image_layout:'both_sides'},context);
  assert.equal(edit.status,'applied',edit.message);
  assert.deepEqual(calls,[{position:'left',query:'burgers'},{position:'right',query:'fries'}]);
  assert.deepEqual(app.store.deck.slides[0],before.slides[0]);
  const result = app.store.deck.slides[1];
  assert.deepEqual(result.elements.slice(0,original.elements.length).map(e => [e.id,e.text]),before.slides[1].elements.map(e => [e.id,e.text]));
  assert.equal(result.elements.at(-2).studioPosition,'left');
  assert.equal(result.elements.at(-1).studioPosition,'right');
  assert.equal((await editSelectedSlide(app,{image_layout:'both_sides'},context)).status,'applied');
  assert.deepEqual(app.store.deck.slides[1],result);
  app.store.undo();assert.deepEqual(app.store.deck,before);
});

test('unavailable photo, revoked connection or navigation while looking up leaves the original deck intact',async() => {
  for(const kind of ['unavailable','revoked','navigation']) {
    const app = editor(), before = app.store.deck;
    let active = true;
    const edit = await editSelectedSlide(app,{headline:'Changed',images:[{position:'left',query:'burger'},{position:'right',query:'fries'}]},{
      isCurrent:() => active,resolvePhoto:async req => {
        if(req.position === 'right') {
          if(kind === 'navigation') app.select(before.slides[1].id,null);
          if(kind === 'revoked') active = false;
          if(kind === 'unavailable') return {...req,status:'unavailable'};
        }
        return slot(req);
      }
    });
    assert.equal(edit.status,'failed');assert.equal(app.store.deck,before);
  }
});

test('delete current, keep last slide, paused saving and deferred file gestures',() => {
  const app = editor(), run = args => executeDeckCommand(app,args);
  const second = app.store.deck.slides[1].id;
  app.select(second,null);
  assert.equal(run({action:'delete_slide'}).status,'applied');
  assert.equal(app.store.deck.slides.some(slide => slide.id === second),false);
  assert.equal(run({action:'delete_slides',slides:[2,3]}).status,'applied');
  const one = app.store.deck;
  assert.equal(run({action:'delete_slide'}).status,'needs_clarification');
  app.readOnly = () => true;
  assert.equal(run({action:'undo'}).status,'failed');
  assert.equal(run({action:'add_slide'}).status,'failed');
  app.promptFile = action => ({status:'needs_clarification',message:action});
  for (const action of ['upload_image','import_json','export_json','export_pptx','export_pdf','print']) {
    assert.deepEqual(run({action}),{status:'needs_clarification',message:action});
  }
  assert.equal(app.store.deck,one);
});

test('adding and later updating an example keeps other body text intact',async () => {
  const app = editor();
  const context = {isCurrent:() => true};
  const before = app.store.deck.slides[0].elements;
  assert.equal((await editSelectedSlide(app,{example:'First example'},context)).status,'applied');
  assert.equal((await editSelectedSlide(app,{example:'Second example'},context)).status,'applied');
  const elements = app.store.deck.slides[0].elements;
  assert.deepEqual(elements.slice(0,-1),before);
  assert.equal(elements.at(-1).text,'Second example');
});
