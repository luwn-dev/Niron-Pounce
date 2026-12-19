import {withHeartbeat} from './sse.ts';
import type {Call} from './sha256.ts';
import {candidate,repairStream} from './sha256.ts';
export const UPSTREAM='https://api.githubcopilot.com/mcp/';
export const VERSION='1.0.8';
export interface Options {
  fetcher?: typeof fetch;
  heartbeatMs?: number;
  maxBodyBytes?: number;
  headerTimeoutMs?: number;
  normalize?: boolean;
  sha256Fallback?: boolean;
  diagnose?: boolean;
  allowedOrigin?: string;
  upstream?: string;
  protocolVersion?: string;
  retries?: number;
  host?: string;
  allowedHosts?: string[];
  trustProxy?: boolean;
  legacyDiscover?: boolean;
  aggregateTools?: boolean;
  autoProtocol?: boolean;
  auth401?: boolean;
  getTimeoutMs?: number;
  streamBodies?: boolean;
}
const reqHeaders=new Set(['authorization','accept','content-type','mcp-session-id','mcp-protocol-version','last-event-id','mcp-method','mcp-name','mcp-param-owner','mcp-param-repo','x-mcp-toolsets','x-mcp-tools','x-mcp-readonly','x-mcp-lockdown','x-mcp-insiders','x-mcp-exclude-tools','x-mcp-features','user-agent']);
const resHeaders=new Set(['content-type','mcp-session-id','mcp-protocol-version','retry-after','www-authenticate','allow','x-ratelimit-limit','x-ratelimit-remaining','x-ratelimit-reset','x-github-request-id']);
const validName=/^[A-Za-z0-9_.-]{1,100}$/;
const toolsetName=/^[A-Za-z0-9_-]{1,40}$/;
const methodName=/^[A-Za-z0-9_/.-]{1,64}$/;
const itemName=/^[A-Za-z0-9_.:\/-]{1,300}$/;
const protocolDate=/^\d{4}-\d{2}-\d{2}$/;
// Read-only JSON-RPC methods that are safe to repeat after a connection error.
// Writes (tools/call) are never retried.
const retryableMethods=new Set(['initialize','ping','tools/list','resources/list','resources/templates/list','prompts/list']);
const encoder=new TextEncoder();
function encodeJson(value:unknown):Uint8Array<ArrayBuffer>{
  const bytes=encoder.encode(JSON.stringify(value));
  const out=new Uint8Array(bytes.byteLength);
  out.set(bytes);
  return out;
}
// The hosted server publishes toolset and read-only variants as URL suffixes
// (/mcp/readonly, /mcp/insiders, /mcp/readonly/insiders, /mcp/x/<toolset> and
// the same with a mode). Only those exact shapes are accepted.
function pathSuffix(pathname:string):string|undefined{
  if(pathname!=='/mcp'&&!pathname.startsWith('/mcp/'))return undefined;
  let rest=pathname.slice(4);
  while(rest.startsWith('/'))rest=rest.slice(1);
  while(rest.endsWith('/'))rest=rest.slice(0,-1);
  if(rest==='')return '';
  const mode=(value:string)=>value==='readonly'||value==='insiders'||value==='readonly/insiders';
  if(mode(rest))return rest;
  if(rest.startsWith('x/')){
    const parts=rest.slice(2).split('/');
    const toolset=parts[0]??'';
    if(!toolsetName.test(toolset))return undefined;
    const tail=parts.slice(1).join('/');
    if(tail==='')return 'x/'+toolset;
    if(mode(tail))return 'x/'+toolset+'/'+tail;
  }
  return undefined;
}
function isAllowedRequestHeader(name:string){
  return reqHeaders.has(name)||/^mcp-param-[a-z0-9_-]{1,64}$/i.test(name);
}
function copyHeaders(source:Headers, allowed:(name:string)=>boolean){
  const out=new Headers();
  const nominated=new Set((source.get('connection')??'').toLowerCase().split(',').map(s=>s.trim()));
  for(const [key,value] of source) if(allowed(key)&&!nominated.has(key))out.set(key,value);
  return out;
}
function jsonObject(x:unknown):x is Record<string,unknown>{return typeof x==='object'&&x!==null&&!Array.isArray(x);}
class LimitError extends Error {}
async function readLimited(request:Request, limit:number):Promise<Uint8Array<ArrayBuffer>>{
  const declared=request.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))throw new LimitError();
  if(!request.body)return new Uint8Array();
  const reader=request.body.getReader(), chunks:Uint8Array[]=[];let total=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.byteLength;if(total>limit){void reader.cancel().catch(()=>{});throw new LimitError();}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const out=new Uint8Array(total);let offset=0;
  for(const bytes of chunks){out.set(bytes,offset);offset+=bytes.length;}
  return out;
}
function limitedBodyStream(reader:ReadableStreamDefaultReader<Uint8Array>, initial:Uint8Array[], limit:number, onLimit:()=>void):ReadableStream<Uint8Array>{
  let total=initial.reduce((sum,chunk)=>sum+chunk.byteLength,0);
  let index=0;
  return new ReadableStream<Uint8Array>({
    async pull(controller){
      try{
        if(total>limit){onLimit();void reader.cancel().catch(()=>{});controller.error(new LimitError());return;}
        if(index<initial.length){controller.enqueue(initial[index++]!);return;}
        const {done,value}=await reader.read();
        if(done){controller.close();return;}
        total+=value.byteLength;
        if(total>limit){onLimit();void reader.cancel().catch(()=>{});controller.error(new LimitError());return;}
        controller.enqueue(value);
      }catch(error){controller.error(error);}
    },
    cancel(reason){return reader.cancel(reason);}
  },{highWaterMark:0});
}
async function readBody(request:Request, limit:number, streamBodies:boolean, onLimit:()=>void):Promise<{bytes?:Uint8Array<ArrayBuffer>,stream?:ReadableStream<Uint8Array>,streamed:boolean}>{
  const declared=request.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))throw new LimitError();
  if(!request.body)return {bytes:new Uint8Array(),streamed:false};
  if(!streamBodies)return {bytes:await readLimited(request,limit),streamed:false};
  const declaredLength=declared!==null&&/^\d+$/.test(declared)?Number(declared):undefined;
  if(declaredLength!==undefined){
    if(declaredLength>1024*1024)return {stream:limitedBodyStream(request.body.getReader(),[],limit,onLimit),streamed:true};
    return {bytes:await readLimited(request,limit),streamed:false};
  }
  // No Content-Length: peek up to 1 MiB, then switch to streaming without parsing.
  const reader=request.body.getReader(), chunks:Uint8Array[]=[];let total=0,done=false;
  try{
    while(total<=1024*1024){
      const result=await reader.read();
      if(result.done){done=true;break;}
      total+=result.value.byteLength;
      if(total>limit){void reader.cancel().catch(()=>{});throw new LimitError();}
      chunks.push(result.value);
    }
  }catch(error){try{reader.releaseLock();}catch{}throw error;}
  if(done){
    reader.releaseLock();
    const out=new Uint8Array(total);let offset=0;
    for(const chunk of chunks){out.set(chunk,offset);offset+=chunk.length;}
    return {bytes:out,streamed:false};
  }
  return {stream:limitedBodyStream(reader,chunks,limit,onLimit),streamed:true};
}
async function readResponseBytes(response:Response, limit:number):Promise<Uint8Array<ArrayBuffer>|undefined>{
  const declared=response.headers.get('content-length');
  if(declared!==null&&(!/^\d+$/.test(declared)||Number(declared)>limit))return undefined;
  if(!response.body)return new Uint8Array();
  const reader=response.body.getReader(), chunks:Uint8Array[]=[];let total=0;
  try{
    while(true){
      const {done,value}=await reader.read();if(done)break;
      total+=value.length;if(total>limit){void reader.cancel().catch(()=>{});return undefined;}
      chunks.push(value);
    }
  }finally{reader.releaseLock();}
  const out=new Uint8Array(total);let offset=0;
  for(const bytes of chunks){out.set(bytes,offset);offset+=bytes.length;}
  return out;
}
async function aggregateToolsList(response:Response,requestHeaders:Headers,responseHeaders:Headers,parsed:Record<string,unknown>|undefined,upstreamUrl:string,fetcher:typeof fetch,signal:AbortSignal):Promise<Response|undefined>{
  if(!parsed)return undefined;
  const bytes=await readResponseBytes(response,4*1024*1024);
  if(!bytes)return undefined;
  let value:unknown;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return new Response(bytes,{status:response.status,headers:responseHeaders});}
  if(!jsonObject(value)||!jsonObject(value.result)||typeof value.result.nextCursor!=='string'||!value.result.nextCursor)return new Response(bytes,{status:response.status,headers:responseHeaders});
  const tools=Array.isArray(value.result.tools)?[...value.result.tools]:[];
  let cursor=value.result.nextCursor;
  const seen=new Set<string>();
  for(let page=0;page<20&&cursor;page++){
    if(seen.has(cursor))break;
    seen.add(cursor);
    const next=JSON.parse(JSON.stringify(parsed)) as Record<string,unknown>;
    const params=jsonObject(next.params)?next.params:{};
    params.cursor=cursor;
    next.params=params;
    const r=await fetcher(upstreamUrl,{method:'POST',headers:requestHeaders,body:encodeJson(next),redirect:'manual',signal});
    if(r.status!==200)break;
    const b=await readResponseBytes(r,4*1024*1024);
    if(!b)break;
    let pageValue:unknown;
    try{pageValue=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));}catch{break;}
    if(!jsonObject(pageValue)||!jsonObject(pageValue.result))break;
    if(Array.isArray(pageValue.result.tools))tools.push(...pageValue.result.tools);
    cursor=typeof pageValue.result.nextCursor==='string'?pageValue.result.nextCursor:'';
  }
  const result={...value.result,tools};
  delete (result as Record<string,unknown>).nextCursor;
  const h=new Headers(responseHeaders);
  h.set('content-type','application/json; charset=utf-8');
  h.delete('content-length');
  return new Response(JSON.stringify({...value,result}),{status:response.status,headers:h});
}
async function maybeAuth401(response:Response,outgoing:Headers):Promise<Response|undefined>{
  const bytes=await readResponseBytes(response,4*1024*1024);
  if(!bytes)return undefined;
  let value:unknown;
  try{value=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bytes));}catch{return new Response(bytes,{status:response.status,headers:outgoing});}
  const result=jsonObject(value)&&jsonObject(value.result)?value.result:undefined;
  const text=result&&Array.isArray(result.content)?result.content.map((c:unknown)=>jsonObject(c)&&typeof c.text==='string'?c.text:'').join('\n'):'';
  if(result&&result.isError===true&&/(^|\b)401\b|Bad credentials|Unauthorized/i.test(text)){
    const h=new Headers(outgoing);
    h.set('www-authenticate','Bearer');
    h.set('content-type','application/json; charset=utf-8');
    h.delete('content-length');
    return new Response(bytes,{status:401,headers:h});
  }
  return new Response(bytes,{status:response.status,headers:outgoing});
}
// 204/205/304 responses must not carry a body: passing a stream to the Response
// constructor for these statuses throws a TypeError inside the Worker.
const bodiless=(status:number)=>status===204||status===205||status===304;
export function createProxy(options:Options={}){
  const {fetcher=fetch,heartbeatMs=15000,maxBodyBytes=5242880,headerTimeoutMs=300000,normalize=true,sha256Fallback=false,diagnose=false,allowedOrigin,upstream=UPSTREAM,protocolVersion,retries=0,host,allowedHosts,trustProxy=false,legacyDiscover=false,aggregateTools=false,autoProtocol=false,auth401=false,getTimeoutMs=0,streamBodies=false}=options;
  const upstreamBase=upstream.endsWith('/')?upstream:upstream+'/';
  let negotiatedProtocol:string|undefined;
  return async function proxy(request:Request):Promise<Response>{
    const url=new URL(request.url), method=request.method;
    const origin=request.headers.get('origin');
    const cors=new Headers({'cache-control':'no-store','vary':'Origin'});
    if(origin&&origin===allowedOrigin){
      cors.set('access-control-allow-origin',origin);
      cors.set('access-control-expose-headers','Mcp-Session-Id, Mcp-Protocol-Version, Retry-After, WWW-Authenticate');
    }
    const fail=(status:number,message:string,extra?:Record<string,string>)=>{
      const h=new Headers(cors);h.set('content-type','text/plain; charset=utf-8');
      if(extra)for(const[k,v]of Object.entries(extra))h.set(k,v);
      return new Response(message,{status,headers:h});
    };
    if(origin&&origin!==allowedOrigin)return fail(403,'Origin not allowed');
    if(url.pathname==='/health'&&method==='GET'){
      if(url.searchParams.get('format')==='json'){
        const h=new Headers(cors);
        h.set('content-type','application/json; charset=utf-8');
        return new Response(JSON.stringify({version:VERSION,upstream,protocolVersion:protocolVersion??null,host:host??null,allowedHosts:allowedHosts??null,trustProxy,allowedOrigin:allowedOrigin??null,heartbeatMs,maxBodyBytes,headerTimeoutMs,normalize,sha256Fallback,diagnose,retries,legacyDiscover,aggregateTools,autoProtocol,auth401,getTimeoutMs,streamBodies}),{status:200,headers:h});
      }
      return fail(200,'ok',{
        'x-pounce-version':VERSION,
        'x-pounce-upstream':upstream,
        'x-pounce-sha256-fallback':sha256Fallback?'1':'0',
        'x-pounce-diagnose':diagnose?'1':'0',
        'x-pounce-normalize':normalize?'1':'0',
        'x-pounce-protocol':protocolVersion??'-'
      });
    }
    const suffix=pathSuffix(url.pathname);
    if(suffix===undefined)return fail(404,'Not found');
    if(url.search){
      const names=[...url.searchParams.keys()];
      if(names.length===0||names.some(name=>name!=='features'))return fail(400,'Query parameters not supported');
    }
    if(method==='OPTIONS'&&origin&&origin===allowedOrigin){
      const m=request.headers.get('access-control-request-method');
      if(!m||!['GET','POST','DELETE'].includes(m))return fail(405,'Method not allowed');
      cors.set('access-control-allow-methods','GET, POST, DELETE, OPTIONS');
      cors.set('access-control-allow-headers',[...reqHeaders].join(', '));
      return new Response(null,{status:204,headers:cors});
    }
    if(!['GET','POST','DELETE'].includes(method))return fail(405,'Method not allowed',{allow:'GET, POST, DELETE'});
    let target:URL;
    try{target=new URL(suffix,upstreamBase);}catch{return fail(500,'Invalid upstream');}
    if(url.search)target.search=url.search;
    const upstreamUrl=target.href;
    const headers=copyHeaders(request.headers,isAllowedRequestHeader);
    if(protocolVersion)headers.set('mcp-protocol-version',protocolVersion);
    if(!/^Bearer [A-Za-z0-9._~+\/=-]+$/i.test(headers.get('authorization')??''))return fail(401,'Bearer token required');
    const wantsSse=(request.headers.get('accept')??'').includes('text/event-stream');
    headers.set('accept-encoding','identity');
    if(!headers.has('accept')||headers.get('accept')==='*/*')headers.set('accept',method==='GET'?'text/event-stream':'application/json, text/event-stream');
    let body:BodyInit|undefined;
    let bodyBytes:Uint8Array<ArrayBuffer>|undefined;
    let readCall:Call|undefined;
    let rpcMethod='';
    let rpcId:unknown=null;
    let hasId=false;
    let parsed:Record<string,unknown>|undefined;
    let streamed=false;
    let streamLimitExceeded=false;
    if(method==='POST'){
      if(headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')return fail(415,'Expected application/json');
      let read:{bytes?:Uint8Array<ArrayBuffer>,stream?:ReadableStream<Uint8Array>,streamed:boolean};
      try{read=await readBody(request,maxBodyBytes,streamBodies,()=>{streamLimitExceeded=true;});}
      catch(e){return fail(e instanceof LimitError?413:400,'Invalid or oversized request body');}
      if(read.streamed){
        body=read.stream;
        streamed=true;
      }else{
        bodyBytes=read.bytes!;
        body=bodyBytes;
        try{
          const parsedValue:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(bodyBytes));
          if(!jsonObject(parsedValue))return fail(400,'Expected a JSON-RPC object');
          parsed=parsedValue;
          if(typeof parsed.method==='string')rpcMethod=parsed.method;
          hasId='id' in parsed;
          rpcId=parsed.id===undefined?null:parsed.id;
          const meta=jsonObject(parsed.params)&&jsonObject(parsed.params._meta)?parsed.params._meta:undefined;
          const metaVersion=meta&&typeof meta['io.modelcontextprotocol/protocolVersion']==='string'?meta['io.modelcontextprotocol/protocolVersion']:undefined;
          const clientVersion=metaVersion??headers.get('mcp-protocol-version')??undefined;
          let effective=protocolVersion;
          if(!effective&&autoProtocol&&negotiatedProtocol&&clientVersion&&clientVersion>negotiatedProtocol)effective=negotiatedProtocol;
          if(!effective&&autoProtocol&&negotiatedProtocol&&!clientVersion)effective=negotiatedProtocol;
          if(effective){
            headers.set('mcp-protocol-version',effective);
            if(meta&&typeof meta['io.modelcontextprotocol/protocolVersion']==='string'&&meta['io.modelcontextprotocol/protocolVersion']!==effective){
              meta['io.modelcontextprotocol/protocolVersion']=effective;
              bodyBytes=encodeJson(parsed);
              body=bodyBytes;
            }
          }
          if(normalize&&methodName.test(rpcMethod)&&!headers.has('mcp-method'))headers.set('mcp-method',rpcMethod);
          if(normalize&&!headers.has('mcp-name')&&jsonObject(parsed.params)){
            const params=parsed.params;
            const name=parsed.method==='tools/call'||parsed.method==='prompts/get'?params.name:parsed.method==='resources/read'?params.uri:undefined;
            if(typeof name==='string'&&itemName.test(name))headers.set('mcp-name',name);
          }
          if(normalize&&parsed.method==='tools/call'&&jsonObject(parsed.params)&&jsonObject(parsed.params.arguments)){
            for(const key of ['owner','repo']){
              const value=parsed.params.arguments[key];
              if(value===undefined)continue;
              if(typeof value!=='string'||!validName.test(value)||value==='.'||value==='..')return fail(400,'Invalid owner or repo');
              headers.set('mcp-param-'+key,value);
            }
          }
          if(sha256Fallback){
            readCall=candidate(parsed,headers);
            const call=readCall;
            if(call&&(['owner','repo'] as const).some(k=>headers.has('mcp-param-'+k)&&headers.get('mcp-param-'+k)!==call[k]))readCall=undefined;
          }
        }catch{return fail(400,'Invalid JSON');}
      }
    }
    if(legacyDiscover&&method==='POST'&&rpcMethod==='server/discover'){
      const h=new Headers(cors);
      h.set('content-type','application/json; charset=utf-8');
      return new Response(JSON.stringify({jsonrpc:'2.0',id:rpcId,error:{code:-32601,message:'server/discover is not supported; use initialize'}}),{status:200,headers:h});
    }
    const abort=new AbortController();
    const onAbort=()=>{try{abort.abort(request.signal.reason);}catch{}};
    if(request.signal.aborted)onAbort();
    else request.signal.addEventListener('abort',onAbort,{once:true});
    const cleanup=()=>request.signal.removeEventListener('abort',onAbort);
    const timeoutMs=method==='GET'&&getTimeoutMs>0?Math.min(headerTimeoutMs,getTimeoutMs):headerTimeoutMs;
    let timedOut=false;
    const timeout=setTimeout(()=>{timedOut=true;try{abort.abort(new Error('Upstream timeout'));}catch{}},timeoutMs);
    const canRetry=retries>0&&retryableMethods.has(rpcMethod)&&!readCall;
    // Early SSE keep-alive: any request that expects an answer and asked for
    // SSE gets a stream immediately, so keep-alive comments flow while the
    // upstream is still working. `initialize` is forwarded unchanged and a
    // notification (no id) is never wrapped. The hosted server is stateless,
    // so an mcp-session-id must not be required here.
    if(method==='POST'&&wantsSse&&heartbeatMs>0&&hasId&&rpcMethod!=='initialize'&&!readCall&&!canRetry&&!streamed){
      const pending=fetcher(upstreamUrl,{method,headers,body,redirect:'manual',signal:abort.signal});
      let settled:Response|undefined;
      let failed=false;
      let wake:(()=>void)|undefined;
      pending.then(r=>{settled=r;try{wake?.();}catch{}},()=>{failed=true;try{wake?.();}catch{}});
      const beat=new TextEncoder().encode(': keep-alive\n\n');
      const h=new Headers(cors);
      h.set('content-type','text/event-stream; charset=utf-8');
      let timer:ReturnType<typeof setTimeout>|undefined;
      const stream=new ReadableStream<Uint8Array>({
        async start(c){
          while(!settled&&!failed){
            await new Promise<void>(res=>{wake=res;timer=setTimeout(res,heartbeatMs);});
            if(timer)clearTimeout(timer);
            if(settled||failed)break;
            try{c.enqueue(beat);}catch{return;}
          }
          clearTimeout(timeout);cleanup();
          if(failed||!settled){try{c.error(new Error('upstream unavailable'));}catch{}return;}
          const r=settled;
          if(autoProtocol){const v=r.headers.get('mcp-protocol-version');if(v&&protocolDate.test(v))negotiatedProtocol=v;}
          const ct=(r.headers.get('content-type')??'').split(';')[0].trim().toLowerCase();
          if(!r.body){
            const frame=JSON.stringify({jsonrpc:'2.0',id:rpcId,error:{code:-32000,message:'pounce: empty upstream response'}});
            try{c.enqueue(new TextEncoder().encode('data: '+frame+'\n\n'));c.close();}catch{}
            return;
          }
          try{
            if(ct==='text/event-stream'){
              const rd=r.body.getReader();
              for(;;){const {done,value}=await rd.read();if(done)break;c.enqueue(value);}
              c.close();
            }else{
              const txt=await r.text();
              c.enqueue(new TextEncoder().encode('data: '+txt.replace(/[\r\n]+/g,' ')+'\n\n'));
              c.close();
            }
          }catch(e){try{c.error(e);}catch{}}
        },
        cancel(reason){clearTimeout(timeout);cleanup();try{abort.abort(reason);}catch{}}
      },{highWaterMark:0});
      return new Response(stream,{status:200,headers:h});
    }
    let response:Response|undefined;
    const attempts=1+(canRetry?retries:0);
    const init:RequestInit&{duplex?:'half'}={method,headers,body,redirect:'manual',signal:abort.signal};
    if(body instanceof ReadableStream)init.duplex='half';
    for(let attempt=0;attempt<attempts;attempt++){
      try{response=await fetcher(upstreamUrl,init);break;}
      catch{
        if(streamLimitExceeded){clearTimeout(timeout);cleanup();return fail(413,'Invalid or oversized request body');}
        if(attempt+1>=attempts){
          clearTimeout(timeout);cleanup();
          if(method==='GET'&&timedOut&&getTimeoutMs>0)return fail(405,'GET SSE not available',{allow:'POST, DELETE'});
          return fail(502,'Upstream unavailable');
        }
      }
    }
    if(!response){
      clearTimeout(timeout);cleanup();
      if(streamLimitExceeded)return fail(413,'Invalid or oversized request body');
      if(method==='GET'&&timedOut&&getTimeoutMs>0)return fail(405,'GET SSE not available',{allow:'POST, DELETE'});
      return fail(502,'Upstream unavailable');
    }
    clearTimeout(timeout);
    if(autoProtocol){const v=response.headers.get('mcp-protocol-version');if(v&&protocolDate.test(v))negotiatedProtocol=v;}
    if(response.status>=300&&response.status<400){void response.body?.cancel().catch(()=>{});cleanup();return fail(502,'Unexpected upstream redirect');}
    const outgoing=copyHeaders(response.headers,name=>resHeaders.has(name));
    for(const [k,v]of cors)outgoing.set(k,v);
    if(!response.body||bodiless(response.status)){
      void response.body?.cancel().catch(()=>{});
      cleanup();
      return new Response(null,{status:response.status,headers:outgoing});
    }
    const type=outgoing.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    if(method==='POST'&&rpcMethod==='tools/list'&&aggregateTools&&response.status===200&&type==='application/json'&&!streamed){
      const aggregated=await aggregateToolsList(response,headers,outgoing,parsed,upstreamUrl,fetcher,abort.signal);
      if(aggregated){cleanup();return aggregated;}
    }
    if(auth401&&response.status===200&&type==='application/json'){
      const authResponse=await maybeAuth401(response,outgoing);
      if(authResponse){cleanup();return authResponse;}
    }
    const upstreamBody=response.body;
    let stream:ReadableStream<Uint8Array>;
    try{
      const sse=type==='text/event-stream';
      const inspect=sha256Fallback&&response.status===200&&(sse||type==='application/json');
      const source=inspect
        ?repairStream(upstreamBody,sse,readCall,fetcher,headers.get('authorization')!,abort.signal,diagnose)
        :upstreamBody;
      stream=sse?withHeartbeat(source,heartbeatMs):source;
    }catch{
      void upstreamBody.cancel().catch(()=>{});
      cleanup();
      return fail(502,'Upstream stream unavailable');
    }
    const reader=stream.getReader();
    let released=false,closed=false;
    const release=()=>{cleanup();if(!released){released=true;try{reader.releaseLock();}catch{}}};
    const wrapped=new ReadableStream<Uint8Array>({
      async pull(c){
        if(closed)return;
        let r:ReadableStreamReadResult<Uint8Array>;
        try{r=await reader.read();}
        catch(e){
          if(closed)return;
          closed=true;release();
          try{c.error(e);}catch{}
          return;
        }
        if(closed)return;
        if(r.done){closed=true;release();try{c.close();}catch{};return;}
        try{c.enqueue(r.value);}catch{closed=true;release();}
      },
      async cancel(reason){
        closed=true;cleanup();
        try{abort.abort(reason);}catch{}
        try{await reader.cancel(reason);}catch{}
        release();
      }
    },{highWaterMark:0});
    return new Response(wrapped,{status:response.status,headers:outgoing});
  };
}
