// Opt-in compatibility fix for github/github-mcp-server#4066.
// Never replace a permission error or serve unverified, dereferenced content.
type Obj=Record<string,unknown>;
const obj=(x:unknown):x is Obj=>typeof x==='object'&&x!==null&&!Array.isArray(x);
const hex=(x:unknown):x is string=>typeof x==='string'&&/^[a-f0-9]{64}$/i.test(x);
const name=(x:unknown):x is string=>typeof x==='string'&&/^[A-Za-z0-9_.-]{1,100}$/.test(x)&&x!=='.'&&x!=='..';
const enc=new TextEncoder();
const maxFrame=512*1024, maxBlob=1024*1024, maxREST=4*1024*1024, restTimeoutMs=15000;
const HEXDIGITS='0123456789abcdef';
function toHex(bytes:Uint8Array){let out='';for(const b of bytes)out+=HEXDIGITS[b>>4]!+HEXDIGITS[b&15]!;return out;}
export type Call={id:string|number,owner:string,repo:string,path:string[],ref?:string,structured:boolean};
export function candidate(x:unknown,headers:Headers):Call|undefined{
  if(headers.has('x-mcp-lockdown'))return;
  if(!obj(x)||x.jsonrpc!=='2.0'||(typeof x.id!=='string'&&typeof x.id!=='number')||x.method!=='tools/call'||!obj(x.params)||x.params.name!=='get_file_contents'||!obj(x.params.arguments))return;
  const a=x.params.arguments;
  if(!name(a.owner)||!name(a.repo)||typeof a.path!=='string'||a.path.length>2048)return;
  // Do not interpret paths containing dot segments, escapes or control characters.
  const path=a.path.replace(/^\//,'').split('/');
  if(path.length>16||path.some(p=>!p||p==='.'||p==='..'||/[\\%\x00-\x1f\x7f]/.test(p)))return;
  if(a.sha!==undefined&&!hex(a.sha))return;
  if(a.ref!==undefined&&(typeof a.ref!=='string'||a.ref.length>512||!a.ref||/[\\%\x00-\x20\x7f]/.test(a.ref)||a.ref.split('/').some(p=>!p||p==='.'||p==='..')))return;
  const meta=obj(x.params._meta)?x.params._meta:undefined;
  const metaVersion=meta&&typeof meta['io.modelcontextprotocol/protocolVersion']==='string'?meta['io.modelcontextprotocol/protocolVersion']:undefined;
  const version=metaVersion??headers.get('mcp-protocol-version')??undefined;
  const structured=typeof version==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(version)&&version>='2026-07-28';
  return {id:x.id,owner:a.owner,repo:a.repo,path,ref:(a.sha??a.ref) as string|undefined,structured};
}
function requireOK(ok:unknown):asserts ok {if(!ok)throw new Error('Unverified GitHub response');}
async function boundedJSON(response:Response):Promise<Obj>{
  if(response.status!==200||!response.body){const status=response.status;void response.body?.cancel().catch(()=>{});throw new Error('GitHub REST '+status);}
  const reader=response.body.getReader(), chunks:Uint8Array[]=[];let total=0;
  try{
    while(true){const {done,value}=await reader.read();if(done)break;total+=value.length;if(total>maxREST){void reader.cancel().catch(()=>{});throw new Error('GitHub REST response too large');}chunks.push(value);}
  }finally{reader.releaseLock();}
  const b=new Uint8Array(total);let offset=0;for(const c of chunks){b.set(c,offset);offset+=c.length;}
  const value:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(b));requireOK(obj(value));return value;
}
async function verifiedFile(call:Call,expected:string,fetcher:typeof fetch,authorization:string,signal:AbortSignal){
  const abort=new AbortController();
  const cancel=()=>{try{abort.abort(signal.reason);}catch{}};
  if(signal.aborted)cancel();else signal.addEventListener('abort',cancel,{once:true});
  const timer=setTimeout(()=>{try{abort.abort();}catch{}},restTimeoutMs);
  const base='https://api.github.com/repos/'+encodeURIComponent(call.owner)+'/'+encodeURIComponent(call.repo);
  const get=async(path:string)=>boundedJSON(await fetcher(base+path,{method:'GET',headers:{authorization,accept:'application/vnd.github+json','user-agent':'Niron-Pounce'},redirect:'manual',signal:abort.signal}));
  try{
    let ref=call.ref;
    if(!ref){const repo=await get('');requireOK(typeof repo.default_branch==='string'&&repo.default_branch.length>0&&repo.default_branch.length<=512);ref='refs/heads/'+repo.default_branch;}
    // Resolve an exact ref first, then pin to its immutable commit SHA.
    if(!/^[a-f0-9]{64}$/i.test(ref)){
      const qualified=ref.startsWith('refs/')?ref:ref.startsWith('heads/')||ref.startsWith('tags/')?'refs/'+ref:'refs/heads/'+ref;
      const parts=qualified.slice(5).split('/');
      requireOK(parts.length>=2&&parts.every(p=>p&&p!=='.'&&p!=='..'));
      const reference=await get('/git/ref/'+parts.map(encodeURIComponent).join('/'));
      requireOK(reference.ref===qualified&&obj(reference.object)&&hex(reference.object.sha));
      let target=reference.object;
      for(let i=0;target.type==='tag'&&i<4;i++){
        const tag=await get('/git/tags/'+target.sha);
        requireOK(tag.sha===target.sha&&obj(tag.object)&&hex(tag.object.sha));target=tag.object;
      }
      requireOK(target.type==='commit'&&hex(target.sha));ref=target.sha;
    }
    const commit=await get('/commits/'+encodeURIComponent(ref));
    requireOK(hex(commit.sha)&&obj(commit.commit)&&obj(commit.commit.tree)&&hex(commit.commit.tree.sha));
    if(hex(ref))requireOK(commit.sha.toLowerCase()===ref.toLowerCase());
    let treeSha=commit.commit.tree.sha;
    for(let i=0;i<call.path.length;i++){
      const tree=await get('/git/trees/'+treeSha);
      requireOK(hex(tree.sha)&&tree.sha.toLowerCase()===treeSha.toLowerCase()&&tree.truncated===false&&Array.isArray(tree.tree));
      const found=tree.tree.filter((v:unknown)=>obj(v)&&v.path===call.path[i]);requireOK(found.length===1);
      const entry:unknown=found[0];requireOK(obj(entry)&&hex(entry.sha));
      if(i<call.path.length-1){requireOK(entry.type==='tree'&&entry.mode==='040000');treeSha=entry.sha;}
      else requireOK(entry.type==='blob'&&['100644','100755'].includes(String(entry.mode))&&entry.sha.toLowerCase()===expected.toLowerCase());
    }
    // The Contents API gives the authoritative size and download URL without
    // forcing the proxy to buffer a large blob. It also lets modern clients
    // receive a ResourceLink instead of a duplicated body in structuredContent.
    const contentsPath='/contents/'+call.path.map(encodeURIComponent).join('/')+'?ref='+encodeURIComponent(commit.sha);
    const contents=await get(contentsPath);
    requireOK(contents.type==='file'&&hex(contents.sha)&&contents.sha.toLowerCase()===expected.toLowerCase()&&typeof contents.size==='number'&&Number.isInteger(contents.size)&&contents.size>=0);
    const maxInline=call.structured?512*1024:1024*1024;
    if(contents.size>=maxInline){
      requireOK(typeof contents.download_url==='string'&&contents.download_url.length>0);
      const blocks=[
        {type:'text',text:'successfully downloaded file (SHA: '+expected+') — verified by Pounce'},
        {type:'resource_link',uri:contents.download_url,name:call.path.join('/'),title:call.path.join('/'),size:contents.size}
      ];
      return {isError:false,content:blocks,...(call.structured?{structuredContent:{content:blocks}}:{})};
    }
    const blob=await get('/git/blobs/'+expected);
    requireOK(hex(blob.sha)&&blob.sha.toLowerCase()===expected.toLowerCase()&&blob.encoding==='base64'&&typeof blob.content==='string'&&typeof blob.size==='number'&&Number.isInteger(blob.size)&&blob.size>=0&&blob.size<maxBlob);
    const b64=blob.content.replace(/[\r\n]/g,'');
    requireOK(b64.length<=Math.ceil(maxBlob/3)*4&&b64.length%4===0&&/^[A-Za-z0-9+/]*={0,2}$/.test(b64));
    const binary=atob(b64);requireOK(binary.length===blob.size);
    const prefix=enc.encode('blob '+binary.length+'\0'), data=new Uint8Array(prefix.length+binary.length);
    data.set(prefix);for(let i=0;i<binary.length;i++)data[prefix.length+i]=binary.charCodeAt(i);
    const digest=toHex(new Uint8Array(await crypto.subtle.digest('SHA-256',data)));
    requireOK(digest===expected.toLowerCase()&&!abort.signal.aborted);
    const uri='repo://'+call.owner+'/'+call.repo+'/sha/'+commit.sha+'/contents/'+call.path.map(encodeURIComponent).join('/');
    const content=data.subarray(prefix.length);
    let text:string|undefined;
    try{if(!content.some(x=>x<32&&x!==9&&x!==10&&x!==13))text=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(content);}catch{/* binary */}
    const resource=text!==undefined?{uri,mimeType:'text/plain',text}:{uri,mimeType:'application/octet-stream',blob:b64};
    // Mirror the official success message so write clients can extract the
    // current blob SHA, not the commit SHA from the resource URI.
    const kind=content.length===0?'empty':text!==undefined?'text':'binary';
    const blocks=[{type:'text',text:'successfully downloaded '+kind+' file (SHA: '+expected+') — verified by Pounce'},{type:'resource',resource}];
    return {isError:false,content:blocks,...(call.structured?{structuredContent:{content:blocks}}:{})};
  }finally{clearTimeout(timer);signal.removeEventListener('abort',cancel);}
}
type Diag={reason?:string};
async function repair(raw:string,call:Call,fetcher:typeof fetch,auth:string,signal:AbortSignal,diag:Diag):Promise<string|undefined>{
  let x:unknown;
  try{x=JSON.parse(raw);}catch{diag.reason='parse';return;}
  if(!obj(x)||x.jsonrpc!=='2.0'||x.id!==call.id||Object.keys(x).some(k=>!['jsonrpc','id','result'].includes(k))||!obj(x.result)||x.result.isError!==true||Object.keys(x.result).some(k=>!['isError','content'].includes(k)&&!(k==='structuredContent'&&call.structured&&(x.result as Obj).structuredContent===null))||!Array.isArray(x.result.content)||x.result.content.length!==1){diag.reason='shape';return;}
  const c:unknown=x.result.content[0];if(!obj(c)||c.type!=='text'||typeof c.text!=='string'||Object.keys(c).some(k=>!['type','text'].includes(k))){diag.reason='content-shape';return;}
  const m=/^failed to inspect repository file: contents API returned malformed Git blob SHA "([a-fA-F0-9]{64})"$/.exec(c.text);if(!m){diag.reason='pattern';return;}
  try{
    const out=await verifiedFile(call,m[1]!,fetcher,auth,signal);
    return JSON.stringify({...x,result:out});
  }catch(e){diag.reason='rest:'+(e instanceof Error?e.message:String(e)).replace(/[^ -~]/g,'').slice(0,120);return;}
}
function annotate(raw:string,sse:boolean,note:string):string|undefined{
  try{
    if(!sse){
      const x:unknown=JSON.parse(raw);
      if(!obj(x)||!obj(x.result)||!Array.isArray(x.result.content))return;
      const c:unknown=x.result.content[0];
      if(!obj(c)||c.type!=='text'||typeof c.text!=='string'||!c.text.includes('malformed Git blob SHA'))return;
      return JSON.stringify({...x,result:{...x.result,content:[{...c,text:c.text+'\n'+note}]}});
    }
    const lines=raw.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g)?.filter(Boolean)??[];
    let changed=false;
    const out=lines.map(l=>{
      if(!/^data(?::|\r|\n)/.test(l))return l;
      const eol=l.match(/(?:\r\n|\n|\r)$/)?.[0]??'\n';
      const body=l.replace(/\r?\n$|\r$/,'').replace(/^data:? ?/,'');
      if(!body.includes('malformed Git blob SHA'))return l;
      const marked=annotate(body,false,note);
      if(marked===undefined)return l;
      changed=true;return 'data: '+marked+eol;
    });
    return changed?out.join(''):undefined;
  }catch{return;}
}
// Only candidate tool responses are inspected. Oversized or unrecognized frames
// pass through byte-for-byte; no buffering of the rest of the stream. The frame
// buffer is allocated on demand so ordinary traffic pays no 512 KiB cost.
// With diagnose enabled, an eligible-but-unrepaired error gains a short
// [pounce:fallback:<reason>] suffix so a deployment can be debugged end to end.
export function repairStream(source:ReadableStream<Uint8Array>,sse:boolean,call:Call|undefined,fetcher:typeof fetch,auth:string,signal:AbortSignal,diagnose=false){
  let pending:Uint8Array|undefined,length=0,passthrough=false,repaired=false;
  let line=false,cr=false,afterBoundaryCR=false;
  const diag:Diag={};
  async function transformFrame(frame:Uint8Array):Promise<Uint8Array>{
    if(repaired)return frame;
    try{
      const raw=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(frame);
      if(!call){
        if(!diagnose)return frame;
        const marked=annotate(raw,sse,'[pounce:fallback:ineligible]');
        return marked===undefined?frame:enc.encode(marked);
      }
      if(!sse){
        diag.reason=undefined;
        const result=await repair(raw,call,fetcher,auth,signal,diag);
        if(result!==undefined){repaired=true;return enc.encode(result);}
        if(diagnose&&diag.reason){const marked=annotate(raw,false,'[pounce:fallback:'+diag.reason+']');if(marked!==undefined)return enc.encode(marked);}
        return frame;
      }
      // Preserve id/event/comments and their line endings; replace only data.
      const lines=raw.match(/[^\r\n]*(?:\r\n|\n|\r|$)/g)?.filter(Boolean)??[];
      const data=lines.filter(l=>/^data(?::|\r|\n)/.test(l));
      if(!data.length)return frame;
      diag.reason=undefined;
      const result=await repair(data.map(l=>l.replace(/\r?\n$|\r$/,'').replace(/^data:? ?/,'')).join('\n'),call,fetcher,auth,signal,diag);
      if(result===undefined){
        if(diagnose&&diag.reason){const marked=annotate(raw,true,'[pounce:fallback:'+diag.reason+']');if(marked!==undefined)return enc.encode(marked);}
        return frame;
      }
      repaired=true;let inserted=false;
      return enc.encode(lines.map(l=>{if(!/^data(?::|\r|\n)/.test(l))return l;if(inserted)return '';inserted=true;return 'data: '+result+(l.match(/(?:\r\n|\n|\r)$/)?.[0]??'\n');}).join(''));
    }catch{return frame;}
  }
  return source.pipeThrough(new TransformStream<Uint8Array,Uint8Array>({
    async transform(chunk,controller){
      if(passthrough||repaired){controller.enqueue(chunk);return;}
      if(!pending)pending=new Uint8Array(maxFrame);
      const buf=pending;
      for(let i=0;i<chunk.length;i++){
        if(length===maxFrame){controller.enqueue(buf.slice(0,length));controller.enqueue(chunk.subarray(i));passthrough=true;return;}
        const byte=chunk[i]!;
        if(sse&&cr&&byte===10){
          cr=false;if(afterBoundaryCR){afterBoundaryCR=false;controller.enqueue(chunk.subarray(i,i+1));}else buf[length++]=byte;
          continue;
        }
        cr=false;afterBoundaryCR=false;
        buf[length++]=byte;
        if(!sse)continue;
        if(byte===13||byte===10){
          cr=byte===13;const boundary=!line;line=false;
          if(boundary){controller.enqueue(await transformFrame(buf.slice(0,length)));length=0;afterBoundaryCR=cr;if(repaired&&i+1<chunk.length){controller.enqueue(chunk.subarray(i+1));return;}}
        }else line=true;
      }
    },
    async flush(controller){if(length&&pending){const frame=pending.slice(0,length);controller.enqueue(sse?frame:await transformFrame(frame));}length=0;}
  }));
}
