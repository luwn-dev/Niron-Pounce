import type {Options} from './proxy.ts';
export function config(env:Record<string,string|undefined>):Options {
  function int(name:string, fallback:number,min:number,max:number){
    const value=env[name];if(value===undefined)return fallback;
    if(!/^\d+$/.test(value)||Number(value)<min||Number(value)>max)throw new Error('Invalid '+name);
    return Number(value);
  }
  if(env.POUNCE_NORMALIZE!==undefined&&!['0','1'].includes(env.POUNCE_NORMALIZE))throw new Error('Invalid POUNCE_NORMALIZE');
  if(env.POUNCE_SHA256_FALLBACK!==undefined&&!['0','1'].includes(env.POUNCE_SHA256_FALLBACK))throw new Error('Invalid POUNCE_SHA256_FALLBACK');
  const origin=env.POUNCE_ALLOWED_ORIGIN;
  if(origin&&(!/^https?:\/\//.test(origin)||new URL(origin).origin!==origin))throw new Error('Invalid POUNCE_ALLOWED_ORIGIN');
  return {heartbeatMs:int('POUNCE_HEARTBEAT_MS',15000,0,120000),maxBodyBytes:int('POUNCE_MAX_BODY_BYTES',1048576,1024,16777216),headerTimeoutMs:int('POUNCE_HEADER_TIMEOUT_MS',60000,1000,300000),normalize:env.POUNCE_NORMALIZE!=='0',sha256Fallback:env.POUNCE_SHA256_FALLBACK==='1',allowedOrigin:origin};
}
