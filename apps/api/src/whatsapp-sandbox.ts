// Replay the complete signed fixture journal for one synthetic site/number.
// The durable records are enquiry commands and their receipts, never a bot order ledger.
// Status projections and prompts below are rehearsal output only. Nothing sends messages.
import { createHash } from 'node:crypto';
import { ApiError } from './errors.js';
import { verifyWhatsAppBatch, type SignedBatch, type WhatsAppRoute, type Delivery, type Inbound } from './whatsapp-webhook.js';
import { advanceConversation, type Conversation, type Step } from './whatsapp-intake.js';

type Receipt = { id: string; version: number; requestId: string | null; reference: string | null };
type Session = { state: Conversation; receipt: Receipt };
type Contact = { channel: 'whatsapp'; contactIdentifier: string; message: string; nextAction: string; providerEventId: string };
export type EnquiryCommands = {
  record(key: string, prior: Receipt | undefined, contact: Contact): Promise<Receipt>;
  promote(key: string, prior: Receipt, details: NonNullable<Step['draft']> & { reportedContactPhone: string }): Promise<Receipt>;
};

function commandId(action: string, eventKey: string) {
  const bytes = createHash('sha256').update('whatsapp-fixture:' + action + ':' + eventKey).digest();
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString('hex', 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
}

async function retryCommand(run: () => Promise<Receipt>) {
  for (let attempt = 0; ; attempt++) {
    try { return await run(); }
    catch (error) {
      const code = error instanceof Error && 'code' in error ? error.code : null;
      if (attempt >= 2 || !['40001', '40P01', 'ECONNRESET', 'ETIMEDOUT'].includes(String(code))) throw error;
      await new Promise(resolve => setTimeout(resolve, 25 * 2 ** attempt));
    }
  }
}

export async function replayWhatsAppSandbox(route: WhatsAppRoute, journal: SignedBatch[], commands: EnquiryCommands) {
  const seen = new Map<string, Inbound | Delivery>();
  for (const batch of journal) for (const event of verifyWhatsAppBatch(route, batch)) {
    const previous = seen.get(event.key);
    if (previous && JSON.stringify(previous) !== JSON.stringify(event)) throw new Error('Conflicting webhook event');
    seen.set(event.key, event);
  }
  const sessions = new Map<string, Session>();
  const history: Delivery[] = [];
  const latest = new Map<string, Delivery>();
  const rank = { sent: 1, failed: 2, delivered: 3, read: 4 };
  const alerts: { key: string; reason: 'urgent' | 'staff-review' | 'failed-delivery' }[] = [];
  const prompts: { key: string; text: string }[] = [];
  const continuations = new Map<string, { purpose: 'reference'; requiresVerification: true }>();
  for (const event of seen.values()) {
    if (event.kind === 'delivery') {
      history.push(event);
      const previous = latest.get(event.id);
      if (!previous || rank[previous.status] < rank[event.status]) latest.set(event.id, event);
      if (event.status === 'failed') alerts.push({ key: event.key, reason: 'failed-delivery' });
      continue;
    }
    const prior = sessions.get(event.from);
    const step = advanceConversation(prior?.state, event);
    const contact: Contact = {
      channel: 'whatsapp', contactIdentifier: '+' + event.from,
      message: step.message, nextAction: step.nextAction, providerEventId: event.key
    };
    const recorded = await retryCommand(() => commands.record(commandId('contact', event.key), prior?.receipt, contact));
    let receipt = recorded;
    const draft = step.draft;
    if (draft && !recorded.requestId) {
      try {
        receipt = await retryCommand(() => commands.promote(commandId('promote', event.key), recorded,
          { ...draft, reportedContactPhone: contact.contactIdentifier }));
        if (!receipt.requestId || !receipt.reference) throw new Error('Missing draft receipt');
        continuations.set(receipt.requestId, { purpose: 'reference', requiresVerification: true });
      } catch (error) {
        // A committed handover makes the earlier promotion version stale on replay.
        // Only the exact handover receipt can satisfy that retry. Other stale writes still fail.
        if (!(error instanceof ApiError) || !['DISTINCT_REASON_REQUIRED', 'STALE_VERSION'].includes(error.code)) throw error;
        step.state.paused = true;
        step.prompt = 'Your enquiry is recorded for staff review. Availability is pending.';
        receipt = await retryCommand(() => commands.record(commandId('handover', event.key), recorded, {
          ...contact, providerEventId: 'review:' + event.key, message: '[Automated intake paused for staff review.]',
          nextAction: 'Verify identity and review possible duplicate before linking or opening a separate request.'
        }));
      }
    }
    sessions.set(event.from, { state: step.state, receipt });
    if (step.prompt) prompts.push({ key: event.key, text: step.prompt });
    if (step.state.paused && (!prior?.state.paused || (step.state.urgent && !prior.state.urgent))) {
      alerts.push({ key: event.key, reason: step.state.urgent ? 'urgent' : 'staff-review' });
    }
    if (step.state.optedOut && receipt.requestId) continuations.delete(receipt.requestId);
  }
  return { sessions, history, latest, alerts, prompts, continuations };
}
