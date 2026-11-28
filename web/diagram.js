// Diagrams for OnCue slides: a process, a cycle, a hub of related ideas, a
// two-sided comparison, a timeline, or a pyramid of levels. Drawn with plain
// HTML and one SVG layer for lines, so every presentation style re-colours them.

const NS = 'http://www.w3.org/2000/svg';
const W = 1088; // the drawing area inside a 1280×720 slide
const H = 392;

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined && text !== null) node.textContent = String(text);
  return node;
}

function svg(tag, attributes = {}) {
  const node = document.createElementNS(NS, tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, String(value));
  return node;
}

function node(item, index, { numbered = false } = {}) {
  const box = el('div', 'dg-node');
  box.style.setProperty('--i', String(index));
  if (numbered) box.append(el('span', 'dg-num', index + 1));
  const text = el('div', 'dg-text');
  text.append(el('div', 'dg-label', item.label));
  if (item.detail) text.append(el('div', 'dg-detail', item.detail));
  box.append(text);
  return box;
}

function flow(items) {
  const row = el('div', 'dg-row');
  items.forEach((item, index) => {
    if (index > 0) row.append(el('div', 'dg-arrow'));
    row.append(node(item, index, { numbered: true }));
  });
  return row;
}

function timeline(items) {
  const row = el('div', 'dg-timeline');
  items.forEach((item, index) => {
    const stop = el('div', 'dg-stop');
    stop.style.setProperty('--i', String(index));
    stop.append(el('div', 'dg-when', item.label), el('div', 'dg-dot'));
    stop.append(el('div', 'dg-what', item.detail || ''));
    row.append(stop);
  });
  return row;
}

function pyramid(items) {
  const stack = el('div', 'dg-pyramid');
  items.forEach((item, index) => {
    const level = el('div', 'dg-level');
    level.style.setProperty('--i', String(index));
    level.style.width = `${Math.round(38 + (62 * (index + 1)) / items.length)}%`;
    level.append(el('span', 'dg-label', item.label));
    if (item.detail) level.append(el('span', 'dg-detail', item.detail));
    stack.append(level);
  });
  return stack;
}

function versus(items, groups) {
  const grid = el('div', 'dg-versus');
  const sides = [el('div', 'dg-side'), el('div', 'dg-side')];
  sides.forEach((side, index) => {
    side.append(el('div', 'dg-side-title', groups[index] || (index === 0 ? 'One' : 'The other')));
    side.append(el('div', 'dg-side-list'));
  });
  // items carry group 1 or 2; without groups they alternate
  items.forEach((item, index) => {
    const which = item.group === 2 ? 1 : item.group === 1 ? 0 : index % 2;
    const entry = node(item, index);
    sides[which].lastChild.append(entry);
  });
  grid.append(sides[0], el('div', 'dg-vs', 'vs'), sides[1]);
  return grid;
}

/** Points on an ellipse, starting at the top and going clockwise. */
function around(count, rx, ry) {
  return Array.from({ length: count }, (_, index) => {
    const angle = -Math.PI / 2 + (index * 2 * Math.PI) / count;
    return { x: W / 2 + rx * Math.cos(angle), y: H / 2 + ry * Math.sin(angle), angle };
  });
}

function radial(items, center, isCycle) {
  const stage = el('div', 'dg-radial');
  const lines = svg('svg', { class: 'dg-lines', viewBox: `0 0 ${W} ${H}`, 'aria-hidden': 'true' });
  const rx = items.length <= 3 ? 330 : 400;
  const ry = 140;
  const points = around(items.length, rx, ry);

  if (isCycle) {
    lines.append(svg('ellipse', { cx: W / 2, cy: H / 2, rx, ry, class: 'dg-ring' }));
    // an arrowhead halfway between each pair of neighbours, pointing clockwise
    points.forEach((point, index) => {
      const next = points[(index + 1) % points.length];
      let middle = (point.angle + next.angle) / 2;
      if (next.angle < point.angle) middle += Math.PI; // wrap-around from the last item to the first
      const x = W / 2 + rx * Math.cos(middle);
      const y = H / 2 + ry * Math.sin(middle);
      // tangent of the ellipse at that angle
      const tangent = (Math.atan2(ry * Math.cos(middle), -rx * Math.sin(middle)) * 180) / Math.PI;
      lines.append(svg('path', { d: 'M -11 -9 L 11 0 L -11 9 Z', class: 'dg-head', transform: `translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${tangent.toFixed(1)})` }));
    });
  } else {
    for (const point of points) {
      lines.append(svg('line', { x1: W / 2, y1: H / 2, x2: point.x.toFixed(1), y2: point.y.toFixed(1), class: 'dg-spoke' }));
    }
  }
  stage.append(lines);

  items.forEach((item, index) => {
    const box = node(item, index, { numbered: isCycle });
    box.classList.add('dg-placed');
    box.style.left = `${((points[index].x / W) * 100).toFixed(2)}%`;
    box.style.top = `${((points[index].y / H) * 100).toFixed(2)}%`;
    stage.append(box);
  });
  if (center) {
    const hub = el('div', isCycle ? 'dg-center dg-center-quiet' : 'dg-center', center);
    stage.append(hub);
  }
  return stage;
}

const KINDS = new Set(['flow', 'cycle', 'hub', 'versus', 'timeline', 'pyramid']);

/**
 * @param {{kind: string, items: Array<{label: string, detail?: string, group?: number}>, center?: string, groups?: string[]}} diagram
 * @param {Set<string>} [shownBefore] labels already on screen, so only new ones animate in
 */
export function renderDiagram(diagram, shownBefore = null) {
  const kind = KINDS.has(diagram?.kind) ? diagram.kind : 'flow';
  const items = (Array.isArray(diagram?.items) ? diagram.items : [])
    .filter((item) => item && typeof item.label === 'string' && item.label.trim())
    .slice(0, 6);
  const root = el('div', `diagram diagram-${kind} count-${items.length}`);
  if (items.length === 0) return root;
  let body;
  if (kind === 'timeline') body = timeline(items);
  else if (kind === 'pyramid') body = pyramid(items);
  else if (kind === 'versus') body = versus(items, Array.isArray(diagram.groups) ? diagram.groups : []);
  else if (kind === 'cycle') body = radial(items, diagram.center || '', true);
  else if (kind === 'hub') body = radial(items, diagram.center || '', false);
  else body = flow(items);
  root.append(body);
  // Only parts that were not on screen a moment ago animate in.
  if (shownBefore) {
    for (const part of root.querySelectorAll('.dg-node, .dg-stop, .dg-level')) {
      const label = part.querySelector('.dg-label, .dg-when')?.textContent ?? '';
      part.dataset.label = label;
      if (!shownBefore.has(label)) part.classList.add('is-new');
    }
  } else {
    for (const part of root.querySelectorAll('.dg-node, .dg-stop, .dg-level')) {
      part.dataset.label = part.querySelector('.dg-label, .dg-when')?.textContent ?? '';
      part.classList.add('is-new');
    }
  }
  return root;
}
