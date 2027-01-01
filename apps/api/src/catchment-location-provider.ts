import { z } from 'zod';
import { pointSchema } from './service-catchment-policy.js';
import { ApiError } from './errors.js';

export type LocationProviderConfig={CATCHMENT_LOCATION_ORIGIN?:string|undefined;CATCHMENT_LOCATION_TOKEN?:string|undefined};
const geocodeResult=z.object({matches:z.array(z.object({address:z.string().min(1).max(500),point:pointSchema})).max(10)}).strict();
const routeResult=z.object({metres:z.number().int().nonnegative().max(100000000),reference:z.string().min(1).max(500)}).strict();
/** The configured operator must approve the provider and data handling before setting these values. */
export function createLocationProvider(config:LocationProviderConfig,transport:typeof fetch=fetch){
  async function call(path:string,body:unknown){
    if(!config.CATCHMENT_LOCATION_ORIGIN||!config.CATCHMENT_LOCATION_TOKEN)
      throw new ApiError(503,'LOCATION_REVIEW_REQUIRED','Location service is unavailable. Request documented manual review.');
    const origin=new URL(config.CATCHMENT_LOCATION_ORIGIN);
    if(origin.protocol!=='https:'||origin.username||origin.password||origin.pathname!=='/'||origin.search||origin.hash)
      throw new ApiError(503,'LOCATION_REVIEW_REQUIRED','Location service configuration needs review.');
    try{
      const response=await transport(new URL(path,origin),{method:'POST',redirect:'error',signal:AbortSignal.timeout(5000),
        headers:{'content-type':'application/json',authorization:'Bearer '+config.CATCHMENT_LOCATION_TOKEN},body:JSON.stringify(body)});
      if(!response.ok)throw new Error('provider');
      return await response.json() as unknown;
    }catch{throw new ApiError(503,'LOCATION_REVIEW_REQUIRED','Location service is unavailable. Request documented manual review.');}
  }
  return {
    async geocode(address:string){
      const result=geocodeResult.safeParse(await call('/v1/geocode',{address}));
      if(!result.success)throw new ApiError(503,'LOCATION_REVIEW_REQUIRED','Geocoding needs manual review.');
      return {matches:result.data.matches,reviewRequired:result.data.matches.length!==1};
    },
    async route(from:z.infer<typeof pointSchema>,to:z.infer<typeof pointSchema>){
      const result=routeResult.safeParse(await call('/v1/route',{from,to}));
      if(!result.success)throw new ApiError(503,'ROUTE_REVIEW_REQUIRED','Route needs manual review.');
      return result.data;
    },
  };
}
export type LocationProvider=ReturnType<typeof createLocationProvider>;
