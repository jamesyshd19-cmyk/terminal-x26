import test from 'node:test';
import assert from 'node:assert/strict';
import { createDefaultSession, legacySnapshot } from '../server/index.js';
import { routeHeard } from '../server/live.js';
import { routeOffline } from '../server/router.js';
import { createLookupCache } from '../server/lookup-cache.js';
import { generateDiagram } from '../server/diagram.js';

const flow = {title:'The water cycle',steps:['Evaporation','Condensation','Precipitation']};

test('supplied diagram uses no provider and is undoable',async()=>{
  let calls=0;
  const session=createDefaultSession({findPhoto:null, makeDiagram:async()=>{calls++;return null;}});
  await session.dispatch({tool:'show_slide',args:{topic:'Water',headline:'Water',body:'Water moves through the environment.'}});
  assert.equal((await session.dispatch({tool:'show_diagram',args:flow})).status,'applied');
  assert.deepEqual(legacySnapshot(session.snapshot()).slide.diagram.steps,flow.steps);
  assert.equal(calls,0);
  await session.dispatch({tool:'undo'});assert.equal(session.snapshot().slide.kind,'lesson');
});

test('invalid diagrams and unavailable research leave the audience unchanged',async()=>{
  const session=createDefaultSession({makeDiagram:async()=>null});
  assert.equal((await session.dispatch({tool:'show_diagram',args:{...flow,steps:[' ']}})).status,'failed');
  assert.equal((await session.dispatch({tool:'show_diagram',args:{question:'Diagram the water cycle'}})).status,'needs_clarification');
  assert.equal(session.snapshot().revision,0);
  assert.equal(routeOffline('Make a flow chart for ordering a burger').tool,'show_diagram');
  assert.equal(routeOffline('Draw a process diagram of water purification').tool,'show_diagram');
  const direct=await routeHeard('Show a flowchart of delivery: pack -> ship -> arrive',{}, {env:{OPENAI_API_KEY:'mock'},fetchImpl:()=>{throw Error('unexpected provider call');}});
  assert.deepEqual(direct.args,{title:'delivery',steps:['pack','ship','arrive']});
  assert.equal(routeOffline('Show a bar chart of rainfall').tool,'show_chart');
});

test('sourced process uses a single coalesced Sol ultrafast web search and verifies its citation',async()=>{
  const capture=[];
  const sourceUrl='https://example.org/water-cycle';
  let returnedUrl=sourceUrl;
  const options={cache:createLookupCache(),env:{OPENAI_API_KEY:'mock-token',ONCUE_WEB_MODEL:'different',ONCUE_SERVICE_TIER:'default'},fetchImpl:async(url,init)=>{
    capture.push(JSON.parse(init.body));
    return Response.json({output_text:JSON.stringify({found:true,...flow,source_url:returnedUrl,source_title:'Hydrology atlas'}),
      output:[{type:'web_search_call',action:{sources:[{url:sourceUrl}]}}]});
  }};
  const first=generateDiagram('Diagram the water cycle',options);
  const concurrent=generateDiagram('  DIAGRAM the water cycle ',options);
  assert.deepEqual(await first,{...flow,sourceUrl,sourceTitle:'Hydrology atlas'});
  assert.deepEqual(await concurrent,await first);
  assert.equal(capture.length,1);assert.equal(capture[0].model,'gpt-6.2-sol');assert.equal(capture[0].service_tier,'ultrafast');
  assert.equal(capture[0].tools[0].type,'web_search');
  returnedUrl=sourceUrl+'/not-cited';
  assert.equal(await generateDiagram('another topic',options),null);
});

test('spoken comma-separated supplied steps draw locally without making an API request', async () => {
  const cue = 'Make a flow diagram with these steps: collect, sort, recycle.';
  const noAPI = () => { throw Error('No provider should be called for supplied steps'); };
  const command = await routeHeard(cue, {}, {env:{OPENAI_API_KEY:'mock'}, fetchImpl:noAPI});
  assert.deepEqual(command.args.steps, ['collect', 'sort', 'recycle']);
  const session = createDefaultSession({makeDiagram:noAPI,findPhoto:null});
  const result = await session.dispatch(command);
  assert.equal(result.status, 'applied');
  assert.deepEqual(session.snapshot().slide.diagram.steps, command.args.steps);
});
