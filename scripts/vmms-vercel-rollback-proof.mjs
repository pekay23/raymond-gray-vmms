// Exercise the exact released Vercel API against the disposable migration fixture.
// No network listener, real identity, or external provider is used.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import pg from 'pg';

export async function startReleasedVercelProof(archive,owner) {
 const target=new URL(process.env.DATABASE_URL??'');
 const migration=new URL(process.env.MIGRATION_DATABASE_URL??'');
 assert.equal(process.env.NODE_ENV,'test');
 assert.ok(['localhost','127.0.0.1'].includes(target.hostname));
 assert.equal(target.hostname,migration.hostname);
 assert.equal(target.port,migration.port);
 assert.equal(target.username,'vmms_runtime');
 assert.equal(migration.username,'fixture_owner');
 assert.equal(target.pathname,'/postgres');
 assert.equal(migration.pathname,'/postgres');
 const load=path=>import(pathToFileURL(archive+'/apps/api/src/'+path).href);
 const [{createApp},{readConfig},{hashPassword}]=await Promise.all([
  load('routes.ts'),load('config.ts'),load('identity.ts'),
 ]);
 const org=randomUUID(),site=randomUUID(),staff=randomUUID(),placement=randomUUID();
 const password=randomBytes(24).toString('hex');
 await owner.query('INSERT INTO organisations(id,name) VALUES($1,$2)',[org,'Synthetic rollback organisation']);
 await owner.query('INSERT INTO sites(id,organisation_id,code,name) VALUES($1,$2,$3,$4)',[site,org,'ROLL','Synthetic rollback site']);
 await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$3,$4)',
  [staff,'rollback-fixture','Synthetic rollback advisor',await hashPassword(password)]);
 await owner.query('INSERT INTO memberships(user_id,site_id,can_write) VALUES($1,$2,true)',[staff,site]);
 await owner.query("INSERT INTO aggregate_roots(id,organisation_id,site_id,aggregate_type) VALUES($1,$2,$3,'staff-role-placement')",[placement,org,site]);
 await owner.query("INSERT INTO staff_role_placements(id,organisation_id,site_id,staff_user_id,role_code,revision,created_by,updated_by) VALUES($1,$2,$3,$4,'service-advisor',1,$4,$4)",[placement,org,site,staff]);
 // Test-only values, never read from the owner's environment.
 process.env.SESSION_SECRET=randomBytes(32).toString('hex');
 process.env.WEB_ORIGIN='http://127.0.0.1:5173';
 const runtime=new pg.Pool({connectionString:target.toString(),max:3});
 let app;
 try {
  app=await createApp(readConfig(),runtime,undefined,undefined,undefined,owner);
  await app.ready();
 } catch(error){await runtime.end().catch(()=>{});throw error;}
 const cookiePart=(response,name)=>{
  const values=response.headers['set-cookie'];
  const cookies=Array.isArray(values)?values:[values];
  const cookie=cookies.find(value=>typeof value==='string'&&value.startsWith(name+'='));
  assert.ok(cookie,'Missing synthetic cookie '+name);
  return cookie.split(';')[0];
 };
 let session;
 return {
  async check(label) {
   const health=await app.inject({method:'GET',url:'/api/v1/health'});
   assert.equal(health.statusCode,200,label+' health');
   if(session){
    const restored=await app.inject({method:'GET',url:'/api/v1/session',headers:{cookie:session}});
    assert.equal(restored.statusCode,200,label+' previous session');
    assert.equal(restored.json().authenticated,true,label+' previous session identity');
   }
   const csrfResponse=await app.inject({method:'GET',url:'/api/v1/session'});
   const csrf=cookiePart(csrfResponse,'vmms_csrf');
   const login=await app.inject({method:'POST',url:'/api/v1/session',
    headers:{cookie:csrf,origin:process.env.WEB_ORIGIN,'x-csrftoken':decodeURIComponent(csrf.slice('vmms_csrf='.length))},
    payload:{username:'rollback-fixture',password}});
   assert.equal(login.statusCode,200,label+' sign-in');
   assert.equal(login.json().authenticated,true);
   session=cookiePart(login,'vmms_session');
   const read=await app.inject({method:'GET',url:'/api/v1/sites/'+site+'/work-orders',headers:{cookie:session}});
   assert.equal(read.statusCode,200,label+' scoped queue');
   assert.deepEqual(read.json().items,[]);
   const denied=await app.inject({method:'GET',url:'/api/v1/sites/'+randomUUID()+'/work-orders',headers:{cookie:session}});
   assert.equal(denied.statusCode,403,label+' other site denial');
  },
  async close(){await app.close();},
 };
}
