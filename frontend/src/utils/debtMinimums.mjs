const fields=[['normalLoan','loanPayment','Normal loan'],['compassionLoan','compassionLoanPayment','Compassion loan'],['internalBusiness','businessPayment','Internal business'],['externalBusiness','externalBusinessPayment','External loan/business']];
export function memberDebtIssues(deposit,allocation){
 const r=deposit.monthlyDebt;if(!r)return ['Repayment requirements could not be loaded. Refresh before authorizing.'];
 if(r.issues?.length)return r.issues;
 const cents=v=>BigInt(Math.round(Number(v||0)*100));
 const due=fields.map(([key])=>{const d=cents(r.minimums[key])-cents(deposit.compulsoryAllocations?.[key]);return d>0n?d/100n*100n:0n;});
 const total=due.reduce((s,x)=>s+x,0n),funds=cents(deposit.distributableAmount);const needs=due.map(()=>0n);let remaining=funds/100n;
 for(const tier of [[2,3],[1],[0]]){
  const weights=tier.map(i=>due[i]/100n),sum=weights.reduce((s,x)=>s+x,0n);if(!sum)continue;
  const available=remaining<sum?remaining:sum;const paid=weights.map(x=>available*x/sum);let left=available-paid.reduce((s,x)=>s+x,0n);
  const order=weights.map((x,i)=>({i,r:available*x%sum})).sort((a,b)=>a.r===b.r?a.i-b.i:a.r>b.r?-1:1);for(const x of order){if(!left)break;paid[x.i]++;left--;}
  tier.forEach((index,i)=>{needs[index]=paid[i]*100n;});remaining-=available;
 }
 const issues=[];fields.forEach(([,key,label],i)=>{if(cents(allocation[key])<needs[i])issues.push(`${label}: allocate at least NGN ${(Number(needs[i])/100).toFixed(2)}.`);});
 const debt=fields.reduce((s,[,key])=>s+cents(allocation[key]),0n);
 if(total>funds&&debt<funds-funds%100n)issues.push('Allocate the entire available balance to debt. No savings is available while the monthly minimums are underfunded.');return issues;
}
