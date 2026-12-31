import { z } from 'zod';
const pointSchema=z.object({lat:z.number().min(-90).max(90),lng:z.number().min(-180).max(180)}).strict();
const serviceKindSchema=z.enum(['roadside','home','workplace','mobile-service','mobile-repair','recovery']);

/** Shared direct contract. Routes remain disabled until separately configured and confirmed. */
const reference=z.string().trim().min(1).max(160);
const reportedLocation=z.object({address:z.string().trim().min(1).max(500),point:pointSchema.nullable(),
  correctedByCustomer:z.boolean()}).strict();
export const vehicleServicesCatchmentV2Submission=z.object({
  contractVersion:z.literal(2),externalRequestId:reference,revision:z.number().int().positive(),
  customerSubject:reference,vehicleReference:reference,service:serviceKindSchema,
  pickup:reportedLocation,destination:reportedLocation.nullable(),
  condition:z.string().trim().min(1).max(4000),destinationAgreement:z.boolean(),
}).strict();
export const vehicleServicesCatchmentV2Tracking=z.object({
  contractVersion:z.literal(2),externalRequestId:reference,customerSubject:reference,
}).strict();
export const vehicleServicesCatchmentV2Approval=z.object({
  contractVersion:z.literal(2),externalRequestId:reference,customerSubject:reference,
  quoteId:z.uuid().nullable(),disclosureDigest:z.string().regex(/^[a-f0-9]{64}$/).nullable(),decision:z.enum(['accept','callback']),consentReference:reference,
}).strict().refine(b=>b.decision==='accept'?!!b.quoteId&&!!b.disclosureDigest:!!b.quoteId===!!b.disclosureDigest,'Quote and disclosure must be supplied together.');
export const vehicleServicesCatchmentV2Result=z.object({
  contractVersion:z.literal(2),externalRequestId:reference,requestId:z.uuid().nullable(),
  state:z.enum(['manual-review','ineligible','awaiting-quote','awaiting-approval','approved','dispatched','completed']),
  eligibility:z.enum(['local','inbound-exception','manual-review','ineligible']),
  quote:z.object({id:z.uuid(),revision:z.number().int().positive(),currency:z.literal('GHS'),
    lines:z.array(z.object({code:z.string(),amountMinor:z.string().regex(/^-?[0-9]+$/)}).strict()),
    totalMinor:z.string().regex(/^[0-9]+$/),validUntil:z.iso.datetime({offset:true})}).strict().nullable(),
}).strict();
export const vehicleServicesCatchmentV2Paths={
  submission:'/api/v1/integrations/vehicle-services/v2/requests',
  tracking:'/api/v1/integrations/vehicle-services/v2/tracking',
  approval:'/api/v1/integrations/vehicle-services/v2/approvals',
} as const;

// Proposed extension. Vehicle Services must adopt and confirm this schema before activation.
export const vehicleServicesCatchmentV2DetailedResult=vehicleServicesCatchmentV2Result.extend({
 quote:vehicleServicesCatchmentV2Result.shape.quote.unwrap().extend({
  details:z.object({
   tariffVersionId:z.uuid(),payer:z.enum(['customer','insurer']),
   entitlement:z.object({applied:z.boolean(),creditMinor:z.string().regex(/^\d+$/),
    status:z.enum(['not-selected','service-excluded','exhausted','no-credit','applied']),
    coveredServices:z.array(serviceKindSchema).nullable(),excludedServices:z.array(serviceKindSchema).nullable()}).strict(),
   disclosure:z.object({version:z.literal(1),digest:z.string().regex(/^[a-f0-9]{64}$/),customerMayAccept:z.boolean(),
    reason:z.enum(['ready','insurer-approval-required','safety-review-required','expired','state-review-required'])}).strict(),
   legs:z.array(z.object({kind:z.enum(['base-pickup','loaded','return']),metres:z.string().regex(/^\d+$/)}).strict()),
   safety:z.enum(['review-required','reviewed']),
   supplementary:z.boolean(),
  }).strict(),
 }).nullable(),
}).strict();

export const vehicleServicesCatchmentV2ZoneRequest=z.object({contractVersion:z.literal(2)}).strict();
export const vehicleServicesCatchmentV2ZoneResult=z.object({
 contractVersion:z.literal(2),zoneId:z.uuid(),revision:z.number().int().positive(),
 reference:pointSchema,radiusMetres:z.literal(40000),method:z.enum(['radial','road']),
 boundary:z.enum(['inclusive','exclusive','review']),boundaryToleranceMetres:z.number().int().nonnegative(),
 polygon:z.array(pointSchema).min(3).nullable(),effectiveFrom:z.iso.datetime({offset:true}),
 effectiveUntil:z.iso.datetime({offset:true}).nullable(),
}).strict();
export const vehicleServicesCatchmentV2InvoiceRequest=z.object({
 contractVersion:z.literal(2),externalRequestId:reference,customerSubject:reference,invoiceId:z.uuid(),
}).strict();
export const vehicleServicesCatchmentV2InvoiceResult=z.object({
 contractVersion:z.literal(2),invoiceId:z.uuid(),number:z.string().min(1),currency:z.literal('GHS'),
 totalMinor:z.string().regex(/^\d+$/),contentSha256:z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
export const vehicleServicesCatchmentV2PrivatePaths={
 zone:'/api/v1/integrations/vehicle-services/v2/zone',
 invoice:'/api/v1/integrations/vehicle-services/v2/invoice',
} as const;

// Proposed capture metadata extension. Customer coordinates remain unverified until staff review.
const capturedLocation=reportedLocation.extend({
 capture:z.object({source:z.enum(['search','device','manual']),capturedAt:z.iso.datetime({offset:true}),
  accuracyMetres:z.number().nonnegative().max(100000).nullable()}).strict(),
}).strict();
export const vehicleServicesCatchmentV2CapturedSubmission=vehicleServicesCatchmentV2Submission.extend({
 pickup:capturedLocation,destination:capturedLocation.nullable(),
}).strict();
