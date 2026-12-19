import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {request} from 'node:http';
import {createLocalServer} from '../src/local.ts';
test('real loopback HTTP bridge handles POST and rejects DNS rebinding Host',async()=>{
 const server=createLocalServer(async r=>new Response(await r.text(),{headers:{'mcp-session-id':'s'}}));
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const address=server.address();assert.ok(address&&typeof address!=='string');
 const url='http://127.0.0.1:'+address.port+'/mcp';
 try{
 const r=await fetch(url,{method:'POST',body:'test'});assert.equal(await r.text(),'test');assert.equal(r.headers.get('mcp-session-id'),'s');
 const code=await new Promise<number>((resolve,reject)=>{const req=request(url,{headers:{host:'evil.example'}},res=>{res.resume();resolve(res.statusCode!)});req.on('error',reject);req.end()});assert.equal(code,403);
 }finally{server.closeAllConnections();server.close();}
});
test('disconnect cancels in-flight response',async()=>{
 let canceled!:()=>void;const done=new Promise<void>(r=>{canceled=r});
 const server=createLocalServer(async ()=>new Response(new ReadableStream<Uint8Array>({start(c){c.enqueue(new TextEncoder().encode('hello'))},cancel(){canceled()}})));
 server.listen(0,'127.0.0.1');await once(server,'listening');const a=server.address();assert.ok(a&&typeof a!=='string');
 try{
 const r=await fetch('http://127.0.0.1:'+a.port+'/mcp');const reader=r.body!.getReader();await reader.read();await reader.cancel();await Promise.race([done,new Promise((_,reject)=>setTimeout(()=>reject(Error('not canceled')),1000))]);
 }finally{server.closeAllConnections();server.close();}
});
test('oversized chunked request returns 413 rather than resetting socket',async()=>{
 const {createProxy}=await import('../src/proxy.ts');
 const server=createLocalServer(createProxy({maxBodyBytes:8,fetcher:async()=>{throw Error('must not fetch')}}));
 server.listen(0,'127.0.0.1');await once(server,'listening');const a=server.address();assert.ok(a&&typeof a!=='string');
 try{
 const code=await new Promise<number>((resolve,reject)=>{
  const req=request('http://127.0.0.1:'+a.port+'/mcp',{method:'POST',headers:{authorization:'Bearer test','content-type':'application/json'}},res=>{res.resume();resolve(res.statusCode!)});
  req.setTimeout(500,()=>req.destroy(new Error('request timeout')));req.on('error',reject);req.write('{"long":');req.end('true}');
 });
 assert.equal(code,413);
 }finally{server.closeAllConnections();server.close();}
});
test('allowed hosts and trusted proxy headers are opt-in',async()=>{
 const server=createLocalServer(async r=>new Response('ok'),{allowedHosts:['proxy.example'],trustProxy:true});
 server.listen(0,'127.0.0.1');await once(server,'listening');const a=server.address();assert.ok(a&&typeof a!=='string');
 const url='http://127.0.0.1:'+a.port+'/mcp';
 const status=(headers:Record<string,string>)=>new Promise<number>((resolve,reject)=>{const req=request(url,{headers},res=>{res.resume();resolve(res.statusCode!)});req.on('error',reject);req.end()});
 try{
  assert.equal(await status({host:'proxy.example'}),200);
  assert.equal(await status({host:'evil.example'}),403);
  assert.equal(await status({host:'127.0.0.1:'+a.port,'x-forwarded-host':'proxy.example'}),200);
  assert.equal(await status({host:'127.0.0.1:'+a.port,'x-forwarded-host':'evil.example'}),403);
 }finally{server.closeAllConnections();server.close();}
});
