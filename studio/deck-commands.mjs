import { createElement, createSlide, cloneSlide } from './model.mjs';
import { validateControlDeck } from '../shared/studio-control.js';
import { comparisonSubjects } from '../shared/image-positions.js';

const applied = message => ({status:'applied',message});
const clarify = message => ({status:'needs_clarification',message});
const failed = message => ({status:'failed',message});
const fileActions = new Set(['upload_image','import_json','export_json','export_pptx','export_pdf','print']);

export function textPatch(item,text) {
  const old = item.text;
  let start = 0, end = 0;
  while (start < old.length && start < text.length && old[start] === text[start]) start++;
  while (end < old.length-start && end < text.length-start && old[old.length-1-end] === text[text.length-1-end]) end++;
  const delta = text.length - old.length;
  const patch = {text};
  if (item.marks) patch.marks = item.marks.flatMap(range => range.end <= start ? [range] :
    range.start >= old.length-end ? [{...range,start:range.start+delta,end:range.end+delta}] : []);
  return patch;
}

function patchElement(item,args) {
  if (!item) throw Error('Select an element or specify its number.');
  if (['text','font_size','bold'].some(key => key in args) && item.type !== 'text') throw Error('Choose a text box for text formatting.');
  if ('fill' in args && item.type === 'image') throw Error('Choose text or a shape to set its color.');
  if ('text' in args) Object.assign(item,textPatch(item,args.text));
  if ('fill' in args) item[item.type === 'text' ? 'color' : 'fill'] = args.fill;
  if ('font_size' in args) item.fontSize = args.font_size;
  for (const key of ['bold','x','y','w','h']) if (key in args) item[key] = args[key];
}
function move(list,from,to) {
  if (to < 0 || to >= list.length) throw Error('That position is outside the available range.');
  list.splice(to,0,list.splice(from,1)[0]);
}

// DeckStore validates the complete draft before replacing its immutable snapshot.
export function executeDeckCommand(app,raw) {
  const checked = validateControlDeck(raw);
  if (!checked.ok) return clarify(checked.message);
  const a = checked.args, action = a.action, {store} = app;
  const view = app.view(), slides = store.deck.slides;
  const here = slides.findIndex(s => s.id === view.slideId);
  const index = a.slide === undefined ? here : a.slide-1;
  const slide = slides[index];
  if (!slide) return clarify('That slide does not exist.');
  const ei = a.element === undefined ? slide.elements.findIndex(e => e.id === view.selectedId) : a.element-1;
  if (a.element !== undefined && !slide.elements[ei]) return clarify('That element does not exist.');
  let nextSlideId = slide.id, nextElementId = index === here ? view.selectedId : null;
  try {
    if (fileActions.has(action)) return app.promptFile(action);
    if (['present','exit_presentation','follow_voice'].includes(action)) return app.presentation(action,a.enabled);
    if (action === 'undo' || action === 'redo') {
      if (app.readOnly?.()) return failed('Studio saving is paused. Export your edits and reload before changing the deck.');
      if (!store[action]()) return clarify('There is nothing to '+action+'.');
      app.refresh(true);
      return applied(action === 'undo' ? 'Undid the last Studio edit.' : 'Redid the Studio edit.');
    }
    if (['select_slide','navigate','select_element','deselect'].includes(action)) {
      const target = action === 'navigate' ? slides[here+(a.direction === 'next' ? 1 : -1)] : slide;
      if (!target) return clarify('There is no slide in that direction.');
      app.select(target.id,action === 'select_element' ? slide.elements[ei].id : null);
      app.refresh(false);
      return applied('Selected slide '+(slides.indexOf(target)+1)+(action === 'select_element' ? ', element '+a.element : '')+'.');
    }
    if (app.readOnly?.()) return failed('Studio saving is paused. Export your edits and reload before changing the deck.');
    const changed = store.change(draft => {
      const s = draft.slides[index], item = s.elements[ei];
      switch (action) {
        case 'delete_slide':
        case 'delete_slides': {
          const numbers = a.slides ?? [index+1];
          nextSlideId = view.slideId;
          nextElementId = view.selectedId;
          if (numbers.some(n => !slides[n-1])) throw Error('One or more slide numbers do not exist.');
          const removed = new Set(numbers.map(n => slides[n-1].id));
          if (removed.size === slides.length) throw Error('Keep at least one slide.');
          draft.slides = draft.slides.filter(entry => !removed.has(entry.id));
          if (removed.has(view.slideId)) {
            nextSlideId = draft.slides[Math.min(here,draft.slides.length-1)].id;
            nextElementId = null;
          }
          break;
        }
        case 'add_slide':
        case 'duplicate_slide': {
          const added = action === 'add_slide' ? createSlide(a.layout ?? 'title',s.theme) : cloneSlide(s);
          draft.slides.splice(index+1,0,added);
          nextSlideId = added.id;
          nextElementId = null;
          break;
        }
        case 'move_slide': move(draft.slides,index,a.to-1); break;
        case 'rename_deck': draft.title = a.title; break;
        case 'set_theme': s.theme = a.theme; break;
        case 'insert_text':
        case 'insert_shape': {
          const element = createElement(action === 'insert_text' ? 'text' : a.shape);
          if ('text' in a) element.text = a.text;
          s.elements.push(element);
          nextElementId = element.id;
          break;
        }
        case 'edit_element': patchElement(item,a); nextElementId = item.id; break;
        case 'move_layer':
          if (!item) throw Error('Select an element first.');
          move(s.elements,ei,ei+(a.layer === 'forward' ? 1 : -1));
          nextElementId = item.id;
          break;
        case 'delete_element':
          if (!item) throw Error('Select an element first.');
          s.elements.splice(ei,1);
          nextElementId = null;
          break;
        default: throw Error('Unsupported Studio action.');
      }
    });
    app.select(nextSlideId,nextElementId);
    app.refresh(changed);
    return applied(changed ? 'Applied '+action.replaceAll('_',' ')+'.' : 'The deck already has that setting.');
  } catch (error) { return clarify(error.message); }
}

function textFields(slide,boundIds) {
  const text = slide.elements.filter(e => e.type === 'text');
  const named = key => text.find(e => e.id === boundIds?.get('voice-'+key));
  const headline = named('title') || text.find(e => e.role === 'title');
  const example = named('example') || text.find(e => e.studioField === 'example');
  const body = named('body') || text.find(e => e !== headline && e !== example && (e.role === 'body' || !e.role));
  return {headline,body,example};
}

export async function editSelectedSlide(app,args,{resolvePhoto,isCurrent}) {
  if (!args || !Object.keys(args).some(key => ['headline','body','example','images','image_layout'].includes(key))) return clarify('Specify a change to the selected slide.');
  const {store} = app, initial = store.deck, view = app.view();
  const slide = initial.slides.find(s => s.id === view.slideId);
  if (app.readOnly?.()) return failed('Studio saving is paused. Export your edits and reload before changing the deck.');
  if (!slide || !isCurrent()) return failed('The Studio selection or connection changed.');
  const boundIds = app.boundIds?.(slide.id);
  const fields = textFields(slide,boundIds);
  let requests = args.images;
  if (!requests && args.image_layout === 'both_sides') {
    const blocks = Object.entries(fields).map(([id,element]) => ({id,text:element?.text || ''}));
    requests = comparisonSubjects({blocks});
    if (!requests) {
      const pairs = new Map();
      for (const e of slide.elements) if (e.type === 'text') {
        const pair = comparisonSubjects({topic:e.text,blocks:[]});
        if (pair) pairs.set(JSON.stringify(pair),pair);
      }
      if (pairs.size === 1) requests = pairs.values().next().value;
    }
    if (!requests) return clarify('Name the subject on the left and the subject on the right.');
  }
  try {
    const photos = await Promise.all((requests || []).map(async req => {
      const photo = await resolvePhoto(req);
      if (photo?.status !== 'ready' || photo.position !== req.position || !photo.url?.startsWith('data:image/')) {
        throw Error('Could not load the '+req.position+' photo. The slide edit was cancelled.');
      }
      return {...photo,query:req.query};
    }));
    if (!isCurrent() || app.readOnly?.() || store.deck !== initial || app.view().slideId !== slide.id) return failed('The deck, selection or connection changed before the edit finished.');
    const changed = store.change(draft => {
      const target = draft.slides.find(s => s.id === slide.id);
      for (const [key,field] of Object.entries(fields)) {
        if (args[key] === undefined) continue;
        const item = target.elements.find(e => e.id === field?.id);
        if (item) Object.assign(item,textPatch(item,args[key]));
        else if (args[key]) target.elements.push({...createElement('text'),role:key === 'headline' ? 'title' : 'body',
          ...(key === 'example' ? {studioField:'example'} : {}),y:{headline:42,body:170,example:405}[key],text:args[key]});
      }
      const positioned = new Map();
      for (const position of ['left','right']) {
        const item = target.elements.find(e => e.type === 'image' && (e.studioPosition === position ||
          e.id === boundIds?.get('voice-'+position+'-image')));
        if (item) positioned.set(position,item);
      }
      const boxes = new Map();
      for (const {position} of photos) if (!positioned.has(position)) boxes.set(position,photoBox(target,position));
      if ([...boxes.values()].includes(null)) {
        // Keep the authored composition together when a photo cannot fit beside it.
        const reserved = new Set(positioned.values()), scale = 0.6;
        for (const e of target.elements) if (!reserved.has(e)) {
          e.x = 192 + e.x*scale; e.y *= scale;
          e.w = Math.max(0.01,e.w*scale); e.h = Math.max(0.01,e.h*scale);
          if (e.type === 'text') e.fontSize = Math.max(4,(e.fontSize ?? ({title:72,body:30,label:16}[e.role] ?? 30))*scale);
        }
        for (const position of ['left','right']) {
          const box = {x:position === 'left' ? 30 : 495,y:330,w:435,h:200};
          boxes.set(position,box);
          if (positioned.has(position)) Object.assign(positioned.get(position),box);
        }
      }
      for (const photo of photos) {
        const old = positioned.get(photo.position);
        const item = old || {...createElement('image'),...boxes.get(photo.position)};
        if (!old) target.elements.push(item);
        Object.assign(item,{src:photo.url,alt:[photo.alt || photo.query,photo.credit].filter(Boolean).join(' · ').slice(0,240),
          fit:'contain',studioPosition:photo.position});
      }
    });
    app.refresh(changed);
    return applied(changed ? 'Edited the selected Studio slide.' : 'The selected slide already matches.');
  } catch (error) { return failed(error.message); }
}

// Find space in the requested half without covering or moving authored objects.
function photoBox(slide,position) {
  const left = position === 'left' ? 12 : 486, right = left+462;
  const intersect = (a,b) => a.x < b.x+b.w+4 && a.x+a.w+4 > b.x && a.y < b.y+b.h+4 && a.y+a.h+4 > b.y;
  const items = slide.elements.filter(e => e.x < right && e.x+e.w > left);
  const xs = [left,...items.map(e => e.x+e.w+4)], ys = [12,...items.map(e => e.y+e.h+4)];
  for (const w of [450,360,280,200,144,96]) {
    const h = w*0.6;
    for (const y of ys) for (const x of xs) {
      const box = {x,y,w,h};
      if (x >= left && x+w <= right && y+h <= 528 && !items.some(e => intersect(box,e))) return box;
    }
  }
  return null;
}
