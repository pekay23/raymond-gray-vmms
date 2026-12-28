import { proxyApi } from './worker.js';

export const vercelProductionApiOrigin = 'https://raymond-gray-vmms-api.vercel.app';

/** The Vercel production route must never forward to previews or legacy ingress. */
export async function proxyVercelApi(
  request: Request,
  origin: string | undefined,
  bypass: string | undefined,
  stage: string | undefined,
): Promise<Response> {
  if (stage === 'production') {
    if (origin !== vercelProductionApiOrigin) {
      return Response.json({error:{code:'API_UNAVAILABLE',message:'The VMMS API is not connected.'}}, {
        status:503,headers:{'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'},
      });
    }
    return proxyApi(request, origin, undefined, undefined);
  }
  return proxyApi(request, origin, bypass, stage);
}
