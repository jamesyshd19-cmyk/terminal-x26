// Ordered process diagrams stay small enough to read at projector distance.
export const diagramTool = {
  name:'show_diagram', title:'Show a process diagram',
  description:'Show an ordered flow with two to six concise steps. For immediate display, supply title and steps when the presenter supplies the stages. When asked to find a diagram, pass only the question so the server searches the web. Otherwise pass the question so OnCue can search for a source and draw the documented process. Use show_chart for measured values.',
  inputSchema:{
    type:'object', properties:{
      title:{type:'string',maxLength:70},
      steps:{type:'array',minItems:2,maxItems:6,items:{type:'string',maxLength:48}},
      question:{type:'string',maxLength:280}
    }
  }
};

function clean(text, limit) {
  if (typeof text !== 'string') return '';
  const value=text.replace(/\s+/g,' ').trim();
  return value.length<=limit ? value : '';
}

export function checkDiagram(raw) {
  if (raw.steps === undefined) {
    const question=clean(raw.question,280);
    return question ? {ok:true,args:{question}} : {ok:false,message:'Supply a process to diagram or a title and two to six steps.'};
  }
  const title=clean(raw.title,70);
  if(!title || !Array.isArray(raw.steps) || raw.steps.length<2 || raw.steps.length>6) {
    return {ok:false,message:'Supply a short title and two to six ordered steps.'};
  }
  const steps=raw.steps.map(step=>clean(step,48));
  return steps.every(Boolean) ? {ok:true,args:{title,steps}} : {ok:false,message:'Keep every step between one and 48 characters.'};
}
