import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Config } from './config.js';
import { type Database, uuid } from './db.js';
import { authorisedScope, requireCsrf } from './identity.js';
import { corporateCommand } from './corporate-access.js';

export function registerCorporateRoutes(app:FastifyInstance,pool:Database,config:Config) {
  for(const operation of ['verify','delegate','review','revoke','suspend']) {
    app.post('/api/v1/sites/:siteId/corporate-accounts/'+operation,async(request,reply)=>{
      reply.header('Cache-Control','no-store');
      requireCsrf(request,config);
      const {siteId}=z.object({siteId:uuid}).parse(request.params);
      const scope=await authorisedScope(pool,request,siteId,true);
      const body=z.record(z.string(),z.unknown()).parse(request.body);
      return corporateCommand(pool,scope,uuid.parse(request.headers['idempotency-key']),{...body,operation});
    });
  }
}
