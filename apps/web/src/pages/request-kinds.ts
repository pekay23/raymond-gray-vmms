import { z } from 'zod';

export const relationship=z.enum(['vehicle-owner','driver','client-contact','sales-contact','other','unknown']);
export const requestKind=z.enum(['repair-maintenance','routine-maintenance','psai','service-centre-pdi','ev-assessment']);
export const requestKindLabels:Record<z.infer<typeof requestKind>,string>={'repair-maintenance':'Repair or maintenance','routine-maintenance':'Routine maintenance','psai':'Post-shipping acceptance inspection','service-centre-pdi':'Service Centre pre-delivery inspection','ev-assessment':'EV assessment'};
export const relationshipLabels:Record<z.infer<typeof relationship>,string>={'vehicle-owner':'Vehicle owner','driver':'Driver','client-contact':'Paying client contact','sales-contact':'Sales team contact',other:'Other',unknown:'Not known yet'};
