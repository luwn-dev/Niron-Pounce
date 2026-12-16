import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import assert from 'node:assert/strict';
const enc=new TextEncoder();
const mf=new Miniflare(convertV4MiniflareOptions({modules:true,scriptPath:'dist/index.js',compatibilityDate:'2026-12-16',bindings:{POUNCE_HEARTBEAT_MS:'15'},outboundService:async request=>{
 assert.equal(request.url,'https://api.githubcopilot.com/mcp/');
 assert.equal(request.headers.get('authorization'),'Bearer mock-only');
 assert.equal(request.headers.get('mcp-param-owner'),'example');
 const body=await request.json();assert.equal(body.params.arguments.repo,'repo');
 return new Response(new ReadableStream({start(c){c.enqueue(enc.encode('data: {"ok":'));setTimeout(()=>{c.enqueue(enc.encode('true}\n\n'));setTimeout(()=>c.close(),70)},40)}}),{headers:{'content-type':'text/event-stream','mcp-session-id':'s'}});
}}));
try{
 const health=await mf.dispatchFetch('http://localhost/health');assert.equal(health.status,200);
 const res=await mf.dispatchFetch('http://localhost/mcp',{method:'POST',headers:{authorization:'Bearer mock-only','content-type':'application/json'},body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{arguments:{owner:'example',repo:'repo'}}})});
 assert.equal(res.status,200);assert.equal(res.headers.get('mcp-session-id'),'s');
 const text=await res.text();assert.match(text,/^(?:: keep-alive\n\n)*data: \{"ok":true\}\n\n(?:: keep-alive\n\n)+$/);console.log('workerd integration passed');
}finally{await mf.dispose();}
