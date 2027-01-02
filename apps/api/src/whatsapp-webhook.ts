// Cloud API fixture boundary. No network listener or provider credentials.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';

const providerId = z.string().regex(/^[A-Za-z0-9._=+/-]{1,256}$/);
const phone = z.string().regex(/^\d{7,15}$/);
const time = z.string().regex(/^\d{1,11}$/).transform(Number);
const reply = z.object({ id: providerId });
const message = z.object({
  id: providerId, from: phone, timestamp: time, type: z.string().min(1).max(64),
  text: z.object({ body: z.string().trim().min(1).max(4096) }).optional(),
  interactive: z.object({ button_reply: reply.optional(), list_reply: reply.optional() }).optional(),
  location: z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) }).optional()
});
const delivery = z.object({
  id: providerId, recipient_id: phone, timestamp: time,
  status: z.enum(['sent', 'delivered', 'read', 'failed'])
});
const change = z.object({
  field: z.literal('messages'),
  value: z.object({
    messaging_product: z.literal('whatsapp'),
    metadata: z.object({ phone_number_id: z.string().regex(/^\d{1,32}$/) }),
    messages: z.array(message).max(100).default([]),
    statuses: z.array(delivery).max(100).default([])
  }).refine(v => v.messages.length + v.statuses.length > 0)
});
const webhook = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(z.object({
    id: z.string().regex(/^\d{1,32}$/), changes: z.array(change).min(1).max(100)
  })).min(1).max(100)
});

export type WhatsAppRoute = { businessAccountId: string; phoneNumberId: string; appSecret: Buffer };
export type SignedBatch = { bytes: Buffer; signature: string };
export type Inbound = {
  kind: 'message'; key: string; from: string; at: number;
  content: 'text' | 'location' | 'quarantine'; body: string;
};
export type Delivery = { kind: 'delivery'; key: string } & z.infer<typeof delivery>;

export function verifyChallenge(query: unknown, verificationToken: string) {
  const parsed = z.object({
    'hub.mode': z.literal('subscribe'),
    'hub.challenge': z.string().regex(/^\d{1,64}$/),
    'hub.verify_token': z.string().min(1).max(512)
  }).safeParse(query);
  if (parsed.success && verificationToken) {
    const actual = Buffer.from(parsed.data['hub.verify_token']);
    const expected = Buffer.from(verificationToken);
    if (actual.length === expected.length && timingSafeEqual(actual, expected)) return parsed.data['hub.challenge'];
  }
  throw new Error('Invalid verification challenge');
}

function normalise(input: z.infer<typeof message>): Pick<Inbound, 'body' | 'content'> {
  if (input.type === 'location' && input.location) {
    // Never copy precise coordinates into the general staff transcript.
    return { content: 'location', body: '[Location supplied. Verify privately before routing.]' };
  }
  const text = input.type === 'text' ? input.text?.body
    : input.type === 'interactive' ? input.interactive?.button_reply?.id ?? input.interactive?.list_reply?.id
    : undefined;
  // Never fetch media or follow customer URLs. Invalid or oversized messages also require human review.
  if (!text || text.length > 4000 || text.includes('\0')) {
    return { content: 'quarantine', body: '[Unsupported content withheld. Staff review required.]' };
  }
  return { content: 'text', body: text };
}

export function verifyWhatsAppBatch(route: WhatsAppRoute, batch: SignedBatch): (Inbound | Delivery)[] {
  if (!route.appSecret.length || batch.bytes.length > 256 * 1024 || !/^sha256=[a-f0-9]{64}$/.test(batch.signature)) {
    throw new Error('Invalid webhook envelope');
  }
  const digest = createHmac('sha256', route.appSecret).update(batch.bytes).digest();
  if (!timingSafeEqual(Buffer.from(batch.signature.slice(7), 'hex'), digest)) throw new Error('Invalid webhook signature');
  let parsed;
  try {
    parsed = webhook.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(batch.bytes)));
  } catch {
    throw new Error('Invalid webhook payload');
  }
  const events: (Inbound | Delivery)[] = [];
  for (const entry of parsed.entry) for (const { value } of entry.changes) {
    if (entry.id !== route.businessAccountId || value.metadata.phone_number_id !== route.phoneNumberId) {
      throw new Error('Unrecognised WhatsApp destination');
    }
    for (const m of value.messages) events.push({
      kind: 'message', key: route.phoneNumberId + ':' + m.id,
      from: m.from, at: m.timestamp, ...normalise(m)
    });
    for (const s of value.statuses) events.push({
      kind: 'delivery', key: [route.phoneNumberId, s.id, s.recipient_id, s.status, s.timestamp].join(':'), ...s
    });
  }
  return events;
}
