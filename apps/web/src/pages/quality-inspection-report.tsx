import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { z } from "zod";
import { request, sitePath } from "../api";
import { useStaff } from "../workspace";
import { Button, Failure, Loading, PageHeading, dateTime, useOnline } from "../ui";

const reportSchema=z.object({
  date:z.iso.date(),timeZone:z.string(),
  items:z.array(z.object({id:z.string().uuid(),workOrderId:z.string().uuid(),reference:z.string(),
    vehicle:z.string(),registration:z.string().nullable(),outcome:z.enum(["passed","failed","not-tested","inconclusive"]),
    reason:z.string(),inspector:z.string(),decidedAt:z.iso.datetime({offset:true})})),
  holds:z.array(z.object({id:z.string().uuid(),workOrderId:z.string().uuid(),reference:z.string(),
    reason:z.string(),severity:z.enum(["stop","warning"]),openedAt:z.iso.datetime({offset:true})})),
  totalHolds:z.number().int().nonnegative(),
  pagination:z.object({page:z.number().int().positive(),pageSize:z.number().int().positive(),
    totalItems:z.number().int().nonnegative(),totalPages:z.number().int().nonnegative()}),
});
function siteDate(timeZone:string) {
  const parts=new Intl.DateTimeFormat("en-CA",{timeZone,year:"numeric",month:"2-digit",day:"2-digit"}).formatToParts(new Date());
  const part=(type:string)=>parts.find(p=>p.type===type)?.value;
  return `${part("year")}-${part("month")}-${part("day")}`;
}
const labels={passed:"Passed",failed:"Failed","not-tested":"Not tested",inconclusive:"Inconclusive"};

export function QualityInspectionReport() {
  const {site}=useStaff();
  const [date,setDate]=useState(()=>siteDate(site.timeZone));
  const [selected,setSelected]=useState(date);
  const [page,setPage]=useState(1);
  const online=useOnline();
  const query=useQuery({queryKey:["quality-inspection-report",site.id,selected,page],enabled:online,
    queryFn:()=>request(`${sitePath(site.id)}/quality-inspection-report?${new URLSearchParams({date:selected,page:String(page),pageSize:"20"})}`,reportSchema)});
  return <>
    <PageHeading eyebrow="Quality" title="Daily inspection report">
      Review recorded independent inspection results for the service centre. Use the date selector for the previous day’s morning meeting.
    </PageHeading>
    <form className="panel mb-5 flex flex-wrap items-end gap-3 p-5" onSubmit={event=>{event.preventDefault();setSelected(date);setPage(1);}}>
      <label className="min-w-0 flex-1">Report date<input type="date" required value={date} onChange={event=>setDate(event.target.value)}/></label>
      <Button type="submit" disabled={!online||!date}>View report</Button>
    </form>
    <section className="panel p-5" aria-label="Inspection results">
      {!online?<p role="status">Reconnect to load the report.</p>:query.isPending?<Loading label="Loading inspection report"/>:
        query.isError?<Failure error={query.error} retry={()=>void query.refetch()}/>:
        <>
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <div><h2 className="section-title">Results for {query.data.date}</h2>
              <p className="text-sm text-zinc-600">{query.data.pagination.totalItems} recorded decisions · {query.data.timeZone}</p></div>
            <Button type="button" variant="secondary" onClick={()=>window.print()} disabled={query.data.pagination.totalItems===0&&query.data.totalHolds===0}>Print this page</Button>
          </div>
          <section className="mb-5" aria-label="Safety holds opened">
            <h3 className="font-semibold">Holds opened on this date</h3>
            {query.data.totalHolds===0?<p className="mt-2 text-sm text-zinc-600">No holds opened on this date.</p>:
              <ul className="divide-y divide-zinc-200">{query.data.holds.map(hold=><li key={hold.id} className="space-y-1 py-3 text-sm">
                <Link className="font-semibold text-blue-800 underline" to={`/sites/${site.id}/work-orders/${hold.workOrderId}`}>{hold.reference}</Link>
                <p>{hold.severity==="stop"?"Stop hold":"Warning"} · {hold.reason}</p>
                <p className="text-xs text-zinc-600">{dateTime(hold.openedAt,query.data.timeZone)}</p>
              </li>)}</ul>}
            {query.data.totalHolds>query.data.holds.length&&<p className="text-sm text-zinc-600">Showing the latest {query.data.holds.length} of {query.data.totalHolds} holds. Open the work-order records for further review.</p>}
          </section>
          <h3 className="font-semibold">Independent inspection decisions</h3>
          {query.data.items.length===0?<p className="text-sm text-zinc-600">No independent inspection decisions were recorded on this date.</p>:
            <ul className="divide-y divide-zinc-200">{query.data.items.map(item=><li key={item.id} className="space-y-2 py-4">
              <Link className="font-semibold text-blue-800 underline" to={`/sites/${site.id}/work-orders/${item.workOrderId}`}>{item.reference}</Link>
              <p className="text-sm">{item.vehicle}{item.registration? ` · ${item.registration}`:""}</p>
              <p className="text-sm font-semibold">{labels[item.outcome]}</p>
              <p className="whitespace-pre-wrap break-words text-sm">{item.reason}</p>
              <p className="text-xs text-zinc-600">{item.inspector} · {dateTime(item.decidedAt,query.data.timeZone)}</p>
            </li>)}</ul>}
          {query.data.pagination.totalPages>1&&<nav aria-label="Report pages" className="mt-4 flex items-center gap-3">
            <Button variant="secondary" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>Previous</Button>
            <span>Page {query.data.pagination.page} of {query.data.pagination.totalPages}</span>
            <Button variant="secondary" disabled={page>=query.data.pagination.totalPages} onClick={()=>setPage(p=>p+1)}>Next</Button>
          </nav>}
        </>}
    </section>
    <p className="mt-4 text-sm text-zinc-600">This report summarizes saved inspection decisions and holds opened on the selected date. It does not authorize work, clear a safety hold or release a vehicle. Report hazards through the work order’s hold process.</p>
  </>;
}
