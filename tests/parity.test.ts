import test from 'node:test';
import assert from 'node:assert/strict';
import {createProxy} from '../src/proxy.ts';
const auth={authorization:'Bearer test-token','content-type':'application/json'};
const post=(path:string,body:string,headers:Record<string,string>={})=>new Request('http://localhost'+path,{method:'POST',headers:{...auth,...headers},body});

test('toolset and read-only URL variants map to the matching upstream URL',async()=>{
  const seen:string[]=[];
  const p=createProxy({normalize:false,fetcher:async(url)=>{seen.push(String(url));return new Response(null,{status:202});}});
  const body='{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
  for(const path of ['/mcp','/mcp/','/mcp/readonly','/mcp/insiders','/mcp/readonly/insiders','/mcp/x/all','/mcp/x/issues/readonly','/mcp/x/all/insiders'])await p(post(path,body));
  assert.deepEqual(seen,[
    'https://api.githubcopilot.com/mcp/',
    'https://api.githubcopilot.com/mcp/',
    'https://api.githubcopilot.com/mcp/readonly',
    'https://api.githubcopilot.com/mcp/insiders',
    'https://api.githubcopilot.com/mcp/readonly/insiders',
    'https://api.githubcopilot.com/mcp/x/all',
    'https://api.githubcopilot.com/mcp/x/issues/readonly',
    'https://api.githubcopilot.com/mcp/x/all/insiders'
  ]);
  for(const bad of ['/mcp/unknown','/mcp/x/','/mcp/x/a%2Fb','/mcp/readonly/x','/mcp-bad']){
    assert.equal((await p(post(bad,body))).status,404,bad);
  }
});

test('the features query parameter is forwarded, any other query is rejected',async()=>{
  const seen:string[]=[];
  const p=createProxy({normalize:false,fetcher:async(url)=>{seen.push(String(url));return new Response(null,{status:202});}});
  const body='{"jsonrpc":"2.0","id":1,"method":"tools/list"}';
  assert.equal((await p(post('/mcp?features=insiders',body))).status,202);
  assert.equal(seen[0],'https://api.githubcopilot.com/mcp/?features=insiders');
  assert.equal((await p(post('/mcp?token=secret',body))).status,400);
  assert.equal((await p(post('/mcp?features=a&token=b',body))).status,400);
});

test('Mcp-Method and Mcp-Name are projected from the body when the client omits them',async()=>{
  let seen=new Headers();
  const p=createProxy({fetcher:async(_,init)=>{seen=new Headers(init?.headers);return new Response(null,{status:202});}});
  await p(post('/mcp','{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"get_file_contents","arguments":{"owner":"a","repo":"b"}}}'));
  assert.equal(seen.get('mcp-method'),'tools/call');
  assert.equal(seen.get('mcp-name'),'get_file_contents');
  await p(post('/mcp','{"jsonrpc":"2.0","id":3,"method":"resources/read","params":{"uri":"repo://a/b/README.md"}}'));
  assert.equal(seen.get('mcp-name'),'repo://a/b/README.md');
  await p(post('/mcp','{"jsonrpc":"2.0","id":4,"method":"tools/list"}',{'mcp-method':'custom'}));
  assert.equal(seen.get('mcp-method'),'custom');
  assert.equal(seen.get('mcp-name'),null);
});

test('exclude-tools and feature headers reach upstream unchanged',async()=>{
  let seen=new Headers();
  const p=createProxy({fetcher:async(_,init)=>{seen=new Headers(init?.headers);return new Response(null,{status:202});}});
  await p(post('/mcp','{"jsonrpc":"2.0","id":5,"method":"tools/list"}',{'x-mcp-exclude-tools':'delete_repository,merge_pull_request','x-mcp-features':'insiders'}));
  assert.equal(seen.get('x-mcp-exclude-tools'),'delete_repository,merge_pull_request');
  assert.equal(seen.get('x-mcp-features'),'insiders');
});

test('a pinned protocol version also rewrites the _meta value the upstream prefers',async()=>{
  let sent='';
  const p=createProxy({protocolVersion:'2025-11-25',normalize:false,fetcher:async(_,init)=>{
    assert.equal(new Headers(init?.headers).get('mcp-protocol-version'),'2025-11-25');
    sent=new TextDecoder().decode(init?.body as Uint8Array);
    return new Response(null,{status:202});
  }});
  await p(post('/mcp','{"jsonrpc":"2.0","id":6,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28"}}}'));
  assert.match(sent,/"io\.modelcontextprotocol\/protocolVersion":"2025-11-25"/);
  assert.ok(!sent.includes('2026-07-28'));
});

test('early SSE keep-alive does not need a session id, skips initialize and notifications',async()=>{
  let release!:()=>void;
  const slow=new Promise<void>(resolve=>{release=resolve});
  const p=createProxy({heartbeatMs:5,fetcher:async()=>{await slow;return new Response('{"jsonrpc":"2.0","id":7,"result":{}}',{headers:{'content-type':'application/json'}});}});
  const sse=await p(post('/mcp','{"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"x"}}',{accept:'application/json, text/event-stream'}));
  assert.equal(sse.headers.get('content-type'),'text/event-stream; charset=utf-8');
  const reader=sse.body!.getReader();
  const first=await reader.read();
  assert.match(new TextDecoder().decode(first.value),/keep-alive/);
  release();
  let rest='';
  for(;;){const chunk=await reader.read();if(chunk.done)break;rest+=new TextDecoder().decode(chunk.value);}
  assert.match(rest,/"result":\{\}/);
  const init=await p(post('/mcp','{"jsonrpc":"2.0","id":8,"method":"initialize","params":{"protocolVersion":"2025-06-18"}}',{accept:'text/event-stream'}));
  assert.equal(init.headers.get('content-type'),'application/json');
  const notify=await p(post('/mcp','{"jsonrpc":"2.0","method":"notifications/initialized"}',{accept:'text/event-stream'}));
  assert.equal(notify.headers.get('content-type'),'application/json');
});

test('an empty upstream answer becomes a JSON-RPC error frame, not an empty object',async()=>{
  const p=createProxy({heartbeatMs:50,fetcher:async()=>new Response(null,{status:200})});
  const r=await p(post('/mcp','{"jsonrpc":"2.0","id":9,"method":"tools/call","params":{"name":"x"}}',{accept:'text/event-stream'}));
  const text=await r.text();
  assert.match(text,/"id":9/);
  assert.match(text,/empty upstream response/);
});
