export const illustrativeFooter = 'Illustrative data only, not measured population estimates.';

export const chartTool = {
  name:'show_chart', title:'Show a line or bar graph',
  description:'Draw a line or bar graph. If the presenter supplies data, pass the title, chart type, ordered labels and corresponding numeric values. Include any supplied units, source title, source URL or disclaimer. Set illustrative=true only when the presenter requests or supplies explicitly illustrative data. For a real-world graph without supplied values, pass the question for server-side OpenAI web research. Never invent measurements. On an existing graph pass just chart_type to switch types. Set annotate_spike=true to mark the largest increase, including as a follow-up on the displayed chart. Use query_data for the loaded attendance dataset.',
  inputSchema:{type:'object',properties:{
    title:{type:'string',maxLength:80}, question:{type:'string',maxLength:300},
    chart_type:{type:'string',enum:['line','bar']}, unit:{type:'string',maxLength:40},
    labels:{type:'array',minItems:2,maxItems:8,items:{type:'string',maxLength:30}},
    values:{type:'array',minItems:2,maxItems:8,items:{type:'number'}},
    source_title:{type:'string',maxLength:100}, source_url:{type:'string',maxLength:500},
    disclaimer:{type:'string',maxLength:160,description:'Optional note to display below the supplied data.'},
    annotate_spike:{type:'boolean',description:'Draw an arrow to the largest positive interval change. Research a reason only when supported.'},
    illustrative:{type:'boolean',description:'Set only for explicit sample or fictional data.'}
  }}
};

const fail = message => ({ok:false,message});
export function checkSeries(a) {
  const type = a.chart_type;
  if (type !== undefined && !['line','bar'].includes(type)) return fail('Choose a line or bar graph.');
  const args = {};
  if (a.annotate_spike !== undefined && typeof a.annotate_spike !== 'boolean') return fail('annotate_spike must be true or false.');
  if (a.annotate_spike) args.annotate_spike = true;
  if (type) args.chart_type=type;
  for (const [key,max] of Object.entries({title:80,question:300,unit:40,source_title:100,source_url:500,disclaimer:160})) {
    if (a[key] === undefined) continue;
    if (typeof a[key] !== 'string' || a[key].length > max) return fail('Invalid chart field: '+key);
    if(a[key].trim()) args[key]=a[key].trim();
  }
  if (a.labels === undefined && a.values === undefined) {
    if (a.illustrative || (!args.question && !args.chart_type && !args.annotate_spike)) return fail('Supply the series or a question to research.');
    return {ok:true,args};
  }
  if (!args.title || !Array.isArray(a.labels) || !Array.isArray(a.values) || a.labels.length !== a.values.length ||
      a.labels.length < 2 || a.labels.length > 8) return fail('Supply a title and two to eight matching labels and values.');
  if (!a.labels.every(label=>typeof label === 'string' && label.trim() && label.length <= 30) ||
      !a.values.every(n=>Number.isFinite(n) && Math.abs(n)<=1e15)) return fail('Each point needs a label and a finite numeric value within ±1 quadrillion.');
  if (a.illustrative !== undefined && typeof a.illustrative !== 'boolean') return fail('Illustrative must be true or false.');
  if (a.illustrative !== true && args.source_url) {
    try {
      const url = new URL(args.source_url);
      if (!['https:','http:'].includes(url.protocol) || url.username || url.password) throw Error();
    } catch { return fail('Use an HTTP or HTTPS URL for the data source.'); }
  }
  return {ok:true,args:{...args,labels:a.labels.map(x=>x.trim()),values:[...a.values],illustrative:a.illustrative===true}};
}
