const WIDTH = 960;
const HEIGHT = 540;
const themes = new Set(['ink', 'paper', 'clay', 'moss']);
const handles = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
const gestures = new WeakMap();
const lastTap = new WeakMap();
const clamp = (value, min, max) => Math.max(min, Math.min(max, value));

function node(className, tag = 'div') {
  const el = document.createElement(tag);
  el.className = className;
  return el;
}

function position(el, {x, y, w, h}) {
  Object.assign(el.style, {left: `${x / WIDTH * 100}%`, top: `${y / HEIGHT * 100}%`,
    width: `${w / WIDTH * 100}%`, height: `${h / HEIGHT * 100}%`});
}

function markedText(container, text, marks = []) {
  const events = new Map([[0, []], [text.length, []]]);
  for (const {start, end, mark} of marks) {
    if (!['highlight', 'bold'].includes(mark) || !Number.isInteger(start) || !Number.isInteger(end)) continue;
    const from = clamp(start, 0, text.length), to = clamp(end, 0, text.length);
    if (from >= to) continue;
    for (const [index, delta] of [[from, 1], [to, -1]]) {
      if (!events.has(index)) events.set(index, []);
      events.get(index).push([mark, delta]);
    }
  }
  const active = {highlight: 0, bold: 0};
  let previous = 0;
  for (const index of [...events.keys()].sort((a, b) => a - b)) {
    if (index > previous) {
      const slice = text.slice(previous, index);
      if (active.highlight || active.bold) {
        const span = node('oc-slide-run', 'span');
        span.classList.toggle('oc-slide-highlight', active.highlight > 0);
        span.classList.toggle('oc-slide-bold', active.bold > 0);
        span.textContent = slice;
        container.append(span);
      } else container.append(document.createTextNode(slice));
    }
    for (const [kind, delta] of events.get(index)) active[kind] += delta;
    previous = index;
  }
}

function objectNode(item, interactive) {
  const box = node('oc-slide-object');
  box.dataset.elementId = item.id;
  box.dataset.kind = item.type;
  position(box, item);
  if (interactive) {
    box.tabIndex = 0;
    box.setAttribute('role', 'button');
    box.setAttribute('aria-label', item.type === 'text' ? item.text || 'Empty text' : item.alt || item.type);
  }
  if (item.type === 'text') {
    const role = ['title', 'label'].includes(item.role) ? item.role : 'body';
    const copy = node(`oc-slide-text oc-slide-${role}`);
    if (Number.isFinite(item.fontSize)) copy.style.fontSize = `${item.fontSize / WIDTH * 100}cqw`;
    if (item.color) copy.style.color = item.color;
    if (item.bold) copy.classList.add('oc-slide-bold');
    markedText(copy, item.text || '', item.marks);
    box.append(copy);
  } else if (item.type === 'image') {
    const img = node('oc-slide-image', 'img');
    img.alt = item.alt || '';
    if (item.fit === 'contain') img.style.objectFit = 'contain';
    img.draggable = false;
    if (item.src) img.src = item.src;
    box.append(img);
  } else {
    const shape = node('oc-slide-shape');
    if (item.fill) shape.style.backgroundColor = item.fill;
    if (item.type === 'ellipse') shape.style.borderRadius = '50%';
    box.append(shape);
  }
  return box;
}

function transformed(base, handle, dx, dy) {
  if (!handle) return {...base, x: clamp(base.x + dx, 0, WIDTH - base.w), y: clamp(base.y + dy, 0, HEIGHT - base.h)};
  let {x,y} = base;
  let right = x + base.w, bottom = y + base.h;
  const minW = Math.min(8, base.w), minH = Math.min(8, base.h);
  if (handle.includes('w')) x = clamp(x + dx, 0, right - minW);
  if (handle.includes('e')) right = clamp(right + dx, x + minW, WIDTH);
  if (handle.includes('n')) y = clamp(y + dy, 0, bottom - minH);
  if (handle.includes('s')) bottom = clamp(bottom + dy, y + minH, HEIGHT);
  return {x, y, w:right - x, h:bottom - y};
}

const sameBox = (a, b) => a.x === b.x && a.y === b.y && a.w === b.w && a.h === b.h;

function select(view, id, notify) {
  const changed = view.selectedId !== id;
  view.selectedId = id;
  view.outline?.remove();
  view.outline = null;
  const object = view.objects.get(id);
  if (object) {
    const outline = node('oc-slide-outline');
    position(outline, object.item);
    if (view.options.onTransform) for (const direction of handles) {
      const handle = node('oc-slide-handle');
      handle.dataset.corner = direction;
      outline.append(handle);
    }
    view.stage.append(outline);
    view.outline = outline;
  }
  if (changed && notify) view.options.onSelect?.(id);
}

function showBox(drag, rect) {
  const {view, id} = drag;
  position(view.objects.get(id).box, rect);
  if (view.outline && view.selectedId === id) position(view.outline, rect);
}

function begin(container, view, event) {
  if (gestures.has(container) || !event.isPrimary || event.button !== 0) return;
  const handle = event.target.closest('.oc-slide-handle')?.dataset.corner;
  const id = handle ? view.selectedId : event.target.closest('.oc-slide-object')?.dataset.elementId;
  if (!id) { select(view, null, true); return; }
  const {box, item} = view.objects.get(id);
  const {x, y, w, h} = item;
  const base = {x, y, w, h};
  const win = container.ownerDocument.defaultView;
  const controller = new AbortController();
  const listen = (target, type, fn) => target.addEventListener(type, fn, {capture:true,signal:controller.signal});
  const drag = {id, view, base, next:base, moved:false, finish};
  gestures.set(container, drag);
  const pointer = event.pointerId;
  const left = event.clientX, top = event.clientY;

  function update(e) {
    const dx = e.clientX - left, dy = e.clientY - top;
    if (!drag.moved && Math.hypot(dx,dy) < 3) return;
    drag.moved = true;
    const current = drag.view;
    const bounds = current.stage.getBoundingClientRect();
    if (!current.options.onTransform || !bounds.width || !bounds.height) return;
    const next = transformed(base, handle, Math.round(dx * WIDTH / bounds.width), Math.round(dy * HEIGHT / bounds.height));
    if (sameBox(next, drag.next)) return;
    drag.next = next;
    showBox(drag, next);
    current.options.onPreview?.(id, next);
  }

  function finish(reason, up) {
    if (gestures.get(container) !== drag) return;
    gestures.delete(container);
    controller.abort();
    if (container.hasPointerCapture(pointer)) container.releasePointerCapture(pointer);
    const current = drag.view;
    current.stage.classList.remove('oc-slide-dragging');
    const prior = lastTap.get(container);
    lastTap.delete(container);
    try {
      if (reason === 'replaced') return;
      if (reason === 'cancel') {
        showBox(drag, base);
        current.options.onPreview?.(id, base);
        return;
      }
      if (!sameBox(base, drag.next)) current.options.onTransform?.(id, drag.next);
      if (!up || drag.moved || handle) return;
      if (prior?.id === id && up.timeStamp - prior.time < 500 && Math.hypot(up.clientX - prior.x, up.clientY - prior.y) < 8) {
        if (item.type === 'text') current.options.onEdit?.(id);
      } else lastTap.set(container, {id, time:up.timeStamp, x:up.clientX, y:up.clientY});
    } finally {current.options.onGesture?.(false);}
  }

  // The host survives slide redraws. Window listeners finish even if capture transfers
  // to another element, or release occurs over the toolbar or outside the stage.
  listen(win, 'pointermove', e => {
    if (e.pointerId !== pointer) return;
    if (e.pointerType === 'mouse' && !e.buttons) { finish('commit'); return; }
    update(e);
  });
  const release = e => {update(e); finish('commit', e);};
  listen(win, 'pointerup', e => {if (e.pointerId === pointer) release(e);});
  if (event.pointerType === 'mouse') listen(win, 'mouseup', release);
  listen(win, 'pointercancel', e => {if (e.pointerId === pointer) finish('commit');});
  listen(win, 'blur', e => {if (e.target === win) finish('commit');});
  listen(container.ownerDocument, 'visibilitychange', () => {if (container.ownerDocument.hidden) finish('commit');});
  listen(win, 'keydown', e => {
    if (e.key === 'Escape') {e.preventDefault(); e.stopImmediatePropagation(); finish('cancel');}
  });
  try {container.setPointerCapture(pointer);} catch { /* Window listeners still own this gesture. */ }
  event.preventDefault();
  box.focus({preventScroll:true});
  view.stage.classList.add('oc-slide-dragging');
  view.options.onGesture?.(true);
  if (view.selectedId !== id) select(view, id, true);
}

/** Render a width-constrained 16:9 slide. Omitting callbacks creates an inert preview. */
export function renderSlide(container, slide, options = {}) {
  const interactive = Boolean(options.onSelect || options.onTransform || options.onEdit);
  const stage = node('oc-slide-stage');
  stage.dataset.theme = themes.has(slide.theme) ? slide.theme : 'paper';
  const view = {stage, slideId:slide.id, options, objects:new Map(), selectedId:null, outline:null};
  for (const item of slide.elements) {
    const box = objectNode(item, interactive);
    view.objects.set(item.id, {box, item});
    stage.append(box);
  }
  const drag = gestures.get(container);
  const updated = drag && view.objects.get(drag.id)?.item;
  const canContinue = drag && interactive && drag.view.slideId === slide.id && updated && sameBox(updated, drag.base);
  if (drag && !canContinue) drag.finish('replaced');
  container.replaceChildren(stage);
  if (!interactive) return;
  stage.classList.add('oc-slide-editor');
  select(view, canContinue ? drag.id : options.selectedId ?? null, false);
  if (canContinue) {
    drag.view = view;
    showBox(drag, drag.next);
    stage.classList.add('oc-slide-dragging');
  }
  stage.addEventListener('pointerdown', e => begin(container, view, e));
  stage.addEventListener('keydown', event => {
    const id = event.target.closest('.oc-slide-object')?.dataset.elementId;
    if (!id || !['Enter', ' '].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (id !== view.selectedId) select(view, id, true);
    if (event.key === 'Enter' && view.objects.get(id).item.type === 'text') options.onEdit?.(id);
  });
}
