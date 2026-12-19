import {createServer} from 'node:http';
import type {IncomingMessage} from 'node:http';
import {isIP} from 'node:net';
import process from 'node:process';
import {Readable} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import type {ReadableStream as NodeReadableStream} from 'node:stream/web';
import {pathToFileURL} from 'node:url';
import {createProxy} from './proxy.ts';
import {config} from './config.ts';
import {loadEnv} from './configfile.ts';
import {runStdio} from './stdio.ts';

export interface LocalServerOptions {
  allowedHosts?: string[];
  trustProxy?: boolean;
}

function splitHost(value:string):{hostname:string,port?:string}{
  const lower=value.trim().toLowerCase();
  if(lower.startsWith('[')){
    const end=lower.indexOf(']');
    if(end<0)return {hostname:lower};
    const rest=lower.slice(end+1);
    return {hostname:lower.slice(0,end+1),port:rest.startsWith(':')?rest.slice(1):undefined};
  }
  const first=lower.indexOf(':');
  if(first>0&&first===lower.lastIndexOf(':'))return {hostname:lower.slice(0,first),port:lower.slice(first+1)};
  return {hostname:lower};
}

function hostAllowed(hostHeader:string,port:number,options:LocalServerOptions,forwarded?:string):boolean{
  const candidates:string[]=options.trustProxy&&forwarded?[forwarded.split(',')[0]!.trim()]:[hostHeader];
  for(const candidate of candidates){
    if(!candidate)continue;
    const parsed=splitHost(candidate);
    if(parsed.hostname==='127.0.0.1'||parsed.hostname==='localhost'||parsed.hostname==='[::1]'){
      if(parsed.port===undefined||parsed.port===String(port))return true;
    }
    if(options.allowedHosts){
      for(const allowed of options.allowedHosts){
        const a=splitHost(allowed);
        if(a.port!==undefined){
          if(parsed.hostname===a.hostname&&parsed.port===a.port)return true;
        }else if(parsed.hostname===a.hostname)return true;
      }
    }
  }
  return false;
}

function validListenHost(host:string):boolean{
  if(host==='localhost')return true;
  if(isIP(host))return true;
  return /^[A-Za-z0-9](?:[A-Za-z0-9.-]{0,253}[A-Za-z0-9])?$/.test(host);
}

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
export function createLocalServer(handler:(r:Request)=>Promise<Response>,options:LocalServerOptions={}){
  return createServer(async(req,res)=>{
    const port=req.socket.localPort??0;
    const forwarded=options.trustProxy?String(req.headers['x-forwarded-host']??''):undefined;
    if(!hostAllowed(req.headers.host??'',port,options,forwarded)||!req.url?.startsWith('/')||req.url.startsWith('//')){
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

const HELP=`Niron-Pounce

Usage: node src/local.ts [options]

  --stdio            bridge stdin/stdout JSON-RPC to the proxy (VS Code, Claude Desktop, Roo Code)
  --port <n>          HTTP port (default 8787 or POUNCE_PORT)
  --host <addr>       listen address (default 127.0.0.1 or POUNCE_HOST; use 0.0.0.0 only in a container)
  --config <path>     JSON configuration file (default pounce.config.json or ~/.pounce/config.json)
  --help              this text

HTTP endpoints: GET /health, GET /health?format=json, GET/POST/DELETE /mcp.
`;

function argValue(args:string[], name:string):string|undefined{
  const index=args.indexOf(name);
  return index>=0?args[index+1]:undefined;
}

export async function main():Promise<void>{
  const args=process.argv.slice(2);
  if(args.includes('--help')||args.includes('-h')){
    console.log(HELP);
    return;
  }
  const explicit=argValue(args,'--config');
  const env=loadEnv(explicit?{...process.env,POUNCE_CONFIG:explicit}:process.env);
  if(args.includes('--stdio')||env.POUNCE_STDIO==='1'){
    await runStdio(env);
    return;
  }
  const options=config(env);
  const rawPort=argValue(args,'--port')??env.POUNCE_PORT??'8787';
  const port=Number(rawPort);
  if(!Number.isInteger(port)||port<1||port>65535)throw new Error('Invalid POUNCE_PORT');
  const rawHost=argValue(args,'--host')??options.host??'127.0.0.1';
  const host=rawHost.trim();
  if(!validListenHost(host))throw new Error('Invalid POUNCE_HOST');
  const server=createLocalServer(createProxy(options),{allowedHosts:options.allowedHosts,trustProxy:options.trustProxy});
  server.on('error',()=>{console.error('Pounce: cannot listen on requested port');process.exitCode=1;});
  await new Promise<void>((resolve,reject)=>{
    server.once('error',reject);
    server.listen(port,host,()=>{
      const display=host==='0.0.0.0'||host==='::'?'127.0.0.1':host.includes(':')?'['+host+']':host;
      console.log('Niron-Pounce: http://'+display+':'+port+'/mcp');
      console.log('Pounce: health http://'+display+':'+port+'/health?format=json  stdio: node src/stdio.ts');
      resolve();
    });
  });
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main().catch((error:unknown)=>{
    console.error('Pounce: '+(error instanceof Error?error.message:'invalid configuration'));
    process.exitCode=1;
  });
}
