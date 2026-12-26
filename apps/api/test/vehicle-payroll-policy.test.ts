import assert from 'node:assert/strict';
import test from 'node:test';
import { vehiclePayrollPolicyContent } from '../src/vehicle-payroll-policy.js';

const policy = {
  currency:'GHS',effectiveFrom:'2027-01-01',effectiveUntil:null,
  servicingContributionMinor:'15000',repairContributionMinor:'20000',
  mixedWorkRule:'excluded' as const,technicianBaseMinor:'300000',
  technicianTopUpCapMinor:'100000',managerBaseMinor:null,managerTopUpCapMinor:null,
};
test('a policy revision requires explicit dates and exact monetary values',()=>{
 assert.equal(vehiclePayrollPolicyContent.parse(policy).currency,'GHS');
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,technicianBaseMinor:'3000.00'}).success,false);
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,effectiveUntil:'2026-12-31'}).success,false);
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,managerBaseMinor:'1500000'}).success,false);
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,managerMaxTotalMinor:'3000000'}).success,false);
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,technicianMaxTotalMinor:'299999'}).success,false);
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,technicianMaxTotalMinor:'400001'}).success,false);
 assert.equal(vehiclePayrollPolicyContent.safeParse({...policy,technicianMaxTotalMinor:'350000'}).success,true);
});
