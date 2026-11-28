import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { startServer } from '../server/index.js';
import { loadEnv } from '../server/env.js';
import { PORT_DEFAULT } from '../shared/contract.js';

const host = '127.0.0.1';
const port = Number(process.env.ONCUE_STUDIO_PORT || 43127);
// The native stdio adapter uses ONCUE_PORT (4717 by default). Port 43126 can
// belong to a separate legacy presenter even when both applications are running.
const sessionPort = Number(process.env.ONCUE_PORT || PORT_DEFAULT);
const sessionBase = 'http://' + host + ':' + sessionPort;
if (![port, sessionPort].every(n => Number.isInteger(n) && n >= 1 && n <= 65535) || port === sessionPort) {
  throw Error('Studio and the native OnCue engine need two distinct loopback ports between 1 and 65535.');
}
const types={html:'text/html',css:'text/css',mjs:'text/javascript',js:'text/javascript'};
const routes=new Map([
  ['/studio/','index.html'],...['styles.css','canvas.css','app.mjs','model.mjs','canvas.mjs','voice.mjs','powerpoint.mjs','command-client.mjs','hands-free.mjs','deck-commands.mjs','series.mjs'].map(n=>['/studio/'+n,n]),
  ['/shared/studio-control.js','../shared/studio-control.js'],
  ['/shared/image-positions.js','../shared/image-positions.js'],
  ['/studio-bridge','companion/bridge.html'],['/studio-bridge.mjs','companion/bridge.mjs']
]);
async function sessionAvailable(){
  let response;
  try {response=await fetch(sessionBase+'/api/state',{signal:AbortSignal.timeout(750),redirect:'error'});}
  catch(error){if(error.cause?.code==='ECONNREFUSED')return false;throw error;}
  const state=await response.json().catch(()=>null);
  if(!response.ok || !Number.isSafeInteger(state?.revision) || typeof state.sessionId !== 'string' || !Object.hasOwn(state,'slide') || !Object.hasOwn(state,'source')) {
    throw Error('Port ' + sessionPort + ' has an incompatible service. If it is an older OnCue engine, restart it from this checkout.');
  }
  return true;
}
let ownedSession;
const server=http.createServer(async(req,res)=>{
  try {
    if(req.headers.host!==host+':'+port) {res.writeHead(403).end();return;}
    if(req.headers.origin && req.headers.origin!=='http://'+host+':'+port){res.writeHead(403).end();return;}
    const path=new URL(req.url,'http://'+host).pathname;
    if(req.method==='POST' && /^\/api\/studio\/(arm|poll|ack|disarm|photo|hear)$/.test(path)){
      if(req.headers['content-type']?.split(';')[0]!=='application/json'){res.writeHead(415).end();return;}
      const chunks=[];
      let size=0;
      for await (const chunk of req){
        size+=chunk.length;
        if(size>8192){res.writeHead(413).end();return;}
        chunks.push(chunk);
      }
      const controller=new AbortController();res.once('close',()=>controller.abort());
      const upstream=await fetch(sessionBase+path,{method:'POST',headers:{'content-type':'application/json'},
        body:Buffer.concat(chunks),signal:controller.signal,redirect:'error'});
      res.writeHead(upstream.status,{'Content-Type':'application/json','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      const stream=Readable.fromWeb(upstream.body);
      stream.on('error',()=>res.end());stream.pipe(res);return;
    }
    if(req.method!=='GET'){res.writeHead(403).end();return;}
    if(path==='/'||path==='/studio'){res.writeHead(302,{Location:'/studio/'}).end();return;}
    if(path==='/events'){
      const controller=new AbortController();res.once('close',()=>controller.abort());
      const events=await fetch(sessionBase+'/events',{signal:controller.signal,redirect:'error'});
      if(!events.ok||!events.body||!events.headers.get('content-type')?.startsWith('text/event-stream')){
        controller.abort();res.writeHead(503).end();return;
      }
      res.writeHead(200,{'Content-Type':'text/event-stream','Cache-Control':'no-store'});res.flushHeaders();
      const body=Readable.fromWeb(events.body);body.on('error',()=>res.end());body.pipe(res);return;
    }
    const target=routes.get(path);
    if(!target){res.writeHead(404).end();return;}
    const bytes=await readFile(new URL(target,import.meta.url));
    res.writeHead(200,{'Content-Type':types[target.split('.').pop()]+'; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'}).end(bytes);
  }catch{if(!res.headersSent)res.writeHead(503);res.end();}
});
let stopping = false;
function stop() {
  stopping = true;
  server.close();
  server.closeAllConnections();
  return ownedSession?.close();
}
process.once('SIGINT', stop);
process.once('SIGTERM', stop);
try {
  if (!await sessionAvailable() && !stopping) {
    loadEnv();
    ownedSession = await startServer({
      port: sessionPort,
      compatPort: process.env.ONCUE_COMPAT === 'off' ? null : 43126
    });
  }
  if (stopping) {
    await ownedSession?.close();
  } else {
    server.once('error', error => {
      console.error('Studio companion:', error.message);
      process.exitCode = 1;
      stop();
    });
    server.listen(port, host, () => {
      console.log('OnCue Studio http://' + host + ':' + port + '/studio/');
      console.log('VoiceOS engine ' + sessionBase + (ownedSession ? ' (started here)' : ' (already running)') + '. Keep this terminal open.');
    });
  }
} catch (error) {
  console.error('OnCue Studio:', error.message);
  process.exitCode = 1;
  await stop();
}
