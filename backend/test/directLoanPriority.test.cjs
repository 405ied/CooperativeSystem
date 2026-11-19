const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
const routePath=require.resolve('../src/routes/loans'),monthly=require('../src/services/monthlyDebt');let requirements,pool;
const original=Module._load;let router;
try{Module._load=function(request,parent,isMain){if(parent?.filename===routePath&&request==='../db')return {getConnection:async()=>pool};if(parent?.filename===routePath&&request==='../services/monthlyDebt')return {...monthly,getMonthlyDebt:async()=>requirements};return original.call(this,request,parent,isMain);};router=require(routePath);}finally{Module._load=original;}
async function invoke(business,compassion,changedOwner=false){
 requirements={minimums:{normalLoan:200,internalBusiness:business,compassionLoan:compassion},issues:[]};let rollback=0,code=200,body,writes=0;
 pool={beginTransaction:async()=>{},rollback:async()=>{rollback++},release(){},query:async sql=>{
  if(sql.startsWith('SET TRANSACTION'))return [{}];
  if(sql.includes('INSERT')||sql.includes('UPDATE ')){writes++;throw Error('No financial write expected');}
  if(sql.includes('FROM financing_accounts WHERE financing_id'))return [[{member_id:1}]];
  if(sql.includes('FROM members'))return [[{member_id:1}]];
  if(sql.includes('FROM financing_accounts fa'))return [[{member_id:changedOwner?2:1,product_code:'QH-001',product_type:'qard_hasan',status:'active'}]];
  if(sql.includes('FROM payment_methods'))return [[]];
  throw Error('Unexpected query');
 }};
 const layer=router.stack.find(x=>x.route?.path==='/:financingId/repay'&&x.route.methods.post);
 await layer.route.stack.at(-1).handle({params:{financingId:1},body:{amount:100,paymentMethodId:1,paymentDate:'2026-10-29'},user:{userId:1}}, {status(n){code=n;return this},json(x){body=x;return this}});
 assert.ok(rollback);assert.equal(writes,0);return {code,body};
}
test('direct normal-loan repayment cannot bypass outstanding business minimum',async()=>{const r=await invoke(50,0);assert.equal(r.code,422);assert.equal(r.body.code,'DEBT_PRIORITY_REQUIRED');});
test('direct normal-loan repayment cannot bypass outstanding compassion minimum',async()=>{const r=await invoke(0,50);assert.equal(r.code,422);assert.equal(r.body.code,'DEBT_PRIORITY_REQUIRED');});
test('cleared higher priorities allow direct repayment to reach its usual validation',async()=>{const r=await invoke(0,0);assert.equal(r.code,400);assert.match(r.body.message,/payment method/i);});

test('a concurrent loan-profile transfer stops direct posting under the old member lock',async()=>{const r=await invoke(0,0,true);assert.equal(r.code,409);assert.equal(r.body.code,'LOAN_PROFILE_CHANGED');});
