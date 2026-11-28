// OnCue adapter for VoiceOS: a dependency-free MCP server over stdio.
// Newline-delimited JSON-RPC 2.0 on stdin/stdout; all logging goes to stderr.
// Each tool call is forwarded to the OnCue server at 127.0.0.1 (POST /api/action).
// Runs under both node (>= 20) and bun. Imports nothing outside this folder.

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { createInterface } from 'node:readline';

const HERE = dirname(fileURLToPath(import.meta.url));
const SERVER_INFO = { name: 'oncue', version: '0.1.0' };
const DEFAULT_PROTOCOL = '2025-03-26';
const TIMEOUT_MS = 20_000;
const NOT_RUNNING =
  'OnCue is not running. Start it with npm start in the terminal-x26 folder, then try again.';
const INSTRUCTIONS =
  "STAGE RULE. The user is presenting live to an audience and can only see the slide; they cannot see or hear your replies. Never answer in speech or text. Everything the user says is an instruction to change the slide that is showing or to make another slide, so every turn must end with exactly one of these tool calls. A question ('what happened with X?', 'how does Y work?') is a request for a slide that answers it: use show_slide, and YOU write its headline, body and example. When they say 'put that on the slide', 'add that', 'change it to ...', change the slide that is showing with edit_current_slide or add_point. If you need current facts you may look them up first, but the result goes on the slide, never into a reply. If you are unsure which tool fits, use show_slide (except for a request to change how the slide looks: see EDIT RULE). Do not ask the user anything; make your best choice. Do not use any other app or integration (email, reminders, music, opening apps, notes) for a turn that these tools can handle. After the tool call, say nothing and write nothing. Which tool: a new subject or question -> show_slide. A further point about the subject on screen (a reason, fact, step, takeaway) -> add_point with 3 to 10 of their words. An idea with a shape (steps in order, a loop, parts of a whole, two things compared, events in time, levels) -> show_diagram. 'Picture a ...', 'add a photo of ...' -> add_image. A real-world number -> quick_stat; never state a number you have not looked up. A graph of numbers -> show_chart. Words singled out on the slide -> format_text. The event attendance data -> query_data. A named overall look ('make it darker', 'more elegant', 'the bold style') -> set_style. A request to CHANGE how the slide on screen looks or is laid out -> adjust_slide: its background colour or a picture behind it ('change the background to white', 'make the background a picture of mountains'), where the text or a picture sits ('move the text to the center', 'put the image on the left'), a picture's size ('make it bigger'), blurring everything except some words ('blur everything except ...', 'unblur it'). EDIT RULE: when the user asks to change something about what is on screen (its background, where text or a picture sits, its size, an arrow, a blur), that is an edit of the current slide, not a topic: call adjust_slide (or format_text, edit_current_slide, add_image). Never call show_slide for it, never make a slide whose title is the request, and never write a slide about how to do it. If no tool can do it, do nothing. 'Scratch that', 'no, not that' -> undo. 'Back to what we were saying' -> resume.";
const DEFAULT_MESSAGES = {
  applied: 'Done.',
  needs_clarification: 'OnCue needs more detail. Please say that again more specifically.',
  stale: 'The slide changed before that could be applied. Please try again.',
  failed: 'OnCue could not do that.',
};

function log(...parts) {
  console.error('[oncue]', ...parts);
}

function loadTools() {
  try {
    const manifest = JSON.parse(readFileSync(join(HERE, 'voiceos.integration.json'), 'utf8'));
    return (manifest.tools || []).map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema,
    }));
  } catch (err) {
    log('could not read voiceos.integration.json:', err.message);
    return [];
  }
}

const TOOLS = loadTools();
const TOOL_NAMES = new Set(TOOLS.map((t) => t.name));

function actionUrl() {
  return `http://127.0.0.1:${process.env.ONCUE_PORT || 4717}/api/action`;
}

function send(message) {
  process.stdout.write(JSON.stringify(message) + '\n');
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function textResult(text, isError) {
  return { content: [{ type: 'text', text }], isError };
}

async function callTool(name, args) {
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  let status = 'unreachable';
  try {
    const res = await fetch(actionUrl(), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ actionId: randomUUID(), tool: name, args, via: 'voice' }),
      signal: controller.signal,
    });
    if (!res.ok) {
      status = `http_${res.status}`;
      return textResult(`OnCue had a problem (HTTP ${res.status}). The slide was not changed.`, true);
    }
    const outcome = await res.json().catch(() => null);
    if (!outcome || typeof outcome !== 'object' || typeof outcome.status !== 'string') {
      status = 'bad_response';
      return textResult(
        'Something other than OnCue answered on its port. Check that OnCue is the app running there.',
        true,
      );
    }
    status = outcome.status;
    const message =
      typeof outcome.message === 'string' && outcome.message.trim()
        ? outcome.message
        : DEFAULT_MESSAGES[status] || 'Done.';
    return textResult(message, status === 'failed');
  } catch (err) {
    if (status === 'unreachable' && err && err.name === 'AbortError') {
      status = 'timeout';
      return textResult('OnCue did not answer in time. Check the audience screen before trying again.', true);
    }
    return textResult(NOT_RUNNING, true);
  } finally {
    clearTimeout(timer);
    log(`tool=${name} status=${status} ms=${Date.now() - started}`);
  }
}

async function handle(msg) {
  if (!msg || typeof msg !== 'object' || Array.isArray(msg) || typeof msg.method !== 'string') {
    // Not a request. Responses from the client (it has no method) are ignored.
    if (msg && typeof msg === 'object' && !Array.isArray(msg) && ('result' in msg || 'error' in msg)) return;
    replyError(msg && msg.id !== undefined ? msg.id : null, -32600, 'Invalid request');
    return;
  }
  const { id, method } = msg;
  const params = msg.params && typeof msg.params === 'object' ? msg.params : {};
  const isNotification = id === undefined || id === null;
  if (isNotification) return; // notifications/initialized, cancelled, etc.

  switch (method) {
    case 'initialize':
      reply(id, {
        protocolVersion:
          typeof params.protocolVersion === 'string' ? params.protocolVersion : DEFAULT_PROTOCOL,
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER_INFO,
        instructions: INSTRUCTIONS,
      });
      return;
    case 'ping':
      reply(id, {});
      return;
    case 'tools/list':
      reply(id, { tools: TOOLS });
      return;
    case 'resources/list':
      reply(id, { resources: [] });
      return;
    case 'prompts/list':
      reply(id, { prompts: [] });
      return;
    case 'tools/call': {
      const name = params.name;
      if (typeof name !== 'string' || !TOOL_NAMES.has(name)) {
        replyError(id, -32602, `Unknown tool: ${String(name)}`);
        return;
      }
      const args =
        params.arguments && typeof params.arguments === 'object' && !Array.isArray(params.arguments)
          ? params.arguments
          : {};
      reply(id, await callTool(name, args));
      return;
    }
    default:
      replyError(id, -32601, `Method not found: ${method}`);
  }
}

const pending = new Set();

function onLine(line) {
  const text = line.trim();
  if (!text) return;
  let msg;
  try {
    msg = JSON.parse(text);
  } catch {
    replyError(null, -32700, 'Parse error');
    return;
  }
  const task = handle(msg)
    .catch((err) => {
      log('internal error:', err && err.message);
      if (msg && typeof msg === 'object' && msg.id !== undefined && msg.id !== null) {
        replyError(msg.id, -32603, 'Internal error');
      }
    })
    .finally(() => pending.delete(task));
  pending.add(task);
}

process.on('uncaughtException', (err) => log('uncaught exception:', err && err.message));
process.on('unhandledRejection', (err) => log('unhandled rejection:', err && err.message));
// The client going away mid-write must not crash us with EPIPE.
process.stdout.on('error', () => process.exit(0));

const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on('line', onLine);
rl.on('close', async () => {
  // Let in-flight calls finish (each is bounded by the fetch timeout), then exit.
  await Promise.allSettled([...pending]);
  process.exit(0);
});

log(`ready: ${TOOLS.length} tools, forwarding to ${actionUrl()}`);
