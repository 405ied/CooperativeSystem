const {test}=require('node:test'),assert=require('node:assert/strict');
const {planAutomaticAllocation:plan,automaticPlanIssues}=require('../src/services/automaticPriority');
const r=(business=55000,normal=1135200)=>({issues:[],minimums:{normalLoan:0,compassionLoan:0,internalBusiness:0,externalBusiness:0},outstanding:{normalLoan:normal,compassionLoan:0,internalBusiness:business,externalBusiness:0}});
const standing=(values={})=>({status:'active',loan_allocation_mode:'separate',...values});
test('Waheed second deposit clears remaining 55000 business after this months minimums were paid',()=>{
 const p=plan(r(),5500000n,{standing:standing({loan_payment:89650,business_payment:55000}),paid:{normalLoan:89650,internalBusiness:55000}});assert.equal(p.businessPayment,5500000n);assert.equal(p.normalLoanPayment,0n);assert.equal(p.ordinarySavings,0n);
});
test('without standing instructions business clearance precedes even unpaid normal-loan minimum',()=>{
 const q=r();q.minimums.normalLoan=72050;const p=plan(q,5500000n);assert.equal(p.businessPayment,5500000n);assert.equal(p.normalLoanPayment,0n);
});
test('standing instruction covers all required minimums before voluntary business prepayment',()=>{
 const q=r(600,600);q.minimums={normalLoan:10,compassionLoan:0,internalBusiness:20};const p=plan(q,9000n,{standing:standing({business_payment:60,loan_payment:10,target_savings:20})});assert.equal(p.businessPayment,6000n);assert.equal(p.normalLoanPayment,1000n);assert.equal(p.targetSavings,2000n);assert.equal(p.ordinarySavings,0n);
});
test('insufficient standing-instruction deposit remains debt-only with required shortfalls carried',()=>{
 const q=r(600,600);q.minimums={normalLoan:20,compassionLoan:0,internalBusiness:20};const p=plan(q,2500n,{standing:standing({target_savings:100})});assert.equal(p.businessPayment,2000n);assert.equal(p.normalLoanPayment,500n);assert.equal(p.targetSavings,0n);
});
test('monthly standing target is reduced by previously posted payments instead of repeated per deposit',()=>{
 const p=plan(r(0,0),2000000n,{standing:standing({target_savings:15000}),paid:{targetSavings:10000}});assert.equal(p.targetSavings,500000n);assert.equal(p.ordinarySavings,1500000n);
});
test('saved target and ordinary savings are honored after monthly requirements are met',()=>{
 const p=plan(r(55000,0),2000000n,{standing:standing({target_savings:10000,ordinary_savings:5000})});assert.equal(p.targetSavings,1000000n);assert.equal(p.ordinarySavings,500000n);assert.equal(p.businessPayment,500000n);
});
test('paused instructions never redirect fallback to target savings',()=>{
 const p=plan(r(0,0),2000000n,{standing:{status:'paused',target_savings:20000}});assert.equal(p.targetSavings,0n);assert.equal(p.ordinarySavings,2000000n);
});
test('without instructions residual is ordinary savings and no target is invented',()=>{const p=plan(r(0,0),1000051n);assert.equal(p.ordinarySavings,1000051n);assert.equal(p.targetSavings,0n);});
test('compassion standard cap remains after business is cleared',()=>{
 const q=r(10000,100000);q.outstanding.compassionLoan=60000;q.minimums.compassionLoan=20000;const p=plan(q,6000000n);assert.equal(p.businessPayment,1000000n);assert.equal(p.compassionLoanPayment,2000000n);assert.equal(p.normalLoanPayment,3000000n);
});
test('combined legacy standing instructions retain their combined meaning',()=>{
 const q=r(0,1000);q.outstanding.compassionLoan=100;q.minimums.compassionLoan=20;const p=plan(q,10000n,{standing:{status:'active',loan_allocation_mode:'combined',loan_payment:100}});assert.equal(p.compassionLoanPayment,2000n);assert.equal(p.normalLoanPayment,8000n);
});
test('all automatic debt amounts are whole, bounded and conserved across many cash levels',()=>{
 const q=r(300,700);q.minimums={normalLoan:50,compassionLoan:0,internalBusiness:20};
 for(let available=1n;available<150000n;available+=173n)for(const context of [{},{standing:standing({business_payment:50,target_savings:20,ordinary_savings:10})}]){
  const p=plan(q,available,context);assert.equal(p.normalLoanPayment+p.compassionLoanPayment+p.businessPayment+p.externalBusinessPayment+p.targetSavings+p.ordinarySavings,available);for(const key of ['normalLoanPayment','compassionLoanPayment','businessPayment','externalBusinessPayment'])assert.equal(p[key]%100n,0n);assert.ok(p.businessPayment<=30000n);assert.ok(p.normalLoanPayment<=70000n);
 }
});
test('stale loan-first or changed standing-savings plans are rejected at server validation',()=>{const p=plan(r(),5500000n);assert.ok(automaticPlanIssues(p,{normalLoan:55000,internalBusiness:0}).length);const q=plan(r(0,0),10000n,{standing:standing({target_savings:100})});assert.ok(automaticPlanIssues(q,{ordinarySavings:100,targetSavings:0}).length);assert.deepEqual(automaticPlanIssues(q,{ordinarySavings:0,targetSavings:100}),[]);});
test('missing debt terms and inconsistent native balances require review',()=>{assert.throws(()=>plan({...r(),issues:['Missing term']},100n),{code:'DEBT_SCHEDULE_REQUIRED'});assert.throws(()=>plan(r(10,0),100n,{businesses:[{balance:11,priority:3}]}),{code:'BUSINESS_BALANCE_CHANGED'});});
