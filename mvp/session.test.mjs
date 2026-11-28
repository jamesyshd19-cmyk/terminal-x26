import assert from 'node:assert/strict';
import test from 'node:test';
import { Session } from './session.mjs';

const slide = {title: 'A call', body: '🧭 jump, UMP and umpire.', audience: 'Beginners'};
const show = {source: 'manual', tool: 'show_slide', arguments: slide, actionId: '1'};
const format = {source: 'voiceos', tool: 'format_text', arguments: {phrase: 'ump', mark: 'bold'}, actionId: '2'};
const undo = {source: 'manual', tool: 'undo', arguments: {}, actionId: '3'};

test('new session, published slide, Unicode offsets and monotonic undo', () => {
  const s = new Session();
  assert.deepEqual(s.snapshot(), {revision: 0, slide: null, source: null});
  const first = s.apply(show);
  assert.equal(first.ok, true);
  assert.deepEqual(first.snapshot.slide, {...slide, example: '', marks: []});
  const marked = s.apply(format);
  assert.deepEqual(marked.snapshot.slide.marks, [{field:'body', start:9, end:12, mark:'bold'}]);
  assert.equal(marked.snapshot.source, 'voiceos');
  assert.deepEqual(s.apply(undo).snapshot, {...first.snapshot, revision: 3});
  assert.equal(s.apply({...undo, actionId:'4'}).snapshot.slide, null);
  assert.equal(s.apply({...undo, actionId:'5'}).ok, false);
});

test('retries are immutable, payload-checked, and take precedence over stale checks', () => {
  const s = new Session();
  const action = {...show, expectedRevision: 0};
  const first = s.apply(action);
  const original = structuredClone(first);
  first.snapshot.slide.title = 'outside mutation';
  s.apply(format);
  assert.deepEqual(s.apply({...action, arguments:{audience:slide.audience,body:slide.body,title:slide.title}}), original);
  assert.equal(s.apply({...action, source:'voiceos'}).ok, false);
  assert.equal(s.apply({...undo, expectedRevision:0}).status, 'stale');
  assert.equal(s.snapshot().revision, 2);
});

test('literal repeated and missing targets ask for clarification, including across fields', () => {
  const s = new Session();
  s.apply({...show, arguments:{...slide, title:'C++', body:'C++ is literal; Cxx is different.'}});
  const action = {...format, arguments:{phrase:'c++',mark:'highlight'}};
  assert.equal(s.apply(action).status, 'needs_clarification');
  assert.equal(s.apply({...format,actionId:'3'}).status, 'needs_clarification');
  assert.equal(s.snapshot().revision, 1);
  const selected = s.apply({...action,actionId:'4',arguments:{...action.arguments,occurrence:2}});
  assert.deepEqual(selected.snapshot.slide.marks, [{field:'body',start:0,end:3,mark:'highlight'}]);
  assert.equal(s.apply({...action,actionId:'5',arguments:{...action.arguments,occurrence:2}}).status, 'held');
  assert.equal(s.snapshot().revision, 2);
});

test('cap each field and validate required arguments before changing history', () => {
  const s = new Session();
  for (const [field, limit] of Object.entries({title:100,body:480,example:260,audience:80})) {
    const args = {...slide,[field]:'a'.repeat(limit)};
    assert.equal(s.apply({...show,actionId:field,arguments:args}).ok, true);
    assert.equal(s.apply({...show,actionId:field+'tooBig',arguments:{...args,[field]:args[field]+'a'}}).ok, false);
  }
  for (const [i, value] of [null, {}, {...show,actionId:''}, {...undo,arguments:{oops:true}},
    {...show,actionId:'badSrc',source:'other'}, {...show,actionId:'blank',arguments:{...slide,title:' '}},
    {...format,arguments:{phrase:'ump',mark:'italic'}}, {...format,actionId:'occ',arguments:{...format.arguments,occurrence:0}}].entries()) {
    assert.equal(s.apply(value).ok,false, String(i));
  }
  assert.equal(s.snapshot().revision, 4);
});
