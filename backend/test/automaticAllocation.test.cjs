const {test}=require('node:test');const assert=require('node:assert/strict');const {allocateDebtFirst}=require('../src/services/depositAutoAllocation');
const plan=(cash,loan,business)=>allocateDebtFirst(BigInt(cash),BigInt(loan),BigInt(business));
test('only loan: all available money goes to loan',()=>{const r=plan(50000,100000,0);assert.equal(r.loanPayment,50000n);assert.equal(r.ordinarySavings,0n);});
test('only business: all available money goes to business',()=>{const r=plan(50000,0,100000);assert.equal(r.businessPayment,50000n);assert.equal(r.ordinarySavings,0n);});
test('business is paid before loan when both liabilities are outstanding',()=>{const r=plan(100000,600000,400000);assert.equal(r.loanPayment,0n);assert.equal(r.businessPayment,100000n);assert.equal(r.ordinarySavings,0n);});
test('surplus goes to ordinary savings only after clearing both debts',()=>{const r=plan(150000,60000,40000);assert.equal(r.loanPayment,60000n);assert.equal(r.businessPayment,40000n);assert.equal(r.ordinarySavings,50000n);assert.equal(r.remainingDebt,0n);});
test('no debt: whole available balance goes to ordinary savings',()=>{const r=plan(100000,0,0);assert.equal(r.ordinarySavings,100000n);});
test('zero available money and exact payoff',()=>{assert.equal(plan(0,100,200).loanPayment,0n);assert.equal(plan(300,100,200).ordinarySavings,0n);});
test('a fractional-naira deposit is preserved in savings, never discarded',()=>{const r=plan(1,100,200);assert.equal(r.loanPayment,0n);assert.equal(r.businessPayment,0n);assert.equal(r.ordinarySavings,1n);});
test('rounding invariants across debt and cash combinations',()=>{for(let l=0;l<30;l++)for(let b=0;b<30;b++)for(let c=0;c<30;c++){const cash=BigInt(c*31),loan=BigInt(l*37),business=BigInt(b*29),r=allocateDebtFirst(cash,loan,business);assert.equal(r.loanPayment+r.businessPayment+r.ordinarySavings,cash);assert.ok(r.loanPayment<=loan);assert.ok(r.businessPayment<=business);assert.equal(r.loanPayment%100n,0n);assert.equal(r.businessPayment%100n,0n);assert.equal(r.targetSavings,0n);if(r.loanPayment<loan/100n*100n||r.businessPayment<business/100n*100n)assert.equal(r.ordinarySavings,cash%100n);}});
// No app keys are needed: verify GitHub trust checks using synthetic claims.
const {validateClaims}=require('../src/middleware/automaticAllocatorAuth');
const claims={repository:'405ied/CooperativeSystem',repository_id:'1344921230',repository_owner_id:'297980041',ref:'refs/heads/main',workflow_ref:'405ied/CooperativeSystem/.github/workflows/automatic-deposit-allocation.yml@refs/heads/main',event_name:'schedule'};
test('only the exact authorized scheduled workflow is trusted',()=>{validateClaims(claims);validateClaims({...claims,event_name:'workflow_dispatch'});for(const field of ['repository','repository_id','repository_owner_id','ref','workflow_ref','event_name'])assert.throws(()=>validateClaims({...claims,[field]:'untrusted'}));});
const {automaticAllocatorAuth,audience}=require('../src/middleware/automaticAllocatorAuth');
test('scheduled authentication verifies signature, issuer, audience, expiry and workflow',async()=>{
 const crypto=require('node:crypto'),jwt=require('jsonwebtoken');const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const jwk={...publicKey.export({format:'jwk'}),kid:'synthetic-test-key',alg:'RS256',use:'sig'};const originalFetch=global.fetch;global.fetch=async()=>({ok:true,json:async()=>({keys:[jwk]})});
 const verify=async token=>{const req={headers:{authorization:'Bearer '+token}};let status,next=false;const res={status(c){status=c;return this;},json(){}};await automaticAllocatorAuth(req,res,()=>{next=true;});return {next,status,req};};
 const sign=(changes={},options={})=>jwt.sign({...claims,...changes},privateKey,{algorithm:'RS256',keyid:jwk.kid,issuer:'https://token.actions.githubusercontent.com',audience,expiresIn:'2m',...options});
 try{
  const accepted=await verify(sign());assert.ok(accepted.next);assert.equal(accepted.req.user.automation,true);
  for(const token of [sign({ref:'refs/heads/other'}),sign({}, {audience:'another-service'}),sign({}, {expiresIn:-10}),sign().slice(0,-8)+'invalid1'])assert.equal((await verify(token)).status,401);
 }finally{global.fetch=originalFetch;}
});
