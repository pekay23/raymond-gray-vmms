import {isIP} from 'node:net';
import type {FastifyRequest} from 'fastify';
import type {Config} from './config.js';
import {ApiError} from './errors.js';

// Only the production private Worker adapter may set the Config flag, after
// it authenticates the private frontend binding request and its generated
// header. Traditional/Vercel request behavior is unchanged without that flag.
export function clientNetworkKey(request:FastifyRequest,config:Config):string {
 if(config.cloudflareVerifiedIngress!==true)return request.ip;
 const value=request.headers['x-vmms-verified-client-ip'];
 if(typeof value==='string'&&isIP(value)!==0)return value;
 if(value==='auth-backchannel'&&request.method==='POST'&&request.routeOptions.url==='/api/v1/auth/oidc/backchannel-logout')return value;
 throw new ApiError(403,'VERIFIED_INGRESS_REQUIRED','Verified ingress is required.');
}

export function evidencePathBlocked(path:string):boolean{
 return /(?:^|\/)(?:[^/]*evidence[^/]*|download)(?:\/|$)/i.test(path);
}
