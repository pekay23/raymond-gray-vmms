import { useQuery } from '@tanstack/react-query';
import { z } from 'zod';
import { request, sitePath } from './api';
import { Button, Empty, Failure, Loading, PageHeading } from './ui';
import { useStaff } from './workspace';
import { EvAssessmentActions } from './ev-assessment-actions';
import { EvGovernanceActions } from './ev-governance-actions';

const caseSchema = z.object({
  id: z.string().uuid(), workOrderId: z.string().uuid(), version: z.number().int().positive(),
  shares: z.array(z.object({id:z.string().uuid(),revision:z.number().int().positive(),recipientReference:z.string(),
    createdAt:z.string(),revokedAt:z.string().nullable()})).default([]),
  revisions: z.array(z.object({ revision: z.number().int().positive(), state: z.enum(['draft', 'issued']),
    actorId: z.string().uuid(), actorName:z.string().nullable().optional(), createdAt: z.string(), content: z.unknown() })),
});

export function EvAssessment({ caseId }: { caseId: string }) {
  const { site, session } = useStaff();
  const path = `${sitePath(site.id)}/ev-assessments/${caseId}`;
  const assessment = useQuery({ queryKey: ['ev-assessment', site.id, caseId], queryFn: () => request(path, caseSchema), retry: false });
  return <>
    <PageHeading eyebrow="EV assessment" title="Assessment report">Review versioned assessment records and download issued reports.</PageHeading>
    {assessment.isPending ? <Loading label="Loading EV assessment" /> : assessment.isError ? <Failure error={assessment.error} retry={() => void assessment.refetch()} /> :
      assessment.data.revisions.length === 0 ? <Empty title="No report revisions">Create a draft when the assessment evidence is ready.</Empty> :
        <section className="panel p-5"><h2 className="section-title">Report revisions</h2>
          <ul className="mt-4 divide-y divide-zinc-200">{assessment.data.revisions.map(revision => <li key={revision.revision} className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div><strong>Revision {revision.revision}</strong><p className="text-sm text-zinc-600">{revision.state} · {revision.actorName??"Staff name unavailable"} · {new Date(revision.createdAt).toLocaleString()}</p></div>
            {revision.state === 'issued' && <div className="flex gap-2"><Button variant="secondary" onClick={() => window.open(`${path}/reports/${revision.revision}.pdf`, '_blank', 'noopener,noreferrer')}>Download PDF</Button><Button variant="secondary" onClick={() => window.open(`${path}/reports/${revision.revision}/signature`, '_blank', 'noopener,noreferrer')}>View signature</Button></div>}
          </li>)}</ul>
          <p className="mt-4 text-sm text-zinc-600">Issuance remains unavailable until the configured Ed25519 signing key, complete report details and independent review are present.</p>
        </section>}
    {assessment.data && <EvAssessmentActions path={path} siteId={site.id} caseId={caseId} version={assessment.data.version}
      draftRevision={assessment.data.revisions[0]?.state==='draft'?assessment.data.revisions[0].revision:null}
      canIssue={assessment.data.revisions[0]?.state==='draft'&&assessment.data.revisions[0].actorId!==session.user.id} />}
    {assessment.data?.revisions.some(r=>r.state==='issued') && <EvGovernanceActions path={path} version={assessment.data.version} revision={Math.max(...assessment.data.revisions.filter(r=>r.state==='issued').map(r=>r.revision))}
      shares={assessment.data.shares} onSaved={()=>void assessment.refetch()} />}
  </>;
}
