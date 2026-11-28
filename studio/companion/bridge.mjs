import {createCommandOwner, commandResult, validSlot} from '/studio/command-client.mjs';
import {hostedOrigin, messageType, validNonce, watchSlideStream} from '/studio/voice.mjs';

const nonce = location.hash.slice(1);
const allow = document.querySelector('#allow'), detail = document.querySelector('#detail');
const grantKey = 'oncue.voice.popup.v2';
function setGrant(value) {
  try {
    if (value) sessionStorage.setItem(grantKey,nonce);
    else sessionStorage.removeItem(grantKey);
  } catch { /* Allow still works without reload recovery. */ }
}
let granted = false, revoked = false, clientId = null, stopStream, pulseTimer, lastFrame;
let lastHello = 0;
let streamStatus = 'Connecting to the slide service…';
try { granted = validNonce(nonce) && sessionStorage.getItem(grantKey) === nonce; } catch {}

function send(action, extra={}) {
  if (window.opener && !window.opener.closed && validNonce(nonce)) {
    window.opener.postMessage({type:messageType,action,nonce,clientId,...extra},hostedOrigin);
  }
}
const editButton = document.querySelector('#edit');
const editDetail = document.querySelector('#edit-detail');
const resumeEditing = document.querySelector('#resume-editing');
// Deliberately confined to the lifetime of this popup and paired opener.
let resumeAllowed = false;
function forgetResume() { resumeAllowed = false; resumeEditing.checked = false; }
resumeEditing.onchange = () => {
  resumeAllowed = Boolean(editingSession && granted && !revoked && resumeEditing.checked);
  resumeEditing.checked = resumeAllowed;
};
let canEdit = false, editingSession = null, speechGrant = null, pending = null, arming = false;
function finishCommand(result) {
  if (!pending) return;
  clearTimeout(pending.timer);
  pending.resolve(commandResult(result));
  pending = null;
}
function editControls() {
  editButton.disabled = !granted || !canEdit || revoked || arming;
  resumeEditing.disabled = !editingSession;
  resumeEditing.checked = resumeAllowed;
  editButton.textContent = editingSession ? 'Stop voice editing' : 'Allow voice editing';
}
const owner = createCommandOwner({
  onState(sessionId,message,pendingArm=false) {
    editingSession = sessionId;
    speechGrant = sessionId ? crypto.randomUUID() : null;
    arming = pendingArm;
    if (!sessionId) finishCommand();
    editDetail.textContent = message+' Voice editing can change objects or delete slides in the paired editor.';
    send('editing',{sessionId,speechGrant});
    editControls();
  },
  onCommand(command,context) {
    return new Promise(resolve => {
      const timer = setTimeout(()=>finishCommand(),Math.max(0,command.expiresAt-Date.now()));
      pending = {command,context,resolve,timer};
      send('command',{command});
    });
  }
});
editButton.onclick = () => {
  if (editButton.disabled) return;
  if (editingSession) { forgetResume(); owner.stop(); } else owner.arm();
};
async function relayPhoto(data) {
  const task = pending;
  if (!task?.context.isCurrent() || task.command.tool !== 'edit_current_slide' ||
      data.id !== task.command.id || !validSlot(data.slot)) return;
  const {position,query} = data.slot;
  let photo;
  try { photo = await task.context.resolvePhoto({position,query}); } catch {}
  if (task === pending && task.context.isCurrent()) send('photo',{id:data.id,position,photo});
}
async function relaySpeech(data) {
  const grant = speechGrant, documentId = clientId;
  if (!grant || data.speechGrant !== grant || !validNonce(data.id) || typeof data.text !== 'string' ||
      !data.text.trim() || data.text.length > 500) return;
  let status = 'failed';
  try { status = (await owner.speech(data.text,data.id)).status; } catch {}
  if (grant === speechGrant && documentId === clientId) send('speech-result',{id:data.id,sessionId:editingSession,speechGrant,status});
}
function broadcastStatus(value) {
  streamStatus = value;
  detail.textContent = value+' · Keep this window open while presenting.';
  send('accepted',{status:value,sessionId:editingSession,speechGrant});
}
function connectStream() {
  if (stopStream || !granted || !clientId) return;
  stopStream = watchSlideStream({
    onStatus:broadcastStatus,
    onSnapshot:snapshot=>{ lastFrame = snapshot; send('snapshot',{snapshot}); }
  });
}
function suspend() {
  forgetResume();
  owner.stop();
  canEdit = false;
  editControls();
  clearInterval(pulseTimer);
  stopStream?.();
  stopStream = null;
  lastFrame = null;
}
function revoke(closeWindow) {
  revoked = true;
  granted = false;
  setGrant(false);
  suspend();
  send('disconnected');
  allow.disabled = true;
  detail.textContent = 'Disconnected. Start a new connection from Studio.';
  if (closeWindow) window.close();
}
function pulse() {
  if (revoked) return;
  if (!window.opener || window.opener.closed) {
    suspend();
    allow.disabled = true;
    detail.textContent = 'The editor window is closed or separated. Open local Studio below.';
    return;
  }
  if (stopStream && Date.now() - lastHello > 90000) {
    // The opener can navigate away while its window stays open. Release
    // the stream until its paired Studio document answers again.
    forgetResume();
    owner.stop();
    canEdit = false;
    editControls();
    stopStream();
    stopStream = null;
    lastFrame = null;
    streamStatus = 'Waiting for the paired Studio tab…';
    detail.textContent = streamStatus;
  }
  // An opener can reload without this window reloading. Advertise readiness
  // to that exact origin so its new document can send a fresh client ID.
  send('ready');
}
window.addEventListener('message', event => {
  const data = event.data;
  if (revoked || !window.opener || event.source !== window.opener || event.origin !== hostedOrigin ||
      !validNonce(nonce) || data?.nonce !== nonce || data.type !== messageType || !validNonce(data.clientId)) return;
  if (data.action === 'disconnect') { revoke(true); return; }
  if (data.action !== 'hello') {
    if (clientId !== data.clientId || !granted) return;
    if (data.action === 'pause-editing') owner.stop();
    if (editingSession && data.sessionId === editingSession) {
      if (data.action === 'command-result' && pending && data.id === pending.command.id) finishCommand(data.result);
      if (data.action === 'request-photo') void relayPhoto(data);
      if (data.action === 'speech-final') void relaySpeech(data);
    }
    return;
  }
  lastHello = Date.now();
  const newDocument = clientId !== data.clientId;
  const canResume = newDocument && clientId && granted && resumeAllowed && data.reloadedEditor === true && data.commands === true;
  if (newDocument && clientId) {
    owner.stop();
    if (!canResume) forgetResume();
  }
  clientId = data.clientId;
  canEdit = data.commands === true;
  editControls();
  if (!granted) {
    detail.textContent = 'Request from '+hostedOrigin;
    allow.disabled = false;
    send('waiting');
    return;
  }
  allow.disabled = true;
  send('accepted',{status:streamStatus,sessionId:editingSession,speechGrant});
  if (newDocument && lastFrame) send('snapshot',{snapshot:lastFrame});
  if (canResume) void owner.arm();
  connectStream();
});
allow.onclick = () => {
  if (!clientId || revoked || granted) return;
  granted = true;
  setGrant(true);
  allow.disabled = true;
  editControls();
  connectStream();
};
document.querySelector('#stop').onclick = () => revoke(true);
window.addEventListener('pagehide',suspend);
window.addEventListener('pageshow',() => {
  if (revoked || !validNonce(nonce)) return;
  clearInterval(pulseTimer);
  pulseTimer = setInterval(pulse,1800);
  pulse();
});
document.addEventListener('visibilitychange',() => { if (!document.hidden) pulse(); });
