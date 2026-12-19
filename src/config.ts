import type {Options} from './proxy.ts';

function flag(name: string, value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim();
  if (v === '') return fallback; /* an empty binding is treated as unset */
  if (v === '1') return true;
  if (v === '0') return false;
  throw new Error('Invalid ' + name);
}

function hostList(name: string, value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  const trimmed = value.trim();
  if (trimmed === '') return undefined;
  const parts = trimmed.split(',').map((part) => part.trim());
  if (parts.some((part) => part === '')) throw new Error('Invalid ' + name);
  for (const part of parts) {
    if (!/^(\[[0-9a-fA-F:]+\]|[A-Za-z0-9.-]+)(:\d{1,5})?$/.test(part)) throw new Error('Invalid ' + name);
    const port = part.match(/:(\d{1,5})$/);
    if (port) {
      const number = Number(port[1]);
      if (number < 1 || number > 65535) throw new Error('Invalid ' + name);
    }
  }
  return parts;
}

export function config(env:Record<string,string|undefined>):Options {
  function int(name:string, fallback:number,min:number,max:number){
    const raw=env[name];
    if(raw===undefined)return fallback;
    const value=raw.trim();
    if(!/^\d+$/.test(value)||Number(value)<min||Number(value)>max)throw new Error('Invalid '+name);
    return Number(value);
  }
  let origin=env.POUNCE_ALLOWED_ORIGIN;
  if(origin!==undefined){
    origin=origin.trim();
    if(origin==='')origin=undefined;
  }
  if(origin){
    // Tolerate a single trailing slash, which is the most common misconfiguration.
    origin=origin.replace(/\/+$/,'');
    let parsed:URL;
    try{parsed=new URL(origin);}catch{throw new Error('Invalid POUNCE_ALLOWED_ORIGIN');}
    const httpOnly=parsed.protocol==='https:'||parsed.protocol==='http:';
    const bare=parsed.pathname==='/'||parsed.pathname==='';
    if(!httpOnly||!bare||parsed.search!==''||parsed.hash!==''||parsed.origin!==origin)throw new Error('Invalid POUNCE_ALLOWED_ORIGIN');
    origin=parsed.origin;
  }
  let protocolVersion:string|undefined;
  const rawVersion=env.POUNCE_PROTOCOL_VERSION;
  if(rawVersion!==undefined){
    const value=rawVersion.trim();
    if(value!==''){
      // Pin the MCP protocol version sent upstream (clients send dates the
      // upstream endpoint rejects, which surfaces as a broken session).
      if(!/^\d{4}-\d{2}-\d{2}$/.test(value))throw new Error('Invalid POUNCE_PROTOCOL_VERSION');
      protocolVersion=value;
    }
  }
  let upstream:string|undefined;
  const rawUpstream=env.POUNCE_UPSTREAM;
  if(rawUpstream!==undefined){
    const value=rawUpstream.trim();
    if(value!==''){
      let parsed:URL;
      try{parsed=new URL(value);}catch{throw new Error('Invalid POUNCE_UPSTREAM');}
      if(parsed.protocol!=='https:'&&parsed.protocol!=='http:')throw new Error('Invalid POUNCE_UPSTREAM');
      if(parsed.hash!=='')throw new Error('Invalid POUNCE_UPSTREAM');
      upstream=parsed.href;
    }
  }
  let host:string|undefined;
  const rawHost=env.POUNCE_HOST;
  if(rawHost!==undefined){
    const value=rawHost.trim();
    if(value!==''){
      if(!/^[A-Za-z0-9.:[\]-]+$/.test(value))throw new Error('Invalid POUNCE_HOST');
      host=value;
    }
  }
  const allowedHosts=hostList('POUNCE_ALLOWED_HOSTS',env.POUNCE_ALLOWED_HOSTS);
  const sha256Fallback=flag('POUNCE_SHA256_FALLBACK',env.POUNCE_SHA256_FALLBACK,false);
  const diagnose=flag('POUNCE_DIAG',env.POUNCE_DIAG,sha256Fallback);
  const options:Options={
    heartbeatMs:int('POUNCE_HEARTBEAT_MS',15000,0,120000),
    maxBodyBytes:int('POUNCE_MAX_BODY_BYTES',5242880,1024,16777216),
    headerTimeoutMs:int('POUNCE_HEADER_TIMEOUT_MS',300000,1000,300000),
    normalize:flag('POUNCE_NORMALIZE',env.POUNCE_NORMALIZE,true),
    sha256Fallback,
    diagnose,
    allowedOrigin:origin,
    retries:int('POUNCE_RETRIES',0,0,5),
    trustProxy:flag('POUNCE_TRUST_PROXY',env.POUNCE_TRUST_PROXY,false),
    legacyDiscover:flag('POUNCE_LEGACY_DISCOVER',env.POUNCE_LEGACY_DISCOVER,false),
    aggregateTools:flag('POUNCE_AGGREGATE_TOOLS',env.POUNCE_AGGREGATE_TOOLS,false),
    autoProtocol:flag('POUNCE_AUTO_PROTOCOL',env.POUNCE_AUTO_PROTOCOL,false),
    auth401:flag('POUNCE_AUTH_401',env.POUNCE_AUTH_401,false),
    getTimeoutMs:int('POUNCE_GET_TIMEOUT_MS',0,0,300000),
    streamBodies:flag('POUNCE_STREAM_BODIES',env.POUNCE_STREAM_BODIES,false)
  };
  if(protocolVersion)options.protocolVersion=protocolVersion;
  if(upstream)options.upstream=upstream;
  if(host)options.host=host;
  if(allowedHosts)options.allowedHosts=allowedHosts;
  return options;
}
