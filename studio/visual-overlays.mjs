// Group 0 is the intersection. Group 1 is the left set and group 2 is the right set.
export function vennRegions({groups, items}) {
  if (!Array.isArray(groups) || groups.length !== 2 ||
      !groups.every(name => typeof name === 'string' && name.trim() && name.length <= 28)) {
    throw new Error('Name both sets for the Venn diagram.');
  }
  if (!Array.isArray(items) || items.length === 0) throw new Error('Supply at least one Venn item.');
  const regions = [groups[0], 'Both', groups[1]].map(title => ({title, labels:[]}));
  for (const item of items) {
    if (!item || ![0,1,2].includes(item.group) || typeof item.label !== 'string' ||
        !item.label.trim() || item.label.length > 48) throw new Error('Give each short label a Venn region.');
    const labels = regions[item.group === 0 ? 1 : item.group === 1 ? 0 : 2].labels;
    if (labels.length >= 3) throw new Error('Use at most three short labels per Venn region.');
    labels.push(item.label.trim());
  }
  return regions;
}

function canvasImage(width, height, description) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  canvas.setAttribute('role','img');
  canvas.setAttribute('aria-label',description);
  return canvas;
}

function wrap(ctx, text, width) {
  const lines = [];
  let line = '';
  for (const word of text.split(/\s+/)) {
    const next = line ? line+' '+word : word;
    if (line && ctx.measureText(next).width > width) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  if (line) lines.push(line);
  return lines;
}

export function drawVenn(diagram) {
  const regions = vennRegions(diagram);
  const description = regions.map(({title,labels}) => title+': '+labels.join(', ')).join('. ');
  const canvas = canvasImage(1000,420,description);
  const ctx = canvas.getContext('2d');
  for (const [cx,fill,stroke] of [[375,'#d4e9dfee','#37775e'],[625,'#e4d8f4b3','#795f98']]) {
    ctx.beginPath();
    ctx.ellipse(cx,210,275,195,0,0,2*Math.PI);
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.lineWidth = 3;
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
  ctx.fillStyle = '#172e31';
  ctx.textAlign = 'center';
  regions.forEach(({title,labels}, index) => {
    const x = [269,500,731][index];
    const width = index === 1 ? 190 : 180;
    let font = 22;
    let lines;
    do {
      ctx.font = font+'px Arial';
      lines = labels.flatMap(label => wrap(ctx,label,width));
      if (lines.length*(font+4) <= 148 || font <= 14) break;
      font -= 1;
    } while (true);
    const firstY = 218 - lines.length*(font+4)/2;
    ctx.font = 'bold 26px Arial';
    ctx.fillText(title,x,firstY-10,width);
    ctx.font = font+'px Arial';
    lines.forEach((line,i) => ctx.fillText(line,x,firstY+22+i*(font+4),width));
  });
  return canvas;
}

// The caller supplies the plotted point in the source canvas's pixel coordinates.
// This keeps bar and line scales under the original renderer's control.
export function drawSpikeCallout(plot, point, spike) {
  if (!spike) return plot;
  const observed = spike.from+' → '+spike.to+'   +'+new Intl.NumberFormat('en',{maximumSignificantDigits:6}).format(spike.increase);
  const citation = spike.sourceUrl && spike.explanation ? spike.sourceTitle+' · '+new URL(spike.sourceUrl).hostname : '';
  const explanation = citation ? spike.explanation : '';
  const canvas = canvasImage(plot.width,plot.height+154,
    [plot.getAttribute('aria-label'),'Largest increase: '+observed,explanation,citation].filter(Boolean).join('. '));
  const ctx = canvas.getContext('2d');
  ctx.drawImage(plot,0,0);
  const direction = point.x > plot.width/2 ? -1 : 1;
  const dy = point.y < 65 ? 1 : -1;
  const tip = {x:point.x+8*direction, y:point.y+4*dy};
  const tail = {x:tip.x+49*direction, y:tip.y+30*dy};
  const angle = Math.atan2(tip.y-tail.y,tip.x-tail.x);
  ctx.strokeStyle = '#9d3d13';
  ctx.fillStyle = '#9d3d13';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(tail.x,tail.y);
  ctx.lineTo(tip.x,tip.y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(tip.x,tip.y);
  for (const offset of [-0.49,0.49]) ctx.lineTo(tip.x-15*Math.cos(angle+offset),tip.y-15*Math.sin(angle+offset));
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#fcf1de';
  ctx.fillRect(0,plot.height,plot.width,154);
  ctx.fillStyle = '#67300f';
  ctx.font = 'bold 24px Arial';
  ctx.fillText('Largest increase   '+observed,28,plot.height+35,plot.width-56);
  ctx.fillStyle = '#252e29';
  ctx.font = '21px Arial';
  wrap(ctx,explanation,plot.width-56).forEach((line,i) => ctx.fillText(line,28,plot.height+72+i*26,plot.width-56));
  if (citation) {
    ctx.font = '17px Arial';
    ctx.fillText(citation,28,plot.height+137,plot.width-56);
  }
  return canvas;
}
