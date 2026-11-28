import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSession, legacySnapshot } from '../server/index.js';
import { routeHeard } from '../server/live.js';
import { validateArgs } from '../shared/contract.js';

const chart = {title:'Counts',chart_type:'line',labels:['A','B','C'],values:[2,10,11],illustrative:true};
const venn = {title:'Bees and wasps',kind:'venn',groups:['Bees','Wasps'],items:[
  {group:1,label:'Pollen baskets'},{group:0,label:'Six legs'},{group:2,label:'Paper nests'}]};
test('a separate spike cue annotates the current chart and undo restores its series', async () => {
  const s=createDefaultSession({findGraph:()=>{throw Error('unexpected lookup')}});
  await s.dispatch({tool:'show_chart',args:chart});
  const before=s.snapshot().slide;
  const cmd=await routeHeard('Highlight the biggest spike.',s.snapshot(),{env:{}});
  assert.equal(cmd.tool,'show_chart');
  assert.equal((await s.dispatch(cmd)).status,'applied');
  const slide=s.snapshot().slide;
  assert.equal(slide.slideId,before.slideId);
  assert.equal(slide.graph.annotation.index,1);
  assert.equal(legacySnapshot(s.snapshot()).slide.graph.annotation.increase,8);
  await s.dispatch({tool:'undo'});
  assert.deepEqual(s.snapshot().slide,before);
});
test('a Venn diagram preserves its intersection and rejects an unassigned follow-up point',async()=>{
  const s=createDefaultSession();
  assert.equal((await s.dispatch({tool:'show_diagram',args:venn})).status,'applied');
  assert.deepEqual(legacySnapshot(s.snapshot()).slide.diagram.items,venn.items);
  assert.equal((await s.dispatch({tool:'add_point',args:{text:'Wings'}})).status,'needs_clarification');
  assert.equal(validateArgs('show_diagram',{...venn,items:[{label:'a'},venn.items[1]]}).ok,false);
});
test('an explicitly generated image leaves narration free and undo cancels late delivery',async()=>{
  let deliver;
  const image=new Promise(r=>{deliver=r});
  const s=createDefaultSession({findPhoto:null,generateImage:()=>image});
  await s.dispatch({tool:'show_slide',args:{headline:'Mills',body:'Water drives a wheel.',topic:'Mills'}});
  const cmd=await routeHeard('Generate an original image of a waterwheel.',s.snapshot(),{env:{}});
  assert.equal(cmd.tool,'add_image');
  const start=await s.dispatch(cmd);
  assert.equal(start.status,'applied');
  assert.equal(s.snapshot().slide.images[0].status,'pending');
  await s.dispatch({tool:'undo'});
  deliver({url:'/media/test.jpg',credit:'AI-generated illustration',alt:'A wheel'});
  await new Promise(r=>setImmediate(r));
  assert.deepEqual(s.snapshot().slide.images,[]);
});

test('a slow explanation cannot replace an undone annotation or delay the next chart action',async()=>{
  let deliver;
  const evidence = new Promise(resolve=>{deliver=resolve;});
  const session = createDefaultSession({findPhoto:null, explainSpike:()=>evidence});
  await session.dispatch({tool:'show_chart',args:{...chart,illustrative:false,annotate_spike:true}});
  const spike=session.snapshot().slide.graph.annotation;
  assert.equal(spike.increase,8);
  await session.dispatch({tool:'show_chart',args:{chart_type:'bar'}});
  assert.equal(session.snapshot().slide.graph.type,'bar');
  await session.dispatch({tool:'undo'});
  await session.dispatch({tool:'undo'});
  deliver({...spike,explanation:'Reporting changed.',sourceTitle:'Survey',sourceUrl:'https://example.org/report'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(session.snapshot().slide,null);
});
