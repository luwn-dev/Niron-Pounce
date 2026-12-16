import type {Options} from './proxy.ts';

function flag(name: string, value: string | undefined, fallback: boolean): boolean {
  if (value === undefined) return fallback;
  const v = value.trim();
  if (v === '') return fallback; /* an empty binding is treated as unset */
  if (v === '1') return true;
  if (v === '0') return false;
  throw new Error('Invalid ' + name);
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
  const sha256Fallback=flag('POUNCE_SHA256_FALLBACK',env.POUNCE_SHA256_FALLBACK,false);
  const diagnose=flag('POUNCE_DIAG',env.POUNCE_DIAG,sha256Fallback);
  return {
    heartbeatMs:int('POUNCE_HEARTBEAT_MS',15000,0,120000),
    maxBodyBytes:int('POUNCE_MAX_BODY_BYTES',1048576,1024,16777216),
    headerTimeoutMs:int('POUNCE_HEADER_TIMEOUT_MS',60000,1000,300000),
    normalize:flag('POUNCE_NORMALIZE',env.POUNCE_NORMALIZE,true),
    sha256Fallback,
    diagnose,
    allowedOrigin:origin
  };
}
