import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createProxy} from '../src/proxy.ts';
const bytes=Buffer.from('hello\n');
const sha=createHash('sha256').update('blob 6\0').update(bytes).digest('hex');
const commit='1'.repeat(64), tree='2'.repeat(64);
const root='https://api.github.com/repos/example/repo';
const requestBody={jsonrpc:'2.0',id:7,method:'tools/call',params:{name:'get_file_contents',arguments:{owner:'example',repo:'repo',path:'README.md',ref:'refs/heads/main'}}};
const failure={jsonrpc:'2.0',id:7,result:{isError:true,content:[{type:'text',text:`failed to inspect repository file: contents API returned malformed Git blob SHA "${sha}"`}]}};
const json=(value:unknown)=>Response.json(value);
function setup(opts:{sse?:boolean,crOnly?:boolean,mode?:string,content?:string,status?:number,disabled?:boolean,error?:unknown,request?:unknown,lockdown?:boolean}={}){
 const urls:string[]=[];
 const original=opts.error??failure;
 const p=createProxy({sha256Fallback:!opts.disabled,fetcher:async(url,init)=>{
   urls.push(String(url));
   assert.equal(new Headers(init?.headers).get('authorization'),'Bearer mock-only');
   if(url==='https://api.githubcopilot.com/mcp/'){
     if(!opts.sse)return json(original);
     let event=': heartbeat\r\n\r\nid: 9\r\nevent: message\r\ndata: '+JSON.stringify(original)+'\r\n\r\n';
     if(opts.crOnly)event=event.replaceAll('\r\n','\r');
     return new Response(new ReadableStream({start(c){for(const char of event)c.enqueue(new TextEncoder().encode(char));c.close()}}),{headers:{'content-type':'text/event-stream','mcp-session-id':'s'}});
   }
   assert.equal(init?.method,'GET');assert.equal(init?.redirect,'manual');
   if(url===root)return json({default_branch:'main'});
   if(url===root+'/git/ref/heads/main')return json({ref:'refs/heads/main',object:{type:'commit',sha:commit}});
   if(url===root+'/commits/'+commit)return json({sha:commit,commit:{tree:{sha:tree}}});
   if(url===root+'/git/trees/'+tree)return json({sha:tree,truncated:false,tree:[{path:'README.md',type:'blob',mode:opts.mode??'100644',sha}]});
   if(url===root+'/git/blobs/'+sha)return opts.status?new Response(null,{status:opts.status}):json({sha,encoding:'base64',size:6,content:opts.content??bytes.toString('base64')});
   throw Error('unexpected URL '+url);
 }});
 const run=()=>p(new Request('http://localhost/mcp',{method:'POST',headers:{authorization:'Bearer mock-only','content-type':'application/json',...(opts.lockdown?{'x-mcp-lockdown':'true'}:{})},body:JSON.stringify(opts.request??requestBody)}));
 return {run,urls};
}
test('repairs matching SHA-256 failure with verified file and same JSON-RPC id',async()=>{
 const {run,urls}=setup();const r=await (await run()).json() as any;
 assert.equal(r.id,7);assert.equal(r.result.isError,false);
 assert.equal(r.result.content[1].resource.text,'hello\n');
 assert.equal(urls.length,5);
});
test('repairs SSE event split across chunks without losing event id',async()=>{
 const {run}=setup({sse:true});const r=await run();assert.equal(r.headers.get('mcp-session-id'),'s');
 const text=await r.text();assert.match(text,/id: 9\r?\n/);const data=text.split(/\r?\n/).find(x=>x.startsWith('data: '))!;
 const result=JSON.parse(data.slice(6));assert.equal(result.result.content[1].resource.text,'hello\n');
});
test('fail closed for hash mismatch, symbolic link and forbidden REST access',async()=>{
 for(const opts of [{mode:'120000'},{content:'d29ybGQK'},{status:403},{status:302}]){
   const {run}=setup(opts);assert.deepEqual(await (await run()).json(),failure);
 }
});
test('fallback disabled, lockdown, wrong request id and unrelated errors never contact REST',async()=>{
 for(const opts of [{disabled:true},{lockdown:true},{error:{...failure,id:8}},{error:{...failure,result:{isError:true,content:[{type:'text',text:'Forbidden'}]}}}]){
   const {run,urls}=setup(opts);await (await run()).text();assert.equal(urls.length,1);
 }
});

test('CR-only SSE is repaired with an intact event boundary',async()=>{
 const {run}=setup({sse:true,crOnly:true});const text=await (await run()).text();
 assert.match(text,/id: 9\r/);
 const data=text.split('\r').find(x=>x.startsWith('data: '))!;
 assert.equal(JSON.parse(data.slice(6)).result.content[1].resource.text,'hello\n');
});

test('uses default branch without a supplied ref',async()=>{
 const {run,urls}=setup({request:{...requestBody,params:{...requestBody.params,arguments:{owner:'example',repo:'repo',path:'README.md'}}}});
 const x=await (await run()).json() as any;assert.equal(x.result.content[1].resource.text,'hello\n');assert.equal(urls.length,6);
});
test('successful upstream response, SHA-1 errors and traversal requests stay unchanged',async()=>{
 const good={jsonrpc:'2.0',id:7,result:{content:[{type:'text',text:'success'}]}};
 const sha1={...failure,result:{...failure.result,content:[{type:'text',text:failure.result.content[0]!.text.replace(sha,'a'.repeat(40))}]}};
 for(const options of [{error:good},{error:sha1},{request:{...requestBody,params:{...requestBody.params,arguments:{owner:'example',repo:'repo',path:'../README.md'}}}},{request:{...requestBody,params:{...requestBody.params,name:'create_or_update_file'}}}]){
   const {run,urls}=setup(options);assert.deepEqual(await (await run()).json(),options.error??failure);assert.equal(urls.length,1);
 }
});
