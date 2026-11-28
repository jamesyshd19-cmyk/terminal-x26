import { respond, isPublicHttpUrl, citedUrls, outputText } from './media.js';
import { checkSeries } from '../shared/series.js';

const fields = {
  found: {type:'boolean'}, title: {type:'string',maxLength:80},
  labels: {type:'array',maxItems:8,items:{type:'string',maxLength:30}},
  values: {type:'array',maxItems:8,items:{type:'number'}},
  unit: {type:'string',maxLength:40}, source_title: {type:'string',maxLength:100},
  source_url: {type:'string',maxLength:500}, chart_type: {type:'string',enum:['bar','line']}
};

export async function researchGraph(question, options={}) {
  const {data}=await respond({
    tools:[{type:'web_search',search_context_size:'low'}],tool_choice:'required',
    reasoning:{effort:'low'},include:['web_search_call.action.sources'],max_output_tokens:1800,
    input:'Research this graph request: '+question+'\nFind ONE reliable primary source explicitly reporting two to eight comparable numeric observations in the same unit. Copy numeric values exactly. Use concise axis labels (at most 30 characters, e.g. just the census year), a short title and a unit. Keep units, geography, and dates precise. Do not estimate, interpolate, invent data, use a related proxy, or combine unrelated studies. Use ordered years for trends. If matching data are unavailable, set found=false. Give the exact URL of the evidence and the publisher.',
    text:{format:{type:'json_schema',name:'sourced_series',strict:true,schema:{type:'object',properties:fields,required:Object.keys(fields),additionalProperties:false}}}
  },{timeoutMs:16000,...options});
  if (data.status === 'incomplete') return null;
  let pointSet;
  try { pointSet=JSON.parse(outputText(data)); } catch {return null;}
  if (pointSet?.found !== true || !isPublicHttpUrl(pointSet.source_url)) return null;
  const canonical = link => {try { const url=new URL(link);url.hash='';return url.href; } catch {return null;}};
  if(!citedUrls(data).some(url=>canonical(url)===canonical(pointSet.source_url))) return null;
  const checked=checkSeries(pointSet);
  return checked.ok ? checked.args : null;
}
