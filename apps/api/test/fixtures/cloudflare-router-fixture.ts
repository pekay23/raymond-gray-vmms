// Disposable local Workerd compatibility fixture. Never deploy.
import { httpServerHandler } from 'cloudflare:node';
import Fastify from 'fastify';
import { createApp,fastifyServerOptions } from '../../src/routes.js';
import { makePool } from '../../src/db.js';
import type { Config } from '../../src/config.js';
export default {async fetch(request:Request,env:{VMMS_LOCAL_ROUTER_FIXTURE:string;HYPERDRIVE:{connectionString:string}}):Promise<Response>{
 const raw=JSON.parse(env.VMMS_LOCAL_ROUTER_FIXTURE) as Config;
 if(raw.NODE_ENV!=='test'||raw.DATABASE_URL!==''||!env.HYPERDRIVE.connectionString||!raw.VEHICLE_SERVICES_INTAKE_KEY_ID?.startsWith('synthetic-')||!raw.VEHICLE_SERVICES_INTAKE_HMAC_SECRET?.startsWith('synthetic-')) return new Response('local fixture required',{status:403});
 const config={...raw,DATABASE_URL:env.HYPERDRIVE.connectionString};
 const pool=makePool(config.DATABASE_URL);
 let app;
 try {
  app=Fastify({...fastifyServerOptions(config),trustProxy:false,logger:false,routerOptions:{compile:false}});
  await createApp(config,pool,undefined,{store:null,scanner:null,maxUploadBytes:1024,allowedMediaTypes:new Set(),async close(){}},undefined,undefined,app);
  await app.ready();
  const response=await httpServerHandler(app.server).fetch!(request,{} as never,{} as never);
  const bytes=await response.arrayBuffer();
  return new Response(bytes,{status:response.status,headers:response.headers});
 }catch(e){console.error('fixture error',e instanceof Error?e.name:'unknown','redacted');return new Response('fixture startup/route failure',{status:503});}
 finally{if(app)await app.close();else await pool.end();}
}};