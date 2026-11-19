const {test}=require('node:test'),assert=require('node:assert/strict');
const {scheduledDue,split,allocationIssues,planMonthlyDebt,getMonthlyDebt}=require('../src/services/monthlyDebt');
const req=(n=200,c=100,b=100)=>({minimums:{normalLoan:n,compassionLoan:c,internalBusiness:b},outstanding:{normalLoan:600,compassionLoan:300,internalBusiness:300},issues:[]});
test('remaining terms round to kobo and adjust the final payment',()=>{assert.equal(scheduledDue(10000n,3,1,0n),3334n);assert.equal(scheduledDue(10000n,3,2,3334n),3334n);assert.equal(scheduledDue(10000n,3,3,6668n),3332n);assert.equal(scheduledDue(10000n,3,8,10000n),0n);assert.equal(scheduledDue(10000n,3,0,0n),0n);assert.throws(()=>scheduledDue(1n,0,1,0n));});
test('partial payment shortfall carries forward cumulatively',()=>{assert.equal(scheduledDue(120000n,12,1,5000n),5000n);assert.equal(scheduledDue(120000n,12,2,5000n),15000n);});
test('a period minimum is checked separately for all three debts',()=>{const issues=allocationIssues(req(),{normalLoan:300,compassionLoan:0,internalBusiness:100,ordinarySavings:600},1000);assert.equal(issues.length,1);assert.match(issues[0],/Compassion/);});
test('minimums allow savings only after every required channel is covered',()=>assert.deepEqual(allocationIssues(req(),{normalLoan:200,compassionLoan:100,internalBusiness:100,ordinarySavings:600},1000),[]));
test('insufficient deposit goes proportionally to monthly dues and no savings',()=>{assert.deepEqual(split(20000n,[20000n,10000n,10000n]),[10000n,5000n,5000n]);assert.deepEqual(allocationIssues(req(),{normalLoan:100,compassionLoan:50,internalBusiness:50},200),[]);assert.ok(allocationIssues(req(),{normalLoan:100,compassionLoan:50,internalBusiness:40,ordinarySavings:10},200).length);});
test('already protected repayments count once',()=>{assert.deepEqual(allocationIssues(req(),{normalLoan:200,compassionLoan:100,internalBusiness:100},300,{normalLoan:100}),[]);});
test('missing schedules block authorization with staff guidance',()=>{const r=req();r.issues=['Staff must set the remaining term.'];assert.deepEqual(allocationIssues(r,{},1000),r.issues);assert.throws(()=>planMonthlyDebt(r,10000n));});
test('fallback respects compassion and business period caps before using savings',()=>{const p=planMonthlyDebt(req(),150000n);assert.equal(p.loanPayment,70000n);assert.equal(p.compassionLoanPayment,10000n);assert.equal(p.businessPayment,10000n);assert.equal(p.ordinarySavings,70000n);const q=planMonthlyDebt(req(),20000n);assert.equal(q.normalLoanPayment,10000n);assert.equal(q.compassionLoanPayment,5000n);assert.equal(q.businessPayment,5000n);assert.equal(q.ordinarySavings,0n);});
test('rounding distributes every kobo exactly once',()=>{for(let n=1n;n<100n;n++){const p=split(n,[3n,7n,11n]);assert.equal(p.reduce((s,x)=>s+x,0n),n);}});
test('member warnings agree with debt-only partial payment rules',async()=>{const {memberDebtIssues}=await import('../../frontend/src/utils/debtMinimums.mjs');const d={monthlyDebt:req(),distributableAmount:200,compulsoryAllocations:{}};assert.deepEqual(memberDebtIssues(d,{loanPayment:100,compassionLoanPayment:50,businessPayment:50}),[]);assert.ok(memberDebtIssues(d,{loanPayment:0,compassionLoanPayment:0,businessPayment:0,ordinarySavings:200}).length);});
test('imported repayments reduce this periods minimum; reversals increase it',async()=>{
 for(const [paid,expected]of [[100,100],[0,200]]){
 const c={query:async sql=>{
 if(sql.includes('FROM cooperative_periods'))return [[{period_id:1,period_year:2026,period_month:10,end_date:'2026-11-20'}]];
 if(sql.includes('FROM financing_installments'))return [[]];
 if(sql.includes('FROM business_installments'))return [[{outstanding:0,minimum_due:0}]];
 if(sql.includes('FROM member_opening_balances'))return [[{opening_balance_id:1,status:'posted',opening_date:'2026-09-30',normal_loan_outstanding:600,compassion_loan_outstanding:0,internal_business_outstanding:0}]];
 if(sql.includes('FROM member_opening_liability_repayments'))return [[{liability_type:'normal_loan',amount:paid}]];
 if(sql.includes('FROM opening_debt_schedules'))return [[{liability_type:'normal_loan',principal_at_start:600,repaid_at_start:0,remaining_months:3,period_year:2026,period_month:10}]];
 throw Error('Unexpected query');
 }};const r=await getMonthlyDebt(c,1,'2026-10-29');assert.equal(r.minimums.normalLoan,expected);assert.equal(r.outstanding.normalLoan,600-paid);assert.deepEqual(r.issues,[]);
 }
});

test('automatic allocation includes external opening debt and cannot overpay it',()=>{
 const requirements={minimums:{externalBusiness:39158.34},outstanding:{externalBusiness:469900},issues:[]};
 const p=planMonthlyDebt(requirements,965000n);assert.equal(p.externalBusinessPayment,965000n);assert.equal(p.ordinarySavings,0n);
 const q=planMonthlyDebt(requirements,50000000n);assert.equal(q.externalBusinessPayment,46990000n);assert.equal(q.ordinarySavings,3010000n);
 assert.ok(allocationIssues(requirements,{ordinarySavings:9650},9650).some(x=>x.includes('External')));
});

test('Ismail example caps compassion at 20000 and moves the extra to normal loan',()=>{
 const r={minimums:{normalLoan:110731.25,compassionLoan:20000},outstanding:{normalLoan:885850,compassionLoan:60000},issues:[]};
 const p=planMonthlyDebt(r,13165000n);assert.equal(p.compassionLoanPayment,2000000n);assert.equal(p.normalLoanPayment,11165000n);assert.equal(p.ordinarySavings,0n);
});
test('a subsequent deposit does not pay compassion again after the period amount is met',()=>{
 const r={minimums:{normalLoan:0,compassionLoan:0},outstanding:{normalLoan:700000,compassionLoan:40000},issues:[]};
 const p=planMonthlyDebt(r,100000n);assert.equal(p.compassionLoanPayment,0n);assert.equal(p.normalLoanPayment,100000n);
});
test('overdue compassion installments can exceed 20000 but receive no extra prepayment',()=>{
 const r={minimums:{compassionLoan:40000},outstanding:{compassionLoan:60000},issues:[],compassionOverdue:true};
 const p=planMonthlyDebt(r,5000000n);assert.equal(p.compassionLoanPayment,4000000n);assert.equal(p.ordinarySavings,1000000n);
});
test('automatic compassion preview rejects a stale over-limit amount',()=>{
 const {automaticCompassionIssues}=require('../src/services/monthlyDebt');const r={minimums:{compassionLoan:20000}};
 assert.equal(automaticCompassionIssues(r,{compassionLoan:20045.09}).length,1);assert.deepEqual(automaticCompassionIssues(r,{compassionLoan:20000}),[]);
});

test('non-defaulted compassion schedules above the standard 20000 limit require review',()=>{
 const r={minimums:{compassionLoan:25000},outstanding:{compassionLoan:60000},issues:[],compassionOverdue:false};
 assert.throws(()=>planMonthlyDebt(r,3000000n),{code:'COMPASSION_SCHEDULE_REVIEW'});
 const {automaticCompassionIssues}=require('../src/services/monthlyDebt');assert.equal(automaticCompassionIssues(r,{compassionLoan:25000}).length,1);
});

test('imported compassion defaults are detected from prior-period unpaid installments',async()=>{
 for(const [paid,expectedDue,overdue]of [[0,40000,true],[20000,20000,false],[30000,10000,false]]){
 const c={query:async sql=>{
  if(sql.includes('FROM cooperative_periods'))return [[{period_id:2,period_year:2026,period_month:11,start_date:'2026-11-21',end_date:'2026-12-20'}]];
  if(sql.includes('FROM financing_installments'))return [[]];
  if(sql.includes('FROM business_installments'))return [[{outstanding:0,minimum_due:0}]];
  if(sql.includes('FROM member_opening_balances'))return [[{opening_balance_id:1,status:'posted',opening_date:'2026-09-30',normal_loan_outstanding:0,compassion_loan_outstanding:60000,internal_business_outstanding:0,external_business_outstanding:0}]];
  if(sql.includes('FROM member_opening_liability_repayments'))return [[{liability_type:'compassion_loan',amount:paid}]];
  if(sql.includes('FROM opening_debt_schedules'))return [[{liability_type:'compassion_loan',principal_at_start:60000,repaid_at_start:0,remaining_months:3,period_year:2026,period_month:10}]];
  throw Error('Unexpected query');
 }};const r=await getMonthlyDebt(c,1,'2026-11-29');assert.equal(r.minimums.compassionLoan,expectedDue);assert.equal(r.compassionOverdue,overdue);const p=planMonthlyDebt(r,5000000n);assert.equal(p.compassionLoanPayment,BigInt(expectedDue*100));
 }
});

test('Waheed example sends 55000 to business and all eligible extra to normal loan',()=>{
 const r={minimums:{normalLoan:72050,internalBusiness:55000},outstanding:{normalLoan:1224850,internalBusiness:110000},issues:[]};
 const p=planMonthlyDebt(r,14465000n);assert.equal(p.businessPayment,5500000n);assert.equal(p.normalLoanPayment,8965000n);assert.equal(p.ordinarySavings,0n);
});
test('multiple deposits cannot repeat the same paid business period installment',()=>{
 const r={minimums:{normalLoan:0,internalBusiness:0},outstanding:{normalLoan:100000,internalBusiness:55000},issues:[]};
 const p=planMonthlyDebt(r,1000000n);assert.equal(p.businessPayment,0n);assert.equal(p.normalLoanPayment,1000000n);
});
test('business arrears remain recoverable but future installments are excluded',()=>{
 const r={minimums:{internalBusiness:100000},outstanding:{internalBusiness:150000},issues:[]};
 const p=planMonthlyDebt(r,12000000n);assert.equal(p.businessPayment,10000000n);assert.equal(p.ordinarySavings,2000000n);
});
test('a stale business preview above the due installment is invalid',()=>{
 const {automaticInstallmentIssues}=require('../src/services/monthlyDebt');const r={minimums:{internalBusiness:55000}};
 assert.equal(automaticInstallmentIssues(r,{internalBusiness:55801.46}).length,1);assert.deepEqual(automaticInstallmentIssues(r,{internalBusiness:55000}),[]);
});
test('both capped debt types stop at installments while normal loan takes eligible extra',()=>{
 const r={minimums:{normalLoan:10000,compassionLoan:20000,internalBusiness:55000},outstanding:{normalLoan:200000,compassionLoan:60000,internalBusiness:110000},issues:[]};
 const p=planMonthlyDebt(r,10000000n);assert.equal(p.compassionLoanPayment,2000000n);assert.equal(p.businessPayment,5500000n);assert.equal(p.normalLoanPayment,2500000n);
});
