const {kobo,naira,FinancialValidationError}=require('./shareCapital');
const {priorityAmounts}=require('./monthlyDebt');
const {loanMode}=require('./loanAllocations');
const KEYS=['normalLoan','compassionLoan','internalBusiness','externalBusiness'];
const whole=x=>x/100n*100n,positive=x=>x>0n?x:0n,min=(a,b)=>a<b?a:b;
function planAutomaticAllocation(r,available,context={}){
 if(r.issues.length)throw new FinancialValidationError(r.issues.join(' '),'DEBT_SCHEDULE_REQUIRED');
 const balance=KEYS.map(key=>whole(kobo(r.outstanding[key]||0))),due=KEYS.map((key,i)=>min(balance[i],whole(kobo(r.minimums[key]||0))));
 if(!r.compassionOverdue&&due[1]>2000000n)throw new FinancialValidationError('Review the compassion schedule: its monthly requirement exceeds NGN 20,000.','COMPASSION_SCHEDULE_REVIEW');
 const parts=[0n,0n,0n,0n];let left=available,target=0n,savings=0n;
 const take=(i,wanted)=>{const value=min(whole(left),min(positive(balance[i]-parts[i]),positive(wanted)));parts[i]+=value;left-=value;return value;};
 const s=context.standing?.status==='active'?context.standing:null;
 const paid=context.paid||{};
 if(s){
  // Standing instructions are monthly requests, not a fresh request per deposit.
  const required=priorityAmounts(left,due);required.forEach((x,i)=>{parts[i]=x;left-=x;});
  const fields=['loan_payment','compassion_loan_payment','business_payment','external_business_payment'];
  const requests=fields.map((field,i)=>positive(whole(kobo(s[field]||0))-whole(kobo(paid[KEYS[i]]||0))-parts[i]));
  if(loanMode({loanAllocationMode:s.loan_allocation_mode||'combined',compassionLoanPayment:Number(s.compassion_loan_payment||0)})==='combined'){
   const combined=positive(whole(kobo(s.loan_payment||0))-whole(kobo(paid.normalLoan||0))-whole(kobo(paid.compassionLoan||0))-parts[0]-parts[1]);
   requests[0]=min(combined,positive(balance[0]-parts[0]));requests[1]=positive(combined-requests[0]);
  }
  for(const i of [2,3,1,0])take(i,requests[i]);
  target=min(whole(left),positive(whole(kobo(s.target_savings||0))-whole(kobo(paid.targetSavings||0))));left-=target;
  savings=min(whole(left),positive(whole(kobo(s.ordinary_savings||0))-whole(kobo(paid.ordinarySavings||0))));left-=savings;
 }
 // Without instructions, business is cleared before either loan. Following a
 // standing instruction, only its unassigned remainder uses this fallback.
 const businesses=(context.businesses||[]).map(x=>({...x,balance:whole(kobo(x.balance))}));
 let nativeTotal=businesses.reduce((sum,x)=>sum+x.balance,0n);
 if(nativeTotal>balance[2])throw new FinancialValidationError('Business balances changed. Recalculate before preparing.','BUSINESS_BALANCE_CHANGED');
 if(balance[2]>nativeTotal)businesses.push({balance:balance[2]-nativeTotal,priority:10,sourceId:'imported'});
 const tiers=businesses.map(x=>({...x,index:2}));
 if(balance[3])tiers.push({balance:balance[3],priority:r.schedules?.some(x=>x.liability_type==='external_business'&&Number(x.remaining_months)===0)?0:10,index:3,sourceId:'external'});
 tiers.sort((a,b)=>Number(a.priority)-Number(b.priority)||String(a.sourceId).localeCompare(String(b.sourceId)));
 for(const tier of tiers)take(tier.index,tier.balance);
 take(1,positive(due[1]-parts[1]));
 take(0,balance[0]);
 savings+=left;
 return {normalLoanPayment:parts[0],compassionLoanPayment:parts[1],loanPayment:parts[0]+parts[1],businessPayment:parts[2],externalBusinessPayment:parts[3],targetSavings:target,ordinarySavings:savings};
}
async function loadAutomaticContext(c,memberId,paymentDate,{locking=true}={}){
 const [[period]]=await c.query("SELECT DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date,DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1",[paymentDate]);
 if(!period)throw new FinancialValidationError('No cooperative period exists for this deposit.','ALLOCATION_PERIOD_MISSING');
 const [[standing]]=await c.query(`SELECT * FROM member_contribution_instructions WHERE member_id=? AND status='active' LIMIT 1 ${locking?'FOR UPDATE':''}`,[memberId]);
 const [[paid]]=await c.query(`SELECT
 COALESCE(SUM(CASE WHEN ra.allocation_type='financing_repayment' AND fp.product_code='QH-001' THEN ra.amount ELSE 0 END),0) AS normalLoan,
 COALESCE(SUM(CASE WHEN ra.allocation_type='financing_repayment' AND fp.product_code='CL-001' THEN ra.amount ELSE 0 END),0) AS compassionLoan,
 COALESCE(SUM(CASE WHEN ra.allocation_type='internal_business_repayment' THEN ra.amount ELSE 0 END),0) AS internalBusiness,
 COALESCE(SUM(CASE WHEN ra.allocation_type='external_business_repayment' THEN ra.amount ELSE 0 END),0) AS externalBusiness,
 COALESCE(SUM(CASE WHEN ra.allocation_type='target_savings' THEN ra.amount ELSE 0 END),0) AS targetSavings,
 COALESCE(SUM(CASE WHEN ra.allocation_type='savings' THEN ra.amount ELSE 0 END),0) AS ordinarySavings
 FROM receipts r JOIN receipt_allocations ra ON ra.receipt_id=r.receipt_id LEFT JOIN financing_accounts fa ON fa.financing_id=ra.financing_id LEFT JOIN financing_products fp ON fp.product_id=fa.product_id WHERE r.member_id=? AND r.status='posted' AND r.receipt_date BETWEEN ? AND ?`,[memberId,period.start_date,period.end_date]);
 const [opening]=await c.query("SELECT p.liability_type,SUM(p.amount) AS amount FROM member_opening_liability_repayments p JOIN receipts r ON r.receipt_id=p.receipt_id WHERE p.member_id=? AND p.reversed_at IS NULL AND r.status='posted' AND p.payment_date BETWEEN ? AND ? AND p.liability_type IN ('normal_loan','compassion_loan') GROUP BY p.liability_type",[memberId,period.start_date,period.end_date]);
 for(const p of opening){const key=p.liability_type==='normal_loan'?'normalLoan':'compassionLoan';paid[key]=naira(kobo(paid[key]||0)+kobo(p.amount));}
 const [businesses]=await c.query(`SELECT bt.business_id AS sourceId,bt.profit_percent,bt.tenure_months,SUM(GREATEST(bi.amount_due-bi.amount_paid,0)) AS balance FROM business_transactions bt JOIN business_installments bi ON bi.business_id=bt.business_id WHERE bt.member_id=? AND bt.business_type='internal' AND bt.status IN ('active','defaulted') GROUP BY bt.business_id,bt.profit_percent,bt.tenure_months`,[memberId]);
 for(const b of businesses)b.priority=Number(b.profit_percent)===5&&Number(b.tenure_months)===3?3:Number(b.profit_percent)===5&&Number(b.tenure_months)===4?4:10;
 return {standing:standing||null,paid,businesses};
}
function automaticPlanIssues(plan,a){return [['normalLoanPayment','normalLoan'],['compassionLoanPayment','compassionLoan'],['businessPayment','internalBusiness'],['externalBusinessPayment','externalBusiness'],['targetSavings','targetSavings'],['ordinarySavings','ordinarySavings']].flatMap(([key,field])=>plan[key]===kobo(a[field]||0)?[]:[`The automatic ${field} amount has changed. Recalculate, prepare and review this deposit again.`]);}
module.exports={planAutomaticAllocation,loadAutomaticContext,automaticPlanIssues};
