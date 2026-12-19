import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
const sha=createHash('sha256').update('blob 6\0hello\n').digest('hex');
const commit='1'.repeat(64),tree='2'.repeat(64),base='https://api.github.com/repos/example/repo';
const enc=new TextEncoder();
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:'dist/index.js',compatibilityDate:'2026-12-16',bindings:{POUNCE_HEARTBEAT_MS:'15',POUNCE_SHA256_FALLBACK:'1'},outboundService:async request=>{
 if(request.url.startsWith(base)){
   assert.equal(request.method,'GET');assert.equal(request.headers.get('authorization'),'Bearer mock-only');
   if(request.url===base+'/git/ref/heads/main')return Response.json({ref:'refs/heads/main',object:{type:'commit',sha:commit}});
   if(request.url===base+'/commits/'+commit)return Response.json({sha:commit,commit:{tree:{sha:tree}}});
   if(request.url===base+'/git/trees/'+tree)return Response.json({sha:tree,truncated:false,tree:[{path:'README.md',type:'blob',mode:'100644',sha}]});
   if(request.url===base+'/contents/README.md?ref='+commit)return Response.json({type:'file',sha,size:6,download_url:'https://raw.githubusercontent.com/example/repo/'+commit+'/README.md?token=test'});
   if(request.url===base+'/git/blobs/'+sha)return Response.json({sha,size:6,encoding:'base64',content:'aGVsbG8K'});
   throw Error('unexpected REST route');
 }
 assert.equal(request.url,'https://api.githubcopilot.com/mcp/');
 assert.equal(request.headers.get('authorization'),'Bearer mock-only');
 assert.equal(request.headers.get('mcp-param-owner'),'example');
 const body=await request.json();assert.equal(body.params.arguments.repo,'repo');
 if(body.params.name==='get_file_contents')return Response.json({jsonrpc:'2.0',id:body.id,result:{isError:true,content:[{type:'text',text:`failed to inspect repository file: contents API returned malformed Git blob SHA "${sha}"`}]}});

 return new Response(new ReadableStream({start(c){c.enqueue(enc.encode('data: {"ok":'));setTimeout(()=>{c.enqueue(enc.encode('true}\n\n'));setTimeout(()=>c.close(),70)},40)}}),{headers:{'content-type':'text/event-stream','mcp-session-id':'s'}});
}}));
try{
 const health=await mf.dispatchFetch('http://localhost/health');assert.equal(health.status,200);
 const res=await mf.dispatchFetch('http://localhost/mcp',{method:'POST',headers:{authorization:'Bearer mock-only','content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{arguments:{owner:'example',repo:'repo'}}})});
 assert.equal(res.status,200);assert.equal(res.headers.get('mcp-session-id'),'s');
 const text=await res.text();assert.match(text,/^(?:: keep-alive\n\n)*data: \{"ok":true\}\n\n(?:: keep-alive\n\n)+$/);console.log('workerd integration passed');
 const fixed=await mf.dispatchFetch('http://localhost/mcp',{method:'POST',headers:{authorization:'Bearer mock-only','content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'get_file_contents',arguments:{owner:'example',repo:'repo',path:'README.md',ref:'main'}}})});
 const value=await fixed.json();assert.equal(value.result.isError,false);assert.equal(value.result.content[1].resource.text,'hello\n');console.log('workerd SHA-256 fallback passed');
}finally{await mf.dispose();}
