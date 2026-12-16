import {createServer} from 'node:http';
import type {IncomingMessage} from 'node:http';
import process from 'node:process';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {pathToFileURL} from 'node:url';
import {createProxy} from './proxy.ts';
import {config} from './config.ts';

// Canceling Readable.toWeb(req) destroys the client socket, preventing a 413
// response. Use an iterator which leaves the socket intact until the response ends.
function requestBody(req:IncomingMessage):ReadableStream<Uint8Array>{
  const iterator=req.iterator({destroyOnReturn:false});
  return new ReadableStream<Uint8Array>({
    async pull(controller){
      try{const item=await iterator.next();if(item.done)controller.close();else controller.enqueue(item.value);}
      catch(error){controller.error(error);}
    },
    cancel(){void iterator.return?.().catch(()=>{});req.pause();}
  },{highWaterMark:0});
}
export function createLocalServer(handler:(r:Request)=>Promise<Response>){
  return createServer(async(req,res)=>{
    const port=req.socket.localPort;
    const hosts=['127.0.0.1:'+port,'localhost:'+port,'[::1]:'+port];
    if(!hosts.includes(req.headers.host??'')||!req.url?.startsWith('/')||req.url.startsWith('//')){
      res.writeHead(403,{'connection':'close'});res.end('Invalid Host');return;
    }
    const abort=new AbortController();
    const disconnect=()=>{if(!res.writableFinished)abort.abort();};
    res.once('close',disconnect);req.once('aborted',disconnect);
    try{
      const headers=new Headers();
      for(const [key,value]of Object.entries(req.headers)){
        if(value!==undefined)headers.set(key,Array.isArray(value)?value.join(', '):value);
      }
      const init:RequestInit&{duplex?:'half'}={method:req.method,headers,signal:abort.signal};
      if(req.method!=='GET'&&req.method!=='HEAD'){
        init.body=requestBody(req);init.duplex='half';
      }
      const response=await handler(new Request('http://127.0.0.1:'+port+req.url,init));
      if(abort.signal.aborted){await response.body?.cancel();return;}
      const outgoing=Object.fromEntries(response.headers);
      if(init.body&&!req.readableEnded)outgoing.connection='close';
      res.writeHead(response.status,outgoing);
      res.flushHeaders();
      if(response.body)await pipeline(Readable.fromWeb(response.body as unknown as NodeReadableStream<Uint8Array>),res,{signal:abort.signal});
      else res.end();
    }catch{
      if(!res.headersSent&&!res.destroyed){res.writeHead(502,{'connection':'close','cache-control':'no-store'});res.end('Proxy error');}
      else res.destroy();
    }finally{
      res.removeListener('close',disconnect);req.removeListener('aborted',disconnect);
    }
  });
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  try{
    const port=Number(process.env.POUNCE_PORT??8787);
    if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid POUNCE_PORT');
    const server=createLocalServer(createProxy(config(process.env)));
    server.on('error',()=>{console.error('Pounce: cannot listen on requested port');process.exitCode=1;});
    server.listen(port,'127.0.0.1',()=>console.log('Niron-Pounce: http://127.0.0.1:'+port+'/mcp'));
  }catch{console.error('Pounce: invalid configuration');process.exitCode=1;}
}
