import assert from 'node:assert/strict';
import test from 'node:test';
import {createLookupCache,normalizeLookupQuery} from '../server/lookup-cache.js';

test('caches positive results only, coalesces work, isolates callers, and expires on time', async () => {
  let now=100, calls=0, finish;
  const cache=createLookupCache({ttlMs:50,now:()=>now});
  const load=()=>{calls++;return new Promise(resolve=>{finish=resolve;});};
  const a=cache(normalizeLookupQuery(' Blue   Jays '),load), b=cache(normalizeLookupQuery('blue jays'),load);
  await Promise.resolve(); assert.equal(calls,1); finish({found:true});
  const [one,two]=await Promise.all([a,b]); one.found=false; assert.equal(two.found,true);
  assert.deepEqual(await cache('blue jays',()=>assert.fail()),{found:true});
  now+=50;
  assert.equal(await cache('blue jays',()=>null),null);
  await assert.rejects(cache('blue jays',()=>{throw Error('retry');}));
  assert.deepEqual(await cache('blue jays',()=>({fresh:true})),{fresh:true});
});

test('bounded LRU cache revalidates previously successful lookups on reads',async()=>{
  const live=new Set(['a','b','c']);
  const cache=createLookupCache({maxEntries:2,isUsable:value=>live.has(value)});
  for (const q of ['a','b','a','c']) await cache(q,()=>q);
  assert.equal(await cache('b',()=>null),null,'b fell out of the LRU');
  live.delete('a');
  assert.equal(await cache('a',()=>null),null,'cached reference no longer exists');
});
