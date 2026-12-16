import test from 'node:test';import assert from 'node:assert/strict';
import {withHeartbeat} from '../src/sse.ts';
const enc=new TextEncoder(),dec=new TextDecoder();
test('idle heartbeat only between complete events, including fragmented CRLF',async()=>{
 let c!:ReadableStreamDefaultController<Uint8Array>;
 const s=new ReadableStream<Uint8Array>({start(x){c=x}});
 const r=withHeartbeat(s,15).getReader();
 c.enqueue(enc.encode('data: {"x":'));assert.equal(dec.decode((await r.read()).value),'data: {"x":');
 const pending=r.read();await new Promise(r=>setTimeout(r,40));c.enqueue(enc.encode('1}\r\n\r'));
 assert.equal(dec.decode((await pending).value),'1}\r\n\r');
 assert.equal(dec.decode((await r.read()).value),'\n: keep-alive\n\n');
 const next=r.read();c.enqueue(enc.encode('\n'));
 assert.equal(dec.decode((await next).value),'\n');
 assert.equal(dec.decode((await r.read()).value),': keep-alive\n\n');
 c.close();assert.equal((await r.read()).done,true);
});
test('cancel downstream cancels pending upstream',async()=>{
 let canceled=false;
 const s=new ReadableStream<Uint8Array>({cancel(){canceled=true}});
 const r=withHeartbeat(s,10).getReader();assert.equal(dec.decode((await r.read()).value),': keep-alive\n\n');
 await r.cancel();assert.equal(canceled,true);
});
test('preserves bytes across all split positions; strips only initial BOM',async()=>{
 const data=enc.encode('\ufeffid: 1\r\ndata: {"text":"кот"}\r\n\r\n');
 for(let i=1;i<data.length;i++){
  const s=new ReadableStream<Uint8Array>({start(c){c.enqueue(data.slice(0,i));c.enqueue(data.slice(i));c.close()}});
  assert.equal(await new Response(withHeartbeat(s,10000)).text(),'id: 1\r\ndata: {"text":"кот"}\r\n\r\n');
 }
});
test('upstream error propagated',async()=>{
 const s=new ReadableStream<Uint8Array>({start(c){c.error(new Error('broken'))}});
 await assert.rejects(new Response(withHeartbeat(s,10)).text(),/broken/);
});
test('slow consumer does not accumulate heartbeat messages',async()=>{
 const s=new ReadableStream<Uint8Array>();
 const r=withHeartbeat(s,15).getReader();await new Promise(r=>setTimeout(r,70));
 assert.equal(dec.decode((await r.read()).value),': keep-alive\n\n');
 let settled=false;const next=r.read().then(v=>{settled=true;return v});await new Promise(r=>setTimeout(r,2));assert.equal(settled,false);await next;await r.cancel();
});
test('CR-only blank line permits idle heartbeat without altering event semantics',async()=>{
 let c!:ReadableStreamDefaultController<Uint8Array>;
 const s=new ReadableStream<Uint8Array>({start(x){c=x}});
 const r=withHeartbeat(s,10).getReader();c.enqueue(enc.encode('data: x\r\r'));
 assert.equal(dec.decode((await r.read()).value),'data: x\r\r');
 const result=await Promise.race([r.read(),new Promise<never>((_,reject)=>setTimeout(()=>reject(Error('missing heartbeat after CR boundary')),100))]);
 assert.equal(dec.decode(result.value),'\n: keep-alive\n\n');c.close();await r.cancel();
});
