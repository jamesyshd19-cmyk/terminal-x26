const slideNode = document.querySelector('.slide');
const revisionNode = document.querySelector('#revision');
const statusNode = document.querySelector('#status');
let revision = -1;

function block(tag, key, slide) {
  const node = document.createElement(tag);
  const text = slide[key];
  const marks = slide.marks.filter(mark => mark.field === key);
  const edges = [...new Set([0, text.length, ...marks.flatMap(m => [m.start,m.end])])].sort((a,b)=>a-b);
  for (let i=1;i<edges.length;i++) {
    const start=edges[i-1], end=edges[i];
    let fragment = document.createTextNode(text.slice(start,end));
    const active = marks.filter(m => m.start <= start && m.end >= end);
    for (const [mark, element] of [['bold','strong'],['highlight','mark']]) {
      if (active.some(m => m.mark===mark)) {
        const wrapper=document.createElement(element);
        wrapper.append(fragment); fragment=wrapper;
      }
    }
    node.append(fragment);
  }
  return node;
}
function render(snapshot) {
  if (snapshot.revision <= revision) return;
  revision=snapshot.revision;
  if (revisionNode) revisionNode.textContent='Revision '+revision+' · '+({voiceos:'MCP adapter',manual:'Manual rehearsal'}[snapshot.source] || 'Ready');
  const slide=snapshot.slide;
  const frame=document.createDocumentFragment();
  if (slide) {
    frame.append(block('h1','title',slide), block('p','body',slide));
    if (slide.example) {
      const example=block('p','example',slide);
      example.className='example';frame.append(example);
    }
  }
  slideNode.replaceChildren(frame);
}
const events = new EventSource('/events');
events.onmessage = event => render(JSON.parse(event.data));
events.onopen = () => { if(revisionNode) revisionNode.title='Connected'; };
events.onerror = () => { if(statusNode) statusNode.textContent='Connection interrupted. Reconnecting…'; };
async function action(tool,args) {
  try {
    if (revision < 0) throw Error('Waiting for the session. Try again once connected.');
    const result=await fetch('/api/action',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({tool,arguments:args,actionId:crypto.randomUUID(),expectedRevision:revision})});
    const entry=await result.json();
    if(entry.snapshot) render(entry.snapshot);
    statusNode.textContent=entry.ok?'Published revision '+entry.snapshot.revision+'.':(entry.message||'Could not publish.');
  } catch(error) {statusNode.textContent=error.message;}
}
document.querySelector('#compose')?.addEventListener('submit',event=>{
  event.preventDefault(); action('show_slide',Object.fromEntries(new FormData(event.currentTarget)));
});
document.querySelector('#format')?.addEventListener('submit',event=>{
  event.preventDefault(); const args=Object.fromEntries(new FormData(event.currentTarget));
  if(args.occurrence) args.occurrence=Number(args.occurrence); else delete args.occurrence;
  action('format_text',args);
});
document.querySelector('#undo')?.addEventListener('click',()=>action('undo',{}));
