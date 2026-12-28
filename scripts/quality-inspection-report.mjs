import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { startEvidenceBrowserRuntime } from '../apps/api/test/support/evidence-browser-runtime.ts';
import { makePool } from '../apps/api/src/db.ts';
import { readQualityInspectionReport } from '../apps/api/src/quality-inspection-report.ts';

const fixture=await startEvidenceBrowserRuntime({
  migrationDatabaseUrl:process.env.MIGRATION_DATABASE_URL,runtimeDatabaseUrl:process.env.DATABASE_URL,
  webOrigin:'http://127.0.0.1:1',includeQualityInspector:true,
});
const databaseUrl=new URL(process.env.DATABASE_URL);
databaseUrl.pathname=`/${fixture.databaseName}`;
const pool=makePool(databaseUrl.href);
try {
  const actor=fixture.actors.qualityInspector;
  assert(actor);
  const scope={actorId:actor.id,organisationId:fixture.organisationId,siteId:fixture.siteId};
  const query={date:'2026-12-27',page:1,pageSize:20};
  await assert.rejects(()=>readQualityInspectionReport(pool,{...scope,actorId:fixture.actors.advisor.id},randomUUID(),query),
    error=>error.status===403);
  const allowed=await readQualityInspectionReport(pool,scope,randomUUID(),query);
  assert.equal(allowed.timeZone,'Africa/Accra');
  assert.equal(allowed.pagination.totalItems,0);
  assert.equal(allowed.totalHolds,0);
  const cookies=new Map();
  async function request(path,body) {
    const response=await fetch(fixture.apiOrigin+path,{method:body?'POST':'GET',headers:{
      Origin:'http://127.0.0.1:1',Cookie:[...cookies].map(([key,value])=>key+'='+value).join('; '),
      ...(body?{'Content-Type':'application/json','X-CSRFToken':decodeURIComponent(cookies.get('vmms_csrf')??''),
        'Idempotency-Key':randomUUID()}:{}),
    },...(body?{body:JSON.stringify(body)}:{})});
    for(const cookie of response.headers.getSetCookie()) {
      const pair=cookie.split(';',1)[0],separator=pair.indexOf('=');
      cookies.set(pair.slice(0,separator),pair.slice(separator+1));
    }
    assert(response.ok,'Synthetic request failed at '+path+' ('+response.status+')');
    return response.json();
  }
  await request('/api/v1/session');
  await request('/api/v1/session',{username:fixture.actors.creator.username,password:fixture.actors.creator.password});
  const order=await request('/api/v1/sites/'+fixture.siteId+'/intake-drafts',{
    client:{kind:'new',partyKind:'organisation',name:'Synthetic quality fleet',phone:'',email:''},
    owner:{kind:'new',partyKind:'person',name:'Synthetic quality owner',phone:'',email:''},
    visitContact:{kind:'new',name:'Synthetic quality contact',phone:'+233200000000',email:''},
    vehicle:{kind:'new',vin:'WVWZZZ1JZXW778803',registration:'SYN-QI',make:'Synthetic',model:'Test vehicle',variant:'',powertrain:'Petrol'},
    odometerKm:100,socPercent:null,powertrainClass:'ICE',warrantyStatus:'unknown',
    warrantyConfirmationNote:'',complaint:'Synthetic quality concern',
  });
  await request('/api/v1/sites/'+fixture.siteId+'/work-orders/'+order.id+'/holds',{
    expectedVersion:order.version,scope:{kind:'workOrder'},category:'safety',severity:'stop',
    reason:'Synthetic hazard for report verification',source:'Synthetic test',
  });
  const today=new Date().toISOString().slice(0,10);
  const populated=await readQualityInspectionReport(pool,scope,randomUUID(),{...query,date:today});
  assert.equal(populated.totalHolds,1);
  assert.equal(populated.holds[0].workOrderId,order.id);
  assert.equal(populated.holds[0].severity,'stop');
  assert.equal(populated.holds[0].reason,'Synthetic hazard for report verification');
  await assert.rejects(()=>readQualityInspectionReport(pool,{...scope,siteId:fixture.secondSiteId},randomUUID(),query),
    error=>error.status===403);
  await assert.rejects(()=>readQualityInspectionReport(pool,scope,randomUUID(),{...query,date:'invalid'}));
  console.log('Quality inspection report: role-based access, scoped read, synthetic hold, site isolation and date validation passed.');
} finally {
  await pool.end();
  await fixture.close();
}
