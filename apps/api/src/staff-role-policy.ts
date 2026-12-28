/** Roles that belong to the after-sales workspace; role names never grant action authority. */
export const afterSalesRoleCodes = [
  'system-administrator',
  'head-service-centre', 'ev-team-lead', 'ice-team-lead', 'supervisor',
  'technician-engineer-trainee', 'service-advisor', 'quality-inspector',
  'parts-inventory', 'parts-logistics', 'warranty-customer-support', 'finance-billing', 'compliance-records-hr',
];

/** Vehicle learning supports workshop and customer-service work. Financial and
 * HR placements alone do not establish a need for technical learning records. */
export const vehicleLearningRoleCodes = [
  'system-administrator', 'head-service-centre', 'ev-team-lead', 'ice-team-lead',
  'supervisor', 'technician-engineer-trainee', 'service-advisor', 'quality-inspector',
  'parts-inventory', 'parts-logistics', 'warranty-customer-support', 'ev-hv-specialist',
];
