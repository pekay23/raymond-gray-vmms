import { writeFile } from 'node:fs/promises';
import { z } from 'zod';
import * as c from '../src/service-catchment.js';
import * as v from '../src/vehicle-services-catchment-contract.js';
const schemas={
 'staff/policies':c.proposal,'staff/policies/:id/decision':c.decision,'staff/quotes':c.quoteInput,
 'staff/cases/:id/payer-approval':c.transition,'staff/cases/:id/insurer-approval':c.transition,'staff/cases/:id/safety-review':c.safety,
 'staff/cases/:id/dispatch':c.dispatch,'staff/cases/:id/progress':c.progressInput,
 'staff/cases/:id/actuals':c.actualInput,'staff/cases/:id/actuals-approval':c.actualDecision,
 'staff/cases/:id/complete':c.actualDecision,'staff/insurer-access':c.accessInput,
 'staff/referrals':c.referral,'staff/requests/:id/insurer-payer':c.insurerPayerInput,'staff/accounts':c.accountInput,'staff/memberships':c.membershipInput,
 'staff/manual-routes':c.manualRouteInput,'staff/location-reviews':c.locationReviewInput,'staff/revoke':z.object({reason:z.string().trim().min(1).max(1000)}).strict(),
 'staff/locations/geocode':z.object({address:z.string().trim().min(1).max(500)}).strict(),
 'proposed-v2/submission':v.vehicleServicesCatchmentV2Submission,'proposed-v2/tracking':v.vehicleServicesCatchmentV2Tracking,
 'staff/v2-requests/:id/review':z.object({revision:z.number().int().positive(),evidenceId:z.uuid(),reason:z.string().trim().min(1).max(1000)}).strict(),
 'proposed-v2/captured-submission':v.vehicleServicesCatchmentV2CapturedSubmission,
 'proposed-v2/detailed-result':v.vehicleServicesCatchmentV2DetailedResult,
 'proposed-v2/zone-request':v.vehicleServicesCatchmentV2ZoneRequest,'proposed-v2/zone-result':v.vehicleServicesCatchmentV2ZoneResult,
 'proposed-v2/invoice-request':v.vehicleServicesCatchmentV2InvoiceRequest,'proposed-v2/invoice-result':v.vehicleServicesCatchmentV2InvoiceResult,
 'proposed-v2/approval':v.vehicleServicesCatchmentV2Approval,'proposed-v2/result':v.vehicleServicesCatchmentV2Result,
};
await writeFile(new URL('../../../docs/integrations/service-catchment-schemas.json',import.meta.url),
 JSON.stringify(Object.fromEntries(Object.entries(schemas).map(([k,s])=>[k,z.toJSONSchema(s,{io:'input'})])),null,2)+'\n');
