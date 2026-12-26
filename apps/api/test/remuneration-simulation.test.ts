import assert from 'node:assert/strict';
import test from 'node:test';
import { simulateContributionAllocation } from '../src/remuneration-simulation.js';

const people = Array.from({ length:4 }, (_, index) => `00000000-0000-4000-8000-00000000000${index + 1}`);
const managerId = '00000000-0000-4000-8000-000000000009';

test('commercial brief equal technician simulation at two pot sizes', () => {
  const input = { currency:'GHS', contributionMinor:'600000', technicians:people.slice(0,3),
    technicianBaseMinor:'150000', technicianTopUpCapMinor:'350000' };
  const low = simulateContributionAllocation(input);
  assert.deepEqual(low.technicians.map(x => x.totalMinor), ['350000','350000','350000']);
  const high = simulateContributionAllocation({ ...input, contributionMinor:'1750000' });
  assert.deepEqual(high.technicians.map(x => x.totalMinor), ['500000','500000','500000']);
  assert.equal(high.retainedMinor, '700000');
});

test('workshop financial brief provisional technician-first simulation', () => {
  const input = { currency:'GHS', contributionMinor:'0', technicians:people,
    technicianBaseMinor:'300000', technicianTopUpCapMinor:'100000',
    managerId, managerBaseMinor:'1500000', managerTopUpCapMinor:'1500000' };
  const zero = simulateContributionAllocation(input);
  assert.equal(zero.allocatedMinor, '0');
  const four = simulateContributionAllocation({ ...input, contributionMinor:'400000' });
  assert.equal(four.allocatedMinor, '400000');
  assert.equal(four.manager?.topUpMinor, '0');
  const nineteen = simulateContributionAllocation({ ...input, contributionMinor:'1900000' });
  assert.equal(nineteen.allocatedMinor, '1900000');
  assert.equal(nineteen.manager?.totalMinor, '3000000');
});

test('explicit technician and manager maximum total ceilings constrain their respective top-ups', () => {
  const input={currency:'GHS',contributionMinor:'3000000',technicians:[people[0]!],
    technicianBaseMinor:'150000',technicianTopUpCapMinor:'400000',technicianMaxTotalMinor:'500000',
    managerId,managerBaseMinor:'1500000',managerTopUpCapMinor:'2000000',managerMaxTotalMinor:'3000000'};
  const result=simulateContributionAllocation(input);
  assert.deepEqual(result.technicians.map(x=>[x.topUpMinor,x.totalMinor]),[['350000','500000']]);
  assert.deepEqual([result.manager?.topUpMinor,result.manager?.totalMinor],['1500000','3000000']);
  assert.equal(result.retainedMinor,'1150000');
  const future=simulateContributionAllocation({...input,technicianBaseMinor:'200000',technicianTopUpCapMinor:'500000',technicianMaxTotalMinor:'600000',
    managerBaseMinor:'1600000',managerTopUpCapMinor:'1800000',managerMaxTotalMinor:'2800000'});
  assert.deepEqual([future.technicians[0]?.totalMinor,future.manager?.totalMinor,future.retainedMinor],['600000','2800000','1400000']);
  assert.equal(simulateContributionAllocation({...input,technicianMaxTotalMinor:'150000'}).technicians[0]?.topUpMinor,'0');
  assert.throws(()=>simulateContributionAllocation({...input,technicianMaxTotalMinor:'149999'}));
  assert.throws(()=>simulateContributionAllocation({...input,managerMaxTotalMinor:'3500001'}));
});

test('empty roster, duplicate people and incomplete manager policy', () => {
  const base = { currency:'GHS', contributionMinor:'500', technicians:[],
    technicianBaseMinor:'150000', technicianTopUpCapMinor:'350000' };
  assert.equal(simulateContributionAllocation(base).retainedMinor, '500');
  assert.throws(() => simulateContributionAllocation({ ...base, technicians:[people[0]!,people[0]!] }));
  assert.throws(() => simulateContributionAllocation({ ...base, managerId }));
});
