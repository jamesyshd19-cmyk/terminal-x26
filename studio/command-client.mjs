// The arm token stays in the localhost document that obtained consent.
async function requestLocal(route, body, signal) {
  const deadline = AbortSignal.timeout(route === 'hear' ? 90000 : route === 'photo' ? 16000 : route === 'poll' ? 14000 : 6000);
  const response = await fetch('/api/studio/'+route, {
    method:'POST', mode:'same-origin', redirect:'error', cache:'no-store',
    headers:{'Content-Type':'application/json'}, body:JSON.stringify(body),
    keepalive:route === 'disarm', signal:signal ? AbortSignal.any([signal,deadline]) : deadline
  });
  // The server may already have closed an expired command while its owner
  // remains valid. Continue polling for the next cue.
  if (route === 'ack' && response.status === 409) return;
  if (!response.ok) throw new Error(route === 'arm' && response.status === 409 ? 'Another Studio owns voice editing.' : 'Studio editing connection was interrupted.');
  return response.json();
}

export function validCommand(cmd, sessionId) {
  return cmd && typeof cmd.id === 'string' && cmd.id.length > 0 && cmd.id.length <= 200 &&
    typeof sessionId === 'string' && cmd.sessionId === sessionId &&
    Number.isSafeInteger(cmd.expiresAt) && cmd.expiresAt > Date.now() &&
    ['control_deck','edit_current_slide'].includes(cmd.tool) &&
    cmd.args && typeof cmd.args === 'object' && !Array.isArray(cmd.args);
}

export function validSlot(slot) {
  return ['left','right'].includes(slot?.position) && typeof slot.query === 'string' &&
    slot.query.trim().length > 0 && slot.query.length <= 80;
}
export function checkedPhoto(photo, slot) {
  if (photo?.position !== slot.position || photo.query !== slot.query ||
      !(photo.status === 'unavailable' || (photo.status === 'ready' && typeof photo.url === 'string' &&
        /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(photo.url)))) {
    throw new Error('The companion returned an invalid photo.');
  }
  return photo;
}

export function commandResult(value) {
  if (['applied','failed','needs_clarification'].includes(value?.status) && typeof value.message === 'string' && value.message.trim()) {
    return {status:value.status,message:value.message.slice(0,400)};
  }
  return {status:'failed',message:'Studio could not confirm the edit.'};
}

export function createCommandOwner({onCommand,onState,request=requestLocal}) {
  let generation = 0, current, arming = false;
  // A popup can receive the reloaded editor's greeting before its old lease
  // has finished releasing. Wait for that release before the next arm call.
  let releasing = null;
  function release(token) {
    if (!token) return;
    const release = request('disarm',{token}).catch(()=>{});
    releasing = release;
    release.then(()=>{ if (releasing === release) releasing = null; });
  }
  function stop(message='Voice editing is off.') {
    generation++;
    arming = false;
    const previous = current;
    current = null;
    previous?.abort.abort();
    release(previous?.token);
    onState(null,message);
  }
  async function arm() {
    if (arming || current) return;
    const ticket = ++generation;
    arming = true;
    onState(null,'Connecting voice editing…',true);
    try {
      // If consent is withdrawn while arm is in flight, collect the response
      // and release its token immediately. Aborting arm would lose that token.
      if (releasing) await releasing;
      if (ticket !== generation) return;
      const {token,sessionId} = await request('arm',{});
      if (ticket !== generation) { release(token); return; }
      if (!token || typeof token !== 'string' || !sessionId || typeof sessionId !== 'string') {
        release(token);
        throw new Error('The companion could not authorize editing.');
      }
      const owner = current = {token, sessionId, abort:new AbortController()};
      arming = false;
      onState(sessionId,'Voice editing is enabled.');
      const seen = new Map();
      while (owner === current) {
        const {command:cmd} = await request('poll',{token},owner.abort.signal);
        if (owner !== current) return;
        if (!cmd) continue;
        const now = Date.now();
        for (const [id,expiry] of seen) if (expiry <= now) seen.delete(id);
        let result = {status:'failed',message:'Invalid, repeated, or expired Studio command.'};
        if (validCommand(cmd,sessionId) && !seen.has(cmd.id)) {
          seen.set(cmd.id,cmd.expiresAt);
          let executing = true;
          const isCurrent = () => executing && owner === current && Date.now() < cmd.expiresAt;
          const resolvePhoto = async slot => {
            if (!isCurrent() || cmd.tool !== 'edit_current_slide' || !validSlot(slot)) throw new Error('Photo request expired or invalid.');
            const {photo} = await request('photo',{token,id:cmd.id,position:slot.position,query:slot.query},owner.abort.signal);
            if (!isCurrent()) throw new Error('Studio edit expired.');
            return checkedPhoto(photo,slot);
          };
          try { result = commandResult(await onCommand(cmd,{resolvePhoto,isCurrent})); }
          catch { result = {status:'failed',message:'Studio could not complete the edit.'}; }
          finally { executing = false; }
        }
        if (owner === current) await request('ack',{token,id:cmd.id,...result},owner.abort.signal);
      }
    } catch (error) {
      if (ticket === generation) stop(error.message || 'Studio voice editing disconnected.');
    }
  }
  async function speech(text, id) {
    const owner = current;
    if (!owner || typeof text !== 'string' || !text.trim() || text.length > 500) {
      throw new Error('Connect voice editing and use a shorter phrase.');
    }
    const result = await request('hear',{token:owner.token,sessionId:owner.sessionId,text,id},owner.abort.signal);
    if (owner !== current) throw new Error('Voice editing ended.');
    return speechResult(result);
  }
  return {arm,stop,speech};
}

export function speechResult(value) {
  switch (value?.status) {
    case 'applied': return {status:'applied',message:'Cue applied.'};
    case 'held': return {status:'held',message:'Listening.'};
    case 'needs_clarification': return {status:'needs_clarification',message:'Try a more specific cue.'};
    default: return {status:'failed',message:'The cue could not be applied.'};
  }
}
