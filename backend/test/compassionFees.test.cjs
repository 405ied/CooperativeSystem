const {test}=require('node:test'),assert=require('node:assert/strict');
const {feeScheduleForDate}=require('../src/services/feeSettings');
const {loanMode,loanBudgets,loanAllocationIssues,pendingDepositInstructions,allocationValues}=require('../src/services/loanAllocations');
test('onboarding fees change on October 1, independently of the January development levy',()=>{
 for(const [date,registration,bylaw,passbook,development] of [
  ['2026-09-30',1000,500,500,300],['2026-10-01',3000,1000,1000,300],['2026-11-08',3000,1000,1000,300],
  ['2026-11-09',3000,1000,1000,300],['2026-12-31',3000,1000,1000,300],['2027-01-01',3000,1000,1000,300],['2027-01-20',3000,1000,1000,300],['2027-01-21',3000,1000,1000,1000]
 ]){const r=feeScheduleForDate({},date);assert.deepEqual([r.registration_fee,r.bylaw_fee,r.passbook_fee,r.development_levy_monthly],[registration,bylaw,passbook,development]);assert.equal(r.share_capital_required,20000);assert.equal(r.feasibility_levy,50);}
});
test('unmigrated old current-fee values do not defer the approved October change',()=>{
 const r=feeScheduleForDate({registration_fee:'1000',bylaw_fee:'500',passbook_fee:'500',fee_schedule_effective_date:'2027-01-01'},'2026-11-08');
 assert.equal(r.registration_fee,3000);assert.equal(r.bylaw_fee,1000);assert.equal(r.development_levy_monthly,300);
});
test('historical onboarding dates retain the prior assessed rates',()=>{
 const r=feeScheduleForDate({onboarding_fee_effective_date:'2026-10-01',registration_fee:'3000',bylaw_fee:'1000',passbook_fee:'1000',registration_fee_previous:'1000',bylaw_fee_previous:'500',passbook_fee_previous:'500'},'2026-09-20');
 assert.equal(r.registration_fee+r.bylaw_fee+r.passbook_fee,2000);
});
test('normal and compassion instructions select different products and opening liabilities',()=>{
 const budgets=loanBudgets({loanPayment:1000,compassionLoanPayment:2000});
 assert.deepEqual(budgets.map(b=>b.products),[['QH-001'],['CL-001']]);assert.deepEqual(budgets.map(b=>b.keys),[['normalLoan'],['compassionLoan']]);assert.deepEqual(budgets.map(b=>b.requested),[1000,2000]);
});
test('paying normal loan cannot satisfy a compassion instruction',()=>{
 const issues=loanAllocationIssues({loanPayment:0,compassionLoanPayment:1000},{normalLoan:1000,compassionLoan:0});assert.equal(issues.length,1);assert.match(issues[0],/Compassion/);
});
test('paying compassion loan cannot satisfy a normal instruction',()=>{
 assert.match(loanAllocationIssues({loanPayment:1000,compassionLoanPayment:0},{normalLoan:0,compassionLoan:1000})[0],/Normal/);
});
test('separate loan payments validate independently',()=>assert.deepEqual(loanAllocationIssues({loanPayment:1000,compassionLoanPayment:2000},{normalLoan:1000,compassionLoan:2000}),[]));
test('old instructions keep combined behavior and are never silently reinterpreted',()=>{
 assert.equal(loanMode({loanPayment:1000}),'combined');assert.deepEqual(loanBudgets({loanPayment:1000})[0].products,['QH-001','CL-001']);
 assert.deepEqual(loanAllocationIssues({loanPayment:1000},{normalLoan:400,compassionLoan:600}),[]);
});
test('pending compulsory loan amounts are added to the correct channel',()=>{
 const separate=pendingDepositInstructions({loan_payment:'100',compassion_loan_payment:'50',loan_allocation_mode:'separate'},{normalLoan:10,compassionLoan:20});assert.equal(separate.loanPayment,110);assert.equal(separate.compassionLoanPayment,70);
 const legacy=pendingDepositInstructions({loan_payment:'100'},{normalLoan:10,compassionLoan:20});assert.equal(legacy.loanPayment,130);assert.equal(legacy.compassionLoanPayment,0);assert.equal(legacy.loanAllocationMode,'combined');
});
test('invalid allocation mode and precision fail closed',()=>{
 assert.throws(()=>loanMode({loanAllocationMode:'invalid'}));assert.throws(()=>loanMode({loanAllocationMode:'combined',compassionLoanPayment:1}));
 for(const value of [-1,'0.001','NaN'])assert.throws(()=>allocationValues({compassionLoanPayment:value}));assert.equal(allocationValues({compassionLoanPayment:'0.29'}).compassionLoanPayment,0.29);
});
test('member form includes compassion amounts in the available-balance fit',async()=>{
 const {fitInstructionToRemainder}=await import('../../frontend/src/utils/contributionForm.mjs');const r=fitInstructionToRemainder({loanAllocationMode:'separate',loanPayment:100,compassionLoanPayment:50,targetSavings:40,ordinarySavings:20},180);
 assert.equal(r.compassionLoanPayment,'50');assert.equal(Object.values(r).reduce((sum,v)=>sum+Number(v||0),0),180);
});
test('legacy saved loan amounts require member review rather than becoming normal repayments',async()=>{
 const {formValues}=await import('../../frontend/src/utils/contributionForm.mjs');const saved={loanAllocationMode:'combined',loanPayment:1000,businessPayment:500};
 const form=formValues(saved);assert.equal(form.loanPayment,'');assert.equal(form.compassionLoanPayment,'');assert.equal(form.businessPayment,'500');assert.equal(saved.loanPayment,1000);assert.equal(formValues(saved,true).loanPayment,'1000');
});
test('one-time obligations use admission date, not a later repayment date',async()=>{
 const {ensureMemberObligations}=require('../src/services/memberObligations');
 for(const [admission,expected]of [['2026-09-15',[1000,500,500]],['2026-11-02',[3000,1000,1000]]]){
  const assessments=[];const connection={query:async(sql,params)=>{
   if(sql.includes('FROM members'))return [[{member_id:1,membership_no:'TEST',onboarding_date:admission,effective_on_or_after_joining:1}]];
   if(sql.includes('FROM system_settings'))return [[]];
   if(sql.includes('FROM audit_logs'))return [[]];
   if(sql.includes('SELECT 1 FROM member_opening_balances'))return [[]];
   if(sql.includes('UPDATE member_onboarding_charges')){assessments.push(params[0]);return [{affectedRows:0}];}
   if(sql.includes('INSERT INTO member_onboarding_charges'))return [{affectedRows:1}];
   if(sql.includes('FROM cooperative_periods'))return [[]];
   throw new Error('Unexpected test query');
  }};await ensureMemberObligations(connection,{memberId:1,effectiveDate:'2027-01-15',userId:1});assert.deepEqual(assessments,expected);
 }
});

test('late assessment uses the period opening date and keeps December at 300',async()=>{
 const {ensureMemberObligations}=require('../src/services/memberObligations');
 for(const [start,year,month,expected] of [['2026-12-21',2026,12,300],['2027-01-21',2027,1,1000]]) {
  let assessed;
  const connection={query:async(sql,params)=>{
   if(sql.includes('FROM members'))return [[{member_id:1,membership_no:'TEST',onboarding_date:'2026-11-02',effective_on_or_after_joining:1}]];
   if(sql.includes('FROM system_settings'))return [[]];
   if(sql.includes('FROM audit_logs'))return [[]];
   if(sql.includes('SELECT 1 FROM member_opening_balances'))return [[]];
   if(sql.includes('UPDATE member_onboarding_charges')||sql.includes('INSERT INTO member_onboarding_charges'))return [{affectedRows:0}];
   if(sql.includes('FROM cooperative_periods'))return [[{period_id:1,period_year:year,period_month:month,levy_effective_date:start}]];
   if(sql.includes('FROM member_opening_balances'))return [[]];
   if(sql.includes('INSERT IGNORE INTO member_monthly_levies')){assessed=params[3];return [{affectedRows:0}];}
   throw new Error('Unexpected test query');
  }};
  await ensureMemberObligations(connection,{memberId:1,effectiveDate:'2027-01-25',userId:1});
  assert.equal(assessed,expected);
 }
});


test('deposit reset supports old, partially migrated and new schemas',async()=>{
 const {pendingLoanResetSql}=require('../src/services/loanAllocations');
 for(const [columns,expected] of [
  [[], ''],
  [['compassion_loan_payment'],'compassion_loan_payment = 0.00, '],
  [['loan_allocation_mode'],"loan_allocation_mode = 'combined', "],
  [['compassion_loan_payment','loan_allocation_mode'],"compassion_loan_payment = 0.00, loan_allocation_mode = 'combined', "]
 ]) {
  const connection={query:async sql=>{assert.equal(sql,'SELECT * FROM pending_member_deposits LIMIT 0');return [[],columns.map(name=>({name}))];}};
  assert.equal(await pendingLoanResetSql(connection),expected);
 }
});

test('historical opening imports do not acquire fresh onboarding assessments',async()=>{
 const {ensureMemberObligations}=require('../src/services/memberObligations');
 for(const status of ['draft','posted']){
  const connection={query:async sql=>{
   if(sql.includes('FROM members'))return [[{member_id:31,onboarding_date:'2016-01-01',effective_on_or_after_joining:1}]];
   if(sql.includes('SELECT 1 FROM member_opening_balances'))return [[{present:1,status}]];
   if(sql.includes('FROM cooperative_periods'))return [[]];
   throw new Error('Opening import must not create or reprice onboarding fees: '+sql);
  }};
  await ensureMemberObligations(connection,{memberId:31,effectiveDate:'2026-10-30',userId:1});
 }
});

test('fulfilled existing member without any opening balance never receives onboarding fees',async()=>{
 const {ensureMemberObligations}=require('../src/services/memberObligations');
 const c={query:async(sql)=>{
  if(sql.includes('FROM members'))return [[{member_id:100,onboarding_date:'2026-11-08',effective_on_or_after_joining:1}]];
  if(sql.includes('SELECT 1 FROM member_opening_balances'))return [[]];
  if(sql.includes('FROM audit_logs'))return [[{fulfilled:1}]];
  if(sql.includes('FROM cooperative_periods'))return [[]];
  throw new Error('Fulfilled member must not be assessed: '+sql);
 }};
 await ensureMemberObligations(c,{memberId:100,effectiveDate:'2026-11-16',userId:1});
});

test('onboarding fulfillment is explicit and idempotent; unmarked future members remain eligible',async()=>{
 const {onboardingFulfilled,markOnboardingFulfilled}=require('../src/services/onboardingEligibility');
 const fulfilled=new Set([20]);let writes=0;
 const c={query:async(sql,params)=>{
  if(sql.startsWith('SELECT 1'))return [fulfilled.has(params[0])?[{found:1}]:[]];
  assert.ok(sql.startsWith('INSERT INTO audit_logs'));writes++;fulfilled.add(params[1]);return [{affectedRows:1}];
 }};
 assert.equal(await onboardingFulfilled(c,20),true);assert.equal(await onboardingFulfilled(c,129),false);
 await markOnboardingFulfilled(c,130,1,'Existing-member import');await markOnboardingFulfilled(c,130,1,'Repeat import');
 assert.equal(writes,1);assert.equal(await onboardingFulfilled(c,130),true);assert.equal(await onboardingFulfilled(c,129),false);
});
