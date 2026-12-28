import assert from 'node:assert/strict';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { recordG5CommercialHandover } from '../src/vehicle-g5-handover.js';
import type { Database } from '../src/db.js';

const scope = { organisationId: randomUUID(), siteId: randomUUID(), actorId: randomUUID() };
const body = { workOrderId: randomUUID(), expectedWorkOrderVersion: 8, technicalReleaseId: randomUUID(),
  invoiceRevisionId: randomUUID(), recipientName: 'Synthetic recipient', custodyReference: 'test',
  handoverNotes: 'Synthetic handover' };
const grant = { id: randomUUID(), grant_revision: 2 };
const payer = randomUUID();

function fixture(options: { grant?: boolean; version?: number; prior?: boolean; release?: boolean;
  hold?: boolean; inspection?:boolean; otherInvoice?: boolean; pending?: boolean; allocated?: string; refunded?: string; credited?: string; payer?: string } = {}) {
  const calls: { sql: string; args?: unknown[] }[] = [];
  const rows = (r: unknown[]) => ({ rows: r, rowCount: r.length });
  const client = {
    async query(sql: string, args?: unknown[]) {
      calls.push(args ? { sql, args } : { sql });
      if (/SELECT public.lock_membership/.test(sql)) return rows([{ can_write: true }]);
      if (/pg_advisory_xact_lock/.test(sql) || /^(BEGIN|COMMIT|ROLLBACK)$/.test(sql) || /set_config/.test(sql)) return rows([]);
      if (/SELECT id FROM work_orders.*FOR UPDATE/.test(sql)) return rows([{ id: body.workOrderId }]);
      if (/lock_vehicle_g5_grant/.test(sql)) return rows([{ snapshot: options.grant === false ? null : grant }]);
      if (/SELECT fingerprint,response FROM command_receipts/.test(sql)) return rows([]);
      if (/SELECT version,client_party_id FROM public.work_orders/.test(sql)) return rows([{ version: options.version ?? 8, client_party_id: payer }]);
      if (/SELECT 1 FROM public.vehicle_g5_handover_decisions/.test(sql)) return rows(options.prior ? [1] : []);
      if (/FROM public.vehicle_technical_release_decisions/.test(sql)) {
        assert.equal(args?.[3], body.technicalReleaseId);
        return rows(options.release === false ? [] : [{ id: body.technicalReleaseId }]);
      }
      if (/FROM public.vehicle_post_release_inspections/.test(sql)) return rows(options.inspection===false?[]:[{outcome:'passed',work_order_version:7}]);
      if (/FROM public.holds h/.test(sql)) return rows(options.hold ? [1] : []);
      if (/SELECT 1 FROM public.vehicle_invoice_revisions/.test(sql)) return rows(options.otherInvoice ? [1] : []);
      if (/FROM public.vehicle_invoice_revisions/.test(sql)) return rows([{ id: body.invoiceRevisionId,
        total_minor: '1000', currency_code: 'GHS', payer_party_id: options.payer ?? payer }]);
      if (/AS pending_refund/.test(sql)) return rows([{ allocated: options.allocated ?? '1000',
        refunded: options.refunded ?? '0', credited: options.credited ?? '0', pending_refund: options.pending ?? false }]);
      if (/INSERT INTO public.vehicle_g5_handover_decisions/.test(sql)) return rows([{ created_at: new Date('2026-01-01T00:00:00Z') }]);
      if (/UPDATE public.work_orders|INSERT INTO domain_events|INSERT INTO command_receipts|INSERT INTO outbox/.test(sql)) return rows([]);
      throw Error('Unexpected query: ' + sql);
    },
    release() {},
  };
  return { db: { connect: async () => client } as unknown as Database, calls };
}

test('G5 locks finance and order, records a net-settled handover and advances the version', async () => {
  const { db, calls } = fixture({ allocated: '1000', refunded: '100', credited: '100' });
  const result = await recordG5CommercialHandover(db, scope, randomUUID(), body);
  assert.equal(result.paidMinor, '900');
  assert.equal(result.currency, 'GHS');
  const index = (pattern: RegExp) => calls.findIndex(x => pattern.test(x.sql));
  assert.ok(index(/pg_advisory_xact_lock/) < index(/FOR UPDATE/));
  assert.ok(index(/FOR UPDATE/) < index(/lock_vehicle_g5_grant/));
  assert.ok(index(/INSERT INTO public.vehicle_g5_handover_decisions/) < index(/UPDATE public.work_orders/));
  assert.ok(index(/INSERT INTO domain_events/) < index(/INSERT INTO command_receipts/));
  assert.ok(index(/INSERT INTO command_receipts/) < index(/INSERT INTO outbox/));
  assert.equal(calls.at(-1)?.sql, 'COMMIT');
});

for (const [name, options, code] of [
  ['missing authority', { grant: false }, 'G5_GRANT_REQUIRED'],
  ['stale order', { version: 9 }, 'STALE_VERSION'],
  ['duplicate handover', { prior: true }, 'HANDOVER_ALREADY_RECORDED'],
  ['stale release', { release: false }, 'TECHNICAL_RELEASE_REQUIRED'],
  ['missing post-release inspection', { inspection: false }, 'POST_RELEASE_INSPECTION_REQUIRED'],
  ['open hold', { hold: true }, 'SAFETY_HOLD_OPEN'],
  ['additional issued invoice', { otherInvoice: true }, 'MULTIPLE_INVOICES_REVIEW_REQUIRED'],
  ['different payer', { payer: randomUUID() }, 'PAYER_MISMATCH'],
  ['pending refund', { pending: true }, 'REFUND_PENDING'],
  ['unsettled invoice', { allocated: '900' }, 'COMMERCIAL_BALANCE_OPEN'],
  ['unmatched refund', { refunded: '100' }, 'COMMERCIAL_BALANCE_OPEN'],
] as const) {
  test('G5 rejects ' + name, async () => {
    const { db, calls } = fixture(options);
    await assert.rejects(recordG5CommercialHandover(db, scope, randomUUID(), body),
      (e: unknown) => typeof e === 'object' && e !== null && 'code' in e && e.code === code);
    assert.equal(calls.at(-1)?.sql, 'ROLLBACK');
    assert.ok(!calls.some(x => /INSERT INTO public.vehicle_g5_handover_decisions/.test(x.sql)));
  });
}
