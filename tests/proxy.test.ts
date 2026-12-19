import test from 'node:test';
import assert from 'node:assert/strict';
import { createProxy } from '../src/proxy.ts';
const auth = {authorization:'Bearer test-token','content-type':'application/json'};
const call = '{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"get_file_contents","arguments":{"owner":"luwn-dev","repo":"Niron-Pounce"}}}';
const request = (path='/mcp', init:RequestInit={}) => new Request('http://localhost'+path,init);
test('normalizes routing without changing exact body or session',async()=>{
 const p=createProxy({fetcher:async(url,init)=>{
 assert.equal(url,'https://api.githubcopilot.com/mcp/');
 const h=new Headers(init?.headers);
 assert.equal(h.get('mcp-param-owner'),'luwn-dev');assert.equal(h.get('mcp-param-repo'),'Niron-Pounce');assert.equal(h.get('authorization'),'Bearer test-token');
 assert.equal(h.get('mcp-session-id'),'session');assert.equal(h.get('mcp-protocol-version'),'2025-11-25');assert.equal(h.get('cookie'),null);assert.equal(h.get('accept-encoding'),'identity');
 assert.equal(new TextDecoder().decode(init?.body as Uint8Array),call);
 return new Response('{"ok":true}',{headers:{'mcp-session-id':'new','content-type':'application/json','set-cookie':'secret=1'}});
 }});
 const res=await p(request('/mcp',{method:'POST',headers:{...auth,'mcp-param-owner':'stale','mcp-session-id':'session','mcp-protocol-version':'2025-11-25',cookie:'secret'},body:call}));
 assert.equal(res.status,200);assert.equal(res.headers.get('mcp-session-id'),'new');assert.equal(res.headers.get('set-cookie'),null);assert.equal(await res.text(),'{"ok":true}');
});
test('routing, auth, origin, methods and size fail closed',async()=>{
 const p=createProxy({maxBodyBytes:32,fetcher:async()=>{throw Error('must not fetch')}});
 assert.equal((await p(request('/mcp-bad'))).status,404);
 assert.equal((await p(request('/mcp',{method:'PUT'}))).status,405);
 assert.equal((await p(request())).status,401);
 assert.equal((await p(request('/mcp',{headers:{...auth,origin:'https://evil.example'}}))).status,403);
 assert.equal((await p(request('/mcp',{method:'POST',headers:auth,body:call}))).status,413);
 assert.equal((await p(request('/mcp',{method:'POST',headers:auth,body:'{'}))).status,400);
 assert.equal((await p(request('/health'))).status,200);
});
test('GET resume and DELETE forward session; empty 202 remains empty',async()=>{
 for(const method of ['GET','DELETE']){
 const p=createProxy({fetcher:async(_,init)=>{assert.equal(init?.method,method);assert.equal(new Headers(init?.headers).get('last-event-id'),'e1');return new Response(null,{status:202})}});
 const r=await p(request('/mcp/', {method,headers:{...auth,'last-event-id':'e1','mcp-session-id':'s'}}));assert.equal(r.status,202);assert.equal(await r.text(),'');
 }
});
test('redirect never followed and upstream failures sanitized',async()=>{
 const p=createProxy({fetcher:async(_,init)=>{assert.equal(init?.redirect,'manual');return new Response(null,{status:302,headers:{location:'https://evil.example'}})}});
 assert.equal((await p(request('/mcp',{headers:auth}))).status,502);
 const q=createProxy({fetcher:async()=>{throw Error('secret-token')}}); const r=await q(request('/mcp',{headers:auth}));assert.equal(r.status,502);assert.ok(!(await r.text()).includes('secret-token'));
});
test('explicit CORS preflight opt-in',async()=>{
 const p=createProxy({allowedOrigin:'https://client.example'});
 const r=await p(request('/mcp',{method:'OPTIONS',headers:{origin:'https://client.example','access-control-request-method':'POST'}}));assert.equal(r.status,204);assert.equal(r.headers.get('access-control-allow-origin'),'https://client.example');
});
test('normalization can be disabled; invalid routing values rejected when enabled',async()=>{
 const p=createProxy({normalize:false,fetcher:async(_,init)=>{assert.equal(new Headers(init?.headers).get('mcp-param-owner'),'manual');return new Response(null,{status:202})}});
 assert.equal((await p(request('/mcp',{method:'POST',headers:{...auth,'mcp-param-owner':'manual'},body:call}))).status,202);
 const q=createProxy({fetcher:async()=>{throw Error('must not fetch')}});
 assert.equal((await q(request('/mcp',{method:'POST',headers:auth,body:call.replace('luwn-dev','bad/owner')}))).status,400);
});
test('timeout aborts fetch without retries',async()=>{
 let count=0;const p=createProxy({headerTimeoutMs:20,fetcher:async(_,init)=>{count++;return new Promise((_,reject)=>init!.signal!.addEventListener('abort',()=>reject(Error('timeout')),{once:true}))}});
 assert.equal((await p(request('/mcp',{headers:auth}))).status,502);assert.equal(count,1);
});
test('a Connection-nominated authorization header is never forwarded',async()=>{
 const p=createProxy({fetcher:async()=>{throw Error('must not fetch')}});
 assert.equal((await p(request('/mcp',{headers:{...auth,connection:'authorization'}}))).status,401);
});
test('streamed body limit also applies with no Content-Length',async()=>{
 const p=createProxy({maxBodyBytes:8,fetcher:async()=>{throw Error('must not fetch')}});
 const body=new ReadableStream<Uint8Array>({start(c){c.enqueue(new TextEncoder().encode('{"long":'));c.enqueue(new TextEncoder().encode('true}'));c.close()}});
 const r=await p(request('/mcp',{method:'POST',headers:auth,body,duplex:'half'} as RequestInit));assert.equal(r.status,413);
});
test('arbitrary Mcp-Param headers are forwarded while owner/repo are normalized',async()=>{
 let seen=new Headers();
 const p=createProxy({fetcher:async(_,init)=>{seen=new Headers(init?.headers);return new Response(null,{status:202});}});
 await p(request('/mcp',{method:'POST',headers:{...auth,'mcp-param-region':'eu'},body:call}));
 assert.equal(seen.get('mcp-param-region'),'eu');
 assert.equal(seen.get('mcp-param-owner'),'luwn-dev');
 assert.equal(seen.get('mcp-param-repo'),'Niron-Pounce');
});
test('legacy discover returns a clean JSON-RPC error without contacting upstream',async()=>{
 let calls=0;
 const p=createProxy({legacyDiscover:true,fetcher:async()=>{calls++;return new Response(null,{status:202});}});
 const r=await p(request('/mcp',{method:'POST',headers:auth,body:'{"jsonrpc":"2.0","id":11,"method":"server/discover"}'}));
 assert.equal(r.status,200);assert.equal(calls,0);
 const value=await r.json() as any;assert.equal(value.id,11);assert.equal(value.error.code,-32601);
});
test('tools/list pagination is aggregated for legacy clients when enabled',async()=>{
 const bodies:string[]=[];
 const p=createProxy({aggregateTools:true,fetcher:async(_,init)=>{
  assert.equal(new Headers(init?.headers).get('authorization'),'Bearer test-token');
  const body=new TextDecoder().decode(init?.body as Uint8Array);bodies.push(body);
  if(bodies.length===1)return Response.json({jsonrpc:'2.0',id:12,result:{tools:[{name:'first'}],nextCursor:'page-2'}});
  return Response.json({jsonrpc:'2.0',id:12,result:{tools:[{name:'second'}]}});
 }});
 const r=await p(request('/mcp',{method:'POST',headers:auth,body:'{"jsonrpc":"2.0","id":12,"method":"tools/list"}'}));
 const value=await r.json() as any;
 assert.deepEqual(value.result.tools.map((t:any)=>t.name),['first','second']);
 assert.equal(value.result.nextCursor,undefined);
 assert.equal(bodies.length,2);
 assert.match(bodies[1]!,/"cursor":"page-2"/);
});
test('auto protocol remembers the upstream version and downgrades later requests',async()=>{
 const seen:string[]=[];
 const p=createProxy({autoProtocol:true,fetcher:async(_,init)=>{
  const h=new Headers(init?.headers);seen.push((h.get('mcp-protocol-version')??'-')+'|'+new TextDecoder().decode(init?.body as Uint8Array));
  return new Response('{"jsonrpc":"2.0","id":13,"result":{}}',{headers:{'content-type':'application/json','mcp-protocol-version':'2025-11-25'}});
 }});
 await p(request('/mcp',{method:'POST',headers:{...auth,'mcp-protocol-version':'2026-07-28'},body:'{"jsonrpc":"2.0","id":13,"method":"tools/list"}'}));
 await p(request('/mcp',{method:'POST',headers:{...auth,'mcp-protocol-version':'2026-07-28'},body:'{"jsonrpc":"2.0","id":14,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'}));
 assert.match(seen[1]!,/^2025-11-25\|/);
 assert.match(seen[1]!,/"io\.modelcontextprotocol\/protocolVersion":"2025-11-25"/);
});
test('auth401 maps explicit upstream credential failures to HTTP 401',async()=>{
 const p=createProxy({auth401:true,fetcher:async()=>Response.json({jsonrpc:'2.0',id:15,result:{isError:true,content:[{type:'text',text:'failed to get user: 401 Bad credentials'}]}})});
 const r=await p(request('/mcp',{method:'POST',headers:auth,body:'{"jsonrpc":"2.0","id":15,"method":"tools/call","params":{"name":"get_me"}}'}));
 assert.equal(r.status,401);assert.equal(r.headers.get('www-authenticate'),'Bearer');
});
test('GET timeout returns 405 instead of hanging when configured',async()=>{
 const p=createProxy({getTimeoutMs:20,headerTimeoutMs:1000,fetcher:async(_,init)=>new Promise((_,reject)=>init!.signal!.addEventListener('abort',()=>reject(Error('timeout')),{once:true}))});
 const r=await p(request('/mcp',{method:'GET',headers:auth}));
 assert.equal(r.status,405);assert.equal(r.headers.get('allow'),'POST, DELETE');
});
test('streamBodies forwards a large body as a stream without parsing it',async()=>{
 let streamed=false;
 const p=createProxy({streamBodies:true,maxBodyBytes:2*1024*1024,fetcher:async(_,init)=>{streamed=init?.body instanceof ReadableStream;return new Response(null,{status:202});}});
 const body='{"jsonrpc":"2.0","id":16,"method":"tools/call","params":{"name":"push_files","arguments":{"owner":"a","repo":"b","files":[{"path":"x","content":"'+'x'.repeat(1024*1024)+'"}]}}}';
 const r=await p(request('/mcp',{method:'POST',headers:{...auth,'content-length':String(body.length)},body}));
 assert.equal(r.status,202);assert.equal(streamed,true);
 const limited=createProxy({streamBodies:true,maxBodyBytes:1024*1024+8,fetcher:async(_,init)=>{
  assert.ok(init?.body instanceof ReadableStream);
  const reader=init.body.getReader();
  for(;;){const {done}=await reader.read();if(done)break;}
  return new Response(null,{status:202});
 }});
 const oversized='x'.repeat(1024*1024+16);
 const limitedResponse=await limited(request('/mcp',{method:'POST',headers:{...auth,'content-length':String(1024*1024+1)},body:oversized}));
 assert.equal(limitedResponse.status,413);
});
