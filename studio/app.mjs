import { createDeck, createSlide, createElement, cloneSlide, validateDeck, DeckStore, saveDeck, loadWorkspace, sameData } from './model.mjs';
import { executeDeckCommand, editSelectedSlide, textPatch } from './deck-commands.mjs';
import { renderSlide } from './canvas.mjs';
import { connectVoice, hasVoicePairing, voiceSlide } from './voice.mjs';
import { mountHandsFree } from './hands-free.mjs';

const $ = id => document.getElementById(id);
const icons = {
  plus: 'M10 4v12M4 10h12', down: 'm5 8 5 5 5-5', up: 'm5 12 5-5 5 5',
  left: 'm12 5-5 5 5 5', right: 'm8 5 5 5-5 5', close: 'm5 5 10 10m0-10L5 15',
  type: 'M3 6V4h14v2M10 4v12m-3 0h6', rect: 'M3 5h14v10H3z',
  ellipse: 'M17 10a7 6 0 1 1-14 0 7 6 0 1 1 14 0',
  image: 'M3 3h14v14H3zM4 14l4-5 3 3 2-2 3 4M13 6h.1',
  undo: 'm7 4-4 4 4 4M3 8h8a5 5 0 0 1 0 10', redo: 'm13 4 4 4-4 4m4-4H9a5 5 0 0 0 0 10',
  play: 'm6 3 10 7-10 7z', copy: 'M7 7h10v10H7zM4 13H3V3h10v1',
  trash: 'M3 5h14M7 5V3h6v2M5 5l1 12h8l1-12M8 8v6m4-6v6',
  front: 'M8 3h9v9H8zM5 8H3v9h9v-2', back: 'M3 8h9v9H3zM8 5V3h9v9h-2',
  sliders: 'M3 5h6m4 0h4M3 10h1m4 0h9M3 15h8m4 0h2M9 3v4M5 8v4m7 1v4',
  print: 'M5 7V3h10v4M5 14H3V8h14v6h-2M5 12h10v5H5zM14 10h.1',
  download: 'M10 2v10m-4-4 4 4 4-4M3 13v4h14v-4', upload: 'M10 13V3m-4 4 4-4 4 4M3 13v4h14v-4'
};
function icon(host) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  Object.entries({viewBox:'0 0 20 20', fill:'none', stroke:'currentColor', 'stroke-width':1.55, 'stroke-linecap':'round', 'stroke-linejoin':'round', 'aria-hidden':'true'}).forEach(([k,v]) => svg.setAttribute(k,v));
  const path = document.createElementNS(ns, 'path');
  path.setAttribute('d', icons[host.dataset.icon]);
  svg.append(path);
  host.replaceChildren(svg);
}
document.querySelectorAll('[data-icon]').forEach(icon);
const capital = s => s.charAt(0).toUpperCase() + s.slice(1);
const labelType = {text:'Text', rect:'Rectangle', ellipse:'Ellipse', image:'Image'};
const clamp = (n,min,max) => Math.min(max,Math.max(min,n));
const themeColors = {ink:'#202523', paper:'#f6f2e7', clay:'#e6b59e', moss:'#33483d'};
const slideTitle = slide => (slide.elements.find(e => e.type === 'text' && e.role === 'title')?.text ||
  slide.elements.find(e => e.type === 'text' && e.text.trim())?.text || 'Untitled slide').replace(/\s+/g, ' ').trim();

let loadIssue = '';
let restored = null;
let liveBinding = null;
let lastPersistedBinding = null;
try {
  const loaded = await loadWorkspace();
  restored = loaded.deck;
  lastPersistedBinding = loaded.binding;
  if (loaded.binding) liveBinding = {...loaded.binding, elementIds:new Map(loaded.binding.elementIds), previous:null};
}
catch { loadIssue = 'Local saving paused · export to keep edits'; }
const store = new DeckStore(restored || createDeck());
// Navigation belongs to this presenter tab. Deck files stay portable.
const viewKey = 'oncue-studio-presenter-view';
let view;
try { view = JSON.parse(sessionStorage.getItem(viewKey)); } catch {}
if (view?.deckId !== store.deck.id) view = null;
let slideId = store.deck.slides.find(slide => slide.id === view?.slideId)?.id ?? store.deck.slides[0].id;
let followVoice = view?.followVoice !== false;
let sessionIdle = false;
let savedView;
function rememberView() {
  const next = JSON.stringify({deckId:store.deck.id,slideId,followVoice});
  if (next === savedView) return;
  try { sessionStorage.setItem(viewKey,next); } catch {}
  savedView = next;
}
let selectedId = null;
let lastIndex = 0;
let saveInFlight = false;
let pendingSave = null;
let lastPersisted = restored;
let savePaused = !!loadIssue;
let timer;
let disconnectVoice;
let voiceSession = 0;
const handsFree = mountHandsFree();
let presenting = false;
let renderedSlide = null;
let renderedSelection = null;
let gestureActive = false;
let previewGeometry = null;
const currentSlide = () => store.deck.slides.find(s => s.id === slideId);
const currentElement = () => currentSlide()?.elements.find(e => e.id === selectedId);

function toast(message) {
  clearTimeout(timer);
  $('toast').textContent = message;
  $('toast').hidden = false;
  timer = setTimeout(() => { $('toast').hidden = true; }, 4200);
}
function setSaveStatus(message) { $('save-status').textContent = message; }
// Broadcast only save notifications. Presenters reread the committed deck and
// binding together, so they cannot show a half-saved slide or accept message data.
const workspaceEvents = typeof BroadcastChannel === 'function' ? new BroadcastChannel('oncue-studio-saves') : null;
let syncTicket = 0;
let readAfterSave = false;
let unsavedWorkspace = false;

async function syncPresenter() {
  if (!presenting || savePaused) return;
  if (saveInFlight) {readAfterSave = true; return;}
  if (unsavedWorkspace) return;
  const ticket = ++syncTicket, baseline = store.deck;
  let latest;
  try { latest = await loadWorkspace(); } catch { return; }
  if (ticket !== syncTicket || !presenting || savePaused || saveInFlight || unsavedWorkspace ||
      store.deck !== baseline || latest.deck?.id !== baseline.id) return;
  const deckChanged = !sameData(latest.deck,lastPersisted);
  if (!deckChanged && sameData(latest.binding,lastPersistedBinding)) return;
  const incomingFrame = latest.binding?.appliedFrame;
  const newCue = incomingFrame && !latest.binding.deleted && incomingFrame !== lastPersistedBinding?.appliedFrame;
  // Remote edits establish a new undo baseline; an old whole-deck undo would
  // erase the other tab's work. Do not write a synced snapshot back to storage.
  if (deckChanged) store.replace(latest.deck);
  const previous = incomingFrame && incomingFrame === liveBinding?.appliedFrame ? liveBinding.previous : null;
  liveBinding = latest.binding ? {...latest.binding,elementIds:new Map(latest.binding.elementIds),previous} : null;
  lastPersisted = latest.deck;
  lastPersistedBinding = latest.binding;
  if (newCue && followVoice && store.deck.slides.some(s => s.id === liveBinding.slideId)) {
    sessionIdle = false;
    slideId = liveBinding.slideId;
    selectedId = null;
  }
  render();
}
workspaceEvents?.addEventListener('message', event => {
  if (event.data === store.deck.id) void syncPresenter();
});
window.addEventListener('focus',() => { void syncPresenter(); });
document.addEventListener('visibilitychange',() => { if (!document.hidden) void syncPresenter(); });

async function queueSave() {
  if (savePaused) return;
  unsavedWorkspace = true;
  syncTicket++;
  const binding = liveBinding ? {deckId:liveBinding.deckId, slideId:liveBinding.slideId,
    elementIds:[...liveBinding.elementIds],appliedFrame:liveBinding.appliedFrame,...(liveBinding.scene ? {scene:liveBinding.scene} : {})} : null;
  if (binding && !store.deck.slides.some(slide => slide.id === binding.slideId)) {
    binding.deleted = true;
    binding.elementIds = [];
  }
  pendingSave = {deck:store.deck, binding};
  setSaveStatus('Saving…');
  if (saveInFlight) return;
  saveInFlight = true;
  try {
    while (pendingSave) {
      const {deck,binding} = pendingSave;
      pendingSave = null;
      try {
        await saveDeck(deck,lastPersisted,binding,lastPersistedBinding);
        lastPersistedBinding = binding;
        lastPersisted = deck;
        if (!pendingSave) {
          unsavedWorkspace = false;
          setSaveStatus('Saved on this device');
          workspaceEvents?.postMessage(deck.id);
        }
      } catch (error) {
        if (error.name === 'DeckConflictError') {
          savePaused = true;
          pendingSave = null;
          setSaveStatus('Newer local save · export edits, then reload');
          toast('Another tab saved this deck. Export this tab’s edits before reloading.');
        } else if (!pendingSave) setSaveStatus('Save failed · export a copy');
      }
    }
  } finally {
    saveInFlight = false;
    if (readAfterSave) {readAfterSave = false; void syncPresenter();}
  }
}
function change(mutator, after) {
  try {
    if (!store.change(mutator)) return false;
    after?.();
    render();
    queueSave();
    return true;
  } catch (error) {
    toast(error.message || 'That edit could not be applied.');
    render();
    return false;
  }
}
function modifySlide(mutator, after) {
  return change(deck => mutator(deck.slides.find(s => s.id === slideId)), after);
}
function modifyObject(patch, id = selectedId) {
  if (!id) return;
  modifySlide(slide => {
    const item = slide.elements.find(e => e.id === id);
    if (item) Object.assign(item, patch);
  });
}
function selectObject(id, focusCanvas = true) {
  selectedId = id;
  previewGeometry = null;
  renderStage();
  renderInspector();
  if (focusCanvas) $('stage').focus({preventScroll:true});
}
function selectSlide(id) {
  slideId = id;
  selectedId = null;
  render();
}
function insertSlide(slide) {
  change(deck => deck.slides.splice(deck.slides.findIndex(s => s.id === slideId) + 1, 0, slide), () => {
    slideId = slide.id;
    selectedId = null;
  });
}
function addSlide(layout = 'title') { insertSlide(createSlide(layout, currentSlide().theme)); }
function moveSlide(step) {
  change(deck => {
    const index = deck.slides.findIndex(s => s.id === slideId);
    const to = index + step;
    if (to < 0 || to >= deck.slides.length) return;
    deck.slides.splice(to,0,deck.slides.splice(index,1)[0]);
  });
}
function addObject(item, slideTarget = slideId) {
  change(deck => {
    const slide = deck.slides.find(s => s.id === slideTarget);
    if (!slide) throw new Error('The original slide was removed.');
    slide.elements.push(item);
  }, () => { slideId = slideTarget; selectedId = item.id; });
}
function deleteObject() {
  if (!currentElement()) return;
  modifySlide(slide => { slide.elements = slide.elements.filter(e => e.id !== selectedId); }, () => { selectedId = null; });
}
function moveLayer(step) {
  modifySlide(slide => {
    const from = slide.elements.findIndex(e => e.id === selectedId);
    const to = from + step;
    if (from < 0 || to < 0 || to >= slide.elements.length) return;
    slide.elements.splice(to,0,slide.elements.splice(from,1)[0]);
  });
}
function history(direction) {
  if (!store[direction]()) return;
  render();
  queueSave();
}
function focusText(id) {
  selectObject(id,false);
  $('object-text').focus();
  $('object-text').select();
}
function selectFromCanvas(id) {
  // The canvas already owns focus, the pointer capture, and the selection outline.
  selectedId = id;
  renderedSelection = id;
  previewGeometry = null;
  renderInspector();
}
function previewTransform(id, box) {
  if (id !== selectedId) return;
  previewGeometry = {id, box};
  showGeometry(box);
}
function renderStage() {
  const slide = currentSlide();
  if (renderedSlide?.id === slide.id && renderedSelection === selectedId &&
      (renderedSlide === slide || sameVisualSlide(renderedSlide,slide))) {
    renderedSlide = slide;
    return;
  }
  if (!gestureActive || renderedSlide?.id !== slide.id || renderedSelection !== selectedId) previewGeometry = null;
  renderedSlide = slide;
  renderedSelection = selectedId;
  renderSlide($('stage'),slide,{
    selectedId,
    onSelect:selectFromCanvas,
    onPreview:previewTransform,
    onGesture:active => {
      gestureActive = active;
      if (!active) previewGeometry = null;
    },
    onTransform:(id,box) => modifyObject(box,id),
    onEdit:focusText
  });
}
function button(label, className, activate) {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = className;
  b.textContent = label;
  b.addEventListener('click', activate);
  return b;
}
function span(className) {
  const s = document.createElement('span');
  s.className = className;
  return s;
}
const thumbs = new Map();
function renderList() {
  const slides = store.deck.slides;
  const list = $('slide-list');
  const ids = new Set(slides.map(s => s.id));
  for (const [id,entry] of thumbs) if (!ids.has(id)) { entry.node.remove(); thumbs.delete(id); }
  slides.forEach((slide,i) => {
    let entry = thumbs.get(slide.id);
    if (!entry) {
      const node = button('', 'thumb', () => selectSlide(slide.id));
      const number = span('thumb-index'), preview = span('thumb-preview'), name = span('thumb-name');
      preview.setAttribute('aria-hidden','true');
      node.append(number,preview,name);
      thumbs.set(slide.id, entry = {node,number,preview,name});
    }
    const title = slideTitle(slide);
    entry.number.textContent = String(i + 1).padStart(2,'0');
    entry.name.textContent = title;
    entry.node.setAttribute('aria-label', 'Slide ' + (i + 1) + ', ' + title);
    entry.node.setAttribute('aria-current', String(slide.id === slideId));
    if (entry.slide !== slide && (slide.id === slideId || entry.slide === undefined || !sameVisualSlide(entry.slide,slide))) {
      renderSlide(entry.preview,slide);
    }
    entry.slide = slide;
    if (list.children[i] !== entry.node) list.insertBefore(entry.node,list.children[i] || null);
  });
}
function sameVisualElement(e,next) {
  return Object.keys(e).length === Object.keys(next).length && Object.keys(e).every(key =>
    key === 'marks' ? JSON.stringify(e.marks) === JSON.stringify(next.marks) : e[key] === next[key]);
}
function sameVisualSlide(a,b) {
  if (a.theme !== b.theme || a.elements.length !== b.elements.length) return false;
  return a.elements.every((e,i) => sameVisualElement(e,b.elements[i]));
}
function sixDigit(color) {
  if (/^#[0-9a-f]{3}$/i.test(color)) return '#' + [...color.slice(1)].map(c => c+c).join('');
  return color;
}
function fieldValue(id, value) {
  if ($(id).value !== String(value)) $(id).value = value;
}
function showGeometry(box) {
  for (const key of ['x','y','w','h']) fieldValue('geo-' + key,box[key]);
}
function renderInspector() {
  const slide = currentSlide();
  const item = currentElement();
  $('object-inspector').hidden = !item;
  $('slide-inspector').hidden = !!item;
  $('selection-status').textContent = item ? labelType[item.type] + ' · Drag to move · Drag handles to resize' :
    slide.id === liveBinding?.slideId && liveBinding.deckId === store.deck.id ? 'Live voice slide' : 'Select an object to edit';
  if (!item) {
    for (const btn of $('themes').children) btn.setAttribute('aria-pressed',String(btn.dataset.theme === slide.theme));
    $('move-up').disabled = lastIndex === 0;
    $('move-down').disabled = lastIndex === store.deck.slides.length - 1;
    $('delete-slide').disabled = store.deck.slides.length === 1;
    return;
  }
  const isText = item.type === 'text';
  $('object-title').textContent = labelType[item.type];
  $('text-fields').hidden = !isText;
  $('color-label').hidden = item.type === 'image';
  if (isText) {
    fieldValue('object-text',item.text);
    fieldValue('font-size',item.fontSize ?? ({title:72,body:30,label:16}[item.role] ?? 30));
    $('bold').setAttribute('aria-pressed',String(!!item.bold));
  }
  if (item.type !== 'image') {
    const theme = getComputedStyle($('stage').firstElementChild);
    const fallback = theme.getPropertyValue(isText ? '--oc-slide-fg' : '--oc-slide-accent').trim();
    fieldValue('object-color',sixDigit((isText ? item.color : item.fill) || fallback || '#172d28'));
  }
  showGeometry(previewGeometry?.id === item.id ? previewGeometry.box : item);
  $('layer-back').disabled = item.id === slide.elements[0].id;
  $('layer-front').disabled = item.id === slide.elements.at(-1).id;
}
function render() {
  const slides = store.deck.slides;
  if (!currentSlide()) { slideId = slides[Math.min(lastIndex,slides.length-1)].id; selectedId = null; }
  if (!currentElement()) selectedId = null;
  lastIndex = slides.findIndex(s => s.id === slideId);
  rememberView();
  fieldValue('deck-title',store.deck.title);
  $('slide-number').textContent = 'Slide ' + String(lastIndex + 1).padStart(2,'0');
  $('slide-count').textContent = (lastIndex + 1) + ' / ' + slides.length;
  $('undo').disabled = !store.canUndo;
  $('redo').disabled = !store.canRedo;
  renderList();
  renderStage();
  renderInspector();
  if (presenting) renderShow();
}
for (const [name,color] of Object.entries(themeColors)) {
  const b = button(capital(name),'theme',() => modifySlide(slide => { slide.theme = name; }));
  b.dataset.theme = name;
  const swatch = span('theme-swatch');
  swatch.style.setProperty('--swatch',color);
  b.prepend(swatch);
  $('themes').append(b);
}
for (const name of ['title','split','quote','blank']) {
  const b = button(capital(name),'layout',() => addSlide(name));
  b.setAttribute('aria-label','Add ' + name + ' slide');
  const preview = span('layout-preview layout-' + name);
  if (name !== 'blank') preview.append(document.createElement('i'),document.createElement('i'));
  b.prepend(preview);
  $('layouts').append(b);
}
for (const [key,name] of Object.entries({x:'X',y:'Y',w:'Width',h:'Height'})) {
  const label = document.createElement('label');
  label.className = 'field';
  label.textContent = name;
  const input = document.createElement('input');
  input.id = 'geo-' + key;
  input.type = 'number';
  input.step = 'any';
  input.addEventListener('change', () => {
    const item = currentElement();
    if (!item || !Number.isFinite(input.valueAsNumber)) return renderInspector();
    const limits = {x:[0,960-item.w],y:[0,540-item.h],w:[0.01,960-item.x],h:[0.01,540-item.y]};
    modifyObject({[key]:clamp(input.valueAsNumber,...limits[key])});
    renderInspector();
  });
  label.append(input);
  $('geometry').append(label);
}
$('deck-title').addEventListener('input',e => change(deck => { deck.title = e.target.value; }));
$('object-text').addEventListener('input', e => {
  const text = e.target.value;
  const item = currentElement();
  if (!item || item.type !== 'text') return;
  modifyObject(textPatch(item,text));
});
$('font-size').addEventListener('change',e => {
  if (Number.isFinite(e.target.valueAsNumber)) modifyObject({fontSize:clamp(e.target.valueAsNumber,4,300)});
  renderInspector();
});
$('bold').onclick = () => { const e = currentElement(); if (e) modifyObject({bold:!e.bold}); };
$('object-color').onchange = e => { const item = currentElement(); if (item) modifyObject({[item.type === 'text' ? 'color' : 'fill']:e.target.value}); };
$('add-slide').onclick = $('quick-add').onclick = () => addSlide();
$('duplicate-slide').onclick = () => insertSlide(cloneSlide(currentSlide()));
$('delete-slide').onclick = () => {
  if (store.deck.slides.length > 1) change(deck => { deck.slides = deck.slides.filter(s => s.id !== slideId); });
};
$('move-up').onclick = () => moveSlide(-1);
$('move-down').onclick = () => moveSlide(1);
$('layer-back').onclick = () => moveLayer(-1);
$('layer-front').onclick = () => moveLayer(1);
$('delete-object').onclick = deleteObject;
$('deselect').onclick = () => selectObject(null);
$('undo').onclick = () => history('undo');
$('redo').onclick = () => history('redo');
let uploadSlideId;
document.querySelectorAll('[data-insert]').forEach(b => b.onclick = () => {
  const type = b.dataset.insert;
  if (type === 'image') { uploadSlideId = slideId; $('image-file').click(); }
  else {
    const item = createElement(type);
    addObject(item);
    if (type === 'text' && selectedId === item.id) focusText(item.id);
  }
});
function readImage(file) {
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('Couldn’t read that image.'));
    reader.readAsDataURL(file);
  });
}
$('image-file').onchange = async e => {
  const [file] = e.target.files;
  const target = uploadSlideId;
  e.target.value = '';
  if (!file) return;
  try {
    if (!['image/png','image/jpeg','image/webp'].includes(file.type) || file.size > 6*1024*1024) throw new Error('Choose a PNG, JPEG, or WebP image up to 6 MiB.');
    const src = await readImage(file);
    const img = new Image();
    img.src = src;
    await img.decode();
    const scale = Math.min(500/img.naturalWidth,330/img.naturalHeight);
    const w = Math.max(1,Math.round(img.naturalWidth*scale)), h = Math.max(1,Math.round(img.naturalHeight*scale));
    addObject({...createElement('image'), src,w,h,x:Math.round((960-w)/2),y:Math.round((540-h)/2)},target);
  } catch (error) { toast(error.message || 'Couldn’t insert that image.'); }
};
function downloadFile(blob, title, extension) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = (title.trim().replace(/[^\p{L}\p{N}_. -]/gu,'').slice(0,100) || 'OnCue deck') + extension;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(link.href),60000);
}
$('export-deck').onclick = () => {
  $('file-menu').open = false;
  downloadFile(new Blob([JSON.stringify(store.deck)],{type:'application/json'}),store.deck.title,'.json');
};
$('export-pptx').onclick = async () => {
  $('file-menu').open = false;
  const deck = store.deck;
  try {
    const {exportPowerPoint} = await import('./powerpoint.mjs');
    downloadFile(await exportPowerPoint(deck),deck.title,'.pptx');
  } catch (error) { toast('PowerPoint export failed. ' + error.message); }
};
let printSnapshot = null;
function preparePrint() {
  if (printSnapshot === store.deck) return;
  const pages = document.createDocumentFragment();
  for (const slide of store.deck.slides) {
    const page = document.createElement('div');
    page.className = 'print-slide';
    renderSlide(page,slide);
    pages.append(page);
  }
  $('print-pages').replaceChildren(pages);
  printSnapshot = store.deck;
}
window.addEventListener('beforeprint',preparePrint);
window.addEventListener('afterprint',() => { $('print-pages').replaceChildren(); printSnapshot = null; });
$('print-deck').onclick = async () => {
  $('file-menu').open = false;
  preparePrint();
  try {
    await Promise.all([...$('print-pages').querySelectorAll('img')].map(img => img.decode()));
    window.print();
  } catch { toast('Couldn’t prepare an image for printing. Check the image and try again.'); }
};
$('import-deck').onclick = () => { $('file-menu').open = false; $('json-file').click(); };
$('json-file').onchange = async e => {
  const [file] = e.target.files;
  e.target.value = '';
  if (!file) return;
  try {
    if (file.size > 32*1024*1024) throw new Error('Deck files must be 32 MiB or smaller.');
    const deck = validateDeck(JSON.parse(await file.text()));
    stopVoice();
    liveBinding = null;
    followVoice = true;
    if (change(draft => Object.assign(draft,deck), () => { slideId = deck.slides[0].id; selectedId = null; })) toast('Deck imported. Undo restores the previous deck.');
    else {queueSave();toast('This deck is already open.');}
  } catch (error) { toast('Import failed. ' + error.message); }
};
document.addEventListener('pointerdown', e => { if (!$('file-menu').contains(e.target)) $('file-menu').open = false; });

function applySnapshot(snapshot, {replay = false} = {}) {
  sessionIdle = snapshot.revision === 0 && !snapshot.slide;
  if (sessionIdle) {
    // A service restart keeps authored slides and the saved live-slide binding.
    if (presenting) renderShow();
    return;
  }
  const source = voiceSlide(snapshot);
  if (liveBinding?.deckId !== store.deck.id) liveBinding = null;
  if (!liveBinding) {
    if (!source) return;
    liveBinding = {deckId:store.deck.id, slideId:createSlide('blank').id, elementIds:new Map(), previous:null};
  }
  const binding = liveBinding;
  const scene = snapshot.slide?.slideId ? JSON.stringify([snapshot.sessionId,snapshot.slide.slideId]) : null;
  const sameScene = scene && scene === binding.scene;
  const previous = store.deck.slides.find(slide => slide.id === binding.slideId);
  if (!source && !previous) return;
  // A later photo or statistic belongs to the deleted native slide. Only a
  // different native slide may introduce another slide into this deck.
  if (!previous && sameScene && binding.appliedFrame) return;
  const follow = presenting && followVoice && !replay && Boolean(source);
  // Native sessions identify an immutable frame by session and revision. Older
  // services may restart their counters, so include their projected content.
  const appliedFrame = JSON.stringify(snapshot.sessionId ? [snapshot.sessionId,snapshot.revision] :
    [null,snapshot.revision,snapshot.slide]);
  if (source && binding.appliedFrame === appliedFrame) {
    // This receipt was restored with the deck or applied in this page. A
    // transport replay by itself says nothing about the last successful save.
    binding.previous = source;
    binding.scene = scene;
    if (presenting) renderShow();
    return;
  }
  function recordEquivalentFrame() {
    binding.previous = source;
    binding.scene = scene;
    binding.appliedFrame = appliedFrame;
    queueSave();
    if (follow && slideId !== binding.slideId) selectSlide(binding.slideId);
    else if (presenting) renderShow();
  }
  if (previous && source && binding.previous && sameVisualSlide(binding.previous,source)) {
    recordEquivalentFrame();
    return;
  }
  let live;
  if (source) {
    const retainedElements = new Set(binding.elementIds.values());
    live = {...source, id:binding.slideId, elements:source.elements.flatMap(element => {
      if (!binding.elementIds.has(element.id)) binding.elementIds.set(element.id,createElement(element.type).id);
      const id = binding.elementIds.get(element.id);
      const last = sameScene && binding.previous?.elements.find(old => old.id === element.id);
      const edited = last && previous?.elements.find(item => item.id === id);
      // A photo arriving in one slot must not erase an edit to the other.
      if (last && sameVisualElement(last,element)) return edited ? [edited] : [];
      if (edited && element.type === 'image' && ['x','y','w','h'].every(key => last[key] === element[key])) {
        return [{...element,id,x:edited.x,y:edited.y,w:edited.w,h:edited.h}];
      }
      return [{...element,id}];
    })};
    if (sameScene && previous) {
      live.theme = previous.theme;
      live.elements.push(...previous.elements.filter(item => !retainedElements.has(item.id)));
    }
    if (previous && sameVisualSlide(previous,live)) {
      recordEquivalentFrame();
      return;
    }
  }
  change(deck => {
    const i = deck.slides.findIndex(s => s.id === binding.slideId);
    if (!live) {
      if (i >= 0) deck.slides.splice(i,1);
      if (!deck.slides.length) deck.slides.push(createSlide('blank'));
    } else if (i === -1) deck.slides.push(live);
    else deck.slides[i] = live;
  }, () => {
    binding.previous = source;
    binding.scene = scene;
    binding.appliedFrame = appliedFrame;
    if (follow) { slideId = live.id; selectedId = null; }
  });
}
function stopVoice() {
  filePrompt?.close();
  voiceSession++;
  handsFree.setSender(null);
  disconnectVoice?.();
  disconnectVoice = null;
  $('voice-connect').textContent = 'Connect voice';
  setVoiceStatus('Disconnected');
}
function setVoiceStatus(message) {
  $('voice-status').textContent = message;
  $('show-voice-status').textContent = message;
}
function startVoice(resume = false) {
  const token = ++voiceSession;
  let ended = false;
  setVoiceStatus(resume ? 'Restoring voice connection…' : 'Connecting…');
  $('voice-connect').textContent = 'Disconnect';
  try {
    const close = connectVoice({
      resume,
      onCommand:(command,context) => {
        const isCurrent = () => !ended && token === voiceSession && Date.now() < command.expiresAt && context.isCurrent();
        if (!isCurrent()) return {status:'failed',message:'The Studio connection expired.'};
        if (gestureActive) return {status:'needs_clarification',message:'Finish the current drag and try again.'};
        if (command.tool === 'edit_current_slide') return editSelectedSlide(commandEditor,command.args,{...context,isCurrent});
        if (command.tool === 'control_deck') return executeDeckCommand(commandEditor,command.args);
        return {status:'failed',message:'Unknown Studio command.'};
      },
      onSnapshot: (snap,meta) => { if (!ended && token === voiceSession) applySnapshot(snap,meta); },
      onStatus: message => { if (token === voiceSession) setVoiceStatus(message); },
      onSpeechReady: send => { if (!ended && token === voiceSession) handsFree.setSender(send); },
      onDisconnect: () => {
        if (token !== voiceSession) return;
        ended = true;
        handsFree.setSender(null);
        filePrompt?.close();
        disconnectVoice = null;
        $('voice-connect').textContent = 'Connect voice';
      }
    });
    if (!ended && token === voiceSession) disconnectVoice = close;
    if (!close && !ended) stopVoice();
  } catch (error) { stopVoice(); setVoiceStatus(error.message || 'Connection failed'); }
}
$('voice-connect').onclick = () => disconnectVoice ? stopVoice() : startVoice();

function renderShow() {
  const waiting = followVoice && sessionIdle && slideId === liveBinding?.slideId;
  $('show-waiting').hidden = !waiting;
  $('show-canvas').hidden = waiting;
  if (!waiting) renderSlide($('show-canvas'),currentSlide());
  $('follow-voice').setAttribute('aria-pressed',String(followVoice));
  $('show-count').textContent = (lastIndex + 1) + ' / ' + store.deck.slides.length;
  $('previous').disabled = lastIndex === 0;
  $('next').disabled = lastIndex === store.deck.slides.length - 1;
}
function showStep(step) {
  const target = store.deck.slides[lastIndex+step];
  if (target) {
    followVoice = false;
    selectSlide(target.id);
  }
}
function leaveShow() {
  if (!presenting) return;
  presenting = false;
  $('show').hidden = true;
  document.querySelector('main').inert = false;
  document.querySelector('header').inert = false;
  if (document.fullscreenElement === $('show')) document.exitFullscreen().catch(() => {});
  $('present').focus();
}
$('present').onclick = () => {
  presenting = true;
  $('show').hidden = false;
  document.querySelector('main').inert = true;
  document.querySelector('header').inert = true;
  renderShow();
  $('show').focus();
  updateFullscreenButton();
  requestShowFullscreen();
  void syncPresenter();
};
$('follow-voice').onclick = () => {
  followVoice = !followVoice;
  const live = store.deck.slides.find(slide => slide.id === liveBinding?.slideId);
  if (followVoice && live && !sessionIdle) selectSlide(live.id);
  else { rememberView(); renderShow(); }
};
function updateFullscreenButton() {
  $('show-fullscreen').hidden = !document.fullscreenEnabled || document.fullscreenElement === $('show');
}
function requestShowFullscreen() {
  $('show').requestFullscreen?.().catch(updateFullscreenButton);
}
// Chrome may exit fullscreen for a permission prompt or when the companion
// gains focus. The presentation remains live even in a normal browser window.
document.addEventListener('fullscreenchange',updateFullscreenButton);
$('show-fullscreen').onclick = requestShowFullscreen;
$('previous').onclick = () => showStep(-1);
$('next').onclick = () => showStep(1);
$('exit-show').onclick = leaveShow;
document.addEventListener('keydown', e => {
  if (presenting) {
    if (e.key === 'Escape') leaveShow();
    else if (['ArrowRight','PageDown'].includes(e.key) || (e.key === ' ' && e.target.tagName !== 'BUTTON')) showStep(1);
    else if (['ArrowLeft','PageUp'].includes(e.key)) showStep(-1);
    else return;
    e.preventDefault();
    return;
  }
  if (e.isComposing || e.target.closest('input,textarea,[contenteditable=true]')) return;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && e.key.toLowerCase() === 'z') history(e.shiftKey ? 'redo' : 'undo');
  else if (mod && e.key.toLowerCase() === 'y') history('redo');
  else if (e.key === 'Escape') { $('file-menu').open = false; selectObject(null); }
  else if (currentElement() && ['Delete','Backspace'].includes(e.key)) deleteObject();
  else if (currentElement() && ['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)) {
    const item = currentElement(), step = e.shiftKey ? 10 : 1;
    const x = clamp(item.x + (e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0),0,960-item.w);
    const y = clamp(item.y + (e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0),0,540-item.h);
    modifyObject({x,y});
    $('stage').focus({preventScroll:true});
  } else return;
  e.preventDefault();
});
const fileControls = {
  import_json:['Import deck','import-deck'], upload_image:['Choose image','image-file'],
  export_json:['Export JSON','export-deck'], export_pdf:['Print / save PDF','print-deck'],
  export_pptx:['Export PowerPoint','export-pptx'], print:['Print deck','print-deck']
};
let filePrompt;
function promptFile(action) {
  filePrompt?.close();
  const [label,control] = fileControls[action];
  const deck = store.deck, target = slideId, dialog = document.createElement('dialog');
  const hint = document.createElement('p');
  hint.textContent = 'Voice requested “'+label+'”.';
  const confirm = button(label,'row-action',() => {
    dialog.close();
    if (store.deck !== deck || (action === 'upload_image' && slideId !== target)) return toast('The deck changed. Request the file action again.');
    if (action === 'upload_image') uploadSlideId = target;
    $(control).click();
  });
  const cancel = button('Cancel','row-action',() => dialog.close());
  dialog.setAttribute('aria-label','Studio file action');
  dialog.append(hint,confirm,cancel);
  dialog.addEventListener('close',() => { dialog.remove(); if (filePrompt === dialog) filePrompt = null; },{once:true});
  (document.fullscreenElement || document.body).append(dialog);
  dialog.showModal();
  filePrompt = dialog;
  return {status:'needs_clarification',message:'Click “'+label+'” in Studio to continue.'};
}

const commandEditor = {
  store, readOnly:() => savePaused, view:() => ({slideId,selectedId}),
  boundIds:id => liveBinding?.deckId === store.deck.id && liveBinding.slideId === id ? liveBinding.elementIds : null,
  select(id,element) {
    if (presenting && slideId !== id) followVoice = false;
    slideId = id;
    selectedId = element;
  },
  refresh(changed) {
    render();
    if (changed) queueSave();
  },
  presentation(action,enabled) {
    if (action === 'present' && !presenting) $('present').click();
    if (action === 'exit_presentation') leaveShow();
    if (action === 'follow_voice' && followVoice !== enabled) $('follow-voice').click();
    return {status:'applied',message:action === 'follow_voice' ? 'Voice following is '+(followVoice ? 'on.' : 'off.') :
      (presenting ? 'Presenting in Studio.' : 'Showing the Studio editor.')};
  },
  promptFile
};
$('local-studio').hidden = location.origin === 'http://127.0.0.1:43127';
setSaveStatus(loadIssue || (restored ? 'Saved on this device' : 'Local workspace'));
render();
if (hasVoicePairing()) startVoice(true);
