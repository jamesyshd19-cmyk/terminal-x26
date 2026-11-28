import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSession, legacySnapshot } from '../server/index.js';
import { routeOffline } from '../server/router.js';
import { validateArgs } from '../shared/contract.js';

const chart = {title:'Honeybee colonies', chart_type:'line', labels:['2022','2023','2024'], values:[31,28,32], illustrative:true};
test('a supplied series survives type change in place, undo, native and Studio projection',async()=>{
  const s=createDefaultSession({findPhoto:null});
  const show = (tool,args={})=>s.dispatch({tool,args});
  await show('show_slide',{topic:'Bees',headline:'Why bees pollinate',body:'Pollen sticks to their bodies.'});
  assert.equal((await show('show_chart',chart)).status,'applied');
  const line=s.snapshot().slide;
  assert.equal(line.source,'Illustrative data only, not measured population estimates.');
  assert.deepEqual(line.graph.values,chart.values);
  assert.deepEqual(legacySnapshot(s.snapshot()).slide.graph,line.graph);
  assert.equal((await show('show_chart',{chart_type:'bar'})).slideId,line.slideId);
  assert.equal(s.snapshot().slide.graph.type,'bar');
  await show('undo');assert.equal(s.snapshot().slide.graph.type,'line');
  await show('undo');assert.equal(s.snapshot().slide.kind,'lesson');
});
test('chart inputs cannot silently change the data or labels',()=>{
  for(const args of [{...chart,values:[31,28]}, {...chart,values:[1,NaN,3]}, {...chart, labels:['2022','','2024']}, {...chart,source_url:'file:///foo',illustrative:false}]) {
    assert.equal(validateArgs('show_chart',args).ok,false);
  }
});

test('presenter-supplied values can have no footer, a source label, or a disclaimer', async () => {
  const session = createDefaultSession({ findGraph: null });
  const series = { ...chart, illustrative: false };
  const footers = [
    [{}, null],
    [{ source_title: 'Presenter survey' }, 'Presenter survey'],
    [{ source_url: 'https://example.org/data' }, 'example.org'],
    [{ disclaimer: 'Preliminary counts' }, 'Preliminary counts'],
    [{ illustrative: true, disclaimer: 'Do not use this instead' }, 'Illustrative data only, not measured population estimates.'],
  ];
  for (const [fields, expected] of footers) {
    const result = await session.dispatch({ tool: 'show_chart', args: { ...series, ...fields } });
    assert.equal(result.status, 'applied', result.message);
    const snapshot = session.snapshot();
    assert.equal(snapshot.slide.source, expected);
    assert.equal(legacySnapshot(snapshot).slide.graphSource, expected);
    assert.deepEqual(snapshot.slide.graph.values, chart.values);
  }
});
test('routes non-attendance graph requests separately; failure leaves existing slide intact',async()=>{
  assert.equal(routeOffline('Show a graph of honeybee colonies').tool,'show_chart');
  const s=createDefaultSession({findPhoto:null,findGraph:async()=>null});
  await s.dispatch({tool:'show_slide',args:{topic:'Lesson',headline:'Lesson',body:'Hello'}});
  const before=s.snapshot(); const result=await s.dispatch({tool:'show_chart',args:{question:'Show a graph of honeybee colonies'}});
  assert.equal(result.status,'needs_clarification');assert.equal(s.snapshot().revision,before.revision);
});

test('OpenAI graph response must reference an exact search result URL and supply matching values',async()=>{
  const {researchGraph}=await import('../server/graph.js');
  const url='https://example.com/data';
  const sample={title:'Temperatures',chart_type:'line',labels:['Jan','Feb'],values:[-3,0],source_url:url,source_title:'Observatory',unit:'°C',found:true};
  const search=async result=>researchGraph('Plot monthly temperatures',{
    env:{OPENAI_API_KEY:'mock-token',ONCUE_SERVICE_TIER:'default'},
    fetchImpl:async()=>Response.json({output_text:JSON.stringify(result),output:[{type:'web_search_call',action:{sources:[{url}]}}]})
  });
  assert.deepEqual((await search(sample)).values,[-3,0]);
  assert.equal(await search({...sample,source_url:url+'/unseen'}),null);
  assert.equal(await search({...sample,values:[42]}),null);
});

test('repeated graph research reuses a successful result in the same session', async () => {
  let calls = 0;
  const session = createDefaultSession({findGraph: async () => {
    calls++;
    return {title:'Counts', chart_type:'bar', labels:['A','B'], values:[2,3], unit:'items',source_url:'https://example.org/data', source_title:'Fixture'};
  }});
  for (const question of [' Compare counts ', 'COMPARE  COUNTS']) {
    const out = await session.dispatch({tool:'show_chart',args:{question}});
    assert.equal(out.status,'applied');
    assert.deepEqual(session.snapshot().slide.graph.values,[2,3]);
  }
  assert.equal(calls,1);
});
