import { spawnSync } from 'node:child_process';

for (const key of ['MIGRATION_DATABASE_URL','DATABASE_URL']) {
  const value=process.env[key];
  if(!value || !['127.0.0.1','localhost','[::1]'].includes(new URL(value).hostname))
    throw new Error('The Worker integration requires disposable loopback PostgreSQL.');
}
const result=spawnSync(process.execPath,[
  '--import','tsx','--test','--test-name-pattern=local Workerd executes the restricted evidence scan',
  'apps/api/test/evidence.test.ts',
],{env:{...process.env,VMMS_CF_WORKER_INTEGRATION:'1'},stdio:'inherit'});
if(result.error) throw result.error;
if(result.status!==0) process.exitCode=result.status??1;
