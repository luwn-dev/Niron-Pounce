const heartbeat = new TextEncoder().encode(': keep-alive\n\n');
const heartbeatAfterCR = new TextEncoder().encode('\n: keep-alive\n\n');

/** Serialize upstream bytes and idle comments; one outstanding read, no timer queue. */
export function withHeartbeat(source: ReadableStream<Uint8Array>, ms: number): ReadableStream<Uint8Array> {
  if (ms <= 0) return source;
  const reader = source.getReader();
  let stopped = false, reading = false, hasError = false, error: unknown;
  let result: ReadableStreamReadResult<Uint8Array> | undefined;
  let wake: (() => void) | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let boundary = true, line = false, cr = false;
  let prefix: number[] | undefined = [];
  function scan(bytes: Uint8Array) {
    for (const byte of bytes) {
      if (cr && byte === 10) { cr = false; continue; }
      cr = byte === 13;
      if (byte === 13 || byte === 10) { boundary = !line; line = false; }
      else { line = true; boundary = false; }
    }
  }
  // An upstream UTF-8 BOM is redundant; remove it before inserting any comments.
  function strip(bytes: Uint8Array): Uint8Array {
    if (!prefix) return bytes;
    const bom = [239,187,191];
    let i=0;
    while (i<bytes.length && prefix.length<3) {
      const b=bytes[i++]!;
      prefix.push(b);
      if (b!==bom[prefix.length-1]) {
        const out=new Uint8Array(prefix.length+bytes.length-i);
        out.set(prefix);out.set(bytes.subarray(i),prefix.length);prefix=undefined;return out;
      }
    }
    if (prefix.length===3) { prefix=undefined;return bytes.subarray(i); }
    return new Uint8Array();
  }
  function stop() {
    stopped=true;clearTimeout(timer);wake?.();wake=undefined;
  }
  function read() {
    if (reading || result || hasError) return;
    reading=true;
    reader.read().then(r=>{reading=false;result=r;wake?.();},e=>{reading=false;hasError=true;error=e;wake?.();});
  }
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      while (!stopped) {
        read();
        if (!result && !hasError) {
          let idle=false;
          await new Promise<void>(resolve=>{
            wake=resolve;
            if (boundary && (!prefix || prefix.length===0))
              timer=setTimeout(()=>{idle=true;resolve();},ms);
          });
          clearTimeout(timer);wake=undefined;
          if(stopped)return;
          if(idle && !result && !hasError){
            // Finish a pending CRLF before inserting a comment. A later upstream LF
            // becomes an empty line at an already-complete event boundary.
            controller.enqueue(cr ? heartbeatAfterCR : heartbeat);cr=false;return;
          }
        }
        if(hasError){stop();reader.releaseLock();controller.error(error);return;}
        if(!result)continue;
        const next=result;result=undefined;
        if(next.done){
          if(prefix?.length) controller.enqueue(Uint8Array.from(prefix));
          stop();reader.releaseLock();controller.close();return;
        }
        const bytes=strip(next.value);
        if(bytes.length){scan(bytes);controller.enqueue(bytes);return;}
      }
    },
    async cancel(reason) {
      stop();
      try { await reader.cancel(reason); } finally { reader.releaseLock(); }
    }
  },{highWaterMark:0});
}
