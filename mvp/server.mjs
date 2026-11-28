import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { Session } from './session.mjs';

const port = Number(process.env.ONCUE_PORT || 43126);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw Error('Invalid ONCUE_PORT');
const host = '127.0.0.1';
const authorities = new Set([`${host}:${port}`, `localhost:${port}`]);
const session = new Session();
const subscribers = new Set();
const assets = new Map([
  ['/', ['presenter.html', 'text/html']], ['/audience', ['audience.html', 'text/html']],
  ['/app.js', ['app.js', 'text/javascript']], ['/style.css', ['style.css', 'text/css']]
]);
const frame = snapshot => 'data: ' + JSON.stringify(snapshot) + '\n\n';
function json(res, status, data) {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(data));
}
async function readAction(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 16384) throw Error('Action exceeds 16 KB.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
const server = http.createServer(async (req,res) => {
  try {
    if (!authorities.has(req.headers.host)) return json(res,403,{ok:false,message:'Invalid host.'});
    if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
      return json(res,403,{ok:false,message:'Origin rejected.'});
    }
    const pathname = new URL(req.url,'http://127.0.0.1').pathname;
    res.setHeader('X-Content-Type-Options','nosniff');
    if (req.method === 'GET' && assets.has(pathname)) {
      const [name,type] = assets.get(pathname);
      const bytes = await readFile(new URL('./web/'+name,import.meta.url));
      res.writeHead(200,{'Content-Type': type+'; charset=utf-8','Cache-Control':'no-store'});
      return res.end(bytes);
    }
    if (req.method === 'GET' && pathname === '/api/state') return json(res,200,session.snapshot());
    if (req.method === 'GET' && pathname === '/events') {
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-cache','Connection':'keep-alive'});
      res.write(frame(session.snapshot()));
      subscribers.add(res);
      res.on('close',()=>subscribers.delete(res));
      return;
    }
    const voice = pathname === '/api/voiceos/action';
    if (req.method === 'POST' && (voice || pathname === '/api/action')) {
      if (voice && req.headers.origin) return json(res,403,{ok:false,message:'Use the presenter action route.'});
      if (req.headers['content-type']?.split(';')[0].trim() !== 'application/json') {
        return json(res,415,{ok:false,message:'Expected application/json.'});
      }
      let input;
      try { input = await readAction(req); } catch {return json(res,400,{ok:false,message:'Invalid or oversized action.'});}
      if (!input || typeof input !== 'object' || Array.isArray(input)) return json(res,400,{ok:false,message:'Invalid action.'});
      const previous = session.snapshot().revision;
      const result = session.apply({...input,source:voice?'voiceos':'manual'});
      const current = session.snapshot();
      if (current.revision > previous) for(const client of subscribers) client.write(frame(current));
      return json(res,200,result);
    }
    return json(res,404,{ok:false,message:'Unknown route.'});
  } catch (err) {
    console.error('Request failed:',err.message);
    if (!res.headersSent) json(res,500,{ok:false,message:'Request failed.'}); else res.end();
  }
});
server.on('error',err=>{console.error('OnCue service:',err.message);process.exit(1)});
server.listen(port,host,()=>console.log(`OnCue presenter: http://${host}:${port}/  •  Audience: http://${host}:${port}/audience`));
