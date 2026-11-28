// Hands-free speech for Studio. The microphone captures speech only while this
// tab is visible, the presenter has not muted it, and the voice bridge has
// supplied a sender. Only finished utterances are sent, once, and never stored.

export const muteKey = 'oncue-studio-mic-muted';

const silenceMs = 1100;   // unchanged interim text this long: ask for the final
const flushMs = 3000;     // stop() that never ends is aborted
const gestureMs = 4000;   // start() that never starts may be waiting for a click
const noticeMs = 5000;

// [button label, status line]
const views = {
  unsupported: ['Mic unavailable', 'Speech recognition isn’t available in this browser. Try desktop Chrome.'],
  muted: ['Unmute mic', 'Mic muted'],
  hidden: ['Mute mic', 'Mic paused while this tab is hidden'],
  asking: ['Mute mic', 'Allow the microphone if asked'],
  waiting: ['Mute mic', 'Not listening · Connect voice and allow editing to send speech'],
  starting: ['Mute mic', 'Starting mic · allow it if asked'],
  listening: ['Mute mic', 'Listening · speech is sent when you pause'],
  restarting: ['Mute mic', 'Mic restarting…'],
  retrying: ['Mute mic', 'Speech service interrupted · retrying'],
  gesture: ['Enable mic', 'Click Enable mic to start'],
  blocked: ['Retry mic', 'Mic blocked · allow it in browser settings, then retry'],
  'no-device': ['Retry mic', 'No microphone is available'],
  language: ['Retry mic', 'Speech recognition doesn’t support this language']
};
const stuck = new Set(['gesture','blocked','no-device','language']);

export function createHandsFree(env = {}) {
  const win = env.window ?? globalThis.window;
  const doc = env.document ?? globalThis.document;
  const nav = env.navigator ?? globalThis.navigator;
  const Recognition = 'Recognition' in env ? env.Recognition : win?.SpeechRecognition || win?.webkitSpeechRecognition;
  const later = env.setTimeout ?? ((fn,ms) => setTimeout(fn,ms));
  const cancel = env.clearTimeout ?? (id => clearTimeout(id));
  const now = env.now ?? Date.now;
  const onState = env.onState ?? (() => {});
  let storage = null;
  try { storage = 'storage' in env ? env.storage : win?.localStorage; } catch {}

  function readMute() {
    try { return storage?.getItem(muteKey) === '1'; } catch { return false; }
  }
  let muted = readMute();
  let sender = null;
  let session = null;          // the one live recognition
  let problem = null;          // a state that needs a click
  let phase = 'restarting';
  let notice = '';
  let noticeTimer, retryTimer;
  let failures = 0;
  let priming = false, primed = false;
  let suspended = false, destroyed = false;
  let sends = 0;

  const hidden = () => suspended || doc?.visibilityState === 'hidden';

  function current() {
    if (!Recognition) return 'unsupported';
    if (muted) return 'muted';
    if (problem) return problem;
    if (hidden()) return 'hidden';
    if (priming && !session) return 'asking';
    if (!sender) return 'waiting';
    return phase;
  }
  function publish() {
    if (destroyed) return;
    const state = current();
    const [label,message] = views[state];
    onState({state,label,message:notice || message,muted,listening:state === 'listening'});
  }
  function say(message) {
    cancel(noticeTimer);
    notice = message;
    if (message) noticeTimer = later(() => { notice = ''; publish(); },noticeMs);
    publish();
  }
  function clearNotice() { cancel(noticeTimer); notice = ''; }

  // Detach first, so nothing a discarded recognition reports can be sent.
  function drop() {
    cancel(retryTimer);
    retryTimer = undefined;
    const old = session;
    if (!old) return false;
    session = null;
    cancel(old.silence); cancel(old.flush); cancel(old.slow);
    try { old.recognition.abort(); } catch {}
    return Boolean(old.interim);
  }

  async function permissionState() {
    try { return (await nav.permissions.query({name:'microphone'})).state; } catch { return null; }
  }
  async function refused(fromGesture) {
    const permission = await permissionState();
    return permission === 'denied' || (fromGesture && permission !== 'prompt') ? 'blocked' : 'gesture';
  }

  // Before pairing, ask for permission only: the stream is closed at once and
  // no recognition runs.
  async function prime(fromGesture = false) {
    if (priming || primed || !nav?.mediaDevices?.getUserMedia) return;
    priming = true;
    publish();
    let failure = null;
    try {
      if (await permissionState() !== 'granted') {
        if (muted || destroyed || (!fromGesture && (hidden() || sender))) return;
        const stream = await nav.mediaDevices.getUserMedia({audio:true});
        stream.getTracks().forEach(track => track.stop());
      }
      primed = true;
    } catch (error) {
      if (['NotFoundError','NotReadableError'].includes(error?.name)) failure = 'no-device';
      else if (['NotAllowedError','SecurityError'].includes(error?.name)) failure = await refused(fromGesture);
      else primed = true;      // recognition will report anything that matters
    } finally {
      priming = false;
      if (!destroyed) {
        if (failure && !session) problem = failure;
        publish();
        if (!failure && sender) sync();
      }
    }
  }

  async function deliver(text) {
    const send = sender;
    if (!send) return;
    const ticket = ++sends;
    let failure = null, reply = 'Sent to OnCue';
    try {
      const result = await send(text);
      if (result?.status === 'needs_clarification' && result.message) reply = result.message;
      if (result?.status === 'held') reply = 'Heard · no slide change';
      if (result === false || result?.ok === false || result?.status === 'failed') failure = result?.message || '';
    } catch (error) { failure = error?.message || ''; }
    // An older reply must not overwrite feedback about newer speech.
    if (destroyed || ticket !== sends) return;
    say(failure === null ? reply : 'Cue didn’t go through. ' + (failure || 'Please say it again.'));
  }

  function retry() {
    if (retryTimer !== undefined) return;
    const delay = failures ? Math.min(500 * 2 ** (failures - 1),15000) : 200;
    retryTimer = later(() => { retryTimer = undefined; sync(); },delay);
  }

  function start(fromGesture = false) {
    const recognition = new Recognition();
    const own = session = {recognition,fromGesture,delivered:new Set(),interim:'',heard:false,error:null,startedAt:now()};
    const live = () => session === own;
    // Android Chrome repeats cumulative finals in continuous mode.
    recognition.continuous = !/Android/i.test(nav?.userAgent || '');
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = env.lang || nav?.language || 'en-US';
    recognition.onstart = () => {
      if (!live()) return;
      cancel(own.slow);
      primed = true;
      problem = null;
      phase = 'listening';
      publish();
    };
    recognition.onresult = event => {
      if (!live() || muted || hidden() || !sender) return;
      let interim = '';
      for (let i = 0; i < event.results.length; i++) {
        const result = event.results[i];
        const text = (result[0]?.transcript || '').trim();
        if (!result.isFinal) interim += text + ' ';
        else if (!own.delivered.has(i)) {
          own.delivered.add(i);
          if (text) { own.heard = true; failures = 0; void deliver(text); }
        }
        if (!live()) return;
      }
      interim = interim.trim();
      if (interim === own.interim) return;
      own.interim = interim;
      cancel(own.silence);
      if (!interim) return;
      if (notice) { clearNotice(); publish(); }
      own.silence = later(() => {
        if (!live()) return;
        own.flush = later(() => {
          if (!live()) return;
          drop();
          phase = 'restarting';
          say('That didn’t finish. Please say it again.');
          retry();
        },flushMs);
        try { recognition.stop(); } catch {}
      },silenceMs);
    };
    recognition.onerror = event => { if (live()) own.error = event.error; };
    recognition.onend = async () => {
      if (!live()) return;
      cancel(own.silence); cancel(own.flush); cancel(own.slow);
      const {error} = own;
      if (error === 'not-allowed' || error === 'service-not-allowed') {
        // Hold the session while asking, so nothing else starts meanwhile.
        const next = await refused(own.fromGesture);
        if (!live()) return;
        session = null;
        problem = next;
        publish();
        return;
      }
      session = null;
      if (error === 'audio-capture') problem = 'no-device';
      else if (error === 'language-not-supported') problem = 'language';
      if (problem) { publish(); return; }
      // Silence and our own pauses restart quickly. Anything that keeps
      // failing, including instant endings, backs off.
      const faulty = (error && error !== 'no-speech') || (!own.heard && now() - own.startedAt < 1000);
      failures = faulty ? failures + 1 : 0;
      phase = failures > 1 ? 'retrying' : 'restarting';
      publish();
      retry();
    };
    phase = 'starting';
    publish();
    const waitForClick = () => {
      if (!live()) return;
      phase = 'gesture';
      publish();
    };
    try {
      recognition.start();
      if (live() && phase === 'starting') own.slow = later(waitForClick,gestureMs);
    } catch (error) {
      session = null;
      if (error?.name === 'NotAllowedError') problem = fromGesture ? 'blocked' : 'gesture';
      else { failures++; phase = 'retrying'; retry(); }
      publish();
    }
  }

  function sync() {
    if (destroyed) return;
    if (!Recognition || muted || hidden()) {
      drop();
      phase = 'restarting';
      publish();
      return;
    }
    if (problem) { publish(); return; }
    if (!sender) {
      drop();
      publish();
      void prime();
      return;
    }
    if (!session && retryTimer === undefined && !priming) start();
    else publish();
  }

  function setMuted(value,{persist = true,gesture = false} = {}) {
    muted = value;
    if (persist) {
      try {
        if (muted) storage?.setItem(muteKey,'1');
        else storage?.removeItem(muteKey);
      } catch {}
    }
    clearNotice();
    problem = null;
    failures = 0;
    drop();
    phase = 'restarting';
    if (!muted && gesture) resumeFromGesture();
    else sync();
  }
  // start() and getUserMedia must be reached synchronously from the click.
  function resumeFromGesture() {
    problem = null;
    failures = 0;
    clearNotice();
    drop();
    phase = 'restarting';
    if (hidden()) sync();
    else if (sender) start(true);
    else { primed = false; publish(); void prime(true); }
  }

  function toggle() {
    if (!Recognition || destroyed) return;
    if (muted) setMuted(false,{gesture:true});
    else if (stuck.has(current())) resumeFromGesture();
    else setMuted(true);
  }

  function setSender(next) {
    const value = typeof next === 'function' ? next : null;
    if (destroyed || value === sender) return;
    sender = value;
    sends++;
    // Speech begun under another pairing state is discarded.
    const lost = drop();
    failures = 0;
    phase = 'restarting';
    clearNotice();
    sync();
    if (lost) say('Connection changed. That speech wasn’t sent.');
  }

  const onVisibility = () => sync();
  const onPageHide = () => { suspended = true; sync(); };
  const onPageShow = () => { suspended = false; sync(); };
  const onStorage = event => {
    if (event.key !== muteKey && event.key !== null) return;
    const value = readMute();
    if (value !== muted) setMuted(value,{persist:false});
  };
  doc?.addEventListener('visibilitychange',onVisibility);
  win?.addEventListener('pagehide',onPageHide);
  win?.addEventListener('pageshow',onPageShow);
  win?.addEventListener('storage',onStorage);

  let permissionWatch = null;
  const onPermission = () => {
    if (destroyed) return;
    if (permissionWatch.state === 'granted' && (problem === 'blocked' || problem === 'gesture')) {
      problem = null;
      primed = true;
      sync();
    } else if (permissionWatch.state === 'denied') {
      drop();
      primed = false;
      problem = 'blocked';
      publish();
    }
  };
  Promise.resolve().then(() => nav?.permissions?.query({name:'microphone'})).then(status => {
    if (!status || destroyed) return;
    permissionWatch = status;
    status.addEventListener?.('change',onPermission);
  }).catch(() => {});

  return {
    setSender,
    toggle,
    start:sync,
    destroy() {
      destroyed = true;
      sender = null;
      drop();
      cancel(noticeTimer);
      doc?.removeEventListener('visibilitychange',onVisibility);
      win?.removeEventListener('pagehide',onPageHide);
      win?.removeEventListener('pageshow',onPageShow);
      win?.removeEventListener('storage',onStorage);
      permissionWatch?.removeEventListener?.('change',onPermission);
    }
  };
}

// Editor and presentation controls show the same single microphone.
export function mountHandsFree(root = document) {
  const buttons = [...root.querySelectorAll('[data-mic-toggle]')];
  const lines = [...root.querySelectorAll('[data-mic-status]')];
  const mic = createHandsFree({onState({state,label,message}) {
    for (const button of buttons) {
      button.textContent = label;
      button.dataset.micState = state;
      button.disabled = state === 'unsupported';
      button.title = message;
    }
    // Rewriting unchanged live regions would make screen readers repeat them.
    for (const line of lines) if (line.textContent !== message) line.textContent = message;
  }});
  for (const button of buttons) button.addEventListener('click',mic.toggle);
  mic.start();
  return mic;
}
