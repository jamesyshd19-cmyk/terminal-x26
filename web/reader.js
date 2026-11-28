import { segmentText } from './slide.js';
import { attendanceView, baselineDelta, registrationScenario } from './reader-data.js';

const byId = id => document.getElementById(id);
const el = (tag, text) => {
  const node = document.createElement(tag);
  if (text != null) node.textContent = String(text);
  return node;
};
let current = null;
let baseline = null;
let attendance = null;

function applyPreferences() {
  document.documentElement.style.fontSize = byId('scale').value+'%';
  document.documentElement.classList.toggle('contrast',byId('contrast').checked);
}
try {
  const prefs = JSON.parse(localStorage.getItem('oncue-reader-preferences'));
  if (['100','150','200'].includes(prefs?.scale)) byId('scale').value = prefs.scale;
  byId('contrast').checked = prefs?.contrast === true;
} catch { /* Reading still works when local storage is disabled. */ }
applyPreferences();
for (const control of ['scale','contrast']) byId(control).onchange = () => {
  applyPreferences();
  try {
    localStorage.setItem('oncue-reader-preferences', JSON.stringify({scale:byId('scale').value,contrast:byId('contrast').checked}));
  } catch { /* Apply the preference for this tab. */ }
};

function source(label,url) {
  const line = el('p',label);
  if (url) {
    try {
      const parsed = new URL(url);
      if (['https:','http:'].includes(parsed.protocol)) {
        const link=el('a',label || parsed.hostname);
        link.href=parsed.href; link.target='_blank'; link.rel='noopener noreferrer';
        line.replaceChildren(link);
      }
    } catch { /* A plain source label can be displayed on its own. */ }
  }
  return line;
}

function table(caption, headers) {
  const node=el('table'), head=node.createTHead().insertRow();
  node.createCaption().textContent=caption;
  for (const name of headers) {
    const th=el('th',name); th.scope='col';head.append(th);
  }
  node.createTBody();
  return node;
}
function dataRow(node,label) {
  const tr=node.tBodies[0].insertRow(), th=el('th',label);
  th.scope='row'; tr.append(th);
  return tr;
}
function chartTable(slide) {
  if (attendance) {
    const data=attendance;
    const headers=['Group',data.title];
    if (baseline) headers.push('Change from baseline');
    const node=table(data.title+' · '+data.scope,headers);
    for (const row of data.rows) {
      const tr=dataRow(node,row.label);
      const detail=el('details');
      detail.append(el('summary',row.display));
      if (data.unit === 'percent') {
        detail.append(el('p',row.numerator+' of '+row.denominator+' registrations. '+(slide.source || '')));
      } else detail.append(el('p',slide.source || data.title));
      detail.append(el('small','Slide revision '+data.revision));
      tr.insertCell().append(detail);
      if (baseline) tr.insertCell().textContent=baselineDelta(data,baseline,row) ?? 'Not comparable';
    }
    return node;
  }
  const graph=slide.graph;
  const node=table((graph.type==='line'?'Line chart':'Bar chart')+(graph.unit?' · '+graph.unit:''),['Label','Value']);
  graph.labels.forEach((label,i)=>{dataRow(node,label).insertCell().textContent=String(graph.values[i]);});
  return node;
}
function graphDescription(graph) {
  const {labels,values,unit}=graph;
  const low=values.indexOf(Math.min(...values)),high=values.indexOf(Math.max(...values));
  const point=i=>labels[i]+' ('+values[i]+(unit?' '+unit:'')+')';
  if (values[low]===values[high]) return 'All '+values.length+' values are '+values[low]+(unit?' '+unit:'')+'.';
  return 'Lowest at '+point(low)+'. Highest at '+point(high)+'.';
}
function diagramContent(d) {
  const fragment=document.createDocumentFragment();
  if (d.kind === 'venn' || d.kind === 'versus') {
    const groups=d.groups || ['Left','Right'];
    const list=el('dl');
    for (const [id,name] of [[1,groups[0]],...(d.kind==='venn'?[[0,'Both']]:[]),[2,groups[1]]]) {
      list.append(el('dt',name),el('dd',d.items.filter(i=>i.group===id).map(i=>[i.label,i.detail].filter(Boolean).join(' — ')).join(', ') || 'None specified'));
    }
    if (d.items.every(i=>Number.isInteger(i.group))) return list;
  }
  if (d.center) fragment.append(el('p',d.center));
  const list=el(['hub','versus'].includes(d.kind)?'ul':'ol');
  for (const item of d.items || d.steps.map(label=>({label}))) list.append(el('li',[item.label,item.detail].filter(Boolean).join(' — ')));
  fragment.append(list);return fragment;
}
function renderSlide() {
  const article=byId('slide'),slide=current?.slide;
  article.replaceChildren();
  if (!slide) {article.append(el('h1','Waiting for the first slide'));return;}
  for (const block of slide.blocks) {
    if (!block.text) continue;
    const node=el(block.id==='headline'?'h1':'p');
    for (const run of segmentText(block.text,block.marks)) {
      let content=document.createTextNode(run.text);
      for (const [on,tag] of [[run.bold,'strong'],[run.highlight,'mark']]) {
        if (on) { const wrapper=el(tag);wrapper.append(content);content=wrapper; }
      }
      node.append(content);
    }
    article.append(node);
  }
  if (slide.stat) article.append(el('p',[slide.stat.value,slide.stat.unit,slide.stat.label,slide.stat.year].filter(Boolean).join(' ')));
  if (slide.diagram) article.append(diagramContent(slide.diagram));
  if (slide.graph) article.append(el('p',graphDescription(slide.graph)));
  if (attendance || slide.graph) article.append(chartTable(slide));
  if (slide.graph?.annotation) {
    const a=slide.graph.annotation;
    article.append(el('p','Largest increase: '+a.from+' → '+a.to+' (+'+a.increase+').'));
    if (a.explanation && a.sourceUrl) article.append(el('p',a.explanation),source(a.sourceTitle,a.sourceUrl));
  }
  for (const image of slide.images?.length ? slide.images : slide.image ? [slide.image] : []) {
    if (!image.url?.startsWith('/media/') && !image.url?.startsWith('/fixtures/')) continue;
    const figure=el('figure'),img=el('img');
    img.src=image.url;img.alt=image.alt || image.query || 'Slide illustration';figure.append(img);
    if (image.credit) figure.append(el('figcaption',image.credit));
    article.append(figure);
  }
  if (slide.source || slide.sourceUrl) article.append(source(slide.source,slide.sourceUrl));
}
function updateScenario() {
  if (!attendance || !byId('scenario').open) return;
  const row=attendance.rows.find(r=>r.label===byId('group').value);
  if (!row) return;
  const extra=byId('extra').valueAsNumber, arrive=byId('arrive').valueAsNumber;
  const result=registrationScenario(attendance.metric,row,extra,arrive);
  byId('projection').textContent=result
    ? 'Hypothetical '+row.label+' · '+extra+' additional registrations with '+arrive+' checking in. '+attendance.title+' would be '+result.percent+' ('+result.numerator+' of '+result.denominator+'). Observed: '+row.display+'.'
    : 'Enter whole numbers. Check-ins cannot exceed additional registrations. The total must be greater than zero.';
}
function showBaseline() {
  byId('clear').hidden=!baseline;
  byId('baseline').textContent=baseline ? 'Pinned: '+baseline.title+' · '+baseline.scope+' · revision '+baseline.revision : '';
}
byId('pin').onclick=()=>{if(attendance){baseline=attendance;showBaseline();renderSlide();}};
byId('clear').onclick=()=>{baseline=null;showBaseline();renderSlide();byId('pin').focus();};
byId('assumptions').oninput=updateScenario;
byId('assumptions').onsubmit=e=>e.preventDefault();
byId('scenario').ontoggle=updateScenario;

const events=new EventSource('/api/events');
events.onopen=()=>{byId('connection').textContent='Live';};
events.onerror=()=>{byId('connection').textContent='Reconnecting…';};
events.addEventListener('snapshot',event=>{
  const snapshot=JSON.parse(event.data);
  if (snapshot.sessionId===current?.sessionId && snapshot.revision<=current.revision) return;
  if (snapshot.sessionId!==current?.sessionId) baseline=null;
  const oldGroup=byId('group').value;
  current={sessionId:snapshot.sessionId,revision:snapshot.revision,slide:snapshot.slide};
  attendance=attendanceView(snapshot);
  renderSlide();
  byId('compare').hidden=!attendance;
  showBaseline();
  byId('scenario').open=false;
  byId('scenario').hidden=attendance?.unit!=='percent';
  byId('group').replaceChildren();
  if (attendance) {
    for (const row of attendance.rows) byId('group').append(new Option(row.label,row.label));
    if (attendance.rows.some(r=>r.label===oldGroup)) byId('group').value=oldGroup;
  }
  const headline=snapshot.slide?.blocks.find(b=>b.id==='headline')?.text || 'Waiting for the first slide';
  byId('notice').textContent='Slide '+snapshot.revision+'. '+headline+(attendance?' '+attendance.scope+'.':'');
});
