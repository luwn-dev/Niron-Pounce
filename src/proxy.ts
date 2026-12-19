import {withHeartbeat} from './sse.ts';
import type {Call} from './sha256.ts';
import {candidate,repairStream} from './sha256.ts';
export const UPSTREAM='https://api.githubcopilot.com/mcp/';
export const VERSION='1.0.5';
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
}
const reqHeaders=new Set(['authorization','accept','content-type','mcp-session-id','mcp-protocol-version','last-event-id','mcp-method','mcp-name','mcp-param-owner','mcp-param-repo','x-mcp-toolsets','x-mcp-tools','x-mcp-readonly','x-mcp-lockdown','x-mcp-insiders','x-mcp-exclude-tools','x-mcp-features','user-agent']);
const resHeaders=new Set(['content-type','mcp-session-id','mcp-protocol-version','retry-after','www-authenticate','allow','x-ratelimit-limit','x-ratelimit-remaining','x-ratelimit-reset','x-github-request-id']);
const validName=/^[A-Za-z0-9_.-]{1,100}$/;
const toolsetName=/^[A-Za-z0-9_-]{1,40}$/;
const methodName=/^[A-Za-z0-9_/.-]{1,64}$/;
const itemName=/^[A-Za-z0-9_.:\/-]{1,300}$/;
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
function copyHeaders(source:Headers, allowed:Set<string>){
  const out=new Headers();
  const nominated=new Set((source.get('connection')??'').toLowerCase().split(',').map(s=>s.trim()));
  for(const [key,value] of source) if(allowed.has(key)&&!nominated.has(key))out.set(key,value);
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
// 204/205/304 responses must not carry a body: passing a stream to the Response
// constructor for these statuses throws a TypeError inside the Worker.
const bodiless=(status:number)=>status===204||status===205||status===304;
export function createProxy(options:Options={}){
  const {fetcher=fetch,heartbeatMs=15000,maxBodyBytes=1048576,headerTimeoutMs=60000,normalize=true,sha256Fallback=false,diagnose=false,allowedOrigin,upstream=UPSTREAM,protocolVersion,retries=0}=options;
  const upstreamBase=upstream.endsWith('/')?upstream:upstream+'/';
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
        return new Response(JSON.stringify({version:VERSION,upstream,protocolVersion:protocolVersion??null,heartbeatMs,maxBodyBytes,headerTimeoutMs,normalize,sha256Fallback,diagnose,retries}),{status:200,headers:h});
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
    const headers=copyHeaders(request.headers,reqHeaders);
    if(protocolVersion)headers.set('mcp-protocol-version',protocolVersion);
    if(!/^Bearer [A-Za-z0-9._~+\/=-]+$/i.test(headers.get('authorization')??''))return fail(401,'Bearer token required');
    const wantsSse=(request.headers.get('accept')??'').includes('text/event-stream');
    headers.set('accept-encoding','identity');
    if(!headers.has('accept')||headers.get('accept')==='*/*')headers.set('accept',method==='GET'?'text/event-stream':'application/json, text/event-stream');
    let body:Uint8Array<ArrayBuffer>|undefined;
    let readCall:Call|undefined;
    let rpcMethod='';
    let rpcId:unknown=null;
    let hasId=false;
    if(method==='POST'){
      if(headers.get('content-type')?.split(';')[0]?.trim().toLowerCase()!=='application/json')return fail(415,'Expected application/json');
      try{body=await readLimited(request,maxBodyBytes);}catch(e){return fail(e instanceof LimitError?413:400,'Invalid or oversized request body');}
      try{
        const parsed:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(body));
        if(!jsonObject(parsed))return fail(400,'Expected a JSON-RPC object');
        if(typeof parsed.method==='string')rpcMethod=parsed.method;
        hasId='id' in parsed;
        rpcId=parsed.id===undefined?null:parsed.id;
        if(protocolVersion&&jsonObject(parsed.params)&&jsonObject(parsed.params._meta)){
          // The hosted server reads params._meta before the header, so pin both.
          const meta=parsed.params._meta;
          if(typeof meta['io.modelcontextprotocol/protocolVersion']==='string'&&meta['io.modelcontextprotocol/protocolVersion']!==protocolVersion){
            meta['io.modelcontextprotocol/protocolVersion']=protocolVersion;
            body=encodeJson(parsed);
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
          readCall=candidate(parsed,request.headers);
          const call=readCall;
          if(call&&(['owner','repo'] as const).some(k=>headers.has('mcp-param-'+k)&&headers.get('mcp-param-'+k)!==call[k]))readCall=undefined;
        }
      }catch{return fail(400,'Invalid JSON');}
    }
    const abort=new AbortController();
    const onAbort=()=>{try{abort.abort(request.signal.reason);}catch{}};
    if(request.signal.aborted)onAbort();
    else request.signal.addEventListener('abort',onAbort,{once:true});
    const cleanup=()=>request.signal.removeEventListener('abort',onAbort);
    const timeout=setTimeout(()=>{try{abort.abort(new Error('Upstream timeout'));}catch{}},headerTimeoutMs);
    const canRetry=retries>0&&retryableMethods.has(rpcMethod)&&!readCall;
    // Early SSE keep-alive: any request that expects an answer and asked for
    // SSE gets a stream immediately, so keep-alive comments flow while the
    // upstream is still working. `initialize` is forwarded unchanged and a
    // notification (no id) is never wrapped. The hosted server is stateless,
    // so an mcp-session-id must not be required here.
    if(method==='POST'&&wantsSse&&heartbeatMs>0&&hasId&&rpcMethod!=='initialize'&&!readCall&&!canRetry){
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
    for(let attempt=0;attempt<attempts;attempt++){
      try{response=await fetcher(upstreamUrl,{method,headers,body,redirect:'manual',signal:abort.signal});break;}
      catch{
        if(attempt+1>=attempts){clearTimeout(timeout);cleanup();return fail(502,'Upstream unavailable');}
      }
    }
    if(!response){clearTimeout(timeout);cleanup();return fail(502,'Upstream unavailable');}
    clearTimeout(timeout);
    if(response.status>=300&&response.status<400){void response.body?.cancel().catch(()=>{});cleanup();return fail(502,'Unexpected upstream redirect');}
    const outgoing=copyHeaders(response.headers,resHeaders);
    for(const [k,v]of cors)outgoing.set(k,v);
    if(!response.body||bodiless(response.status)){
      void response.body?.cancel().catch(()=>{});
      cleanup();
      return new Response(null,{status:response.status,headers:outgoing});
    }
    const upstreamBody=response.body;
    let stream:ReadableStream<Uint8Array>;
    try{
      const type=outgoing.get('content-type')?.split(';')[0]?.trim().toLowerCase();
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
