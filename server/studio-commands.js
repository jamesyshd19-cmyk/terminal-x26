// One in-memory lease for the editable deck. Poll consumes delivery; only an
// acknowledgement from that lease can complete the original caller's request.
import { randomUUID } from 'node:crypto';
import { validateArgs } from '../shared/contract.js';

const failed = message => ({status:'failed', message});
const problem = (status, message) => Object.assign(new Error(message), {status});
const needsStudio = 'Open OnCue Studio and enable voice control for the editable deck.';
const uncertain = 'Studio did not confirm the change. Check the displayed slide before trying again.';

export function createStudioCommands({sessionId, resolvePhoto, ttlMs = 8000, photoTtlMs = 16000,
  pollMs = 10000, leaseMs = 25000}) {
  let owner, leaseTimer, waiter, pending;
  let generation = 0;
  const utterances = new Map();
  // Match /api/action idempotency across retries, including after disarm.
  const receipts = new Map();

  function finish(result) {
    clearTimeout(pending.timer);
    pending.resolve(result);
    pending = null;
  }

  function close() {
    clearTimeout(leaseTimer);
    if (owner) generation++;
    owner = null;
    utterances.clear();
    waiter?.(null);
    if (pending) finish(failed(pending.delivered ? uncertain : needsStudio));
  }

  function renew() {
    clearTimeout(leaseTimer);
    leaseTimer = setTimeout(close, leaseMs);
    leaseTimer.unref();
  }

  function deliver() {
    if (!waiter || !pending || pending.delivered) return;
    if (Date.now() >= pending.command.expiresAt) return finish(failed('Studio command expired before delivery.'));
    renew();
    pending.delivered = true;
    waiter(pending.command);
  }

  function dispatch(action, nativeDispatch) {
    const key = action.actionId;
    const signature = JSON.stringify([action.tool, action.args]);
    const receipt = receipts.get(key);
    if (receipt) return receipt.signature === signature ? receipt.result : failed('That action ID already identifies a different command.');
    function remember(result) {
      if (!key) return result;
      receipts.set(key, {signature, result});
      if (receipts.size > 512) {
        const oldest = receipts.keys();
        const first = oldest.next().value;
        receipts.delete(first === pending?.key ? oldest.next().value : first);
      }
      return result;
    }
    if (action.tool === 'edit_current_slide' && !owner && nativeDispatch) {
      return remember(nativeDispatch(action));
    }
    const checked = validateArgs(action.tool, action.args);
    if (!checked.ok) return remember(failed(checked.message));
    if (!owner) return remember(failed(needsStudio));
    if (pending) return remember(failed('Studio is still handling another command. Try again once it finishes.'));
    const {tool} = action, args = checked.args;
    const ttl = tool === 'edit_current_slide' && (args.images || args.image_layout) ? photoTtlMs : ttlMs;
    const command = {id:randomUUID(), sessionId, tool, args, expiresAt:Date.now()+ttl};
    const result = new Promise(resolve => {
      pending = {command, key, resolve, delivered:false, positions:new Set(), timer:setTimeout(() =>
        finish(failed(pending.delivered ? uncertain : 'Studio command expired before delivery.')), ttl)};
    });
    deliver();
    return remember(result);
  }

  function hear(body, enqueue) {
    if (!owner || body.token !== owner || body.sessionId !== sessionId) throw problem(403, 'Voice editing is off.');
    if (typeof body.id !== 'string' || !/^[a-f0-9-]{36}$/i.test(body.id) ||
        typeof body.text !== 'string' || !body.text.trim() || body.text.length > 500) {
      throw problem(400, 'Invalid final utterance.');
    }
    const old = utterances.get(body.id);
    if (old) {
      if (old.text !== body.text) throw problem(409, 'This utterance ID has already been used.');
      return old.result;
    }
    const capturedOwner = owner;
    const stillArmed = () => {
      if (owner !== capturedOwner) throw problem(409, 'Voice editing ended before the cue could be applied.');
    };
    const result = Promise.resolve().then(() => enqueue(stillArmed)).then(({outcome}) => {
      // Speech and tool messages can include slide or transcript text. Only
      // return the disposition to the browser microphone indicator.
      return {status:outcome.status};
    });
    utterances.set(body.id, {text:body.text, result});
    if (utterances.size > 128) utterances.delete(utterances.keys().next().value);
    return result;
  }

  async function request(method, body, signal) {
    if (method === 'arm') {
      if (owner) throw problem(409, 'A Studio editor is already armed for this session.');
      owner = randomUUID();
      generation++;
      renew();
      return {token:owner, sessionId};
    }
    if (!owner || body.token !== owner) throw problem(403, 'Studio control expired or disconnected. Connect again.');
    if (method === 'disarm') { close(); return {ok:true}; }
    if (method === 'poll') {
      if (waiter) throw problem(409, 'A Studio poll is already open.');
      if (signal?.aborted) throw problem(409, 'Poll closed.');
      renew();
      return new Promise(resolve => {
        const cancel = () => waiter?.(null);
        const timer = setTimeout(cancel, pollMs);
        signal?.addEventListener('abort', cancel, {once:true});
        waiter = command => {
          clearTimeout(timer);
          signal?.removeEventListener('abort', cancel);
          waiter = null;
          resolve({command});
        };
        deliver();
      });
    }
    const job = pending;
    if (!job?.delivered || job.command.id !== body.id || Date.now() >= job.command.expiresAt) {
      throw problem(409, 'Unknown or expired Studio command.');
    }
    if (method === 'photo') {
      const {position, query} = body;
      const {args, tool} = job.command;
      const permitted = args.images?.some(image => image.position === position && image.query === query)
        || (!args.images && args.image_layout === 'both_sides');
      if (tool !== 'edit_current_slide' || !permitted || !['left','right'].includes(position)
          || typeof query !== 'string' || !query.trim() || query.length > 80 || job.positions.has(position)) {
        throw problem(400, 'Invalid or repeated Studio photo request.');
      }
      job.positions.add(position);
      const photo = await resolvePhoto(position, query);
      if (pending !== job || Date.now() >= job.command.expiresAt) throw problem(409, 'Studio edit expired.');
      return {photo};
    }
    if (method !== 'ack') throw problem(404, 'Unknown Studio operation.');
    if (!['applied','failed','needs_clarification'].includes(body.status) ||
        typeof body.message !== 'string' || !body.message.trim() || body.message.length > 512) {
      throw problem(400, 'Invalid Studio acknowledgement.');
    }
    renew();
    finish({status:body.status, message:body.message.trim()});
    return {ok:true};
  }

  return {dispatch, request, hear, close, get generation() { return generation; }};
}
