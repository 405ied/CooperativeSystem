const {kobo,naira,FinancialValidationError}=require('./shareCapital');
const CHANNELS=[['normal_loan','normalLoan','loanPayment','normal_loan_outstanding','Normal loan'],['compassion_loan','compassionLoan','compassionLoanPayment','compassion_loan_outstanding','Compassion loan'],['internal_business','internalBusiness','businessPayment','internal_business_outstanding','Internal business'],['external_business','externalBusiness','externalBusinessPayment','external_business_outstanding','External loan/business']];
const AUTOMATIC_INSTALLMENT_CAPS=new Set(['compassionLoan','internalBusiness']);
const positive=x=>x>0n?x:0n,minimum=(a,b)=>a<b?a:b;
const money=x=>Number(naira(x));
function periodIndex(year,month){return Number(year)*12+Number(month)-1;}
const wholeKobo=value=>value/100n*100n;
const wholeInstallment=(principal,months)=>months===0?principal:wholeKobo(principal/BigInt(months));
function scheduledDue(principal,months,elapsed,paid){
 if(!Number.isInteger(months)||months<0||months>600)throw new FinancialValidationError('Remaining payments must be between 1 and 600, or zero for verified overdue debt.','INVALID_DEBT_TERM');
 // A zero-month external schedule is explicitly verified as already overdue.
 if(months===0)return elapsed>0?positive(principal-paid):0n;
 const installment=wholeInstallment(principal,months);
 // Hold division residue in the debt principal and collect it in the final
 // installment. It is neither lost nor treated as missed earlier payments.
 const scheduled=elapsed>=months?principal:installment*BigInt(Math.max(0,elapsed));
 return positive(minimum(principal,scheduled)-paid);
}
function split(total,weights){
 const sum=weights.reduce((s,x)=>s+x,0n);if(!sum)return weights.map(()=>0n);
 const parts=weights.map(x=>total*x/sum);let left=total-parts.reduce((s,x)=>s+x,0n);
 const order=weights.map((x,i)=>({i,r:total*x%sum})).sort((a,b)=>a.r===b.r?a.i-b.i:a.r>b.r?-1:1);
 for(const x of order){if(!left)break;parts[x.i]++;left--;}return parts;
}
// Channel order is normal, compassion, internal business, external business.
// Both business debts share the first tier; only a shortfall within that tier
// is divided proportionally. Lower tiers wait until the preceding one is paid.
function priorityAmounts(available,due){
 const parts=due.map(()=>0n);let left=available/100n;
 for(const tier of [[2,3],[1],[0]]){
  const weights=tier.map(i=>(due[i]||0n)/100n),total=weights.reduce((sum,x)=>sum+x,0n);
  const taken=minimum(left,total),paid=split(taken,weights);
  tier.forEach((index,i)=>{parts[index]=paid[i]*100n;});left-=taken;
 }
 return parts;
}
function allocationIssues(requirements,allocations,available,compulsory={}){
 if(requirements.issues.length)return requirements.issues;
 const due=CHANNELS.map(([,key])=>wholeKobo(positive(kobo(requirements.minimums[key])-kobo(compulsory[key]||0))));
 const total=due.reduce((s,x)=>s+x,0n),funds=kobo(available);
 const needed=priorityAmounts(funds,due);
 const issues=[];
 CHANNELS.forEach(([,key,,,label],i)=>{const amount=positive(kobo(allocations[key]||0)-kobo(compulsory[key]||0));if(amount<needed[i])issues.push(`${label}: allocate at least NGN ${naira(needed[i])} for this period.`);});
 if(total>funds && (kobo(allocations.targetSavings||0)>0n || kobo(allocations.ordinarySavings||0)>funds%100n))issues.push('This deposit cannot cover the monthly debt minimums. Allocate the entire available balance to debt; the unpaid shortfall carries forward.');
 return issues;
}
function planMonthlyDebt(requirements,available){
 if(requirements.issues.length)throw new FinancialValidationError(requirements.issues.join(' '),'DEBT_SCHEDULE_REQUIRED');
 if(!requirements.compassionOverdue && kobo(requirements.minimums.compassionLoan||0)>2000000n)throw new FinancialValidationError('The compassion-loan schedule exceeds the standard NGN 20,000 monthly limit. Staff must verify the remaining term before automatic allocation.','COMPASSION_SCHEDULE_REVIEW');
 const due=CHANNELS.map(([,key])=>wholeKobo(kobo(requirements.minimums[key])));const balances=CHANNELS.map(([,key])=>kobo(requirements.outstanding[key]));
 const total=due.reduce((s,x)=>s+x,0n);let parts=priorityAmounts(available,due);
 let left=available-parts.reduce((s,x)=>s+x,0n);
 if(left){const extra=balances.map((x,i)=>AUTOMATIC_INSTALLMENT_CAPS.has(CHANNELS[i][1])?0n:positive(x-parts[i])),sum=extra.reduce((s,x)=>s+x,0n);const added=priorityAmounts(minimum(left,sum),extra);parts=parts.map((x,i)=>x+added[i]);left-=added.reduce((s,x)=>s+x,0n);}
 return {loanPayment:parts[0]+parts[1],normalLoanPayment:parts[0],compassionLoanPayment:parts[1],businessPayment:parts[2],externalBusinessPayment:parts[3],targetSavings:0n,ordinarySavings:left};
}
async function getMonthlyDebt(connection,memberId,paymentDate){
 const [[period]]=await connection.query("SELECT period_id,period_year,period_month,DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date,DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1",[paymentDate]);
 if(!period)throw new FinancialValidationError('No cooperative period exists for this deposit.','ALLOCATION_PERIOD_MISSING');
 const result={periodId:period.period_id,minimums:{normalLoan:0,compassionLoan:0,internalBusiness:0,externalBusiness:0},outstanding:{normalLoan:0,compassionLoan:0,internalBusiness:0,externalBusiness:0},issues:[],schedules:[],compassionOverdue:false};
 const [loans]=await connection.query(`SELECT fp.product_code,SUM(GREATEST(fi.total_due-fi.amount_paid,0)) AS outstanding,SUM(CASE WHEN fi.due_date<=? THEN GREATEST(fi.total_due-fi.amount_paid,0) ELSE 0 END) AS minimum_due,SUM(CASE WHEN fa.status='defaulted' OR fi.due_date<? THEN GREATEST(fi.total_due-fi.amount_paid,0) ELSE 0 END) AS overdue_due FROM financing_installments fi JOIN financing_accounts fa USING(financing_id) JOIN financing_products fp USING(product_id) WHERE fa.member_id=? AND fa.status IN ('active','restructured','defaulted') AND fp.product_code IN ('QH-001','CL-001') GROUP BY fp.product_code`,[period.end_date,period.start_date,memberId]);
 for(const row of loans){if(row.product_code==='CL-001' && wholeKobo(kobo(row.overdue_due||0))>0n)result.compassionOverdue=true;const key=row.product_code==='CL-001'?'compassionLoan':'normalLoan';result.minimums[key]+=Number(row.minimum_due||0);result.outstanding[key]+=Number(row.outstanding||0);}
 // Native business installments become mandatory on their actual due date.
 const [[business]]=await connection.query(`SELECT COALESCE(SUM(GREATEST(bi.amount_due-bi.amount_paid,0)),0) AS outstanding,COALESCE(SUM(CASE WHEN bi.due_date<=? THEN GREATEST(bi.amount_due-bi.amount_paid,0) ELSE 0 END),0) AS minimum_due FROM business_installments bi JOIN business_transactions bt USING(business_id) WHERE bt.member_id=? AND bt.business_type='internal' AND bt.status IN ('active','defaulted')`,[paymentDate,memberId]);
 result.minimums.internalBusiness+=Number(business?.minimum_due||0);result.outstanding.internalBusiness+=Number(business?.outstanding||0);
 const [openings]=await connection.query("SELECT *,DATE_FORMAT(effective_date,'%Y-%m-%d') AS opening_date FROM member_opening_balances WHERE member_id=? AND status IN ('draft','posted')",[memberId]);
 for(const opening of openings){
  const [paidRows]=await connection.query("SELECT liability_type,COALESCE(SUM(amount),0) AS amount FROM member_opening_liability_repayments WHERE opening_balance_id=? AND reversed_at IS NULL AND payment_date<=? GROUP BY liability_type",[opening.opening_balance_id,period.end_date]);
  const paid=Object.fromEntries(paidRows.map(x=>[x.liability_type,kobo(x.amount)]));let plans=[];
  if(CHANNELS.some(([type,,,column])=>kobo(opening[column]||0)>positive(paid[type]||0n))){
   try{[plans]=await connection.query(`SELECT s.*,cp.period_year,cp.period_month FROM opening_debt_schedules s JOIN cooperative_periods cp ON cp.period_id=s.first_period_id WHERE s.opening_balance_id=?`,[opening.opening_balance_id]);}
   catch(e){if(e.code!=='ER_NO_SUCH_TABLE')throw e;result.issues.push('The cooperative must install repayment schedules before this allocation can be authorized.');}
  }
  for(const [type,key,,column,label]of CHANNELS){
   const outstanding=positive(kobo(opening[column]||0)-(paid[type]||0n));if(!outstanding)continue;result.outstanding[key]+=money(outstanding);
   if(opening.status!=='posted'){result.issues.push(`${label}: opening debt must be verified and posted.`);continue;}
   if(opening.opening_date>paymentDate){result.issues.push(`${label}: the opening balance is dated after this deposit. Staff must review the dates.`);continue;}
   const plan=plans.find(x=>x.liability_type===type);if(!plan){result.issues.push(`${label}: staff must set the remaining repayment term and first period.`);continue;}
   if((paid[type]||0n)<kobo(plan.repaid_at_start)){result.issues.push(`${label}: repayment history changed after this term was set. Staff must review the schedule.`);continue;}
   result.schedules.push(plan);
   const elapsed=periodIndex(period.period_year,period.period_month)-periodIndex(plan.period_year,plan.period_month)+1;
   const since=positive((paid[type]||0n)-kobo(plan.repaid_at_start));
   if(key==='compassionLoan' && wholeKobo(scheduledDue(kobo(plan.principal_at_start),Number(plan.remaining_months),elapsed-1,since))>0n)result.compassionOverdue=true;
   result.minimums[key]+=money(minimum(outstanding,scheduledDue(kobo(plan.principal_at_start),Number(plan.remaining_months),elapsed,since)));
  }
 }
 for(const group of ['minimums','outstanding'])for(const key of Object.keys(result[group]))result[group][key]=group==='minimums'?money(wholeKobo(kobo(result[group][key].toFixed(2)))):Number(result[group][key].toFixed(2));
 return result;
}
module.exports={CHANNELS,scheduledDue,split,allocationIssues,planMonthlyDebt,getMonthlyDebt};

// Compassion repayments in automatic plans stop at the unpaid scheduled amount
// for the period. Cumulative overdue installments are already included in it.
function automaticCompassionIssues(requirements,allocations){
 const due=kobo(requirements.minimums.compassionLoan||0);
 const allowed=requirements.compassionOverdue?due:minimum(due,2000000n);
 return kobo(allocations.compassionLoan||0)>allowed
  ?[`Automatic compassion repayment cannot exceed the unpaid scheduled amount of NGN ${naira(allowed)} for this period, including any overdue amounts. Recalculate and prepare the allocation again.`]:[];
}
module.exports.automaticCompassionIssues=automaticCompassionIssues;

function automaticInstallmentIssues(requirements,allocations){
 const issues=automaticCompassionIssues(requirements,allocations);
 for(const [,key,,,label]of CHANNELS)if(kobo(allocations[key]||0)%100n)issues.push(`${label}: automatic repayment must be a whole naira amount. Recalculate and prepare again.`);
 const allowed=kobo(requirements.minimums.internalBusiness||0);
 if(kobo(allocations.internalBusiness||0)>allowed)issues.push(`Automatic internal-business repayment cannot exceed the unpaid scheduled amount of NGN ${naira(allowed)} for this period, including arrears. Recalculate and prepare the allocation again.`);
 return issues;
}
module.exports.automaticInstallmentIssues=automaticInstallmentIssues;

module.exports.priorityAmounts=priorityAmounts;

module.exports.wholeInstallment=wholeInstallment;
