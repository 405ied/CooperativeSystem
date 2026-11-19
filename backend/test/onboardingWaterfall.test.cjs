const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const routerPath=require.resolve('../src/routes/collections');
let state;
const load=Module._load;
try{
 Module._load=function(request,parent,isMain){
  if(request==='../db')return {};
  if(parent?.filename===routerPath && request==='../services/memberObligations')return {ensureMemberObligations:async()=>{}};
  if(parent?.filename===routerPath && request==='../services/feeSettings')return {getCooperativeFeeSettings:async()=>({feasibility_levy:50,share_capital_required:20000})};
  if(parent?.filename===routerPath && request==='../services/shareCapital')return {...require('../src/services/shareCapital'),lockMembers:async()=>{},shareBalance:async()=>BigInt(state.shares*100),postLedgerEntries:async(c,entries)=>state.entries.push(...entries)};
  return load.call(this,request,parent,isMain);
 };
 var post=require(routerPath).postMemberPayment;
}finally{Module._load=load;}
async function preview({amount=10400,shares=0,charges=true,compulsoryOnly=false,method='BANK_SCHEDULE',override=false,leviesPaid=false,fulfilled=false,monthly=false,final=false,savepoint=false,externalPayment=0}={}){
 state={shares,entries:[],externalCredits:[],externalRepayments:[]};let code=200,body,rolledBack=false,savepointRolledBack=false;
 const c={rollback:async()=>{rolledBack=true;},release(){},query:async(sql,params=[])=>{
  if(sql.includes('INSERT INTO journal_line_items')&&params[1]===1120)state.externalCredits.push(params.at(-1));
  if(sql.includes('INSERT INTO member_opening_liability_repayments')&&sql.includes("'external_business'"))state.externalRepayments.push(params[3]);
  if(sql==='ROLLBACK TO SAVEPOINT auto_plan_preview'){savepointRolledBack=true;return [{}];}
  const q=sql.replace(/\s+/g,' ');
  if(q.includes('FROM audit_logs'))return [fulfilled?[{fulfilled:1}]:[]];
  if(monthly && q.includes('FROM financing_installments'))return [[{product_code:'QH-001',outstanding:100,minimum_due:100}]];
  if(q.includes('SELECT opening_balance_id,external_business_outstanding'))return [[{opening_balance_id:4,external_business_outstanding:469900}]];
  if(q.includes("liability_type='external_business'")&&q.includes('SUM(amount)'))return [[{amount_paid:0}]];
  if(q.includes('FROM members'))return [[{member_id:1,membership_no:'TEST',status:'active'}]];
  if(q.includes('FROM payment_methods'))return [[{payment_method_id:1,code:method}]];
  if(q.includes('FROM bank_accounts'))return [[{coa_account_id:100}]];
  if(q.includes('FROM chart_of_accounts'))return [['1100','1110','1120','1130','2010','2020','3010','4070','4080','4090','4100'].map(account_code=>({account_code,account_id:Number(account_code)}))];
  if(q.includes('FROM cooperative_periods'))return [[{period_id:1,period_year:2026,period_month:10,start_date:'2026-10-21',end_date:'2026-11-20',status:'open'}]];
  if(q.includes('FROM member_period_fees'))return [[{member_period_fee_id:1,feasibility_fee_due:50,feasibility_fee_paid:leviesPaid?50:0}]];
  if(q.includes('FROM member_monthly_levies'))return leviesPaid?[[]]:[[{levy_id:1,development_levy_due:300,development_levy_paid:0,outstanding:300}]];
  if(q.includes('FROM member_onboarding_charges'))return [charges?[['registration_fee',3000],['bylaw_fee',1000],['passbook_fee',1000]].map(([charge_type,amount_due],i)=>({onboarding_charge_id:i+1,charge_type,amount_due,amount_paid:0,outstanding:amount_due})):[]];
  if(q.includes('FROM member_accounts'))return [[{member_account_id:params[1]==='SHARES'?3:1}]];
  if(q.trim().startsWith('SELECT'))return [[]];
  return [{insertId:1,affectedRows:1}];
 }};
 await post({user:{userId:1},body:{memberId:1,paymentMethodId:1,bankAccountId:1,paymentDate:'2026-11-02',externalReference:'SYNTHETIC',totalAmount:amount,instructions:{externalBusinessPayment:externalPayment},requireRequestedAllocations:true,disableStandingInstruction:true,scheduledAllocationOverride:override,previewOnly:!final}}, {status(n){code=n;return this},json(x){body=x;return this}}, {connection:c,compulsoryOnly,previewSavepoint:savepoint});
 assert.equal(rolledBack,!savepoint);if(savepoint)assert.equal(savepointRolledBack,true);return {code,body,entries:state.entries,externalCredits:state.externalCredits,externalRepayments:state.externalRepayments};
}
test('scheduled new member pays levies, all onboarding fees, then shares with no discretionary balance',async()=>{
 const {code,body,entries}=await preview();assert.equal(code,200);const p=body.preview;
 assert.deepEqual([p.allocations.feasibilityLevy,p.allocations.developmentLevy,p.allocations.registrationFee,p.allocations.bylawFee,p.allocations.passbookFee,p.allocations.shares,p.allocations.ordinarySavings],[50,300,3000,1000,1000,5050,0]);assert.equal(p.distributableAmount,0);assert.equal(p.protectedAmount,10400);assert.equal(entries[0].accountId,3);
});
test('bank transfer with scheduled override cannot bypass onboarding',async()=>{const {body}=await preview({method:'BANK',override:true,amount:10100});assert.equal(body.preview.allocations.shares,4750);assert.equal(body.preview.distributableAmount,0);});
test('small deposit partially pays registration before shares or savings',async()=>{const {body}=await preview({amount:1000});assert.equal(body.preview.allocations.registrationFee,650);assert.equal(body.preview.allocations.shares,0);assert.equal(body.preview.distributableAmount,0);});
test('subsequent payment tops up shares cumulatively before offering a remainder',async()=>{const {body}=await preview({amount:16000,shares:5050,charges:false,leviesPaid:true});assert.equal(body.preview.allocations.shares,14950);assert.equal(body.preview.distributableAmount,1050);});
test('member with full shares may allocate the remainder',async()=>{const {body}=await preview({shares:20000,charges:false});assert.equal(body.preview.allocations.shares,0);assert.equal(body.preview.distributableAmount,10050);});
test('compulsory-only posting rejects stale calculation that would create unauthorized savings',async()=>{const {code,body}=await preview({shares:20000,charges:false,compulsoryOnly:true});assert.equal(code,409);assert.equal(body.code,'ALLOCATION_REVIEW_REQUIRED');});

test('fulfilled existing member cannot be charged stale onboarding rows at posting',async()=>{
 const {code,body}=await preview({shares:20000,charges:true,fulfilled:true});
 assert.equal(code,200);const a=body.preview.allocations;
 assert.equal(a.registrationFee,0);assert.equal(a.bylawFee,0);assert.equal(a.passbookFee,0);
 assert.equal(a.ordinarySavings,10050);
});

test('staff posting cannot bypass unpaid monthly debt minimums with a savings allocation',async()=>{
 const {code,body}=await preview({shares:20000,charges:false,monthly:true,final:true});
 assert.equal(code,422);assert.equal(body.code,'MONTHLY_DEBT_MINIMUM');
});

test('automatic preview rolls back to its savepoint without releasing the outer transaction',async()=>{
 const {code,body}=await preview({shares:20000,charges:false,savepoint:true});assert.equal(code,200);assert.ok(body.preview);
});

test('member 004 example sends the entire available 9650 to external debt, not savings',async()=>{
 const {code,body,externalCredits,externalRepayments}=await preview({amount:10000,shares:20000,charges:false,externalPayment:9650});
 assert.deepEqual(externalCredits,[9650]);assert.deepEqual(externalRepayments,[9650]);
 assert.equal(code,200);assert.equal(body.preview.allocations.externalBusiness,9650);assert.equal(body.preview.allocations.ordinarySavings,0);
});

test('external opening repayment stops at remaining principal and permits only the surplus in savings',async()=>{
 const {code,body}=await preview({amount:500000,shares:20000,charges:false,leviesPaid:true,externalPayment:469900});
 assert.equal(code,200);assert.equal(body.preview.allocations.externalBusiness,469900);assert.equal(body.preview.allocations.ordinarySavings,30100);
});

test('external repayment rejects invalid precision rather than silently rounding it',async()=>{const {code}=await preview({amount:10000,shares:20000,charges:false,externalPayment:'9650.001'});assert.equal(code,409);});
