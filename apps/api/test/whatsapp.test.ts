import assert from 'node:assert/strict';
import { createHmac, randomBytes } from 'node:crypto';
import { test } from 'node:test';
import { verifyChallenge, verifyWhatsAppBatch } from '../src/whatsapp-webhook.js';
import { evaluateSend, type SendContext } from '../src/whatsapp-intake.js';
import { replayWhatsAppSandbox, type EnquiryCommands } from '../src/whatsapp-sandbox.js';

const route = { businessAccountId: '111', phoneNumberId: '222', appSecret: randomBytes(32) };
const from = '15550100001';
const msg = (body: string, index: number) => ({
  id: 'wamid.test' + index, from, timestamp: String(100 + index), type: 'text', text: { body }
});
function batch(messages: unknown[], statuses: unknown[] = []) {
  const value = { metadata: { phone_number_id: route.phoneNumberId }, messaging_product: 'whatsapp', messages, statuses };
  const bytes = Buffer.from(JSON.stringify({
    object: 'whatsapp_business_account', entry: [{ id: route.businessAccountId, changes: [{ field: 'messages', value }] }]
  }));
  return { bytes, signature: 'sha256=' + createHmac('sha256', route.appSecret).update(bytes).digest('hex') };
}
function sink() {
  const records: Parameters<EnquiryCommands['record']>[2][] = [];
  const drafts: string[] = [];
  const commands: EnquiryCommands = {
    async record(key, prior, contact) {
      records.push(contact);
      return { id: key, version: 1, reference: null, requestId: null, ...prior };
    },
    async promote(key, prior, draft) {
      drafts.push(draft.requestKind);
      return { ...prior, requestId: key, reference: 'RG-SYNTHETIC' };
    }
  };
  return { records, drafts, commands };
}

test('challenge and raw bytes are authenticated before parsing, routing or writes', async () => {
  const query = { 'hub.mode': 'subscribe', 'hub.challenge': '401', 'hub.verify_token': 'fixture' };
  assert.equal(verifyChallenge(query, 'fixture'), '401');
  assert.throws(() => verifyChallenge(query, 'other'));
  assert.throws(() => verifyChallenge({ ...query, 'hub.mode': 'unsubscribe' }, 'fixture'));
  const a = batch([msg('hello', 1)]);
  assert.throws(() => verifyWhatsAppBatch({ ...route, phoneNumberId: '3' }, a), /destination/);
  assert.throws(() => verifyWhatsAppBatch({ ...route, businessAccountId: '3' }, a), /destination/);
  assert.throws(() => verifyWhatsAppBatch(route, { ...a, signature: '' }), /envelope/);
  assert.throws(() => verifyWhatsAppBatch(route, batch([{ ...msg('test', 1), from: 'x' }])), /payload/);
  const { commands, records } = sink();
  const edited = { ...a, bytes: Buffer.concat([a.bytes, Buffer.from(' ')]) };
  await assert.rejects(replayWhatsAppSandbox(route, [a, edited], commands), /signature/);
  await assert.rejects(replayWhatsAppSandbox(route, [a, batch([msg('changed', 1)])], commands), /Conflicting/);
  assert.equal(records.length, 0);
});

test('signed batch replay creates a single reference intent and no duplicate draft', async () => {
  const { commands, drafts, records } = sink();
  const menu = { ...msg('ignored', 1), type: 'interactive', interactive: { list_reply: { id: '3' } } };
  const a = batch([msg('Hi', 0), menu]);
  const b = batch([menu, msg('Test', 2), msg('ABC vehicle', 3), msg('Noise', 4), msg('Friday', 5)]);
  const result = await replayWhatsAppSandbox(route, [a, b, a, b], commands);
  assert.deepEqual(drafts, ['repair-maintenance']);
  assert.equal(records.length, 6);
  assert.match(records[3]!.message, /vehicle registration.+\nABC vehicle/);
  assert.equal(result.sessions.get(from)?.state.paused, true);
  assert.deepEqual([...result.continuations.values()], [{ purpose: 'reference', requiresVerification: true }]);
  assert.equal(result.alerts.at(-1)?.reason, 'staff-review');
  assert.doesNotMatch(JSON.stringify(result.prompts), /RG-SYNTHETIC|ABC vehicle|15550100001/);
});

test('manual service categories never silently become repair orders, existing requests disclose nothing', async () => {
  for (const choice of ['2', '4', '5', '6', '7', '8', '9']) {
    const { commands, drafts } = sink();
    const result = await replayWhatsAppSandbox(route, [batch([choice, 'no', 'RG-999', 'agent', '1'].map(msg))], commands);
    assert.equal(drafts.length, 0);
    assert.equal(result.sessions.get(from)?.state.paused, true);
    assert.doesNotMatch(JSON.stringify(result.prompts), /RG-999/);
    assert.equal(result.continuations.size, 0);
  }
});

test('field questions request access and destination, withhold coordinates and stop on danger', async () => {
  const { commands, records } = sink();
  const location = { ...msg('hidden', 2), type: 'location', location: { latitude: 15.123, longitude: 11.222 } };
  const a = batch([msg('5', 0), msg('none', 1), location, ...['gate', 'test', 'vehicle', 'tow', 'depot'].map((s, i) => msg(s, i + 3))]);
  const result = await replayWhatsAppSandbox(route, [a], commands);
  assert.doesNotMatch(JSON.stringify(records), /15.123|11.222/);
  assert.match(JSON.stringify(result.prompts), /access restrictions/);
  assert.match(JSON.stringify(result.prompts), /towed/);
  const urgent = await replayWhatsAppSandbox(route, [batch(['4', 'yes', '1'].map(msg))], sink().commands);
  assert.equal(urgent.alerts[0]?.reason, 'urgent');
  assert.match(urgent.prompts.at(-1)?.text ?? '', /emergency services/);
  assert.equal(urgent.continuations.size, 0);
});

test('media, secrets, opt-out and out-of-order messages fail closed', async () => {
  const media = { ...msg('private', 3), type: 'image', image: { id: 'private-image' } };
  for (const event of [media, msg('OTP 721341', 3), msg('stop', 3), msg('late', 0)]) {
    const { commands, records } = sink();
    const result = await replayWhatsAppSandbox(route, [batch([msg('1', 2), event, msg('again', 4)])], commands);
    assert.doesNotMatch(JSON.stringify(records), /private|721341/);
    assert.ok(result.sessions.get(from)?.state.paused);
    if (event.text.body === 'stop') {
      assert.ok(result.sessions.get(from)?.state.optedOut);
      assert.equal(result.prompts.length, 1);
      assert.equal(result.continuations.size, 0);
    }
  }
});

test('concurrent senders on a shared number cannot inherit a draft or consent from each other', async () => {
  const { commands, drafts } = sink();
  const other = '15550100002';
  const a = batch([msg('3', 0), { ...msg('Please stop messaging me', 1), from: other }, msg('Example', 2)]);
  const result = await replayWhatsAppSandbox(route, [a], commands);
  assert.equal(result.sessions.size, 2);
  assert.equal(result.sessions.get(other)?.state.optedOut, true);
  assert.equal(result.sessions.get(other)?.receipt.requestId, null);
  assert.equal(result.sessions.get(from)?.state.optedOut, false);
  assert.equal(result.continuations.size, 1);
  assert.equal(drafts.length, 1);
});

test('deduplicate status events while keeping distinct late statuses and alerting on failures', async () => {
  const { commands, records } = sink();
  const a = batch([], ['read', 'sent', 'failed', 'delivered'].map((status, i) =>
    ({ status, recipient_id: from, timestamp: String(100 + i), id: 'wamid.outgoing' })));
  const result = await replayWhatsAppSandbox(route, [a, a], commands);
  assert.equal(result.latest.get('wamid.outgoing')?.status, 'read');
  assert.equal(result.history.length, 4);
  assert.equal(result.alerts.length, 1);
  assert.equal(records.length, 0);
});

test('retry transient failures under the same key, never swallow permanent failure', async () => {
  const { commands } = sink();
  const attempts: string[] = [];
  const journal = [batch([msg('1', 0)])];
  await replayWhatsAppSandbox(route, journal, {
    ...commands,
    async record(key, prior, contact) {
      attempts.push(key);
      if (attempts.length < 3) throw Object.assign(new Error('Transient'), { code: '40001' });
      return commands.record(key, prior, contact);
    }
  });
  assert.equal(attempts.length, 3);
  assert.equal(new Set(attempts).size, 1);
  await assert.rejects(replayWhatsAppSandbox(route, journal, {
    ...commands, async record() { throw new Error('No permission'); }
  }), /No permission/);
});

test('send-time policy rechecks window, opt-out, purpose, recipient and ambiguous retries', () => {
  const context: SendContext = { now: 86400, lastInbound: 1, optedOut: false, permission: ['reference'],
    verifiedDestination: true, verifiedIdentity: true, approvedTemplates: ['reference'], previous: 'none' };
  assert.equal(evaluateSend('reply', context), 'session-reply');
  assert.equal(evaluateSend('reply', { ...context, lastInbound: 0 }), 'window-closed');
  assert.equal(evaluateSend('reply', { ...context, lastInbound: null }), 'window-closed');
  assert.equal(evaluateSend('reference', { ...context, lastInbound: 0 }), 'template');
  assert.equal(evaluateSend('reference', { ...context, approvedTemplates: [] }), 'template-required');
  assert.equal(evaluateSend('reference', { ...context, verifiedIdentity: false }), 'verify-recipient');
  assert.equal(evaluateSend('reference', { ...context, verifiedDestination: false }), 'verify-recipient');
  assert.equal(evaluateSend('payment', context), 'permission-required');
  assert.equal(evaluateSend('reference', { ...context, previous: 'unknown' }), 'reconcile-first');
  assert.equal(evaluateSend('reference', { ...context, previous: 'accepted' }), 'already-accepted');
  assert.equal(evaluateSend('reference', { ...context, previous: 'definite-failure', optedOut: true }), 'opted-out');
});
