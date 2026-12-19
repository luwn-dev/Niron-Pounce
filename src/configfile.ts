import {existsSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join} from 'node:path';

/** JSON key -> POUNCE_* variable. Node-only: never imported by the Worker. */
const mapping:Record<string,string>={
  port:'POUNCE_PORT',
  stdio:'POUNCE_STDIO',
  token:'POUNCE_TOKEN',
  tokenFile:'POUNCE_TOKEN_FILE',
  url:'POUNCE_URL',
  heartbeatMs:'POUNCE_HEARTBEAT_MS',
  maxBodyBytes:'POUNCE_MAX_BODY_BYTES',
  headerTimeoutMs:'POUNCE_HEADER_TIMEOUT_MS',
  normalize:'POUNCE_NORMALIZE',
  sha256Fallback:'POUNCE_SHA256_FALLBACK',
  diagnose:'POUNCE_DIAG',
  allowedOrigin:'POUNCE_ALLOWED_ORIGIN',
  upstream:'POUNCE_UPSTREAM',
  protocolVersion:'POUNCE_PROTOCOL_VERSION',
  retries:'POUNCE_RETRIES',
  host:'POUNCE_HOST',
  allowedHosts:'POUNCE_ALLOWED_HOSTS',
  trustProxy:'POUNCE_TRUST_PROXY',
  legacyDiscover:'POUNCE_LEGACY_DISCOVER',
  aggregateTools:'POUNCE_AGGREGATE_TOOLS',
  autoProtocol:'POUNCE_AUTO_PROTOCOL',
  auth401:'POUNCE_AUTH_401',
  getTimeoutMs:'POUNCE_GET_TIMEOUT_MS',
  streamBodies:'POUNCE_STREAM_BODIES'
};

function toEnvValue(key:string,value:unknown):string|undefined{
  if(value===undefined||value===null)return undefined;
  if(typeof value==='boolean')return value?'1':'0';
  if(typeof value==='number'){
    if(!Number.isFinite(value))throw new Error('Invalid configuration value: '+key);
    return String(value);
  }
  if(typeof value==='string')return value;
  if(Array.isArray(value)&&value.every((item)=>typeof item==='string'))return value.join(',');
  throw new Error('Invalid configuration value: '+key);
}

/** Default search order: POUNCE_CONFIG, ./pounce.config.json, ~/.pounce/config.json. */
export function loadConfigFile(explicitPath?:string):Record<string,string>{
  const explicit=explicitPath?.trim();
  const candidates:string[]=explicit?[explicit]:[join(process.cwd(),'pounce.config.json'),join(homedir(),'.pounce','config.json')];
  let path:string|undefined;
  for(const candidate of candidates){if(existsSync(candidate)){path=candidate;break;}}
  if(!path){
    if(explicit)throw new Error('Config file not found: '+explicit);
    return {};
  }
  let raw:string;
  try{raw=readFileSync(path,'utf8');}catch{throw new Error('Cannot read config file: '+path);}
  let parsed:unknown;
  try{parsed=JSON.parse(raw);}catch{throw new Error('Invalid JSON in config file: '+path);}
  if(typeof parsed!=='object'||parsed===null||Array.isArray(parsed))throw new Error('Config file must contain a JSON object: '+path);
  const out:Record<string,string>={};
  for(const [key,value] of Object.entries(parsed as Record<string,unknown>)){
    if(key==='$schema'||key.startsWith('//'))continue;
    const name=mapping[key];
    if(!name)throw new Error('Unknown configuration key: '+key);
    const envValue=toEnvValue(key,value);
    if(envValue!==undefined&&envValue.trim()!=='')out[name]=envValue;
  }
  return out;
}

/** Config file first, real environment variables win. */
export function loadEnv(env:Record<string,string|undefined>):Record<string,string|undefined>{
  const fromFile=loadConfigFile(env.POUNCE_CONFIG);
  const merged:Record<string,string|undefined>={...fromFile};
  for(const [key,value] of Object.entries(env)){if(value!==undefined)merged[key]=value;}
  return merged;
}

/** POUNCE_TOKEN, then GITHUB_TOKEN/GH_TOKEN, then token/tokenFile in the config file. */
export function resolveToken(env:Record<string,string|undefined>):string{
  const direct=(env.POUNCE_TOKEN??env.GITHUB_TOKEN??env.GH_TOKEN??'').trim();
  if(direct)return direct;
  const file=(env.POUNCE_TOKEN_FILE??'').trim();
  if(file){
    const path=file.startsWith('~')?join(homedir(),file.slice(1)):file;
    if(!existsSync(path))throw new Error('Token file not found: '+path);
    const token=readFileSync(path,'utf8').trim();
    if(!token)throw new Error('Token file is empty: '+path);
    return token;
  }
  throw new Error('No token: set POUNCE_TOKEN, GITHUB_TOKEN, or token/tokenFile in pounce.config.json');
}
