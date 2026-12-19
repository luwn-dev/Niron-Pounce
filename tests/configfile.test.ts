import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {loadConfigFile,loadEnv,resolveToken} from '../src/configfile.ts';
import {config} from '../src/config.ts';

test('pounce.config.json maps onto POUNCE_* and the environment wins',()=>{
  const dir=mkdtempSync(join(tmpdir(),'pounce-'));
  const path=join(dir,'pounce.config.json');
  writeFileSync(path,JSON.stringify({port:9123,stdio:true,heartbeatMs:20000,normalize:false,sha256Fallback:true,protocolVersion:'2025-11-25',token:'file-token',url:'https://worker.example/mcp',host:'0.0.0.0',allowedHosts:['proxy.example','localhost:8787'],trustProxy:true,legacyDiscover:true,aggregateTools:true,autoProtocol:true,auth401:true,getTimeoutMs:5000,streamBodies:true}));
  const env=loadEnv({POUNCE_CONFIG:path,POUNCE_PORT:'9999'});
  const options=config(env);
  assert.equal(env.POUNCE_PORT,'9999');
  assert.equal(env.POUNCE_STDIO,'1');
  assert.equal(options.heartbeatMs,20000);
  assert.equal(options.normalize,false);
  assert.equal(options.sha256Fallback,true);
  assert.equal(options.protocolVersion,'2025-11-25');
  assert.equal(options.host,'0.0.0.0');
  assert.deepEqual(options.allowedHosts,['proxy.example','localhost:8787']);
  assert.equal(options.trustProxy,true);
  assert.equal(options.legacyDiscover,true);
  assert.equal(options.aggregateTools,true);
  assert.equal(options.autoProtocol,true);
  assert.equal(options.auth401,true);
  assert.equal(options.getTimeoutMs,5000);
  assert.equal(options.streamBodies,true);
  assert.equal(resolveToken(env),'file-token');
  assert.equal(env.POUNCE_URL,'https://worker.example/mcp');
});

test('bad config files and missing tokens fail loudly',()=>{
  const dir=mkdtempSync(join(tmpdir(),'pounce-'));
  const path=join(dir,'pounce.config.json');
  assert.throws(()=>loadConfigFile(join(dir,'missing.json')),/not found/);
  writeFileSync(path,JSON.stringify({unknownKey:1}));
  assert.throws(()=>loadConfigFile(path),/Unknown configuration key/);
  writeFileSync(path,'{');
  assert.throws(()=>loadConfigFile(path),/Invalid JSON/);
  writeFileSync(path,JSON.stringify({normalize:'yes'}));
  assert.throws(()=>config(loadEnv({POUNCE_CONFIG:path})),/Invalid POUNCE_NORMALIZE/);
  assert.throws(()=>resolveToken({}),/No token/);
});
