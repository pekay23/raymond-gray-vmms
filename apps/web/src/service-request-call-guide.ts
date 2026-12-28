export type ServiceRequestKind =
  | 'repair-maintenance'
  | 'routine-maintenance'
  | 'psai'
  | 'service-centre-pdi'
  | 'ev-assessment';

// Optional questions for an advisor. Answers remain reported observations in
// the existing request; these prompts never authorize work or confirm safety.
export const serviceRequestCallQuestions: Record<ServiceRequestKind, readonly string[]> = {
  'repair-maintenance': [
    'What happened, when did it start, and is it still happening?',
    'Were any warning messages or hazards reported? Record their wording if known.',
  ],
  'routine-maintenance': [
    'What service is being requested, and what mileage or date was reported?',
    'Is there a service reminder or a separate concern to record?',
  ],
  psai: [
    'What shipping or shipment reference was provided?',
    'Was any damage or discrepancy reported after shipping?',
  ],
  'service-centre-pdi': [
    'Where is the vehicle coming from, if known?',
    'Are there any reported concerns to include with the inspection request?',
  ],
  'ev-assessment': [
    'What was reported about the incident and the vehicle’s current location?',
    'Were any battery warnings or hazards reported? Refer urgent hazards to the site’s emergency process.',
  ],
};
