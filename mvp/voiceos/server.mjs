import { createHash, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';

const manifest = JSON.parse(readFileSync(new URL('./voiceos.integration.json', import.meta.url), 'utf8'));
const tools = manifest.tools.map(({ name, description, inputSchema }) => ({ name, description, inputSchema }));
const session = randomUUID();
const endpoint = 'http://127.0.0.1:43126/api/voiceos/action';
const protocols = ['2025-11-25', '2025-06-18', '2025-03-26', '2024-11-05'];
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function rpcError(code, message) {
  return { error: { code, message } };
}

function toolResult(text, isError = false) {
  return { result: { content: [{ type: 'text', text }], isError } };
}

function checkedArguments(schema, supplied) {
  if (!isObject(supplied)) throw new Error('Tool arguments must be an object.');
  const args = { ...supplied };
  for (const [key, value] of Object.entries(args)) {
    if (!Object.hasOwn(schema.properties, key)) throw new Error('Unexpected tool argument.');
    if (!schema.required.includes(key) && value === '') {
      delete args[key];
      continue;
    }
    const field = schema.properties[key];
    if (field.type === 'string' && (typeof value !== 'string' || !value.trim())) {
      throw new Error(key + ' must contain text.');
    }
    if (field.maxLength && Array.from(value).length > field.maxLength) {
      throw new Error(key + ' exceeds ' + field.maxLength + ' characters.');
    }
    if (field.enum && !field.enum.includes(value)) throw new Error('Unsupported ' + key + '.');
    if (field.type === 'integer') {
      // The optional occurrence can arrive as edited text from the confirmation card.
      const number = typeof value === 'string' && /^[0-9]+$/.test(value) ? Number(value) : value;
      if (!Number.isSafeInteger(number) || number < field.minimum) throw new Error(key + ' must be a positive whole number.');
      args[key] = number;
    }
  }
  for (const required of schema.required) {
    if (!Object.hasOwn(args, required)) throw new Error('Missing required argument: ' + required + '.');
  }
  return args;
}

async function callTool(id, params) {
  const tool = tools.find(item => item.name === params?.name);
  if (!tool) return rpcError(-32602, 'Unknown OnCue tool.');
  try {
    const args = checkedArguments(tool.inputSchema, params.arguments === undefined ? {} : params.arguments);
    const digest = createHash('sha256').update(JSON.stringify(id)).digest('hex').slice(0, 32);
    const payload = { tool: tool.name, arguments: args, actionId: session + '-' + digest };
    const expectedRevision = params._meta?.expectedRevision;
    if (expectedRevision !== undefined) {
      if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 0) throw new Error('Invalid expected revision.');
      payload.expectedRevision = expectedRevision;
    }
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(6000)
    });
    const receipt = await response.json().catch(() => null);
    if (!response.ok || !isObject(receipt) || receipt.ok !== true || receipt.error) {
      const reason = typeof receipt?.error === 'string' ? receipt.error : receipt?.message ?? receipt?.error?.message;
      return toolResult(typeof reason === 'string' ? reason : 'OnCue did not confirm the action (HTTP ' + response.status + ').', true);
    }
    return toolResult(typeof receipt.message === 'string' ? receipt.message : 'OnCue accepted the ' + tool.name + ' action.');
  } catch (error) {
    if (error instanceof TypeError || error.name === 'TimeoutError' || error.name === 'AbortError') {
      return toolResult('Could not confirm the change with OnCue. Check the local server at 127.0.0.1:43126 and the current slide.', true);
    }
    return toolResult(error.message, true);
  }
}

async function handle(request) {
  const validId = typeof request?.id === 'string' || Number.isSafeInteger(request?.id);
  if (!isObject(request) || request.jsonrpc !== '2.0' || typeof request.method !== 'string' ||
      (Object.hasOwn(request, 'id') && !validId)) {
    return { id: validId ? request.id : null, ...rpcError(-32600, 'Invalid Request') };
  }
  if (!validId) return;
  let reply;
  switch (request.method) {
    case 'initialize': {
      const version = request.params?.protocolVersion;
      reply = { result: {
        protocolVersion: protocols.includes(version) ? version : protocols[0],
        capabilities: { tools: {} },
        serverInfo: { name: manifest.name, version: manifest.version }
      } };
      break;
    }
    case 'ping':
      reply = { result: {} };
      break;
    case 'tools/list':
      reply = { result: { tools } };
      break;
    case 'tools/call':
      reply = await callTool(request.id, request.params);
      break;
    default:
      reply = rpcError(-32601, 'Method not found');
  }
  return { id: request.id, ...reply };
}

const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
for await (const line of input) {
  if (!line.trim()) continue;
  let request;
  try {
    request = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: null, ...rpcError(-32700, 'Parse error') }) + '\n');
    continue;
  }
  const reply = await handle(request);
  if (reply) process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...reply }) + '\n');
}
