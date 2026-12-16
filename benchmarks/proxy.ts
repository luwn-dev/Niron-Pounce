import {performance} from 'node:perf_hooks';
import {createProxy} from '../src/proxy.ts';
const upstream:typeof fetch=async()=>new Response('{"jsonrpc":"2.0","id":1,"result":{}}',{headers:{'content-type':'application/json'}});
const proxy=createProxy({fetcher:upstream});
const body=JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name:'get_file_contents',arguments:{owner:'example',repo:'repo'}}});
const req=()=>new Request('http://127.0.0.1/mcp',{method:'POST',headers:{authorization:'Bearer benchmark','content-type':'application/json'},body});
async function run(label:string,fn:()=>Promise<Response>){
 const samples:number[]=[];
 for(let i=0;i<11000;i++){
  const t=performance.now();const r=await fn();await r.arrayBuffer();
  if(i>=1000)samples.push(performance.now()-t);
 }
 samples.sort((a,b)=>a-b);
 console.log(label,JSON.stringify({n:samples.length,p50_ms:samples[4999],p95_ms:samples[9499],p99_ms:samples[9899]}));
}
await run('mock direct',()=>upstream('https://api.githubcopilot.com/mcp/'));
await run('Pounce mock',()=>proxy(req()));
