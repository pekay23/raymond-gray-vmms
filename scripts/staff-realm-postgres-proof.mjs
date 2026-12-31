// Disposable loopback PostgreSQL only. Creates a complete synthetic ledger and tests scoped revocation.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFile,readdir} from 'node:fs/promises';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
assert.equal(process.env.VMMS_REALM_DISPOSABLE,'yes');
const url=new URL(process.env.VMMS_REALM_OWNER_URL);
assert.equal(url.hostname,'127.0.0.1');assert.equal(url.pathname,'/synthetic');
const owner=new pg.Pool({connectionString:url.toString()});
const runtimeUrl=new URL(url);runtimeUrl.username='vmms_runtime';
const runtime=new pg.Pool({connectionString:runtimeUrl.toString()});
const hash=s=>createHash('sha256').update(s).digest('hex');
const issuer='https://auth.example.test/api/auth',client='synthetic-vmms',realm='synthetic-realm';
try {
 const empty=(await owner.query("SELECT current_database() db,(SELECT count(*)::int FROM pg_tables WHERE schemaname='public') n")).rows[0];
 assert.deepEqual(empty,{db:'synthetic',n:0});
 await owner.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');
 const dir=new URL('../apps/api/migrations/',import.meta.url);
 const files=(await readdir(dir)).filter(n=>n.endsWith('.sql')).sort();
 for(const name of files){
  const c=await owner.connect();
  try{await c.query('BEGIN');await c.query(await readFile(new URL(name,dir),'utf8'));await c.query('COMMIT');}
  catch(e){await c.query('ROLLBACK');throw Error('Migration '+name,{cause:e});}finally{c.release();}
 }
 const user=randomUUID(),subject='synthetic-subject',token1=hash('one'),token2=hash('two'),token3=hash('three');
 await owner.query('INSERT INTO staff_users(id,username,display_name,password_hash) VALUES($1,$2,$2,$3)',[user,'synthetic-user','synthetic']);
 await owner.query('INSERT INTO staff_identities(issuer,subject,staff_user_id) VALUES($1,$2,$3)',[issuer,subject,user]);
 const make=async(token,version,whichRealm=realm)=>{
  const c=await runtime.connect();
  try{
   await c.query('BEGIN');
   await c.query('SELECT public.create_staff_session($1,$2,$3,$4,$5,NULL,now())',[token,user,issuer,client,hash(subject)]);
   const r=await c.query('SELECT public.bind_staff_session_realm_version($1,$2,$3) bound',[token,whichRealm,version]);
   if(r.rows[0].bound)await c.query('COMMIT');else await c.query('ROLLBACK');
   return r.rows[0].bound;
  }catch(e){await c.query('ROLLBACK');throw e;}finally{c.release();}
 };
 const revoke=async(version,whichRealm=realm)=>(await runtime.query('SELECT public.process_scoped_oidc_revocation($1,$2,$3,$4,$5,$6,$7) applied',
   [issuer,client,hash(subject),whichRealm,version,new Date(Date.now()-1000),hash('event-'+version)])).rows[0].applied;
 const context=async token=>(await runtime.query('SELECT * FROM public.current_staff_session_realm_context($1)',[token])).rows[0];
 assert.equal(await make(token1,1),true);assert.equal((await context(token1)).realm_id,realm);
 assert.equal(await revoke(2),true);assert.equal(await context(token1),undefined);
 assert.equal(await revoke(2),false);assert.equal(await make(token2,1),false);
 assert.equal(await make(token3,3),true);assert.equal(await revoke(2),false);
 assert.equal((await context(token3)).version,'3');
 assert.equal(await revoke(4,'different-realm'),true);assert.equal((await context(token3)).version,'3');
 const perms=(await runtime.query("SELECT has_table_privilege(current_user,'public.staff_realm_revocations','SELECT') direct,has_schema_privilege(current_user,'public','CREATE') can_create")).rows[0];
 assert.deepEqual(perms,{direct:false,can_create:false});
 console.log('PASS',files.length,'migrations, scoped session revocation, replay, stale bind, regrant, realm isolation and restricted grants');
}finally{await runtime.end();await owner.end();}
