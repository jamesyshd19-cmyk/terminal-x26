import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  findPhoto,
  findStat,
  downloadImage,
  getMedia,
  isPublicHttpUrl,
  isPublicAddress,
  publicLookup,
  respond,
} from '../server/media.js';

const env = { OPENAI_API_KEY: 'test-key' };
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(5000, 7)]);
const quiet = { log: () => {} };



const sse = (events) =>
  new Response(events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(''), {
    status: 200,
    headers: { 'content-type': 'text/event-stream' },
  });
// what the pinned downloader returns for one hop
const image = (bytes = JPEG, type = 'image/jpeg') => ({ status: 200, type, location: null, bytes });
const notImage = () => ({ status: 404, type: '', location: null, bytes: null });
const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

const searchDone = (results) => [
  ['response.created', {}],
  ['response.output_item.done', { item: { type: 'web_search_call', results } }],
  ['response.output_text.delta', { delta: 'ok' }],
];

test('only public web addresses are fetched', () => {
  for (const ok of ['https://example.com/a.jpg', 'http://images.example.org/x', 'https://8.8.8.8/x.png']) {
    assert.equal(isPublicHttpUrl(ok), true, ok);
  }
  for (const bad of [
    'http://127.0.0.1:4717/api/snapshot', 'http://localhost/x', 'https://10.0.0.5/x', 'https://192.168.1.1/x',
    'https://172.16.0.9/x', 'http://169.254.169.254/latest/meta-data', 'http://[::1]/x', 'file:///etc/passwd',
    'ftp://example.com/x', 'https://intranet/x', 'https://printer.local/x', 'not a url', '',
    'http://[::ffff:127.0.0.1]/x', 'http://[fd00::1]/x', 'http://[fe80::1]/x', 'https://user:pw@example.com/x',
    'http://2130706433/x', 'http://0x7f.0.0.1/x', 'http://0177.0.0.1/x', 'http://127.1/x', 'http://100.64.0.1/x',
  ]) {
    assert.equal(isPublicHttpUrl(bad), false, bad);
  }
});

test('a photo from OpenAI image search is downloaded and served locally', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([String(url), init]);
    if (String(url).includes('api.openai.com')) {
      return sse(searchDone([
        { image_url: 'https://cdn.example.com/stand.jpg', source_website_url: 'https://www.kidsblog.example/post', caption: 'Kids at a lemonade stand' },
      ]));
    }
    if (String(url).includes('wikipedia.org')) return json({ query: { pages: {} } });
    throw new Error(`unexpected fetch of ${url}`);
  };
  const downloads = [];
  const get = async (url, init) => {
    downloads.push([String(url), init]);
    return image();
  };
  const photo = await findPhoto('lemonade stand', { env, fetchImpl, get, ...quiet });
  assert.match(photo.url, /^\/media\/[0-9a-f]{24}\.jpg$/);
  assert.equal(photo.provider, 'openai:ultrafast');
  assert.equal(photo.credit, 'Photo: kidsblog.example');
  assert.equal(photo.alt, 'Kids at a lemonade stand');
  assert.equal(photo.sourceUrl, 'https://www.kidsblog.example/post');
  assert.deepEqual(getMedia(photo.url.slice('/media/'.length)).bytes, JPEG);

  const [, init] = calls.find(([url]) => url.includes('api.openai.com'));
  const body = JSON.parse(init.body);
  assert.equal(body.model, 'gpt-6.2-sol');
  assert.equal(body.service_tier, 'ultrafast');
  assert.equal(body.stream, true);
  assert.deepEqual(body.tools[0].search_content_types, ['image']);
  assert.equal(init.headers.authorization, 'Bearer test-key');
  // the key goes to OpenAI only, never to the image host
  assert.equal(downloads[0][0], 'https://cdn.example.com/stand.jpg');
  assert.equal(downloads[0][1].headers.authorization, undefined);
  assert.ok(!calls.some(([url]) => url.includes('cdn.example.com')), 'images never go through plain fetch');
});

test('unloadable or unsafe results do not cause a keyed lookup to change providers', async () => {
  const fetched = [];
  const fetchImpl = async (url) => {
    fetched.push(String(url));
    if (String(url).includes('api.openai.com')) {
      return sse(searchDone([
        { image_url: 'http://127.0.0.1:4717/api/snapshot', source_website_url: 'https://evil.example' },
        { image_url: 'https://a.example.com/page.html', source_website_url: 'https://a.example.com' },
        { image_url: 'https://b.example.com/tiny.gif', source_website_url: 'https://b.example.com' },
      ]));
    }
    if (String(url).includes('wikipedia.org')) {
      return json({ query: { pages: { 1: { index: 2, title: 'Logo', thumbnail: { source: 'https://upload.wikimedia.org/logo.svg.png' }, fullurl: 'https://en.wikipedia.org/wiki/Logo' }, 2: { index: 1, title: 'Lemonade stand', thumbnail: { source: 'https://upload.wikimedia.org/stand.jpg' }, fullurl: 'https://en.wikipedia.org/wiki/Lemonade_stand' } } } });
    }
    throw new Error(`unexpected fetch of ${url}`);
  };
  const get = async (url) => {
    fetched.push(String(url));
    if (String(url).includes('page.html')) return { status: 200, type: 'text/html', location: null, bytes: Buffer.from('<html>'.repeat(600)) };
    if (String(url).includes('tiny.gif')) return image(Buffer.alloc(40, 1), 'image/gif');
    return image();
  };
  const photo = await findPhoto('lemonade stand', { env, fetchImpl, get, ...quiet });
  assert.equal(photo, null);
  assert.ok(!fetched.some(url=>url.includes('wikipedia.org')));
  assert.ok(!fetched.some((url) => url.startsWith('http://127.0.0.1')), 'never fetches this machine');
});

test('no key: Wikipedia only; nothing found: null', async () => {
  let openai = 0;
  const fetchImpl = async (url) => {
    if (String(url).includes('api.openai.com')) openai += 1;
    if (String(url).includes('wikipedia.org')) return json({ query: { pages: {} } });
    throw new Error(`unexpected fetch of ${url}`);
  };
  assert.equal(await findPhoto('zzz', { env: {}, fetchImpl, get: async () => image(), ...quiet }), null);
  assert.equal(openai, 0);
  assert.equal(await findPhoto('   ', { env, fetchImpl, get: async () => image(), ...quiet }), null);
  assert.equal(await downloadImage('https://example.com/x.jpg', { get: async () => notImage() }), null);
});

test('media research requests Sol ultrafast once and reports insufficient credits without a slow retry',async () => {
  const payloads=[];
  await assert.rejects(respond({input:'test'},{env:{...env,ONCUE_SERVICE_TIER:'default',ONCUE_WEB_MODEL:'another-model'},
    fetchImpl:async (_url, init) => {
      payloads.push(JSON.parse(init.body));
      return json({error:{code:'credit_balance_exhausted'}},429);
    }}),/429.*credits exhausted/);
  assert.equal(payloads.length,1);
  assert.equal(payloads[0].model,'gpt-6.2-sol');
  assert.equal(payloads[0].service_tier,'ultrafast');
});

const statReply = (answer, { cited = ['https://www150.statcan.gc.ca/n1/daily.htm'], status = 'completed' } = {}) =>
  json({
    status,
    output: [
      { type: 'web_search_call', action: { sources: cited.map((url) => ({ url })) } },
      { type: 'message', content: [{ type: 'output_text', text: JSON.stringify(answer), annotations: cited.map((url) => ({ type: 'url_citation', url })) }] },
    ],
  });
const CANADA = {
  found: true, headline: 'How many people live in Canada?', value: '41.8', unit: 'million people',
  label: 'Estimated population of Canada', year: '2026', source_title: 'Statistics Canada',
  source_url: 'https://www150.statcan.gc.ca/n1/daily.htm',
};

test('a statistic comes back with the source the search actually returned', async () => {
  let body;
  const stat = await findStat('how many people live in Canada?', {
    env,
    fetchImpl: async (url, init) => {
      body = JSON.parse(init.body);
      return statReply(CANADA);
    },
  });
  assert.equal(stat.value, '41.8');
  assert.equal(stat.unit, 'million people');
  assert.equal(stat.sourceUrl, 'https://www150.statcan.gc.ca/n1/daily.htm');
  assert.equal(stat.sourceTitle, 'Statistics Canada');
  assert.equal(body.tools[0].type, 'web_search');
  assert.equal(body.tool_choice, 'required');
  assert.equal(body.text.format.type, 'json_schema');
  assert.equal(body.temperature, undefined);
});

test('a figure is refused when not found, not numeric, or its source cannot be confirmed', async () => {
  const run = (answer, extra) => findStat('q', { env, fetchImpl: async () => statReply(answer, extra) });
  assert.equal((await run({ ...CANADA, found: false })).value, '');
  assert.equal((await run({ ...CANADA, value: 'many' })).value, '');
  // the model names a source the search never returned, and nothing was cited
  assert.equal((await run({ ...CANADA, source_url: 'https://made-up.example/x' }, { cited: [] })).value, '');
  // a made-up source is replaced by a page the search did return
  assert.equal((await run({ ...CANADA, source_url: 'https://made-up.example/x' })).sourceUrl, 'https://www150.statcan.gc.ca/n1/daily.htm');
  assert.equal((await run(CANADA, { status: 'incomplete' })).value, '');
  assert.equal((await findStat('  ', { env })).value, '');
  await assert.rejects(findStat('q', { env: {}, fetchImpl: async () => statReply(CANADA) }), /no API key/);
  await assert.rejects(findStat('q', { env, fetchImpl: async () => json({ error: { message: 'bad key' } }, 401) }), /401/);
});

test('addresses are classified as public only when they are on the open internet', () => {
  for (const ok of ['8.8.8.8', '93.184.216.34', '2606:4700:4700::1111', '2a00:1450:4001:81b::200e']) {
    assert.equal(isPublicAddress(ok), true, ok);
  }
  for (const bad of [
    '127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.0.1', '169.254.169.254', '100.64.0.1', '0.0.0.0',
    '224.0.0.1', '255.255.255.255', '::1', '::', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:10.0.0.1', '64:ff9b::7f00:1',
    'fc00::1', 'fd12:3456::1', 'fe80::1', 'ff02::1', '2001:db8::1', 'example.com', '', null,
  ]) {
    assert.equal(isPublicAddress(bad), false, String(bad));
  }
});

test('a hostname is refused if ANY address it resolves to is private (DNS rebinding)', async () => {
  const resolveTo = (addresses) => (host, opts, cb) => cb(null, addresses);
  const run = (addresses) =>
    new Promise((resolve) => publicLookup('photos.example.com', {}, (error, address, family) => resolve({ error, address, family }), resolveTo(addresses)));
  assert.deepEqual(await run([{ address: '93.184.216.34', family: 4 }]), { error: null, address: '93.184.216.34', family: 4 });
  assert.equal((await run([{ address: '127.0.0.1', family: 4 }])).error.code, 'ENOTPUBLIC');
  assert.equal((await run([{ address: '93.184.216.34', family: 4 }, { address: '10.0.0.5', family: 4 }])).error.code, 'ENOTPUBLIC');
  assert.equal((await run([{ address: '::ffff:192.168.1.1', family: 6 }])).error.code, 'ENOTPUBLIC');
  assert.equal((await run([])).error.code, 'ENOTPUBLIC');
});

test('redirects are followed by hand, and every hop is checked', async () => {
  const seen = [];
  const hops = (map) => async (url) => {
    seen.push(url);
    return map[url] ?? notImage();
  };
  const redirect = (location) => ({ status: 302, type: '', location, bytes: null });

  // a public page that redirects to this machine is refused, and the local address is never requested
  seen.length = 0;
  assert.equal(
    await downloadImage('https://cdn.example.com/a.jpg', { get: hops({ 'https://cdn.example.com/a.jpg': redirect('http://127.0.0.1:4717/api/snapshot') }) }),
    null,
  );
  assert.deepEqual(seen, ['https://cdn.example.com/a.jpg']);

  // ... and to the cloud metadata address, and to a non-http scheme
  assert.equal(await downloadImage('https://cdn.example.com/a.jpg', { get: hops({ 'https://cdn.example.com/a.jpg': redirect('http://169.254.169.254/latest/') }) }), null);
  assert.equal(await downloadImage('https://cdn.example.com/a.jpg', { get: hops({ 'https://cdn.example.com/a.jpg': redirect('file:///etc/passwd') }) }), null);

  // a normal redirect to another public host works, relative locations included
  seen.length = 0;
  const ok = await downloadImage('https://cdn.example.com/a.jpg', {
    get: hops({
      'https://cdn.example.com/a.jpg': redirect('/b.jpg'),
      'https://cdn.example.com/b.jpg': redirect('https://img.example.org/c.jpg'),
      'https://img.example.org/c.jpg': image(),
    }),
  });
  assert.match(ok, /^\/media\//);
  assert.deepEqual(seen, ['https://cdn.example.com/a.jpg', 'https://cdn.example.com/b.jpg', 'https://img.example.org/c.jpg']);

  // an endless redirect chain stops after three hops
  seen.length = 0;
  assert.equal(await downloadImage('https://loop.example.com/0', { get: async (url) => { seen.push(url); return redirect(`https://loop.example.com/${seen.length}`); } }), null);
  assert.equal(seen.length, 4);
});

test('the real downloader refuses a name that resolves to this machine, without connecting', async () => {
  // localtest.me-style names resolve to 127.0.0.1; simulate that with an injected resolver
  const lookup = (host, opts, cb) => publicLookup(host, opts, cb, (h, o, done) => done(null, [{ address: '127.0.0.1', family: 4 }]));
  assert.equal(await downloadImage('http://rebind.example.com:4717/api/snapshot', { lookup, timeoutMs: 1500 }), null);
});

test('equivalent photo searches share one request and reload after the local bytes are evicted', async () => {
  let calls=0, downloads=0;
  const options = {...quiet, env, fetchImpl:async () => {
    calls++;
    return sse(searchDone([{ image_url:'https://cdn.example.com/bird.jpg', source_website_url:'https://example.com/bird' }]));
  },get:async()=>{downloads++;return image();}};
  const [first, second] = await Promise.all([findPhoto('Blue  Bird',options),findPhoto('blue bird',options)]);
  assert.equal(first.url,second.url);
  assert.equal((await findPhoto('  BLUE BIRD ',options)).url,first.url);
  assert.deepEqual([calls,downloads],[1,1]);
  for (let i=0;i<40;i++) await downloadImage('https://cdn.example.com/other.jpg', {get:async()=>image(Buffer.concat([JPEG,Buffer.from([i])]))});
  assert.equal(getMedia(first.url.slice('/media/'.length)),null);
  assert.equal((await findPhoto('blue bird',options)).url,first.url);
  assert.deepEqual([calls,downloads],[2,2]);
});

test('a keyless photo lookup uses only Wikipedia', async () => {
  const photo=await findPhoto('cedar tree', {env:{}, fetchImpl:async(url)=>{
    assert.match(url,/^https:\/\/en\.wikipedia\.org\//);
    return json({query:{pages:{1:{title:'Cedar',thumbnail:{source:'https://upload.wikimedia.org/cedar.jpg'},fullurl:'https://en.wikipedia.org/wiki/Cedar'}}}});
  },get:async()=>image(),...quiet});
  assert.equal(photo.provider,'wikipedia');
});

test('a slow ranked image host yields to the next usable Sol result and stops its download', async () => {
  const calls=[];
  let cancelled=false;
  const result=await findPhoto('hedged candidate', {env, ...quiet,
    fetchImpl: async (url) => {
      assert.equal(url,'https://api.openai.com/v1/responses');
      return sse(searchDone(['slow','fast','unused'].map(name=>({image_url:'https://cdn.example.com/'+name+'.jpg',caption:name}))));
    },
    get: async (url,{signal})=>{
      calls.push(url);
      if (url.includes('slow')) await new Promise((_,reject)=>{
        signal.addEventListener('abort',()=>{cancelled=true;reject(Error('aborted'));},{once:true});
      });
      return image();
    }
  });
  assert.equal(result.alt,'fast');
  assert.ok(cancelled);
  assert.equal(calls.length,2);
});

test('an exhausted parallel scan does not discard the first pending successful image', async () => {
  let finish;
  const result=await findPhoto('miss before success', {env, ...quiet,
    fetchImpl: async () => sse(searchDone(['late','bad'].map(name=>({image_url:'https://cdn.example.com/'+name+'.jpg',caption:name})))),
    get: async url=>{
      if (url.includes('late')) return new Promise(resolve=>{finish=resolve;});
      setImmediate(()=>finish(image()));
      return notImage();
    }
  });
  assert.equal(result.alt,'late');
});

test('a failed stream is distinguished from an empty image search and logged without private details', async () => {
  const logs=[];
  const result=await findPhoto('failed stream', {env,log:line=>logs.push(line),
    fetchImpl:async()=>sse([['error',{message:'private provider diagnostic'}],
      ['response.failed',{response:{error:{code:'credit_balance_exhausted',message:'private provider diagnostic'}}}]]),
    get:()=>assert.fail('an unsuccessful search has nothing to download')
  });
  assert.equal(result,null);
  assert.match(logs.join(' '),/credit_balance_exhausted/);
  assert.doesNotMatch(logs.join(' '),/private provider diagnostic/);
});

test('media rejects a reported lower service tier', async () => {
  await assert.rejects(respond({input:'diagram'}, {env, fetchImpl:async()=>json({service_tier:'default',model:'gpt-6.2-sol'})}),/requested ultrafast tier/);
});
