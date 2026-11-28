// Photos and quick statistics from the web. This is the only place the API key
// is spent by default: OpenAI's web search tool on a fast service tier.
// Photos are downloaded by this server and served locally, so the audience
// window never depends on a third-party site while the slide is showing.

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { hasKey } from './openai.js';
import { createLookupCache, normalizeLookupQuery } from './lookup-cache.js';

const RESPONSES = 'https://api.openai.com/v1/responses';
const USER_AGENT = 'oncue-hackathon-demo/0.1 (local presentation tool)';
const IMAGE_TYPES = new Map([
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp'],
  ['image/gif', 'gif'],
]);
const MAX_IMAGE_BYTES = 6 * 1024 * 1024;
const CACHE_LIMIT = 40;

// Media research always uses the requested model and latency tier. The
// independent hands-free text router supplies its own explicit model/tier.
export const MEDIA_MODEL = 'gpt-6.2-sol';
export const MEDIA_TIER = 'ultrafast';

async function post(body, { fetchImpl = globalThis.fetch, env = process.env, timeoutMs = 12000,
  model = MEDIA_MODEL, tiers = [MEDIA_TIER] } = {}) {
  if (!hasKey(env)) throw new Error('no API key configured');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const done = () => clearTimeout(timer);
  const started = Date.now();
  const tier = tiers[0];
  try {
    const payload = { ...body, model };
    if (tier !== 'default') payload.service_tier = tier;
    const response = await fetchImpl(RESPONSES, {
      method: 'POST', headers: {'content-type':'application/json',authorization:`Bearer ${env.OPENAI_API_KEY.trim()}`},
      body: JSON.stringify(payload), signal: controller.signal
    });
    if (!response.ok) {
      const code = (await response.json().catch(() => null))?.error?.code;
      const detail = code === 'credit_balance_exhausted' || code === 'insufficient_quota' ? ' (API project credits exhausted)' : '';
      throw new Error(`OpenAI returned ${response.status}${detail}`);
    }
    return {response,tier,started,controller,done};
  } catch (error) {
    done();
    if (error?.name === 'AbortError') throw new Error(`OpenAI timed out after ${timeoutMs} ms`);
    throw error;
  }
}

function checkMediaResponse(data, requestedTier) {
  if (requestedTier !== MEDIA_TIER || !data) return;
  if (data.status === 'failed') {
    const code = data.error?.code;
    throw new Error(code === 'credit_balance_exhausted' || code === 'insufficient_quota'
      ? 'OpenAI returned 429 (API project credits exhausted)' : 'OpenAI media research failed');
  }
  if (data.service_tier && data.service_tier !== requestedTier) throw new Error('OpenAI did not serve the requested ultrafast tier');
  if (data.model && data.model !== MEDIA_MODEL && !data.model.startsWith(MEDIA_MODEL + '-')) {
    throw new Error('OpenAI did not serve the requested Sol model');
  }
}

/**
 * One complete call to the Responses API.
 * @returns {Promise<{data: object, tier: string, ms: number}>}
 */
export async function respond(body, options = {}) {
  const call = await post(body, options);
  try {
    const data = await call.response.json();
    checkMediaResponse(data, call.tier);
    return { data, tier: call.tier, ms: Date.now() - call.started };
  } catch (error) {
    if (error?.name === 'AbortError') throw new Error('OpenAI timed out while answering');
    throw error;
  } finally {
    call.done();
  }
}

/**
 * A streamed call. onEvent(name, data) is called for each server-sent event;
 * returning true from it stops reading and closes the connection early.
 */
export async function respondStream(body, onEvent, options = {}) {
  const call = await post({ ...body, stream: true }, options);
  const decoder = new TextDecoder();
  let buffer = '';
  let stopped = false;
  try {
    for await (const chunk of call.response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      let end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        const name = /^event: (.*)$/m.exec(frame)?.[1];
        const raw = /^data: (.*)$/m.exec(frame)?.[1];
        if (!name || !raw) continue;
        let data;
        try {
          data = JSON.parse(raw);
        } catch {
          continue;
        }
        checkMediaResponse(data.response, call.tier);
        if (onEvent(name, data) === true) {
          stopped = true;
          break;
        }
      }
      if (stopped) break;
    }
    return { tier: call.tier, ms: Date.now() - call.started };
  } catch (error) {
    if (stopped) return { tier: call.tier, ms: Date.now() - call.started };
    if (error?.name === 'AbortError') throw new Error('OpenAI timed out while searching');
    throw error;
  } finally {
    call.done();
    // We have what we need (or failed): close the connection so the rest is not generated.
    if (stopped) call.controller.abort();
  }
}

// ---------- photos ----------

const cache = new Map(); // id -> {bytes, type}

export function getMedia(id) {
  return cache.get(id) ?? null;
}

function remember(bytes, type) {
  const id = `${createHash('sha256').update(bytes).digest('hex').slice(0, 24)}.${IMAGE_TYPES.get(type)}`;
  cache.delete(id);
  cache.set(id, { bytes, type });
  while (cache.size > CACHE_LIMIT) cache.delete(cache.keys().next().value);
  return id;
}

export { remember as cacheMedia };

const comparisonPhotos = [
  {
    subject: /^(?:(?:a |the )?(?:plain |regular |classic |standard |ordinary |single )?)cheeseburger(?: with cheese)?$/i,
    file: 'cheeseburger.jpg', alt: 'Regular cheeseburger', credit: 'Renee Comet / National Cancer Institute',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:Cheeseburger.jpg'
  },
  {
    subject: /^(?:a |the )?(?:mcdonald[’']?s )?quarter[ -]pounder(?:®)?(?: with cheese)?$/i,
    file: 'quarter-pounder.jpg', alt: 'McDonald’s Quarter Pounder with Cheese', credit: 'Evan-Amos / Wikimedia Commons',
    sourceUrl: 'https://commons.wikimedia.org/wiki/File:McDonald%27s_Quarter_Pounder_with_Cheese,_United_States.jpg'
  }
];

// Only server-cached media can cross into the browser-local deck. Never pass
// arbitrary external, file or data URLs supplied as tool arguments.
export function studioPhoto(slot) {
  const {position, query} = slot;
  const projected = {position, query, status: slot.status || 'unavailable'};
  if (slot.status !== 'ready') return projected;
  const match = /^\/media\/([0-9a-f]{24}\.(?:jpg|png|webp))$/.exec(slot.url || '');
  const asset = match && getMedia(match[1]);
  if (!asset) return {...projected, status: 'unavailable'};
  return {
    ...projected, url: 'data:' + asset.type + ';base64,' + asset.bytes.toString('base64'),
    alt: slot.alt || query, credit: slot.credit || '', sourceUrl: slot.sourceUrl || ''
  };
}

/** Only fetch public web addresses: never this machine or a private network. */
export function isPublicHttpUrl(value) {
  let url;
  try {
    url = new URL(String(value));
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
    return false;
  }
  if (url.username || url.password) return false;
  // An address written as a literal is checked here; a name is checked again
  // after it is resolved, at connection time (see publicLookup).
  if (net.isIP(host)) return isPublicAddress(host);
  if (!host.includes('.') || /^[\d.]+$/.test(host)) return false; // bare names and odd numeric forms
  return true;
}

/** True only for an address on the public internet (IPv4 or IPv6). */
export function isPublicAddress(address) {
  const text = String(address ?? '').toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const family = net.isIP(text);
  if (family === 4) {
    const [a, b, c] = text.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false; // this host, private, loopback, multicast, reserved
    if (a === 169 && b === 254) return false; // link-local, cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && b === 168) return false;
    if (a === 100 && b >= 64 && b <= 127) return false; // carrier-grade NAT
    if (a === 192 && b === 0 && c === 0) return false;
    if (a === 198 && (b === 18 || b === 19)) return false; // benchmarking
    return true;
  }
  if (family === 6) {
    if (text === '::' || text === '::1') return false;
    // IPv4-mapped (::ffff:a.b.c.d or ::ffff:hhhh:hhhh) and NAT64 carry an IPv4 address inside
    const dotted = /^(?:::ffff:|64:ff9b::)(\d+\.\d+\.\d+\.\d+)$/.exec(text);
    if (dotted) return isPublicAddress(dotted[1]);
    const hex = /^(?:::ffff:|64:ff9b::)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(text);
    if (hex) {
      const hi = parseInt(hex[1], 16);
      const lo = parseInt(hex[2], 16);
      return isPublicAddress(`${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`);
    }
    const first = parseInt(text.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return false; // unique local fc00::/7
    if ((first & 0xffc0) === 0xfe80) return false; // link-local fe80::/10
    if ((first & 0xff00) === 0xff00) return false; // multicast
    if (text.startsWith('2001:db8:')) return false; // documentation
    return (first & 0xe000) === 0x2000; // only global unicast 2000::/3
  }
  return false;
}

/**
 * Resolve a hostname and return one address, but only if EVERY address it
 * resolves to is public. Used as the socket's lookup function, so the address
 * that was checked is the address that gets connected to (no second lookup).
 */
export function publicLookup(hostname, options, callback, resolver = dns.lookup) {
  const cb = typeof options === 'function' ? options : callback;
  resolver(hostname, { all: true }, (error, addresses) => {
    if (error) return cb(error);
    const list = Array.isArray(addresses) ? addresses : [];
    if (list.length === 0 || !list.every((entry) => isPublicAddress(entry.address))) {
      return cb(Object.assign(new Error(`refusing to connect to non-public address for ${hostname}`), { code: 'ENOTPUBLIC' }));
    }
    const wantAll = typeof options === 'object' && options?.all;
    if (wantAll) return cb(null, list);
    cb(null, list[0].address, list[0].family);
  });
}

/** One GET with the connection pinned to a checked public address. No redirects are followed. */
function pinnedGet(url, { headers, signal, maxBytes, lookup = publicLookup }) {
  return new Promise((resolve, reject) => {
    const target = new URL(url);
    const client = target.protocol === 'https:' ? https : http;
    const request = client.get(target, { headers, lookup, signal, agent: false }, (response) => {
      const status = response.statusCode ?? 0;
      const type = String(response.headers['content-type'] ?? '');
      const location = response.headers.location ? String(response.headers.location) : null;
      if (status < 200 || status >= 300) {
        response.resume();
        return resolve({ status, type, location, bytes: null });
      }
      const declared = Number(response.headers['content-length']);
      if (Number.isFinite(declared) && declared > maxBytes) {
        response.destroy();
        return resolve({ status: 413, type, location: null, bytes: null });
      }
      const chunks = [];
      let size = 0;
      response.on('data', (chunk) => {
        size += chunk.length;
        if (size > maxBytes) {
          response.destroy();
          return resolve({ status: 413, type, location: null, bytes: null });
        }
        chunks.push(chunk);
      });
      response.on('end', () => resolve({ status, type, location: null, bytes: Buffer.concat(chunks) }));
      response.on('error', reject);
    });
    request.on('error', reject);
  });
}

const MAX_REDIRECTS = 3;

/**
 * Download one image and keep it in memory. Returns a local URL or null.
 *
 * The URL comes from web search results, so it is treated as untrusted:
 * - only http(s) to a public address; the hostname is resolved and every
 *   address checked, and the socket connects to that checked address;
 * - redirects are not followed automatically: each hop is validated the same
 *   way, up to three hops;
 * - the response must be a raster image of a sensible size.
 */
export async function downloadImage(url, { get = pinnedGet, lookup, timeoutMs = 5000, signal: callerSignal } = {}) {
  const controller = new AbortController();
  const signal = callerSignal ? AbortSignal.any([controller.signal,callerSignal]) : controller.signal;
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let current = String(url ?? '');
    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      if (signal.aborted || !isPublicHttpUrl(current)) return null;
      const response = await get(current, {
        headers: { 'user-agent': USER_AGENT, accept: 'image/jpeg,image/png,image/webp,image/gif' },
        signal,
        maxBytes: MAX_IMAGE_BYTES,
        ...(lookup ? { lookup } : {}),
      });
      if (signal.aborted) return null;
      if ([301, 302, 303, 307, 308].includes(response.status) && response.location) {
        try {
          current = new URL(response.location, current).href; // validated at the top of the next hop
        } catch {
          return null;
        }
        continue;
      }
      if (response.status < 200 || response.status >= 300 || !response.bytes) return null;
      const type = response.type.split(';')[0].trim().toLowerCase();
      if (!IMAGE_TYPES.has(type)) return null;
      // too small is an icon or a tracking pixel
      if (response.bytes.length < 2000 || response.bytes.length > MAX_IMAGE_BYTES) return null;
      return `/media/${remember(response.bytes, type)}`;
    }
    return null; // too many redirects
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/**
 * Image results from OpenAI web search. The request is streamed and closed as
 * soon as the search step returns pictures: the model's written reply is not
 * needed, and waiting for it roughly doubles the time.
 */
export async function searchPhotosOpenAI(query, options = {}) {
  const candidates = [];
  let providerFailure = null;
  const { tier, ms } = await respondStream(
    {
      reasoning: { effort: 'low' },
      tools: [
        {
          type: 'web_search',
          search_content_types: ['image'],
          image_settings: { max_results: 4, caption: true },
        },
      ],
      tool_choice: 'required',
      include: ['web_search_call.results'],
      input: `Find photographs of: ${query}. Prefer a clear, real photograph with no text overlay or watermark. Reply with one word.`,
    },
    (name, data) => {
      if (name === 'response.failed' || name === 'error') {
        const code = data.response?.error?.code ?? data.error?.code ?? data.code;
        // Never forward arbitrary text from a provider event to the console.
        providerFailure = code === 'credit_balance_exhausted' ? code : providerFailure || 'search_failed';
        return name === 'response.failed';
      }
      if (name !== 'response.output_item.done' || data?.item?.type !== 'web_search_call') return false;
      for (const result of data.item.results ?? []) {
        const imageUrl = result?.image_url ?? result?.thumbnail_url;
        if (!imageUrl) continue;
        candidates.push({
          url: imageUrl,
          thumbnail: result.thumbnail_url ?? null,
          sourceUrl: result.source_website_url ?? '',
          caption: String(result.caption ?? '').trim(),
        });
      }
      return candidates.length > 0;
    },
    { timeoutMs: 9000, ...options },
  );
  if (providerFailure) throw Object.assign(new Error('OpenAI photo search failed'), {code:providerFailure});
  return { candidates, tier, ms };
}

/** Keyless fallback: the lead image of the best-matching Wikipedia article. */
export async function searchPhotosWikipedia(query, { fetchImpl = globalThis.fetch, timeoutMs = 4000 } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const url =
      'https://en.wikipedia.org/w/api.php?action=query&generator=search&gsrlimit=4&prop=pageimages|info' +
      '&piprop=thumbnail&pithumbsize=1000&inprop=url&format=json&origin=*&gsrsearch=' +
      encodeURIComponent(query);
    const response = await fetchImpl(url, { headers: { 'user-agent': USER_AGENT }, signal: controller.signal });
    if (!response.ok) return [];
    const pages = Object.values((await response.json())?.query?.pages ?? {});
    return pages
      .filter((page) => page?.thumbnail?.source && !/\.svg/i.test(page.thumbnail.source))
      .sort((a, b) => (a.index ?? 99) - (b.index ?? 99))
      .map((page) => ({
        url: page.thumbnail.source,
        thumbnail: null,
        sourceUrl: page.fullurl ?? '',
        caption: page.title ?? '',
      }));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

// Injected transports are separate providers for cache purposes. Keep their
// identity without retaining the transports or putting credentials in logs.
const transportIds = new WeakMap();
let nextTransportId = 0;
function transportId(fn) {
  if (!fn) return 0;
  if (!transportIds.has(fn)) transportIds.set(fn, ++nextTransportId);
  return transportIds.get(fn);
}

const cachedPhoto = createLookupCache({
  ttlMs: 10 * 60_000,
  maxEntries: CACHE_LIMIT,
  isUsable: photo => Boolean(photo?.url && getMedia(photo.url.slice('/media/'.length))),
});

/** Find a displayable local photo and report the latency of this call. */
export async function findPhoto(query, options = {}) {
  const subject = String(query ?? '').replace(/\s+/g, ' ').trim().slice(0, 120);
  if (!subject) return null;
  const env = options.env ?? process.env;
  const provider = hasKey(env)
    ? 'sol-ultrafast/' + createHash('sha256').update(env.OPENAI_API_KEY.trim()).digest('hex')
    : 'keyless-wikipedia';
  const key = JSON.stringify([normalizeLookupQuery(subject), provider, transportId(options.fetchImpl),
    transportId(options.get), transportId(options.lookup)]);
  const started = Date.now();
  const photo = await cachedPhoto(key, () => lookupPhoto(subject, env, options));
  return photo ? {...photo, ms:Date.now() - started} : null;
}

async function lookupPhoto(subject, env, options) {
  const offline = comparisonPhotos.find(photo => photo.subject.test(subject));
  if (offline) {
    const bytes = await readFile(new URL('../fixtures/photos/' + offline.file, import.meta.url));
    return {url: '/media/' + remember(bytes, 'image/jpeg'), alt: offline.alt, credit: offline.credit,
      sourceUrl: offline.sourceUrl, provider: 'bundled', ms: 0};
  }
  const log = options.log ?? ((line) => console.error(line));

  async function firstThatLoads(candidates, provider) {
    const remaining = candidates.slice(0, 4);
    const controller = new AbortController();
    const retrieval = {...options, signal:controller.signal};
    const attempted = new Set();
    async function scan() {
      while (remaining.length && !controller.signal.aborted) {
        const candidate = remaining.shift();
        for (const url of [candidate.url, candidate.thumbnail]) {
          if (!url || attempted.has(url) || controller.signal.aborted) continue;
          attempted.add(url);
          const local = await downloadImage(url, retrieval);
          if (!local) continue;
          const host = hostOf(candidate.sourceUrl) || hostOf(candidate.url);
          return {url:local, alt:candidate.caption || subject,
            credit:host ? 'Photo: '+host : 'Photo from the web', sourceUrl:candidate.sourceUrl || candidate.url, provider};
        }
      }
      return null;
    }

    const primary = scan();
    if (!remaining.length) return primary;
    // Favor Sol's first hit. If a remote image host stalls, try one more
    // already-ranked candidate in parallel, never a second research service.
    const slow = Symbol('slow image host');
    let timer;
    try {
      const first = await Promise.race([primary, new Promise(resolve => {
        timer = setTimeout(() => resolve(slow), 180);
      })]);
      if (first !== slow) return first;
      const workers = [primary, scan()];
      const early = await Promise.race(workers);
      if (early) return early;
      return (await Promise.all(workers)).find(Boolean) || null;
    } finally {
      clearTimeout(timer);
      controller.abort();
    }
  }

  if (!hasKey(env)) {
    const candidates = await searchPhotosWikipedia(subject, options);
    return firstThatLoads(candidates, 'wikipedia');
  }
  try {
    const found = await searchPhotosOpenAI(subject, options);
    return await firstThatLoads(found.candidates, 'openai:' + found.tier);
  } catch (error) {
    // Provider details may contain request and account data.
    const status = /OpenAI returned (\d{3})/.exec(String(error?.message))?.[1];
    const reason = status ? 'HTTP ' + status : (error?.code === 'credit_balance_exhausted' ? error.code : '');
    log('[oncue] Sol ultrafast photo lookup failed' + (reason ? ' (' + reason + ')' : ''));
    return null;
  }
}

// ---------- quick statistics ----------

const STAT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['found', 'headline', 'value', 'unit', 'label', 'year', 'source_title', 'source_url'],
  properties: {
    found: { type: 'boolean', description: 'false if no reliable figure was found in the search results' },
    headline: { type: 'string', description: 'The question as a short slide title, at most 60 characters' },
    value: { type: 'string', description: 'The figure as it should be displayed, digits only with separators or a decimal point, e.g. "41.5", "1,815", "83". No words.' },
    unit: { type: 'string', description: 'Unit or scale shown next to the figure, e.g. "million people", "%", "metres". Empty if none.' },
    label: { type: 'string', description: 'One short line saying exactly what the figure measures, at most 100 characters' },
    year: { type: 'string', description: 'The year or date the figure refers to, or empty if unknown' },
    source_title: { type: 'string', description: 'Name of the publisher or page the figure comes from' },
    source_url: { type: 'string', description: 'The exact URL of the page in the search results that states the figure' },
  },
};

export function citedUrls(data) {
  const urls = [];
  for (const item of data.output ?? []) {
    if (item?.type === 'message') {
      for (const part of item.content ?? []) {
        for (const note of part.annotations ?? []) if (note?.url) urls.push(note.url);
      }
    }
    if (item?.type === 'web_search_call') {
      for (const source of item.action?.sources ?? []) if (source?.url) urls.push(source.url);
    }
  }
  return urls;
}

export function outputText(data) {
  if (typeof data.output_text === 'string' && data.output_text) return data.output_text;
  for (const item of data.output ?? []) {
    if (item?.type !== 'message') continue;
    for (const part of item.content ?? []) if (typeof part.text === 'string') return part.text;
  }
  return '';
}

const sameHost = (a, b) => hostOf(a) !== '' && hostOf(a) === hostOf(b);

/**
 * Look up one statistic on the web.
 * @returns {Promise<{value, unit, label, year, headline, sourceTitle, sourceUrl, tier, ms} | {value: '', message}>}
 */
export async function findStat(question, options = {}) {
  const asked = String(question ?? '').replace(/\s+/g, ' ').trim().slice(0, 300);
  if (!asked) return { value: '', message: 'Say what number to look up.' };
  const { data, tier, ms } = await respond(
    {
      reasoning: { effort: 'low' },
      tools: [{ type: 'web_search', search_context_size: 'low' }],
      tool_choice: 'required',
      include: ['web_search_call.action.sources'],
      max_output_tokens: 1200,
      input:
        `Search the web and answer with ONE statistic: ${asked}\n` +
        'Use only a figure that a page in the search results states explicitly, preferring an official or primary source and the most recent figure. ' +
        'Do not estimate, average or calculate a figure yourself. If no page states a clear figure, set found to false. ' +
        'source_url must be the exact URL of the page that states the figure.',
      text: { format: { type: 'json_schema', name: 'statistic', strict: true, schema: STAT_SCHEMA } },
    },
    { timeoutMs: 20000, ...options },
  );
  if (data.status === 'incomplete') return { value: '', message: 'The lookup ran out of room before answering. Try a simpler question.' };
  let parsed;
  try {
    parsed = JSON.parse(outputText(data));
  } catch {
    return { value: '', message: 'The lookup did not return a usable answer.' };
  }
  const value = String(parsed.value ?? '').trim();
  if (!parsed.found || !value || !/\d/.test(value)) {
    return { value: '', message: 'I could not find a page that clearly states that number.' };
  }
  // The source must be a page the search actually returned, not one the model made up.
  const cited = citedUrls(data).filter(isPublicHttpUrl);
  let sourceUrl = String(parsed.source_url ?? '').trim();
  if (!cited.some((url) => url === sourceUrl || sameHost(url, sourceUrl))) {
    if (cited.length === 0) return { value: '', message: 'I found a number but could not confirm its source, so I did not show it.' };
    sourceUrl = cited[0];
  }
  if (!isPublicHttpUrl(sourceUrl)) return { value: '', message: 'I found a number but its source was not a public web page.' };
  return {
    value,
    unit: String(parsed.unit ?? '').trim(),
    label: String(parsed.label ?? '').trim(),
    year: String(parsed.year ?? '').trim(),
    headline: String(parsed.headline ?? '').trim(),
    sourceTitle: String(parsed.source_title ?? '').trim(),
    sourceUrl,
    tier,
    ms,
  };
}
