import { respond, outputText, citedUrls, isPublicHttpUrl } from './media.js';
import { createLookupCache, normalizeLookupQuery } from './lookup-cache.js';
import { checkDiagram } from '../shared/diagram.js';

const schema = {
  type:'object',additionalProperties:false,required:['found','title','steps','source_title','source_url'],
  properties:{found:{type:'boolean'},title:{type:'string'},steps:{type:'array',items:{type:'string'}},
    source_title:{type:'string'},source_url:{type:'string'}}
};
const cache = createLookupCache();

async function research(question, options) {
  const {data}=await respond({
    reasoning:{effort:'low'},max_output_tokens:850,
    tools:[{type:'web_search',search_context_size:'low'}],tool_choice:'required',include:['web_search_call.action.sources'],
    instructions:'Find an authoritative public source explaining the named process. Read its sequence and summarize it in two to six short ordered stages for an original flow diagram. Title up to 70 characters; each stage up to 48. Report the source publisher and its exact search-result URL. Do not invent transitions, measurements or numerical claims. If no source supports the process, return found=false.',
    input:question,text:{format:{type:'json_schema',name:'process_diagram',strict:true,schema}}
  },{...options,timeoutMs:options.timeoutMs??12000,model:'gpt-6.2-sol',tiers:['ultrafast']});
  if(data.status==='incomplete') return null;
  let result;
  try {result=JSON.parse(outputText(data));}catch{return null;}
  if(result?.found!==true || !Array.isArray(result.steps) || typeof result.source_url!=='string' ||
      result.source_url.length>500 || !isPublicHttpUrl(result.source_url)) return null;
  const canonical = url => {try {const u=new URL(url);u.hash='';return u.href;}catch{return null;}};
  if(!citedUrls(data).some(url=>canonical(url)===canonical(result.source_url)))return null;
  const checked=checkDiagram({title:result.title,steps:result.steps});
  if(!checked.ok || [checked.args.title,...checked.args.steps].some(label=>/\b\d+(?:[.,]\d+)?(?:%|\b)/u.test(label))) return null;
  return {...checked.args,sourceTitle:String(result.source_title || new URL(result.source_url).hostname).slice(0,100),
    sourceUrl:result.source_url};
}

export function generateDiagram(question, options={}) {
  const key=normalizeLookupQuery(question);
  return (options.cache || cache)(key,()=>research(question,options));
}
