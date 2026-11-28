// A single projected plot for the native audience and the portable Studio slide.
export function drawGraph(graph) {
  const {values,labels,type,unit}=graph;
  const canvas=document.createElement('canvas');
  canvas.width=1000; canvas.height=376;
  const ctx=canvas.getContext('2d');
  const left=86, right=986, top=46, bottom=291;
  const ink='#18372d', accent='#147358', grid='#bdc8bd';
  const dataMin=Math.min(...values), dataMax=Math.max(...values);
  // Bars measure distance from zero; a line uses the observed range.
  let min=type==='bar'?Math.min(0,dataMin):dataMin;
  let max=type==='bar'?Math.max(0,dataMax):dataMax;
  if(max===min){const pad=Math.abs(max)*0.05||1;min-=pad;max+=pad;}
  const span=max-min;
  const y=v=>bottom-(v-min)/span*(bottom-top);
  const slot=(right-left)/values.length;
  const x=i=>left+slot*(i+0.5);
  function label(text,xPos,yPos,color,align,font,width) {
    ctx.font=font;ctx.fillStyle=color;ctx.textAlign=align;ctx.fillText(String(text),xPos,yPos,width);
  }
  if(unit) label(unit,left,20,ink,'left','bold 17px Arial',800);
  for(let step=0;step<=4;step++){
    const tick=min+span*step/4, yp=y(tick);
    ctx.strokeStyle=grid;ctx.lineWidth=1;ctx.beginPath();ctx.moveTo(left,yp);ctx.lineTo(right,yp);ctx.stroke();
    const compact=new Intl.NumberFormat('en',{notation:'compact',maximumSignificantDigits:4}).format(tick);
    label(compact,left-10,yp+5,ink,'right','15px Arial',left-12);
  }
  if(type==='line'){
    ctx.strokeStyle=accent;ctx.lineWidth=4;ctx.beginPath();
    values.forEach((val,i)=>i?ctx.lineTo(x(i),y(val)):ctx.moveTo(x(i),y(val)));
    ctx.stroke();
  }
  values.forEach((value,i)=>{
    const xp=x(i),yp=y(value);
    ctx.fillStyle=accent;
    if(type==='bar'){
      const zero=y(0);
      ctx.fillRect(xp-slot*0.25,Math.min(zero,yp),slot*0.5,Math.max(1,Math.abs(zero-yp)));
    } else{
      ctx.beginPath();ctx.arc(xp,yp,6,0,Math.PI*2);ctx.fill();
    }
    label(String(value),xp,yp-10,ink,'center','bold 19px Arial',slot-6);
    const words=labels[i].split(/\s+/);
    ctx.font='17px Arial';
    let line='',row=0;
    for(const word of words){
      const candidate=line?line+' '+word:word;
      if(line && ctx.measureText(candidate).width>slot-8 && row<2){
        label(line,xp,bottom+26+row*21,ink,'center','17px Arial',slot-8);
        line=word;row++;
      }else line=candidate;
    }
    label(line,xp,bottom+26+row*21,ink,'center','17px Arial',slot-8);
  });
  const description=labels.map((s,i)=>s+': '+values[i]).join(', ')+(unit?' ('+unit+')':'');
  canvas.setAttribute('role','img');canvas.setAttribute('aria-label',description);
  return canvas;
}

export function graphSlide(slide) {
  const canvas=drawGraph(slide.graph);
  const elements=[
    {id:'voice-title',type:'text',role:'title',x:48,y:26,w:864,h:95,fontSize:40,text:slide.title},
    {id:'voice-graph',type:'image',x:36,y:134,w:888,h:334,src:canvas.toDataURL('image/png'),fit:'contain',
      alt:canvas.getAttribute('aria-label').slice(0,240)}
  ];
  if(slide.graphSource){
    elements.push({id:'voice-example',type:'text',role:'body',x:48,y:475,w:864,h:52,fontSize:16,
      text:slide.graphSourceUrl ? slide.graphSource+' · '+new URL(slide.graphSourceUrl).hostname : slide.graphSource});
  }
  return {id:'oncue-live',theme:'paper',elements};
}

// Positions follow a continuous path across the first row, then back across the second row.
export function drawDiagram({steps}) {
  const canvas=document.createElement('canvas');
  canvas.width=1000; canvas.height=376;
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label',steps.join(' → '));
  const ctx=canvas.getContext('2d');
  const rows=steps.length>3 ? 2 : 1, columns=Math.ceil(steps.length/rows);
  const gap=46, width=(964-(columns-1)*gap)/columns, height=rows===1?146:128;
  const coordinates=steps.map((_,index)=>{
    const row=Math.floor(index/columns), col=row ? columns-1-index%columns : index;
    return {x:18+col*(width+gap), y:rows===1?110:24+row*190};
  });
  function arrow(x0,y0,x1,y1) {
    const angle=Math.atan2(y1-y0,x1-x0);
    ctx.strokeStyle='#336753';ctx.lineWidth=3;
    ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);
    ctx.moveTo(x1-10*Math.cos(angle-0.48),y1-10*Math.sin(angle-0.48));
    ctx.lineTo(x1,y1);ctx.lineTo(x1-10*Math.cos(angle+0.48),y1-10*Math.sin(angle+0.48));ctx.stroke();
  }
  for(let i=1;i<coordinates.length;i++){
    const prev=coordinates[i-1], next=coordinates[i];
    if(prev.y!==next.y) arrow(prev.x+width/2,prev.y+height+3,next.x+width/2,next.y-5);
    else if(prev.x<next.x) arrow(prev.x+width+3,prev.y+height/2,next.x-5,next.y+height/2);
    else arrow(prev.x-3,prev.y+height/2,next.x+width+5,next.y+height/2);
  }
  coordinates.forEach(({x,y},i)=>{
    ctx.fillStyle=i===0?'#244c3e':'#e4ebe1';
    ctx.beginPath();ctx.roundRect(x,y,width,height,14);ctx.fill();
    ctx.fillStyle=i===0?'#c2e8bd':'#526a59';ctx.font='bold 17px Arial';
    ctx.fillText(String(i+1).padStart(2,'0'),x+22,y+30);
    ctx.fillStyle=i===0?'#fff':'#19372c';ctx.font='bold 26px Arial';
    const lines=[];
    let line='';
    for(const word of steps[i].split(/\s+/)){
      const next=line ? line+' '+word : word;
      if(line && ctx.measureText(next).width>width-44 && lines.length<2){lines.push(line);line=word;}
      else line=next;
    }
    lines.push(line);
    const first=y+height/2+15-(lines.length-1)*12;
    lines.forEach((text,j)=>ctx.fillText(text,x+22,first+j*27,width-44));
  });
  return canvas;
}

export function diagramSlide(slide) {
  const canvas=drawDiagram(slide.diagram);
  const elements=[
    {id:'voice-title',type:'text',role:'title',x:48,y:26,w:864,h:95,fontSize:40,text:slide.title},
    {id:'voice-graph',type:'image',x:36,y:134,w:888,h:334,src:canvas.toDataURL('image/png'),fit:'contain',
      alt:canvas.getAttribute('aria-label').slice(0,240)}
  ];
  if(slide.diagram.sourceUrl){
    const host=new URL(slide.diagram.sourceUrl).hostname;
    elements.push({id:'voice-example',type:'text',role:'body',x:48,y:475,w:864,h:52,fontSize:16,
      text:'Source: '+slide.diagram.sourceTitle+' · '+host});
  }
  return {id:'oncue-live',theme:'paper',elements};
}
