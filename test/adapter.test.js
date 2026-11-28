import { test, describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { TOOLS } from '../shared/contract.js';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const ADAPTER_DIR = join(ROOT, 'integrations', 'voiceos');
const SERVER_JS = join(ADAPTER_DIR, 'server.js');
const MANIFEST_PATH = join(ADAPTER_DIR, 'voiceos.integration.json');
const TOOL_NAMES = ['show_slide', 'edit_current_slide', 'format_text', 'spotlight', 'query_data', 'show_chart', 'show_diagram', 'set_style', 'adjust_slide', 'add_point', 'add_image', 'quick_stat', 'undo', 'resume', 'control_deck'];

/** Spawn the adapter and talk newline-delimited JSON-RPC to it. */
function startAdapter(port) {
  const child = spawn(process.execPath, [SERVER_JS], {
    env: { ...process.env, ONCUE_PORT: String(port) },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const stdoutLines = [];
  const messages = [];
  const waiters = [];
  let buffer = '';
  let stderr = '';
  let nextId = 1;

  child.stderr.setEncoding('utf8');
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (chunk) => {
    buffer += chunk;
    let nl;
    while ((nl = buffer.indexOf('\n')) !== -1) {
      const line = buffer.slice(0, nl);
      buffer = buffer.slice(nl + 1);
      stdoutLines.push(line);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch {
        continue; // caught by the stdout hygiene test
      }
      messages.push(msg);
      for (let i = waiters.length - 1; i >= 0; i--) {
        if (waiters[i].match(msg)) {
          clearTimeout(waiters[i].timer);
          waiters[i].resolve(msg);
          waiters.splice(i, 1);
        }
      }
    }
  });

  function waitFor(match, ms = 5000) {
    const existing = messages.find(match);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve };
      waiter.timer = setTimeout(() => {
        waiters.splice(waiters.indexOf(waiter), 1);
        reject(new Error(`no matching response within ${ms} ms; stderr: ${stderr}`));
      }, ms);
      waiters.push(waiter);
    });
  }

  return {
    child,
    stdoutLines,
    messages,
    get stderr() {
      return stderr;
    },
    sendRaw(line) {
      child.stdin.write(line + '\n');
    },
    notify(method, params) {
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method, params }) + '\n');
    },
    request(method, params, ms) {
      const id = nextId++;
      child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n');
      return waitFor((m) => m.id === id, ms);
    },
    waitFor,
    async stop() {
      for (const w of waiters) clearTimeout(w.timer);
      if (child.exitCode !== null || child.signalCode !== null) return;
      const exited = new Promise((resolve) => child.once('exit', resolve));
      child.kill('SIGKILL');
      await exited;
    },
  };
}

/** A stand-in for the OnCue server: records POST /api/action bodies. */
async function startStub() {
  const stub = {
    requests: [],
    nextReply: { status: 'applied', revision: 1, message: 'Slide 1 is live.', slideId: 's-1' },
  };
  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      body += chunk;
    });
    req.on('end', () => {
      if (req.method !== 'POST' || req.url !== '/api/action') {
        res.writeHead(404, { 'content-type': 'application/json' });
        res.end('{"error":"not found"}');
        return;
      }
      stub.requests.push({ headers: req.headers, body: JSON.parse(body) });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(stub.nextReply));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  stub.port = server.address().port;
  stub.close = () =>
    new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve());
    });
  return stub;
}

/** A port that nothing is listening on. */
async function closedPort() {
  const srv = createNetServer();
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const { port } = srv.address();
  await new Promise((resolve) => srv.close(resolve));
  return port;
}

const INIT_PARAMS = {
  protocolVersion: '2025-06-18',
  capabilities: {},
  clientInfo: { name: 'adapter-test', version: '0' },
};

describe('VoiceOS manifest', () => {
  const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf8'));

  test('has the required identity and runtime fields', () => {
    assert.equal(manifest.schemaVersion, 1);
    assert.match(manifest.id, /^[a-z0-9]+(\.[a-z0-9-]+)+$/);
    assert.equal(manifest.id, 'dev.terminalx26.oncue');
    assert.equal(manifest.name, 'OnCue');
    assert.equal(typeof manifest.summary, 'string');
    assert.ok(manifest.summary.length >= 1 && manifest.summary.length <= 140);
    assert.ok(!manifest.summary.includes('\n'));
    assert.deepEqual(manifest.runtime, { kind: 'local-mcp', command: 'bun', args: ['server.js'] });
    assert.deepEqual(manifest.permissions, [
      { kind: 'network', domains: ['127.0.0.1', 'localhost'] },
    ]);
    if (manifest.asr) assert.ok(manifest.asr.vocabulary.length <= 50);
  });

  test('declares exactly the contract tools, in order, with no confirmation', () => {
    assert.equal(manifest.tools.length, TOOLS.length);
    assert.deepEqual(
      manifest.tools.map(({ name, title, description, inputSchema }) => ({
        name,
        title,
        description,
        inputSchema,
      })),
      TOOLS.map(({ name, title, description, inputSchema }) => ({
        name,
        title,
        description,
        inputSchema,
      })),
    );
    for (const tool of manifest.tools) {
      assert.ok(!('confirmation' in tool), `${tool.name} must not declare confirmation`);
    }
  });
});

describe('adapter with OnCue running', () => {
  let stub;
  let adapter;

  before(async () => {
    stub = await startStub();
    adapter = startAdapter(stub.port);
  });

  after(async () => {
    await adapter?.stop();
    await stub?.close();
  });

  test('handshake: initialize, initialized, tools/list', async () => {
    const init = await adapter.request('initialize', INIT_PARAMS);
    assert.equal(init.jsonrpc, '2.0');
    assert.equal(init.result.protocolVersion, '2025-06-18');
    assert.ok(init.result.capabilities.tools);
    assert.equal(init.result.serverInfo.name, 'oncue');
    assert.equal(typeof init.result.instructions, 'string');

    const countBefore = adapter.messages.length;
    adapter.notify('notifications/initialized');
    // The ping is sent after the notification, so once it is answered any
    // (wrong) reply to the notification would already have arrived.
    const pong = await adapter.request('ping');
    assert.deepEqual(pong.result, {});
    assert.equal(adapter.messages.length, countBefore + 1, 'notification must get no response');

    const list = await adapter.request('tools/list');
    assert.deepEqual(
      list.result.tools.map((t) => t.name),
      TOOL_NAMES,
    );
    for (const tool of list.result.tools) {
      assert.equal(tool.inputSchema.type, 'object');
      assert.ok(tool.description.length > 0);
    }
    assert.deepEqual(list.result.tools, TOOLS.map(({ name, title, description, inputSchema }) => ({
      name,
      title,
      description,
      inputSchema,
    })));

    assert.deepEqual((await adapter.request('resources/list')).result, { resources: [] });
    assert.deepEqual((await adapter.request('prompts/list')).result, { prompts: [] });
  });

  test('initialize without a protocolVersion falls back to 2025-03-26', async () => {
    const init = await adapter.request('initialize', {});
    assert.equal(init.result.protocolVersion, '2025-03-26');
  });

  test('tools/call posts the action and returns the outcome text', async () => {
    stub.requests.length = 0;
    stub.nextReply = { status: 'applied', revision: 1, message: 'Slide 1 is live.', slideId: 's-1' };
    const args = { topic: 'What is marketing?', audience: 'fourth graders' };
    const res = await adapter.request('tools/call', { name: 'show_slide', arguments: args });

    assert.equal(stub.requests.length, 1);
    const { body, headers } = stub.requests[0];
    assert.match(headers['content-type'], /application\/json/);
    assert.equal(body.tool, 'show_slide');
    assert.deepEqual(body.args, args);
    assert.equal(body.via, 'voice');
    assert.equal(typeof body.actionId, 'string');
    assert.ok(body.actionId.length > 0);

    assert.deepEqual(res.result.content, [{ type: 'text', text: 'Slide 1 is live.' }]);
    assert.equal(res.result.isError, false);
    assert.match(adapter.stderr, /show_slide.*applied/);
  });

  test('tools/call without arguments sends empty args and a fresh actionId', async () => {
    stub.requests.length = 0;
    stub.nextReply = { status: 'applied', revision: 2, message: 'Undone.', slideId: 's-1' };
    await adapter.request('tools/call', { name: 'undo' });
    await adapter.request('tools/call', { name: 'undo' });
    assert.equal(stub.requests.length, 2);
    assert.deepEqual(stub.requests[0].body.args, {});
    assert.notEqual(stub.requests[0].body.actionId, stub.requests[1].body.actionId);
  });

  test('status failed is an error result', async () => {
    stub.nextReply = { status: 'failed', revision: 1, message: 'The writer broke.', slideId: 's-1' };
    const res = await adapter.request('tools/call', {
      name: 'show_slide',
      arguments: { topic: 'x' },
    });
    assert.equal(res.result.isError, true);
    assert.equal(res.result.content[0].text, 'The writer broke.');
  });

  test('status needs_clarification returns the question, not an error', async () => {
    const message = "'the' appears twice. Say more of the phrase.";
    stub.nextReply = { status: 'needs_clarification', revision: 1, message, slideId: 's-1' };
    const res = await adapter.request('tools/call', {
      name: 'format_text',
      arguments: { phrase: 'the' },
    });
    assert.equal(res.result.isError, false);
    assert.deepEqual(res.result.content, [{ type: 'text', text: message }]);
  });

  test('a missing message gets a default text', async () => {
    stub.nextReply = { status: 'stale', revision: 3, slideId: 's-1' };
    const res = await adapter.request('tools/call', { name: 'resume', arguments: {} });
    assert.equal(res.result.isError, false);
    assert.ok(res.result.content[0].text.length > 0);
  });

  test('bad input: parse error, unknown method, unknown tool; process keeps answering', async () => {
    const before = adapter.messages.length;
    adapter.sendRaw('this is not json');
    const parseError = await adapter.waitFor(
      (m) => adapter.messages.indexOf(m) >= before && m.error && m.error.code === -32700,
    );
    assert.equal(parseError.id, null);

    adapter.sendRaw(''); // blank lines are ignored

    const unknownMethod = await adapter.request('no/such/method');
    assert.equal(unknownMethod.error.code, -32601);

    const requestsBefore = stub.requests.length;
    const unknownTool = await adapter.request('tools/call', { name: 'delete_everything', arguments: {} });
    assert.equal(unknownTool.error.code, -32602);
    assert.equal(stub.requests.length, requestsBefore, 'unknown tools are not forwarded');

    const pong = await adapter.request('ping');
    assert.deepEqual(pong.result, {});
    assert.equal(adapter.child.exitCode, null);
  });

  test('stdout hygiene: every stdout line is one JSON-RPC object', () => {
    assert.ok(adapter.stdoutLines.length > 0);
    for (const line of adapter.stdoutLines) {
      let parsed;
      assert.doesNotThrow(() => {
        parsed = JSON.parse(line);
      }, `stdout line is not JSON: ${line}`);
      assert.equal(parsed.jsonrpc, '2.0');
    }
  });
});

describe('adapter with OnCue not running', () => {
  let adapter;

  before(async () => {
    adapter = startAdapter(await closedPort());
  });

  after(async () => {
    await adapter?.stop();
  });

  test('tools/call returns a "not running" error within 3 seconds', async () => {
    const started = Date.now();
    const res = await adapter.request(
      'tools/call',
      { name: 'show_slide', arguments: { topic: 'What is marketing?' } },
      3000,
    );
    assert.ok(Date.now() - started < 3000);
    assert.equal(res.result.isError, true);
    assert.match(res.result.content[0].text, /not running/);
    assert.match(res.result.content[0].text, /npm start/);

    // Still alive and answering afterwards.
    const pong = await adapter.request('ping');
    assert.deepEqual(pong.result, {});
    for (const line of adapter.stdoutLines) JSON.parse(line);
  });
});

describe('adapter shutdown', () => {
  test('exits 0 when stdin closes', async () => {
    const adapter = startAdapter(await closedPort());
    try {
      await adapter.request('ping');
      const exited = new Promise((resolve) => adapter.child.once('exit', (code) => resolve(code)));
      adapter.child.stdin.end();
      assert.equal(await exited, 0);
    } finally {
      await adapter.stop();
    }
  });
});
