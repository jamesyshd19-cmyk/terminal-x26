// OnCue local server: serves the presenter and audience windows, accepts tool
// actions and free-text cues, and pushes every change to the browsers over
// server-sent events.

import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { PORT_DEFAULT, TOOLS, getTool } from '../shared/contract.js';
import { createSession } from './session.js';
import { createStudioCommands } from './studio-commands.js';
import { loadDataset } from './data.js';
import { writeSlide, offlineSlide } from './content.js';
import { routeCue, routeOffline } from './router.js';
import { generateDiagram } from './diagram.js';
import { researchGraph } from './graph.js';
import { createLookupCache, normalizeLookupQuery } from './lookup-cache.js';
import { loadEnv } from './env.js';
import { hasKey, modelName, textAiEnabled } from './openai.js';
import { findPhoto, findStat, getMedia, studioPhoto, MEDIA_MODEL, MEDIA_TIER } from './media.js';
import { researchSpike } from './chart-spike.js';
import { generateSlideImage } from './generated-image.js';
import { draftVenn, routeHeard, liveModel, redrawDiagram, diagramModel } from './live.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const WEB = path.join(ROOT, 'web');
const MAX_BODY = 64 * 1024;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.ico': 'image/x-icon',
};

function sendJson(res, status, body) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
  });
  res.end(text);
}

async function sendFile(res, file) {
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream',
      'cache-control': 'no-store',
    });
    res.end(data);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(Object.assign(new Error('Request body too large'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const text = Buffer.concat(chunks).toString('utf8');
        const value = text ? JSON.parse(text) : {};
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('not an object');
        resolve(value);
      } catch {
        reject(Object.assign(new Error('Body must be a JSON object'), { status: 400 }));
      }
    });
    req.on('error', reject);
  });
}

/** Only this machine's own pages may post actions (blocks cross-site requests). */
function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients such as the VoiceOS adapter
  try {
    const { hostname } = new URL(origin);
    return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
  } catch {
    return false;
  }
}

/** Only loopback Host headers are served (guards against DNS rebinding). */
function hostAllowed(req) {
  const host = String(req.headers.host ?? '').replace(/:\d+$/, '');
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]';
}

// ---- compatibility with the first slice in mvp/ (James, commit b1cb251) ----
// That contract posts {tool, arguments, actionId} to /api/voiceos/action or
// /api/action, expects {ok, message, snapshot}, and reads /api/state and
// /events with slides shaped {title, body, example, audience, marks}.
const MVP_PORT = 43126;

export function legacySnapshot(snapshot) {
  const slide = snapshot.slide;
  const last = snapshot.log.findLast?.((entry) => entry.status === 'applied');
  const source = last ? (last.via === 'voice' ? 'voiceos' : 'manual') : null;
  if (!slide) return { revision: snapshot.revision, sessionId: snapshot.sessionId, slide: null, source };
  const text = (id) => slide.blocks.find((b) => b.id === id)?.text ?? '';
  const marks = slide.blocks.flatMap((b) =>
    b.marks.map((m) => ({ field: b.id === 'headline' ? 'title' : b.id, start: m.start, end: m.end, mark: m.kind })),
  );
  const points = slide.blocks.filter(b => /^point-\d+$/.test(b.id)).map(({id, text}) => ({id, text}));
  let body = text('body');
  let example = text('example');
  if (slide.spotlight?.range) {
    const { start, end } = slide.spotlight.range;
    const field = slide.spotlight.blockId === 'headline' ? 'title' : slide.spotlight.blockId || 'body';
    marks.push({ field, start, end, mark: 'highlight' });
  }
  if (slide.kind === 'diagram' && slide.diagram) {
    const labels = slide.diagram.items ? slide.diagram.items.map((item) => item.label) : (slide.diagram.steps ?? []);
    body = labels.join(slide.diagram.kind === 'versus' ? ' · ' : ' → ');
  }
  if (slide.kind === 'comparison' && slide.chart) {
    body = slide.chart.bars
      .map((bar) =>
        Number.isFinite(bar.denominator) && bar.denominator > 0 && bar.numerator !== bar.value
          ? `${bar.label}: ${bar.display} (${bar.numerator} of ${bar.denominator})`
          : `${bar.label}: ${bar.display}`,
      )
      .join(' · ');
    example = slide.source ?? '';
  } else if (slide.stat) {
    const { value, unit, label, year } = slide.stat;
    const figure = [[value, unit].filter(Boolean).join(' '), label, year].filter(Boolean).join(' · ');
    body = [body, figure].filter(Boolean).join('\n');
    // Extremely long source URLs cannot fit a slide; keep the source title
    // and public host in that case. The full link remains on the native slide.
    const citation = slide.sourceUrl?.length <= 2048 ? slide.sourceUrl : '';
    example = [example, [slide.source, citation].filter(Boolean).join(' — ')].filter(Boolean).join('\n');
  }
  const photos = slide.images?.length ? slide.images : slide.image ? [slide.image] : [];
  const automaticPositions = photos.length === 3 ? ['left','center','right'] : photos.length === 2 ? ['left','right'] : ['right'];
  const images = photos.slice(0,3).map((photo, i) => photo.position ? studioPhoto(photo) : {
    ...studioPhoto({...photo, position:automaticPositions[i], query:photo.alt || photo.query || '', status:photo.status || 'ready'}), galleryIndex:i
  });
  return {
    revision: snapshot.revision,
    sessionId: snapshot.sessionId,
    slide: {
      slideId: slide.slideId,
      ...(images.length ? {images} : {}),
      title: text('headline'),
      ...(points.length ? {points} : {}),
      ...(slide.diagram ? {diagram:slide.diagram} : {}),
      ...(slide.graph ? {graph:slide.graph,graphSource:slide.source,graphSourceUrl:slide.sourceUrl} : {}),
      body,
      example,
      audience: slide.audience ?? '',
      marks,
      ...(slide.look ? {look:slide.look} : {}),
    },
    ...(snapshot.backdrop ? {backdrop:snapshot.backdrop} : {}),
    source,
  };
}

/**
 * A photo subject for a cue that did not name one (typed cues): the topic with
 * its question words removed. Long or abstract topics get no photo.
 */
export function photoSubject(topic) {
  const subject = String(topic ?? '')
    .toLowerCase()
    .replace(/[?!.]+$/g, '')
    .replace(/^(?:(?:oh|so|ok|okay|well|now|and|then|please)[,\s]+)*/g, '')
    .replace(/^(?:what(?:'s| is| are| was| were)?|who(?:'s| is| was)?|how (?:does|do|did|is|are)|why (?:does|do|did|is|are)|tell me about|explain|describe|define|show me)\s+/g, '')
    .replace(/^(?:the actual point of|the point of|the meaning of|the idea of)\s+/g, '')
    .replace(/^(?:a|an|the)\s+/g, '')
    .replace(/\s+(?:work|works|mean|means|happen|happens)$/g, '')
    .trim();
  const words = subject.split(/\s+/).filter(Boolean);
  return words.length >= 1 && words.length <= 4 ? subject : '';
}

// ---- MCP over HTTP ("Streamable HTTP"), for clients that connect by URL ----
// VoiceOS builds that have no "Install from folder" accept an MCP server URL
// instead. This endpoint offers the same tools as integrations/voiceos.
const MCP_INSTRUCTIONS =
  "STAGE RULE. The user is presenting live to an audience and can only see the slide; they cannot see or hear your replies. Never answer in speech or text. Everything the user says is an instruction to change the slide that is showing or to make another slide, so every turn must end with exactly one of these tool calls. A question ('what happened with X?', 'how does Y work?') is a request for a slide that answers it: use show_slide, and YOU write its headline, body and example. When they say 'put that on the slide', 'add that', 'change it to ...', change the slide that is showing with edit_current_slide or add_point. If you need current facts you may look them up first, but the result goes on the slide, never into a reply. If you are unsure which tool fits, use show_slide (except for a request to change how the slide looks: see EDIT RULE). Do not ask the user anything; make your best choice. Do not use any other app or integration (email, reminders, music, opening apps, notes) for a turn that these tools can handle. After the tool call, say nothing and write nothing. Which tool: a new subject or question -> show_slide. A further point about the subject on screen (a reason, fact, step, takeaway) -> add_point with 3 to 10 of their words. An idea with a shape (steps in order, a loop, parts of a whole, two things compared, events in time, levels) -> show_diagram. 'Picture a ...', 'add a photo of ...' -> add_image. A real-world number -> quick_stat; never state a number you have not looked up. A graph of numbers -> show_chart. Words singled out on the slide -> format_text. The event attendance data -> query_data. A named overall look ('make it darker', 'more elegant', 'the bold style') -> set_style. A request to CHANGE how the slide on screen looks or is laid out -> adjust_slide: its background colour or a picture behind it ('change the background to white', 'make the background a picture of mountains'), where the text or a picture sits ('move the text to the center', 'put the image on the left'), a picture's size ('make it bigger'), blurring everything except some words ('blur everything except ...', 'unblur it'). EDIT RULE: when the user asks to change something about what is on screen (its background, where text or a picture sits, its size, an arrow, a blur), that is an edit of the current slide, not a topic: call adjust_slide (or format_text, edit_current_slide, add_image). Never call show_slide for it, never make a slide whose title is the request, and never write a slide about how to do it. If no tool can do it, do nothing. 'Scratch that', 'no, not that' -> undo. 'Back to what we were saying' -> resume.";

async function mcpReply(message, dispatch) {
  const hasId = message && (typeof message.id === 'string' || typeof message.id === 'number');
  const ok = (result) => ({ jsonrpc: '2.0', id: message.id, result });
  const fail = (code, text) => ({ jsonrpc: '2.0', id: hasId ? message.id : null, error: { code, message: text } });
  if (!message || message.jsonrpc !== '2.0' || typeof message.method !== 'string') return fail(-32600, 'Invalid Request');
  if (!hasId) return null; // a notification gets no reply
  switch (message.method) {
    case 'initialize':
      return ok({
        protocolVersion: typeof message.params?.protocolVersion === 'string' ? message.params.protocolVersion : '2025-03-26',
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'oncue', version: '0.1.0' },
        instructions: MCP_INSTRUCTIONS,
      });
    case 'ping':
      return ok({});
    case 'tools/list':
      return ok({ tools: TOOLS.map(({ name, title, description, inputSchema }) => ({ name, title, description, inputSchema })) });
    case 'resources/list':
      return ok({ resources: [] });
    case 'prompts/list':
      return ok({ prompts: [] });
    case 'tools/call': {
      const name = message.params?.name;
      if (!getTool(name)) return fail(-32602, `Unknown tool "${name}".`);
      const args = message.params?.arguments;
      const outcome = await dispatch({
        actionId: randomUUID(),
        tool: name,
        args: args && typeof args === 'object' && !Array.isArray(args) ? args : {},
        via: 'voice',
      });
      // The presenter cannot see or hear a reply, so the result tells the agent to stay silent.
      const silent =
        outcome.status === 'applied'
          ? 'The slide has been updated. Do not say or write anything in reply.'
          : 'The slide was not changed. Do not reply to the user; if another OnCue tool fits the request better, call it now, otherwise stop.';
      // Studio deck commands keep their exact result text (the Studio client relies on it).
      const text = name === 'control_deck' ? outcome.message || 'Done.' : `${outcome.message || 'Done.'}\n\n${silent}`;
      return ok({ content: [{ type: 'text', text }], isError: outcome.status === 'failed' });
    }
    default:
      return fail(-32601, 'Method not found');
  }
}

export function createDefaultSession(options = {}) {
  const dataset = options.dataset ?? loadDataset(path.join(ROOT, 'fixtures', 'attendance.csv'));
  // Used only when a cue arrives without wording (the typed cue box). VoiceOS
  // supplies its own wording, so the default spends no API usage on text.
  const fallbackWriter = async (input) => (textAiEnabled() ? writeSlide(input) : offlineSlide(input));
  const photos = options.findPhoto === undefined ? findPhoto : options.findPhoto;
  const stats = options.findStat === undefined ? (hasKey() ? findStat : null) : options.findStat;
  const graphProvider = options.findGraph === undefined ? (hasKey() ? researchGraph : null) : options.findGraph;
  const cachedGraph = createLookupCache();
  const session = createSession({
    dataset,
    writeSlide: options.writeSlide ?? fallbackWriter,
    findStat: stats,
    findPhoto: photos,
    generateImage: options.generateImage === undefined ? (hasKey() ? generateSlideImage : null) : options.generateImage,
    explainSpike: options.explainSpike === undefined ? (hasKey() ? researchSpike : null) : options.explainSpike,
    makeVenn: options.makeVenn === undefined ? (hasKey() ? draftVenn : null) : options.makeVenn,
    makeDiagram: options.makeDiagram === undefined ? (hasKey() ? generateDiagram : null) : options.makeDiagram,
    findGraph: graphProvider ? question => cachedGraph(normalizeLookupQuery(question), () => graphProvider(question)) : null,
    onLessonSlide: photos
      ? (request) => {
          const {slideId, query, queries, topic} = request;
          const subjects = queries?.length ? queries.slice(0, 3) : [query || photoSubject(topic)].filter(Boolean);
          for (const subject of subjects) {
            Promise.resolve().then(() => photos(subject)).then(
              photo => session.attachImage(slideId, photo, request),
              () => session.attachImage(slideId, null, request),
            ).catch(() => console.error('[oncue] could not attach the requested photo'));
          }
        }
      : null,
  });
  return session;
}

/**
 * @param {{port?: number, session?: object, route?: Function, quiet?: boolean}} options
 * @returns {Promise<{port: number, session: object, close: () => Promise<void>}>}
 */
export async function startServer(options = {}) {
  const session = options.session ?? createDefaultSession();
  const studio = createStudioCommands({
    sessionId: session.snapshot().sessionId,
    resolvePhoto: async (position, query) => {
      const photo = await (options.studioFindPhoto ?? findPhoto)(query);
      return studioPhoto({ ...photo, position, query, status: photo ? 'ready' : 'unavailable' });
    },
  });
  const route =
    options.route ??
    (async (text, context) => {
      if (textAiEnabled()) return routeCue(text, context);
      const routed = routeOffline(text, context);
      return routed.tool ? { ...routed, router: 'offline' } : routed;
    });
  const hear = options.hear ?? ((text, snapshot, extra) => routeHeard(text, snapshot, extra));
  // Only the real server redraws diagrams; tests pass their own or none.
  const redraw = options.redrawDiagram === undefined ? (options.session ? null : redrawDiagram) : options.redrawDiagram;
  const recentHeard = []; // last few sentences, as context for the next one
  let hearQueue = Promise.resolve();
  let hearWaiting = 0;
  let lastMicSlideAt = 0;
  const SLIDE_COOLDOWN_MS = options.slideCooldownMs ?? 3500;
  const clients = new Set();
  const legacyClients = new Set();
  let legacyRevision = session.snapshot().revision;

  const unsubscribe = session.subscribe((snapshot) => {
    const frame = `event: snapshot\ndata: ${JSON.stringify(snapshot)}\n\n`;
    for (const res of clients) res.write(frame);
    if (snapshot.revision !== legacyRevision) {
      legacyRevision = snapshot.revision;
      const legacy = `data: ${JSON.stringify(legacySnapshot(snapshot))}\n\n`;
      for (const res of legacyClients) res.write(legacy);
    }
  });
  const heartbeat = setInterval(() => {
    for (const res of clients) res.write(': keep-alive\n\n');
    for (const res of legacyClients) res.write(': keep-alive\n\n');
  }, 15000);
  heartbeat.unref();

  const handler = async (req, res) => {
    try {
      let url;
      try {
        url = new URL(req.url, 'http://127.0.0.1');
      } catch {
        return sendJson(res, 400, { ok: false, error: 'Bad request path.' });
      }
      const route_ = `${req.method} ${url.pathname}`;
      const sameOrigin = !req.headers.origin || req.headers.origin === 'http://' + req.headers.host;
      const dispatch = async (action, target = studio.generation) => {
        // A diagram drafted by VoiceOS's agent is redrawn by the diagram model first.
        if (action.tool === 'show_diagram' && action.via === 'voice' && redraw && (action.args?.items || action.args?.steps)) {
          // the title goes up at once; the drawing follows
          session.setPending?.({ tool: 'show_diagram', target: 'new', what: 'diagram', label: String(action.args.title ?? '') });
          action = { ...action, args: await redraw(action.args, session.snapshot()) };
        }
        if (!['edit_current_slide', 'control_deck'].includes(action.tool)) return session.dispatch(action);
        if (!sameOrigin) return {status:'failed', message:'Send Studio commands from this local session.'};
        if (target !== studio.generation) return {status:'failed', message:'The connected editor changed while processing the cue. Try again.'};
        return studio.dispatch(action, session.dispatch);
      };
      res.setHeader('x-content-type-options', 'nosniff');
      if (!hostAllowed(req)) return sendJson(res, 403, { error: 'Invalid host.' });
      // The site is the presentation itself: voice in, slides out. The old control
      // surface (typed cues, buttons, history) is kept only as an unlinked log page.
      if (req.method === 'GET' && (url.pathname === '/' || url.pathname === '/audience')) {
        return sendFile(res, path.join(WEB, 'audience.html'));
      }
      if (req.method === 'GET' && url.pathname === '/log') return sendFile(res, path.join(WEB, 'presenter.html'));
      if (req.method === 'POST' && /^\/api\/studio\/(arm|poll|ack|disarm|photo)$/.test(url.pathname)) {
        if (!sameOrigin) {
          return sendJson(res, 403, {error:'Same-origin Studio requests only.'});
        }
        if (req.headers['content-type']?.split(';')[0] !== 'application/json') {
          return sendJson(res, 415, {error:'Studio requests require application/json.'});
        }
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const reply = await studio.request(url.pathname.split('/').pop(), await readJson(req), controller.signal);
        if (!res.destroyed) sendJson(res, 200, reply);
        return;
      }
      if (route_ === 'GET /web/series.mjs') return sendFile(res,path.join(ROOT,'studio','series.mjs'));
      if (req.method === 'GET' && url.pathname === '/favicon.ico') {
        res.writeHead(204);
        return res.end();
      }
      if (req.method === 'GET' && url.pathname.startsWith('/web/')) {
        const file = path.normalize(path.join(WEB, decodeURIComponent(url.pathname.slice('/web/'.length))));
        if (!file.startsWith(WEB + path.sep)) {
          res.writeHead(403);
          return res.end();
        }
        return sendFile(res, file);
      }
      if (req.method === 'GET' && url.pathname.startsWith('/media/')) {
        const media = getMedia(url.pathname.slice('/media/'.length));
        if (!media) {
          res.writeHead(404);
          return res.end();
        }
        res.writeHead(200, {
          'content-type': media.type,
          'content-length': media.bytes.length,
          'cache-control': 'private, max-age=3600',
        });
        return res.end(media.bytes);
      }
      if (route_ === 'GET /api/snapshot') return sendJson(res, 200, session.snapshot());
      if (route_ === 'GET /api/status') {
        return sendJson(res, 200, { ok: true, ai: hasKey(), model: hasKey() ? modelName() : null });
      }
      if (route_ === 'GET /api/events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
          'x-accel-buffering': 'no',
        });
        res.write(`retry: 1000\nevent: snapshot\ndata: ${JSON.stringify(session.snapshot())}\n\n`);
        clients.add(res);
        req.on('close', () => clients.delete(res));
        return;
      }
      if (url.pathname === '/mcp') {
        if (req.method === 'DELETE') {
          res.writeHead(200);
          return res.end();
        }
        if (req.method !== 'POST') {
          res.writeHead(405, { allow: 'POST, DELETE' });
          return res.end();
        }
        if (!originAllowed(req)) return sendJson(res, 403, { error: 'Cross-site requests are not allowed.' });
        let body;
        try {
          body = await new Promise((resolve, reject) => {
            const chunks = [];
            let size = 0;
            req.on('data', (chunk) => {
              size += chunk.length;
              if (size > MAX_BODY) {
                reject(new Error('too large'));
                req.destroy();
              } else chunks.push(chunk);
            });
            req.on('end', () => {
              try {
                resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
              } catch (error) {
                reject(error);
              }
            });
            req.on('error', reject);
          });
        } catch {
          return sendJson(res, 400, { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } });
        }
        const batch = Array.isArray(body);
        const replies = [];
        for (const message of batch ? body : [body]) {
          const reply = await mcpReply(message, dispatch);
          if (reply) replies.push(reply);
        }
        if (replies.length === 0) {
          res.writeHead(202);
          return res.end();
        }
        return sendJson(res, 200, batch ? replies : replies[0]);
      }
      if (route_ === 'GET /api/state') return sendJson(res, 200, legacySnapshot(session.snapshot()));
      if (route_ === 'GET /events') {
        res.writeHead(200, {
          'content-type': 'text/event-stream; charset=utf-8',
          'cache-control': 'no-store',
          connection: 'keep-alive',
        });
        res.write(`retry: 1000\ndata: ${JSON.stringify(legacySnapshot(session.snapshot()))}\n\n`);
        legacyClients.add(res);
        req.on('close', () => legacyClients.delete(res));
        return;
      }
      const voiceRoute = route_ === 'POST /api/voiceos/action';
      const studioSpeech = route_ === 'POST /api/studio/hear';
      if (studioSpeech || route_ === 'POST /api/hear') {
        // One finished sentence from the presenting page's microphone.
        if (!originAllowed(req)) return sendJson(res, 403, { ok: false, error: 'Cross-site requests are not allowed.' });
        if (studioSpeech && !sameOrigin) return sendJson(res, 403, {error:'Same-origin Studio requests only.'});
        if (studioSpeech && req.headers['content-type']?.split(';')[0] !== 'application/json') return sendJson(res, 415, {error:'Studio speech requires JSON.'});
        const body = await readJson(req);
        const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim().slice(0, 500) : '';
        if (!text) return sendJson(res, 400, { error: 'Send {"text": "..."}.' });
        const enqueue = (stillArmed = () => {}) => {
          // Sentences are handled one at a time, in order. If the presenter is far
          // ahead of us, the oldest waiting sentences are dropped rather than replayed late.
          if (hearWaiting >= 3) {
            return { routed: null, outcome: session.note({ text, via: 'mic', status: 'held', message: 'Skipped: still working on earlier sentences.' }) };
          }
          const target = studio.generation;
          hearWaiting += 1;
          const work = hearQueue.then(async () => {
            stillArmed();
            const snap = session.snapshot();
            const routed = await hear(text, snap, { recent: recentHeard.slice(-3) });
            stillArmed();
            recentHeard.push(text);
            if (recentHeard.length > 6) recentHeard.shift();
            if (!routed?.tool) {
              return { routed: null, outcome: session.note({ text, via: 'mic', status: 'held', message: 'Heard. No change.' }) };
            }
            // Two halves of one spoken thought should not flip the screen twice.
            // (Not for hold-to-talk: each press of the key is a deliberate cue.)
            if (routed.tool === 'show_slide' && (studioSpeech || body.deliberate !== true) && Date.now() - lastMicSlideAt < SLIDE_COOLDOWN_MS) {
              return { routed: null, outcome: session.note({ text, via: 'mic', status: 'held', message: 'Heard. Kept the slide that just appeared.' }) };
            }
            const outcome = await dispatch({ actionId: randomUUID(), tool: routed.tool, args: routed.args, via: 'mic', text }, target);
            if (routed.tool === 'show_slide' && outcome.status === 'applied') lastMicSlideAt = Date.now();
            return { routed: { tool: routed.tool, args: routed.args, router: routed.router ?? null }, outcome };
          });
          hearQueue = work.catch(() => {}).finally(() => {
            hearWaiting -= 1;
          });
          return work;
        };
        return sendJson(res, 200, studioSpeech ? await studio.hear(body, enqueue) : await enqueue());
      }
      if (voiceRoute || route_ === 'POST /api/action' || route_ === 'POST /api/cue') {
        if (!originAllowed(req) || (voiceRoute && req.headers.origin)) {
          return sendJson(res, 403, { ok: false, error: 'Cross-site requests are not allowed.' });
        }
        const body = await readJson(req);
        if (route_ !== 'POST /api/cue') {
          // accept both envelopes: {args, via} (this app) and {arguments} (mvp/)
          const legacy = body.args === undefined && body.arguments !== undefined;
          const action = {
            ...body,
            args: legacy ? body.arguments : body.args,
            via: voiceRoute ? 'voice' : body.via ?? (legacy ? 'typed' : undefined),
          };
          const outcome = await dispatch(action);
          return sendJson(res, 200, {
            ok: outcome.status === 'applied',
            ...outcome,
            ...(legacy || voiceRoute ? { snapshot: legacySnapshot(session.snapshot()) } : {}),
          });
        }
        const text = typeof body.text === 'string' ? body.text.replace(/\s+/g, ' ').trim().slice(0, 600) : '';
        const via = body.via === 'voice' ? 'voice' : 'typed';
        if (!text) return sendJson(res, 400, { error: 'Send {"text": "..."}.' });
        const snap = session.snapshot();
        const target = studio.generation;
        const routed = await route(text, snap);
        if (!routed?.tool) {
          const outcome = session.note({
            text,
            via,
            message: routed?.message ?? 'I could not tell what to do with that.',
          });
          return sendJson(res, 200, { routed: null, outcome });
        }
        const outcome = await dispatch({
          actionId: typeof body.actionId === 'string' ? body.actionId : undefined,
          tool: routed.tool,
          args: routed.args,
          via,
          text,
          // routing took time; do not apply to a slide that changed meanwhile
          expectedRevision: snap.revision,
        }, target);
        return sendJson(res, 200, {
          routed: { tool: routed.tool, args: routed.args, router: routed.router ?? null },
          outcome,
        });
      }
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('Not found');
    } catch (error) {
      if (!res.headersSent) sendJson(res, error.status ?? 500, { ok: false, error: error.message });
      else res.end();
    }
  };

  const server = http.createServer(handler);
  const port = options.port ?? PORT_DEFAULT;
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', resolve);
  });

  // Also answer on the mvp/ port so the adapter in mvp/voiceos (which is
  // hard-wired to it) drives this server unchanged. Skipped if that port is
  // taken, for example because mvp/server.mjs itself is running.
  let compat = null;
  let compatPort = null;
  const wantCompat = options.compatPort ?? null;
  if (wantCompat !== null && wantCompat !== server.address().port) {
    compat = http.createServer(handler);
    try {
      await new Promise((resolve, reject) => {
        compat.once('error', reject);
        compat.listen(wantCompat, '127.0.0.1', resolve);
      });
      compatPort = compat.address().port;
    } catch {
      compat = null;
    }
  }

  return {
    port: server.address().port,
    compatPort,
    session,
    close: () =>
      new Promise((resolve) => {
        clearInterval(heartbeat);
        studio.close();
        unsubscribe();
        for (const res of [...clients, ...legacyClients]) res.end();
        clients.clear();
        legacyClients.clear();
        compat?.close();
        compat?.closeAllConnections?.();
        server.close(() => resolve());
        server.closeAllConnections?.();
      }),
  };
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (isMain) {
  // A live talk must survive a stray error: log it and keep serving.
  process.on('unhandledRejection', (reason) => console.error('Unhandled rejection:', reason));
  process.on('uncaughtException', (error) => console.error('Uncaught exception:', error));
  loadEnv();
  const port = Number(process.env.PORT) || PORT_DEFAULT;
  const compatPort = process.env.ONCUE_COMPAT === 'off' ? null : MVP_PORT;
  startServer({ port, compatPort })
    .then((running) => {
      const base = `http://127.0.0.1:${running.port}`;
      console.log(`OnCue is running.`);
      console.log(`  Presentation:     ${base}/   (open in Chrome, press Start, then just talk)`);
      console.log(`  Log of what was heard (private, for troubleshooting): ${base}/log`);
      console.log(
        running.compatPort
          ? `  mvp/ adapter:     also answering on port ${running.compatPort}`
          : `  mvp/ adapter:     port ${MVP_PORT} is in use, so the mvp/ adapter will not reach this server`,
      );
      console.log(`  MCP by URL:       ${base}/mcp`);
      console.log(`  Voice:            through VoiceOS. Hold Control + Option, speak, let go.`);
      console.log(
        hasKey()
          ? `  Diagrams:         redrawn by ${diagramModel()} on the ultrafast tier`
          : `  Diagrams:         drawn as VoiceOS supplies them (no API key)`,
      );
      console.log(`  Slide wording:    written by VoiceOS and passed in with each cue`);
      console.log(
        textAiEnabled()
          ? `  Typed cues:       OpenAI writes and routes them (${modelName()})`
          : `  Typed cues:       offline template and pattern routing (no API usage; ONCUE_AI_TEXT=on to change)`,
      );
      console.log(
        hasKey()
          ? `  Photos and stats: ${MEDIA_MODEL} web search, service tier ${MEDIA_TIER} (key loaded)`
          : `  Photos and stats: no API key, so photos come from Wikipedia and statistics are off`,
      );
    })
    .catch((error) => {
      if (error.code === 'EADDRINUSE') {
        console.error(`Port ${port} is already in use. Is OnCue already running? Set PORT in .env to use another.`);
      } else {
        console.error(error);
      }
      process.exit(1);
    });
}
