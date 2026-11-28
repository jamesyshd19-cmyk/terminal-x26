import {createCommandOwner, validCommand, validSlot, checkedPhoto, commandResult, speechResult} from './command-client.mjs';

import { graphSlide, diagramSlide } from './series.mjs';

export const localOrigin = 'http://127.0.0.1:43127';
export const hostedOrigin = 'https://studio.example.invalid';
export const messageType = 'oncue-studio-v2';
const pairingKey = 'oncue.voice.pair.v2';
const frameKey = 'oncue.voice.frame.v2';
const revokedKey = 'oncue.voice.revoked.v2';
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;

export function validNonce(value) { return typeof value === 'string' && uuid.test(value); }

function remembered(key) {
  try { return sessionStorage.getItem(key); } catch { return null; }
}
function remember(key, value) {
  try {
    if (value === null) sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, value);
  } catch { /* Pairing remains available for the lifetime of this page. */ }
}
// Disconnect can be clicked during a reload, before the old popup has
// introduced itself. Revoke that specific grant when its next offer arrives.
if (typeof window !== 'undefined' && location.origin === hostedOrigin) {
  window.addEventListener('message', event => {
    const data = event.data;
    if (event.origin === localOrigin && event.source && data?.type === messageType &&
        data.action === 'ready' && validNonce(data.nonce) && data.nonce === remembered(revokedKey)) {
      event.source.postMessage({type:messageType, nonce:data.nonce, action:'disconnect', clientId:crypto.randomUUID()},localOrigin);
    }
  });
}

export function hasVoicePairing() {
  const pairing = remembered(pairingKey);
  return location.origin === localOrigin ? pairing === 'local' : validNonce(pairing);
}

let textMeasure;
function fitPointLayoutText(text, width, height, targetSize, role) {
  // Measure against the 960px design canvas so the projector, thumbnails
  // and exported deck keep the same editable text and line breaks.
  if (!textMeasure && typeof document !== 'undefined') textMeasure = document.createElement('canvas').getContext('2d');
  for (let size = targetSize; size > 8; size--) {
    if (textMeasure) textMeasure.font = 'bold ' + size + 'px ' + (role === 'title' ? 'Georgia' : 'Arial');
    const measure = word => textMeasure ? textMeasure.measureText(word).width : word.length * size * 0.65;
    const available = width * .93;
    let lines = 0;
    for (const paragraph of text.split('\n')) {
      lines++;
      let used = 0;
      for (const word of paragraph.split(/\s+/)) {
        const w = measure(word);
        if (used && used + size / 3 + w > available) {lines++; used = 0;}
        if (w > available) lines += Math.ceil(w / available) - 1;
        used = w > available ? w % available : used + (used ? size / 3 : 0) + w;
      }
    }
    if (lines * size * 1.28 + 1 <= height) return size;
  }
  return 8;
}

export function voiceSlide(snapshot) {
  if (!snapshot?.slide) return null;
  const {slide} = snapshot;
  if (slide.diagram) return diagramSlide(slide);
  if (slide.graph) return graphSlide(slide);
  const elements = [];
  function field(name, role, y, height, size) {
    if (typeof slide[name] !== 'string' || !slide[name]) return;
    elements.push({id:'voice-'+name,type:'text',x:58,y,w:844,h:height,role,
      text:slide[name],fontSize:size,
      marks:(slide.marks || []).filter(m=>m.field===name).map(({start,end,mark})=>({start,end,mark}))});
  }
  const slots = Array.isArray(slide.images)
    ? ['left','center','right'].map(side => slide.images.find(image => image?.position === side)).filter(Boolean)
    : [];
  const points = Array.isArray(slide.points) ? slide.points.slice(0,4) : [];
  let imageTop;
  if (points.length) {
    // Keep each point independently editable. With photos, reserve the
    // bottom band for imagery and keep the lesson and its points above it.
    const top = 108, bottom = slots.length ? 322 : 512;
    const available = bottom - top;
    const addText = (key,text,role,x,y,w,h,targetSize) => {
      if (!text) return;
      elements.push({id:'voice-'+key,type:'text',text,role,x,y,w,h,
        fontSize:fitPointLayoutText(text,w,h,targetSize,role),
        marks:(slide.marks || []).filter(m=>m.field===key).map(({start,end,mark})=>({start,end,mark}))});
    };
    addText('audience',slide.audience,'label',58,12,844,22,14);
    addText('title',slide.title,'title',58,34,844,66,38);
    const bodyHeight = slide.example ? Math.floor(available * .58) : available;
    addText('body',slide.body,'body',58,top,392,bodyHeight,slots.length ? 20 : 26);
    addText('example',slide.example,'body',58,top+bodyHeight+7,392,available-bodyHeight-7,slots.length ? 16 : 20);
    const rowHeight = Math.min(94, Math.floor(available / points.length));
    points.forEach(({id,text},i) => {
      addText(id,text,'body',490,top+i*rowHeight,412,rowHeight-4,slots.length ? 20 : 26);
    });
    if (!slots.length) return {id:'oncue-live',theme:'paper',elements};
    imageTop = bottom + 6;
  }
  if (slots.length) {
    if (!points.length) {
      field('audience','label',14,22,14);
      const titleSize = (slide.title || '').length > 48 ? 31 : 39;
      const titleHeight = (slide.title || '').length > 48 ? 72 : 51;
      field('title','title',37,titleHeight,titleSize);
      const bodyY = 37 + titleHeight + 4;
      const bodySize = (slide.body || '').length > 140 ? 18 : 22;
      const bodyLines = Math.max(1, Math.ceil((slide.body || '').length / (bodySize > 18 ? 65 : 80)));
      const bodyHeight = Math.ceil(bodyLines * bodySize * 1.25);
      field('body','body',bodyY,bodyHeight,bodySize);
      const exampleY = bodyY + bodyHeight + 3;
      const exampleHeight = slide.example ? 20 * Math.ceil(slide.example.length / 84) : 0;
      field('example','body',exampleY,exampleHeight,16);
      imageTop = Math.min(312,exampleY + exampleHeight + 13);
    }
    const positions = slots.length === 3 ? {left:58,center:344,right:630} : {left:58,right:495};
    const width = slots.length === 3 ? 271 : 407;
    for (const slot of slots) {
      const x = positions[slot.position];
      const key = 'voice-' + (Number.isInteger(slot.galleryIndex) ? 'gallery-'+slot.galleryIndex : slot.position) + '-';
      const label = slot.label || slot.query || slot.alt || '';
      if (/^data:image\/(?:png|jpeg|webp);base64,/.test(slot.url || '')) {
        elements.push({id:key+'image',type:'image',x,y:imageTop,w:width,h:443-imageTop,
          src:slot.url,alt:(slot.alt || label).slice(0,240),fit:'contain'});
      } else if (slot.status === 'unavailable') {
        elements.push({id:key+'unavailable',type:'text',x,y:imageTop+12,w:width,h:36,role:'body',fontSize:16,text:'Photo unavailable'});
      }
      if (label) elements.push({id:key+'label',type:'text',x,y:453,w:width,h:48,role:'body',fontSize:20,bold:true,text:label});
      if (slot.credit) elements.push({id:key+'credit',type:'text',x,y:501,w:width,h:30,role:'body',fontSize:12,text:slot.credit});
    }
    return {id:'oncue-live',theme:'paper',elements};
  }
  field('audience','label',38,44,18);
  field('title','title',89,145,slide.title.length>58?40:54);
  field('body','body',248,154,slide.body.length>260?21:26);
  field('example','body',414,100,slide.example?.length>150?18:22);
  return {id:'oncue-live',theme:'paper',elements};
}

// A non-200 SSE response is terminal in browsers. Recreate the stream even
// after failed HTTP handshakes, with a bounded delay while the service starts.
export function watchSlideStream({onSnapshot, onStatus, EventSourceImpl=EventSource}) {
  let stream, retryTimer, stopped = false, delay = 500;
  function open() {
    if (stopped) return;
    const current = stream = new EventSourceImpl('/events');
    current.onmessage = event => {
      if (stopped || stream !== current) return;
      let state;
      try { state = JSON.parse(event.data); } catch { return; }
      if (!state || !Number.isSafeInteger(state.revision) || state.revision < 0 || !Object.hasOwn(state,'slide')) return;
      delay = 500;
      onStatus(state.revision === 0 ? 'Slide service connected · waiting for a cue' : 'Slide service connected');
      onSnapshot(state);
    };
    current.onerror = () => {
      if (stopped || stream !== current) return;
      stream = null;
      current.close();
      onStatus('Reconnecting to the slide service…');
      retryTimer = setTimeout(open,delay);
      delay = Math.min(delay * 2,8000);
    };
  }
  onStatus('Connecting to the slide service…');
  open();
  return () => { stopped = true; clearTimeout(retryTimer); stream?.close(); };
}

export function connectVoice({onSnapshot, onStatus, onCommand, onSpeechReady=()=>{}, onDisconnect=()=>{}, resume=false}) {
  if (resume && !hasVoicePairing()) return null;
  let closed = false, delivered = null;
  const previous = remembered(frameKey);
  function receive(snapshot) {
    if (closed || !snapshot || !Number.isSafeInteger(snapshot.revision) || snapshot.revision < 0) return;
    // Remember just the revision of native sessions. Older companions have
    // no session ID and use the projected frame to distinguish restarts.
    const signature = JSON.stringify([snapshot.sessionId || null, snapshot.revision, snapshot.sessionId ? null : snapshot.slide]);
    if (signature === delivered) return;
    const replay = delivered === null && signature === previous;
    onSnapshot(snapshot,{replay});
    delivered = signature;
    remember(frameKey,signature);
  }
  function forget() {
    remember(pairingKey,null);
    remember(frameKey,null);
  }
  if (location.origin === localOrigin) {
    remember(pairingKey,'local');
    let streamStatus = '', editStatus = '';
    const show = () => onStatus([streamStatus,editStatus].filter(Boolean).join(' · '));
    const stop = watchSlideStream({onSnapshot:receive,onStatus:message=>{streamStatus=message; show();}});
    const owner = createCommandOwner({onCommand,onState:(id,message)=>{
      editStatus=message;
      onSpeechReady(id ? text=>owner.speech(text,crypto.randomUUID()) : null);
      show();
    }});
    const suspend = () => owner.stop();
    window.addEventListener('pagehide',suspend);
    if (onCommand) {
      if (!resume && window.confirm('Allow voice commands to edit this deck, including changing objects and deleting slides? Cancel to receive live slides only.')) {
        void owner.arm();
      } else {
        editStatus = 'Voice editing is off. Reconnect to enable it.';
        show();
      }
    }
    return () => {
      closed = true;
      window.removeEventListener('pagehide',suspend);
      owner.stop();
      forget();
      stop();
    };
  }
  if (location.origin !== hostedOrigin) {
    onDisconnect();
    onStatus('Open the private OnCue Studio or the local Studio on port 43127.');
    return null;
  }
  const nonce = resume ? remembered(pairingKey) : crypto.randomUUID();
  const clientId = crypto.randomUUID();
  let popup = null, interval, deadline, lastReply = Date.now(), granted = false;
  let status;
  function show(message) {
    if (status !== message) { status = message; onStatus(message); }
  }
  function send(action, extra={}) {
    popup?.postMessage({type:messageType, action, nonce, clientId,...extra},localOrigin);
  }
  const reloadedEditor = resume && globalThis.performance?.getEntriesByType?.('navigation')[0]?.type === 'reload';
  function hello() { send('hello',{commands:typeof onCommand === 'function', reloadedEditor}); }
  let editingSession = null, active = null, suspended = false;
  const seen = new Map();
  let speechGrant = null;
  const utterances = new Map();
  function setSpeechGrant(next) {
    if (next === speechGrant) return;
    for (const cue of utterances.values()) {
      clearTimeout(cue.timer);
      cue.reject(new Error('Voice editing ended.'));
    }
    utterances.clear();
    speechGrant = next;
    if (!next) { onSpeechReady(null); return; }
    onSpeechReady(text => new Promise((resolve,reject) => {
      if (closed || suspended || !granted || popup?.closed || !editingSession || speechGrant !== next) {
        reject(new Error('Voice editing is off.')); return;
      }
      if (typeof text !== 'string' || !text.trim() || text.length > 500 || utterances.size >= 3) {
        reject(new Error('Try a shorter cue when the previous request finishes.')); return;
      }
      const id = crypto.randomUUID();
      const timer = setTimeout(() => {
        utterances.delete(id);
        reject(new Error('No slide response was received.'));
      },92000);
      utterances.set(id,{resolve,reject,timer});
      send('speech-final',{id,text,sessionId:editingSession,speechGrant});
    }));
  }
  function cancelActive() {
    if (!active) return;
    for (const photo of active.photos.values()) photo.reject(new Error('Studio edit ended.'));
    clearTimeout(active.timer);
    active = null;
  }
  function pauseEditing() {
    suspended = true;
    editingSession = null;
    setSpeechGrant(null);
    cancelActive();
    send('pause-editing');
  }
  function resumePage() { suspended = false; }
  async function apply(command) {
    if (!validCommand(command,editingSession) || !onCommand) return;
    for (const [id,expiresAt] of seen) if (expiresAt <= Date.now()) seen.delete(id);
    if (active || seen.has(command.id)) return;
    seen.set(command.id,command.expiresAt);
    const task = active = {command,photos:new Map(),timer:setTimeout(cancelActive,command.expiresAt-Date.now())};
    const isCurrent = () => active === task && !closed && !suspended && !popup?.closed && editingSession === command.sessionId && Date.now() < command.expiresAt;
    const resolvePhoto = slot => new Promise((resolve,reject) => {
      if (!isCurrent() || command.tool !== 'edit_current_slide' || !validSlot(slot) || task.photos.has(slot.position)) {
        reject(new Error('Photo request expired or invalid.'));
        return;
      }
      task.photos.set(slot.position,{slot,resolve,reject});
      send('request-photo',{id:command.id,sessionId:editingSession,slot:{position:slot.position,query:slot.query}});
    });
    let result;
    try { result = commandResult(await onCommand(command,{resolvePhoto,isCurrent})); }
    catch { result = commandResult(null); }
    if (isCurrent()) send('command-result',{id:command.id,sessionId:editingSession,result});
    if (active === task) cancelActive();
  }
  function stop() {
    if (closed) return;
    closed = true;
    remember(revokedKey,nonce);
    forget();
    clearInterval(interval);
    clearTimeout(deadline);
    editingSession = null;
    setSpeechGrant(null);
    cancelActive();
    window.removeEventListener('pagehide',pauseEditing);
    window.removeEventListener('pageshow',resumePage);
    window.removeEventListener('message',incoming);
    send('disconnect');
    popup?.close();
  }
  function end(message) { stop(); onDisconnect(); show(message); }
  function incoming(event) {
    const data = event.data;
    if (closed || event.origin !== localOrigin || !event.source || data?.type !== messageType || data.nonce !== nonce) return;
    if (popup && event.source !== popup) return;
    // Only a previously consented popup knows this tab's saved nonce and
    // sends an offer to the same opener after the hosted page reloads.
    if (data.action === 'ready') {
      if (!popup && resume) popup = event.source;
      if (event.source === popup) hello();
      return;
    }
    if (event.source !== popup || data.clientId !== clientId) return;
    lastReply = Date.now();
    if (data.action === 'waiting') show('Allow the localhost connection in the popup.');
    if (data.action === 'accepted') {
      if (editingSession && editingSession !== data.sessionId) {
        editingSession = null;
        setSpeechGrant(null);
        cancelActive();
      }
      if (!granted) {
        granted = true;
        remember(pairingKey,nonce);
        clearTimeout(deadline);
      }
      if (typeof data.status === 'string') show(data.status);
    }
    if (granted && !suspended && onCommand) {
      if (data.action === 'editing') {
        const next = typeof data.sessionId === 'string' ? data.sessionId : null;
        if (next !== editingSession) cancelActive();
        editingSession = next;
        setSpeechGrant(next && validNonce(data.speechGrant) ? data.speechGrant : null);
      }
      if (data.action === 'speech-result' && speechGrant && data.speechGrant === speechGrant && data.sessionId === editingSession) {
        const cue = utterances.get(data.id);
        if (cue) { clearTimeout(cue.timer); utterances.delete(data.id); cue.resolve(speechResult(data)); }
      }
      if (data.action === 'command' && editingSession) void apply(data.command);
      if (data.action === 'photo' && active && data.id === active.command.id) {
        const pending = active.photos.get(data.position);
        if (pending) {
          active.photos.delete(data.position);
          try { pending.resolve(checkedPhoto(data.photo,pending.slot)); }
          catch (error) { pending.reject(error); }
        }
      }
    }
    if (data.action === 'snapshot' && granted) receive(data.snapshot);
    if (data.action === 'disconnected') end('Disconnected');
  }
  if (!resume) {
    popup = window.open(localOrigin+'/studio-bridge#'+nonce,'_blank','popup,width=550,height=460');
    if (!popup) { end('Allow the connection popup, or open local Studio on port 43127.'); return null; }
  }
  window.addEventListener('pagehide',pauseEditing);
  window.addEventListener('pageshow',resumePage);
  window.addEventListener('message',incoming);
  function pulse() {
    if (popup?.closed) { end('Companion window closed. Reconnect, or open local Studio on port 43127.'); return; }
    if (granted && Date.now() - lastReply > 12000) show('Waiting for the companion window…');
    hello();
  }
  show(resume ? 'Reconnecting to the paired companion…' : 'Allow the localhost connection in the popup.');
  interval = setInterval(pulse,1800);
  deadline = setTimeout(() => {
    if (!granted) end('Connection timed out. Start the companion and reconnect, or open local Studio on port 43127.');
  },90000);
  return stop;
}
