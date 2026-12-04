import {allocationFields} from './contributionForm.mjs';
import {memberDebtIssues} from './debtMinimums.mjs';
function cents(value){const text=String(value??'').trim();if(!text)return 0n;if(!/^\d+(?:\.\d{1,2})?$/.test(text))return null;const [whole,fraction='']=text.split('.');return BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));}
export function memberAllocationState(deposit,allocation,{supported=true}={}){
 const reasons=[];let total=0n,valid=true;
 for(const key of allocationFields){const value=cents(allocation[key]);if(value===null){valid=false;}else total+=value;}
 if(!supported)reasons.push('Allocation is currently unavailable. Contact the cooperative to check allocation setup.');
 if(deposit.status!=='awaiting_member')reasons.push('This deposit is already allocated or awaiting staff posting. Contact the cooperative if it needs correction.');
 else if(deposit.automaticEligible)reasons.push('The member allocation window has closed. The cooperative must review this deposit.');
 if(!valid)reasons.push('Enter amounts as numbers with at most two decimal places, without commas or currency symbols.');
 const available=cents(deposit.distributableAmount);
 if(available===null)reasons.push('The available amount could not be read. Refresh your contribution information.');
 else if(valid){
  if(total===0n)reasons.push('Enter an amount in at least one allocation box.');
  if(total>available)reasons.push(`Your allocation exceeds the available balance by NGN ${(Number(total-available)/100).toFixed(2)}. Allocate the remainder after compulsory deductions, not the original deposit.`);
 }
 const r=deposit.monthlyDebt;
 if(!r?.minimums)reasons.push('Repayment requirements could not be loaded. Refresh before authorizing.');
 else{
  reasons.push(...(r.issues||[]));
  if(valid&&available!==null)reasons.push(...memberDebtIssues({...deposit,monthlyDebt:{...r,issues:[]}},allocation));
 }
 return {canAuthorize:reasons.length===0,reasons:[...new Set(reasons)],total:Number(total)/100,staffActionRequired:Boolean(r?.issues?.length)};
}
