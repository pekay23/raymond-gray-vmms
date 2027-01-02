import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { scoped, type Database, type Scope } from '../src/db.js';
import { fixtureEnquiryCommands } from '../src/whatsapp-enquiries.js';
import { replayWhatsAppSandbox } from '../src/whatsapp-sandbox.js';

export async function exerciseWhatsAppSandbox(pool: Database, scope: Scope) {
  const route = { businessAccountId: '111', phoneNumberId: '222', appSecret: randomBytes(32) };
  const from = '15550100001';
  const messages = ['Hi', '1', 'Synthetic customer', 'TEST car', 'Routine check', 'Monday'].map((body, i) =>
    ({ from, id: 'wamid.synthetic' + i, timestamp: String(100 + i), type: 'text', text: { body } }));
  const bytes = Buffer.from(JSON.stringify({
    object: 'whatsapp_business_account',
    entry: [{ id: route.businessAccountId, changes: [{
      field: 'messages', value: { messaging_product: 'whatsapp', metadata: { phone_number_id: route.phoneNumberId }, messages }
    }] }]
  }));
  const batch = { bytes, signature: 'sha256=' + createHmac('sha256', route.appSecret).update(bytes).digest('hex') };
  const run = () => replayWhatsAppSandbox(route, [batch, batch], fixtureEnquiryCommands(pool, scope));
  const [first, second] = await Promise.all([run(), run()]);
  const restart = await run();
  const receipt = first.sessions.get(from)?.receipt;
  assert.ok(receipt?.requestId && receipt.reference);
  assert.equal(first.continuations.size, 1);
  assert.deepEqual(first, second);
  assert.deepEqual(first, restart);
  // Signed, well-formed event ID reuse after restart must not replace the initial greeting.
  const edited = Buffer.from(bytes.toString().replace('"Hi"', '"Changed"'));
  await assert.rejects(replayWhatsAppSandbox(route, [{
    bytes: edited, signature: 'sha256=' + createHmac('sha256', route.appSecret).update(edited).digest('hex')
  }], fixtureEnquiryCommands(pool, scope)), { code: 'IDEMPOTENCY_CONFLICT' });
  const repeated = Buffer.from(bytes.toString().replaceAll('wamid.synthetic', 'wamid.repeated'));
  const duplicate = { bytes: repeated, signature: 'sha256=' + createHmac('sha256', route.appSecret).update(repeated).digest('hex') };
  const hold = () => replayWhatsAppSandbox(route, [duplicate], fixtureEnquiryCommands(pool, scope));
  const held = await hold();
  assert.deepEqual(await hold(), held);
  assert.equal(held.sessions.get(from)?.receipt.requestId, null);
  assert.equal(held.continuations.size, 0);
  assert.equal(held.alerts[0]?.reason, 'staff-review');
  assert.doesNotMatch(JSON.stringify(held.prompts.slice(1)), /duplicate|existing|RG-/);
  await scoped(pool, scope, async client => {
    const { rows } = await client.query(`
      SELECT e.id, r.id AS request_id, r.public_reference, r.work_order_id, count(*)::int AS contacts
      FROM enquiry_contacts c
      JOIN customer_enquiries e ON (e.organisation_id,e.site_id,e.id)=(c.organisation_id,c.site_id,c.enquiry_id)
      JOIN service_requests r ON (r.organisation_id,r.site_id,r.id)=(e.organisation_id,e.site_id,e.request_id)
      WHERE c.organisation_id=$1 AND c.site_id=$2 AND c.channel='whatsapp' AND c.contact_identifier=$3
      GROUP BY e.id, r.id, r.public_reference, r.work_order_id`, [scope.organisationId, scope.siteId, '+' + from]);
    assert.deepEqual(rows, [{ id: receipt.id, request_id: receipt.requestId, public_reference: receipt.reference,
      work_order_id: null, contacts: messages.length }]);
  });
}
