import type { Database, Scope } from './db.js';
import { openEnquiry, updateEnquiry } from './enquiries.js';
import type { EnquiryCommands } from './whatsapp-sandbox.js';

// Called only from a disposable database fixture with a named synthetic staff member.
// This adapter must not be mounted on public routes or impersonate staff for a live number.
export function fixtureEnquiryCommands(pool: Database, scope: Scope): EnquiryCommands {
  return {
    record: (key, prior, contact) => prior
      ? updateEnquiry(pool, scope, key, prior.id, 'contacts', { ...contact, expectedVersion: prior.version })
      : openEnquiry(pool, scope, key, contact),
    promote: (key, prior, draft) => updateEnquiry(pool, scope, key, prior.id, 'promote', {
      ...draft, expectedVersion: prior.version
    })
  };
}
