import {createProxy} from './proxy.ts';
import {config} from './config.ts';

// Logs must never contain a PAT: strip bearer tokens and long opaque blobs.
function redact(text: string): string {
  return text
    .replace(/Bearer\s+[A-Za-z0-9._~+\/=-]+/gi, 'Bearer [redacted]')
    .replace(/[A-Za-z0-9._~+\/=-]{32,}/g, '[redacted]');
}

function failure(kind: string, message: string): Response {
  return new Response(
    JSON.stringify({jsonrpc: '2.0', id: null, error: {code: -32603, message}}),
    {
      status: 500,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
        'x-pounce-error': kind
      }
    }
  );
}

export default {
  async fetch(request:Request,env:Record<string,string|undefined>):Promise<Response>{
    let proxy:(request:Request)=>Promise<Response>;
    try{
      proxy=createProxy(config(env));
    }catch(e){
      // A bad binding must not turn into an opaque Worker exception: return the
      // exact configuration problem so the deployment can be fixed in one step.
      const message=e instanceof Error?redact(e.message):'Invalid server configuration';
      console.error('pounce configuration error: '+message);
      return failure('config','Pounce configuration error: '+message);
    }
    try{
      return await proxy(request);
    }catch(e){
      // Never let an exception escape the fetch handler (Cloudflare would turn
      // it into error 1101 with no diagnostics).
      console.error('pounce internal error: '+redact(e instanceof Error?e.message:String(e)));
      return failure('internal','Pounce internal error');
    }
  }
};
