import test from 'node:test';
import assert from 'node:assert/strict';
import { largestIncrease, researchSpike } from '../server/chart-spike.js';
import { getMedia } from '../server/media.js';
import { generateSlideImage } from '../server/generated-image.js';
import { vennRegions } from '../studio/visual-overlays.mjs';

const series = { title: 'Annual counts', labels: ['A','B','C','D'], values: [-5,8,12,12], unit: 'items' };
const fakeEnv = { OPENAI_API_KEY: 'unit-test' };
const source = 'https://example.org/research';
const research = (answer, url = source) => researchSpike(series, {env: fakeEnv, fetchImpl: async () =>
  Response.json({output_text: JSON.stringify(answer), output: [{type:'web_search_call', action:{sources:[{url}]}}]})});

test('spike points to the first largest positive interval, including negative values', () => {
  assert.deepEqual(largestIncrease(series), {index:1, from:'A', to:'B', increase:13});
  assert.equal(largestIncrease({...series, values:[8,7,7,1]}), null);
  assert.equal(largestIncrease({...series, values:[8,7]}), null);
  assert.equal(largestIncrease({...series, values:[0,2,4,4]}).index, 1);
});

test('an explanation requires the selected interval and a returned source', async () => {
  const answer = {supported:true, from:'A', to:'B', explanation:'The published counting area doubled.', source_url:source, source_title:'Survey methods'};
  assert.equal((await research(answer)).explanation, answer.explanation);
  for (const changed of [{from:'B'}, {supported:false}, {source_url:source+'/other'}, {explanation:' '}]) {
    assert.deepEqual(await research({...answer,...changed}), largestIncrease(series));
  }
  assert.deepEqual(await researchSpike(series,{env:{}}),largestIncrease(series));
});

test('a two-set Venn keeps shared labels exclusively in the intersection', () => {
  assert.deepEqual(vennRegions({groups:['Bees','Wasps'], items:[
    {group:1,label:'Pollen baskets'}, {group:0,label:'Six legs'}, {group:2,label:'Paper nests'}
  ]}).map(r=>[r.title,...r.labels]), [['Bees','Pollen baskets'],['Both','Six legs'],['Wasps','Paper nests']]);
  assert.throws(()=>vennRegions({groups:['Bees','Wasps'],items:[{label:'Ambiguous'}]}));
});

test('original image generation uses the images API, labels the result and keeps the key on the server', async () => {
  const jpg = Buffer.from([255,216,255,224,20,31,255,217]).toString('base64');
  let calls = 0;
  const image = await generateSlideImage('A paper model of a waterwheel', {env:fakeEnv, fetchImpl: async (url, req) => {
    calls++;
    assert.equal(url,'https://api.openai.com/v1/images/generations');
    assert.equal(req.headers.authorization,'Bearer unit-test');
    const body=JSON.parse(req.body);
    assert.equal(body.output_format,'jpeg');
    assert.equal(body.n,1);
    assert.match(body.prompt,/paper model/);
    return Response.json({data:[{b64_json:jpg}]});
  }});
  assert.equal(calls,1);
  assert.match(image.url,/^\/media\/[a-f0-9]{24}\.jpg$/);
  assert.equal(getMedia(image.url.slice(7)).bytes.toString('base64'), jpg);
  assert.match(image.credit,/AI.generated/i);
  assert.equal(image.sourceUrl,'');
  assert.doesNotMatch(JSON.stringify(image),/unit-test/);
});

test('image provider reports no key, rejected requests and invalid image bytes', async () => {
  await assert.rejects(generateSlideImage('A waterwheel',{env:{}}),/OPENAI_API_KEY/);
  await assert.rejects(generateSlideImage('A waterwheel',{env:fakeEnv, fetchImpl: async()=>new Response('private diagnostic',{status:403})}),/403/);
  await assert.rejects(generateSlideImage('A waterwheel',{env:fakeEnv, fetchImpl: async()=>Response.json({data:[{b64_json:'aGVsbG8='}]})}),/image/i);
});

test('spoken bar diagram is a chart with an interval annotation, while process and Venn diagrams stay separate', async () => {
  const {parseChartCue} = await import('../server/chart-spike.js');
  const speech = 'Look at fatalities in World War II from the start of the war to the end of the war in a bar diagram. Where there is a big spike, put an arrow to it explaining why.';
  assert.deepEqual(parseChartCue(speech), {question:speech, chart_type:'bar', annotate_spike:true});
  assert.deepEqual(parseChartCue('Plot costs as a line diagram'), {question:'Plot costs as a line diagram',chart_type:'line'});
  assert.equal(parseChartCue('Compare bees and wasps in a Venn diagram'), null);
  assert.equal(parseChartCue('Change this to a line chart'), null);
  assert.equal(parseChartCue(''), null);
});

test('a separate annotation cue targets the displayed graph without requesting new data', async () => {
  const {parseChartCue} = await import('../server/chart-spike.js');
  const graph = {slide:{kind:'graph'}};
  for (const cue of ['Where there is a big spike, put an arrow to it explaining why.',
    'Highlight the biggest jump.', 'Can you explain that spike?']) {
    assert.deepEqual(parseChartCue(cue, graph), {annotate_spike:true});
    assert.equal(parseChartCue(cue, {slide:{kind:'lesson'}}), null);
  }
  for (const cue of ['The price spike hurt farmers.', 'Please do not highlight the spike.',
    'Show a Venn diagram about a price spike.', 'Explain why bees pollinate.']) {
    assert.equal(parseChartCue(cue, graph), null);
  }
  assert.deepEqual(parseChartCue('Plot a bar chart of rainfall and highlight the biggest jump.', graph),
    {question:'Plot a bar chart of rainfall and highlight the biggest jump.', chart_type:'bar', annotate_spike:true});
});
