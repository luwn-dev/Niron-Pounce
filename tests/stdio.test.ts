import test from 'node:test';
import assert from 'node:assert/strict';
import {createBridge,ssePayloads} from '../src/stdio.ts';

test('sse payload extraction drops keep-alive comments',()=>{
  assert.deepEqual(ssePayloads(': keep-alive\n\ndata: {"a":1}\n\ndata: second\n\n'),['{"a":1}','second']);
  assert.deepEqual(ssePayloads(': keep-alive\n\n'),[]);
});

test('stdio bridge forwards JSON and keeps session id and protocol version',async()=>{
  const seen:string[]=[];
  const out:string[]=[];
  const bridge=createBridge({token:'t',write:(chunk)=>out.push(chunk),handler:async(request)=>{
    seen.push((request.headers.get('mcp-session-id')??'-')+'/'+(request.headers.get('mcp-protocol-version')??'-'));
    return new Response('{"jsonrpc":"2.0","id":1,"result":{}}',{headers:{'content-type':'application/json','mcp-session-id':'s1'}});
  }});
  await bridge.send('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}');
  await bridge.send('{"jsonrpc":"2.0","id":2,"method":"tools/list"}');
  assert.deepEqual(seen,['-/2025-06-18','s1/2025-06-18']);
  assert.equal(out.length,2);
});

test('stdio bridge unwraps an SSE body into JSON-RPC lines',async()=>{
  const out:string[]=[];
  const bridge=createBridge({token:'t',write:(chunk)=>out.push(chunk),handler:async()=>new Response(': keep-alive\n\ndata: {"jsonrpc":"2.0","id":3,"result":{"ok":true}}\n\n',{headers:{'content-type':'text/event-stream'}})});
  await bridge.send('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"x","arguments":{}}}');
  assert.deepEqual(out,['{"jsonrpc":"2.0","id":3,"result":{"ok":true}}\n']);
});

test('stdio bridge reports upstream failures instead of hanging',async()=>{
  const out:string[]=[];
  const bridge=createBridge({token:'t',write:(chunk)=>out.push(chunk),handler:async()=>{throw new Error('connection reset');}});
  await bridge.send('{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{}}');
  assert.equal(out.length,1);
  const message=JSON.parse(out[0]!) as {id:unknown;error:{message:string}};
  assert.equal(message.id,7);
  assert.match(message.error.message,/upstream unavailable/);
});

test('stdio bridge forwards an upstream JSON-RPC error body unchanged',async()=>{
  const out:string[]=[];
  const body='{"jsonrpc":"2.0","id":9,"error":{"code":-32602,"message":"bad params"}}';
  const bridge=createBridge({token:'t',write:(chunk)=>out.push(chunk),handler:async()=>new Response(body,{status:400,headers:{'content-type':'application/json'}})});
  await bridge.send('{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{}}');
  assert.deepEqual(out,[body+'\n']);
});
