// Local test entry only. Never use as a deployment entry point.
import {runSyntheticEmployeeStage} from '../../apps/api/src/cloudflare-employee-stage-worker.js';
export default {
  async fetch(request:Request,env:Parameters<typeof runSyntheticEmployeeStage>[0]){
    if(new URL(request.url).pathname!=='/run')return new Response('Not found',{status:404});
    try{await runSyntheticEmployeeStage(env);return Response.json({ok:true});}
    catch{return Response.json({ok:false},{status:503});}
  }
};
