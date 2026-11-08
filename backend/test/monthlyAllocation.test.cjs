const {test}=require('node:test');const assert=require('node:assert/strict');
const {periodAllocationDates}=require('../src/services/pendingDepositControls');
test('October period closes November 20 and automatically allocates November 19 Nigeria time',()=>{
 const dates=periodAllocationDates('2026-11-20');
 assert.equal(dates.periodDeadlineUtc,'2026-11-19T23:00:00.000Z');
 assert.equal(dates.automaticCutoffUtc,'2026-11-18T23:00:00.000Z');
 assert.equal(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',dateStyle:'short',timeStyle:'short',hourCycle:'h23'}).format(new Date(dates.automaticCutoffUtc)),'19/11/2026, 00:00');
});
test('boundary rejects November 18 Nigeria time and permits November 19',()=>{
 const cutoff=Date.parse(periodAllocationDates('2026-11-20').automaticCutoffUtc);
 assert.ok(Date.parse('2026-11-18T23:59:59.999+01:00')<cutoff);
 assert.equal(Date.parse('2026-11-19T00:00:00+01:00'),cutoff);
});
test('closing month is used over a year boundary',()=>{
 assert.equal(periodAllocationDates('2027-01-20').automaticCutoffUtc,'2027-01-18T23:00:00.000Z');
});
test('February cutoff works in leap and ordinary years',()=>{
 assert.equal(periodAllocationDates('2028-02-20').automaticCutoffUtc,'2028-02-18T23:00:00.000Z');
 assert.equal(periodAllocationDates('2027-02-20').automaticCutoffUtc,'2027-02-18T23:00:00.000Z');
});
test('invalid period dates fail closed',()=>assert.throws(()=>periodAllocationDates('not-a-date')));
