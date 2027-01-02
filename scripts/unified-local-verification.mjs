// Runs the standard tests against a disposable loopback PostgreSQL cluster.
import {execFileSync,spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createServer} from 'node:net';
import {createRequire} from 'node:module';
const pg=createRequire(new URL('../apps/api/package.json',import.meta.url))('pg');
const bin=n=>process.env.VMMS_PG_BIN?join(process.env.VMMS_PG_BIN,n):n;
const listener=createServer();
await new Promise((ok,bad)=>listener.once('error',bad).listen(0,'127.0.0.1',ok));
const port=listener.address().port;
await new Promise((ok,bad)=>listener.close(e=>e?bad(e):ok()));
const dir=await mkdtemp(join(tmpdir(),'vmms-unified-test-'));
let started=false;
try {
 execFileSync(bin('initdb'),['-D',dir,'-A','trust','-U','postgres'],{stdio:'ignore'});
 execFileSync(bin('pg_ctl'),['-D',dir,'-l',join(dir,'server.log'),'-o','-h 127.0.0.1 -p '+port,'-w','start'],{stdio:'ignore'});
 started=true;
 const url='postgresql://postgres@127.0.0.1:'+port+'/postgres';
 const db=new pg.Client({connectionString:url});
 await db.connect();
 try {await db.query('CREATE ROLE vmms_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS');}finally{await db.end();}
 const env={PATH:process.env.PATH,HOME:process.env.HOME,NODE_ENV:'test',MIGRATION_DATABASE_URL:url,
 DATABASE_URL:'postgresql://vmms_runtime@127.0.0.1:'+port+'/postgres'};
 const focus=process.argv[2];
 const result=focus
  ? spawnSync(process.execPath,['--import','tsx','--test','--test-name-pattern='+focus,'apps/api/test/foundation.test.ts'],{cwd:resolve('.'),env,stdio:'inherit',timeout:900000})
  : spawnSync('bun',['run','test'],{cwd:resolve('.'),env,stdio:'inherit',timeout:900000});
 if(result.error)throw result.error;
 if(result.status!==0)process.exitCode=result.status??1;
}finally{
 if(started)execFileSync(bin('pg_ctl'),['-D',dir,'-m','fast','-w','stop'],{stdio:'ignore'});
 await rm(dir,{recursive:true,force:true});
}
