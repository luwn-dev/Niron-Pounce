import {createProxy} from './proxy.ts';
import {config} from './config.ts';
export default {
  fetch(request:Request,env:Record<string,string|undefined>):Promise<Response>{
    try{return createProxy(config(env))(request);}
    catch{return Promise.resolve(new Response('Invalid server configuration',{status:500,headers:{'cache-control':'no-store'}}));}
  }
};
