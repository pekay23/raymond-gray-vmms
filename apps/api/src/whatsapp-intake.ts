import type { Inbound } from './whatsapp-webhook.js';

const welcome = 'Welcome to Raymond Gray. Choose 1 routine servicing, 2 diagnostics, 3 repairs, 4 roadside assistance, 5 towing, 6 parts, 7 existing request, 8 other enquiry or 9 human support.';
const fields = {
  name: 'What is your name?',
  vehicle: 'Please give your vehicle registration, make and model, or say unknown.',
  issue: 'Briefly describe the issue or service needed.',
  booking: 'What date, time and service location would you prefer?',
  safety: 'Are there any urgent safety concerns? If in immediate danger, contact emergency services now.',
  pickup: 'Please send a location pin or pickup address.',
  access: 'What access restrictions should staff know about?',
  destination: 'Where would you like the vehicle towed?',
  part: 'What part number or specification do you need?',
  reference: 'Please provide the request reference. Staff must verify your identity before sharing any details.',
  other: 'How can we assist you?'
};
type Question = keyof typeof fields;
const booking: Question[] = ['name', 'vehicle', 'issue', 'booking'];
const roadside: Question[] = ['safety', 'pickup', 'access', 'name', 'vehicle', 'issue'];
const choices = new Map<string, { label: string; questions: Question[]; kind?: DraftKind }>([
  ['1', { label: 'Routine servicing', questions: booking, kind: 'routine-maintenance' }],
  ['2', { label: 'Diagnostics', questions: booking }],
  ['3', { label: 'Repairs', questions: booking, kind: 'repair-maintenance' }],
  ['4', { label: 'Roadside assistance', questions: roadside }],
  ['5', { label: 'Towing', questions: [...roadside, 'destination'] }],
  ['6', { label: 'Parts and consumables', questions: ['name', 'part'] }],
  ['7', { label: 'Existing request', questions: ['reference'] }],
  ['8', { label: 'Other enquiry', questions: ['other'] }]
]);

type DraftKind = 'routine-maintenance' | 'repair-maintenance';
export type Conversation = {
  selected?: string;
  pending: Question[];
  lastAt: number;
  paused: boolean;
  optedOut: boolean;
  urgent: boolean;
};
export type Step = {
  state: Conversation;
  message: string;
  nextAction: string;
  prompt?: string;
  draft?: { requestKind: DraftKind; concern: string };
};

const emergency = 'If in immediate danger, contact emergency services now. This chat cannot arrange emergency dispatch.';
const staff = 'Your enquiry is recorded for staff review. Availability and price are not confirmed.';

export function advanceConversation(previous: Conversation | undefined, event: Inbound): Step {
  const state: Conversation = {
    pending: [], paused: false, optedOut: false, urgent: false, ...previous,
    lastAt: Math.max(previous?.lastAt ?? 0, event.at)
  };
  const answer = event.body;
  const selected = choices.get(state.selected ?? '');
  const question = state.pending[0];
  const sensitive = /\b(?:otp|passcode|password|pin code|cvv)\b|(?:\d[ -]?){13,19}/i.test(answer);
  const optedOut = /^(?:please )?(?:stop(?: all| messaging me| sending messages)?|unsubscribe|opt[ -]?out|do not (?:contact|message) me)[.! ]*$/i.test(answer);
  const danger = /\b(urgent|unsafe|danger|emergency|fire|smoke|injured|accident|crash|collision|trapped)\b/i.test(answer)
    || (question === 'safety' && !/^(?:no|none|safe)[.! ]*$/i.test(answer));
  // Retain the prompt beside its answer so reviewers can interpret short replies.
  const labelled = question ? fields[question] + '\n' + answer : answer;
  const message = sensitive ? '[Possible sensitive data withheld.]' : labelled.length <= 4000 ? labelled : answer;
  function handover(reason: string, prompt: string): Step {
    state.paused = true;
    const nextAction = (state.urgent ? 'Urgent — ' : '') + 'Service Advisor review. ' + reason;
    return previous?.paused || state.optedOut ? { state, message, nextAction } : { state, message, nextAction, prompt };
  }
  state.optedOut ||= optedOut;
  state.urgent ||= danger;
  if (danger) return handover('Check immediate safety concerns.', emergency);
  if (state.optedOut) return handover('Opt-out recorded. Suppress messages.', staff);
  if (state.paused) return handover('Keep automation paused until staff review.', staff);
  if (sensitive) return handover('Sensitive content withheld.', 'Never share login codes, passwords or card details here.');
  if (event.content === 'quarantine') return handover('Unsupported content withheld. Request a secure upload.', staff);
  if (event.at < state.lastAt) return handover('Review out-of-order message.', staff);
  if (/^(9|human|agent|help|staff|support)$/i.test(answer) || /\b(human|agent|speak to|talk to)\b/i.test(answer)) {
    return handover('Customer asked for assistance.', staff);
  }
  if (event.content === 'location' && question !== 'pickup') return handover('Location requires review.', staff);
  if (!selected) {
    const choice = choices.get(answer);
    if (!choice) {
      if (previous) return handover('Clarify the requested service.', staff);
      return { state, message, nextAction: 'Await service selection.', prompt: welcome };
    }
    state.selected = answer;
    state.pending = [...choice.questions];
    const step: Step = {
      state, message: choice.label, nextAction: 'Await ' + choice.label + ' details.',
      prompt: fields[state.pending[0]!]
    };
    // Only these two menu options map directly to existing approved request kinds.
    if (choice.kind) step.draft = { requestKind: choice.kind, concern: choice.label + ' requested via WhatsApp. Details in enquiry transcript.' };
    return step;
  }
  state.pending = state.pending.slice(1);
  const next = state.pending[0];
  if (!next) {
    const reason = state.selected === '7' ? 'Verify identity before linking an existing request.'
      : 'Confirm ' + selected.label + ' details and check for existing requests.';
    return handover(reason, staff);
  }
  return { state, message, nextAction: 'Await ' + selected.label + ' details.', prompt: fields[next] };
}

// Review copy only. Never infer provider approval from a template existing here.
export const proposedTemplates = {
  reference: 'Your request {{1}} is recorded. Sign in securely at {{2}} to review your details. Availability is pending.',
  quote: 'A quotation is ready for review. Sign in securely at {{1}}.',
  payment: 'A payment has been verified. Sign in securely at {{1}} to review your records.',
  booking: 'Your booking has been updated. Sign in securely at {{1}}.',
  dispatch: 'A dispatch update is available. Sign in securely at {{1}}.',
  completion: 'A service completion update is available. Sign in securely at {{1}}.',
  reminder: 'You have a service reminder. Sign in securely at {{1}}.'
};
type Purpose = keyof typeof proposedTemplates;
export type SendContext = {
  now: number; lastInbound: number | null; optedOut: boolean; permission: Purpose[];
  verifiedDestination: boolean; verifiedIdentity: boolean;
  approvedTemplates: Purpose[];
  previous: 'none' | 'unknown' | 'definite-failure' | 'accepted';
};

// Called on every attempt, including retries. A service reply contains no account information.
export function evaluateSend(purpose: Purpose | 'reply', context: SendContext) {
  if (context.previous === 'accepted') return 'already-accepted';
  if (context.previous === 'unknown') return 'reconcile-first';
  if (context.optedOut) return 'opted-out';
  if (purpose === 'reply') {
    const age = context.lastInbound === null ? Infinity : context.now - context.lastInbound;
    return age >= 0 && age < 86400 ? 'session-reply' : 'window-closed';
  }
  if (!context.verifiedDestination || !context.verifiedIdentity) return 'verify-recipient';
  if (!context.permission.includes(purpose)) return 'permission-required';
  return context.approvedTemplates.includes(purpose) ? 'template' : 'template-required';
}
