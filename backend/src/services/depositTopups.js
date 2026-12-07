const {kobo,naira,FinancialValidationError,lockMembers}=require('./shareCapital');
const {getMonthlyDebt,allocationIssues,priorityAmounts}=require('./monthlyDebt');
const FIELDS=['loanPayment','compassionLoanPayment','businessPayment','externalBusinessPayment','targetSavings','ordinarySavings'];
const DEBTS=['normalLoan','compassionLoan','internalBusiness','externalBusiness'];
const json=x=>typeof x==='string'?JSON.parse(x):x||{};
function fail(message){throw new FinancialValidationError(message,'TOPUP_REVIEW_REQUIRED');}
async function links(c){try{const [rows]=await c.query('SELECT pending_deposit_id,parent_deposit_id FROM pending_deposit_topups');return new Map(rows.map(x=>[Number(x.pending_deposit_id),Number(x.parent_deposit_id)]));}catch(e){if(e.code==='ER_NO_SUCH_TABLE')return new Map();throw e;}}
async function family(c,root,memberId){
 const [rows]=await c.query("SELECT pd.*,DATE_FORMAT(pd.payment_date,'%Y-%m-%d') AS day FROM pending_member_deposits pd LEFT JOIN pending_deposit_topups t ON t.pending_deposit_id=pd.pending_deposit_id WHERE pd.member_id=? AND (pd.pending_deposit_id=? OR t.parent_deposit_id=?) AND pd.status<>'cancelled' ORDER BY pd.payment_date,pd.pending_deposit_id FOR UPDATE",[memberId,root,root]);return rows;
}
async function previewTopup(c,root,body,postPayment,actor){
 const [[owner]]=await c.query('SELECT member_id FROM pending_member_deposits WHERE pending_deposit_id=?',[root]);if(!owner)fail('Parent deposit not found.');await lockMembers(c,[owner.member_id]);
 const rows=await family(c,root,owner.member_id);if(!rows.length||rows[0].pending_deposit_id!==root||rows.some(d=>d.status!=='awaiting_member'||d.receipt_id||d.member_authorized_at))fail('Link top-ups only while all payments are unposted and awaiting member allocation.');
 await c.query('SAVEPOINT topup_reserved_fees');
 async function invoke(reqBody,execution){let code=200,result;await postPayment({user:{userId:actor},body:{...reqBody,scheduledAllocationOverride:true,disableStandingInstruction:true}}, {status(n){code=n;return this;},json(b){result=b;return this;}}, {connection:c,...execution});if(code>=400||!result?.success)fail(result?.message||'Unable to verify top-up deductions.');return result;}
 // Simulate reserved compulsory charges only, then roll every temporary write
 // back. Posted balances are never treated as if pending charges were paid.
 for(const row of rows){if(kobo(row.protected_amount)>0n){const actual=await invoke({memberId:row.member_id,paymentMethodId:row.payment_method_id,bankAccountId:row.bank_account_id,paymentDate:row.day,totalAmount:Number(row.protected_amount),externalReference:null,instructions:{}},{compulsoryOnly:true});const expected=json(row.compulsory_allocations);for(const key of ['shares','feasibilityLevy','developmentLevy','developmentLevyArrears','registrationFee','bylawFee','passbookFee'])if(kobo(actual.receipt.allocations[key]||0)!==kobo(expected[key]||0))fail('Reserved charges changed. Recalculate the original deposit before adding a top-up.');}}
 await c.query('SAVEPOINT auto_plan_preview');
 const result=await invoke({...body,memberId:owner.member_id,instructions:{},previewOnly:true},{previewSavepoint:true});
 await c.query('ROLLBACK TO SAVEPOINT topup_reserved_fees');return {preview:result.preview,memberId:owner.member_id,rows};
}
function distribute(rows,requirements,values){
 const funds=rows.reduce((s,d)=>s+kobo(d.distributable_amount),0n),budget=FIELDS.map(key=>kobo(values[key]||0));const assigned=budget.reduce((s,x)=>s+x,0n);if(assigned>funds)fail('Allocation exceeds the combined available balance.');budget[5]+=funds-assigned;
 const proposed=Object.fromEntries(DEBTS.map((key,i)=>[key,Number(naira(budget[i]))]));proposed.targetSavings=Number(naira(budget[4]));proposed.ordinarySavings=Number(naira(budget[5]));const issues=allocationIssues(requirements,proposed,Number(naira(funds)));if(issues.length)fail(issues.join(' '));
 const paid=[0n,0n,0n,0n],plans=[];
 for(const row of rows){let left=kobo(row.distributable_amount);const parts=FIELDS.map(()=>0n);const due=DEBTS.map((key,i)=>{const x=kobo(requirements.minimums[key]||0)-paid[i];return x>0n?x:0n;});const needed=priorityAmounts(left,due);
  for(let i=0;i<4;i++){if(budget[i]<needed[i])fail('The combined allocation cannot cover the required debt order for each payment.');parts[i]=needed[i];budget[i]-=needed[i];left-=needed[i];}
  for(const i of [2,3,1,0,4,5]){const taken=left<budget[i]?left:budget[i];parts[i]+=taken;budget[i]-=taken;left-=taken;}
  if(left)fail('Combined allocation could not be split safely.');parts.slice(0,4).forEach((x,i)=>paid[i]+=x);plans.push({id:row.pending_deposit_id,values:Object.fromEntries(FIELDS.map((key,i)=>[key,naira(parts[i])]))});
 }return plans;
}
async function authorizeGroup(c,root,memberId,values,ids){
 await lockMembers(c,[memberId]);const rows=await family(c,root,memberId);
 if(rows.length<2||rows.some(r=>r.status!=='awaiting_member'||r.member_authorized_at||r.receipt_id)||JSON.stringify(rows.map(r=>Number(r.pending_deposit_id)).sort((a,b)=>a-b))!==JSON.stringify(ids.map(Number).sort((a,b)=>a-b)))fail('The linked payments changed. Refresh before authorizing.');
 const [periods]=await c.query("SELECT period_id,NOW()<DATE_SUB(DATE_ADD(DATE_SUB(TIMESTAMP(end_date),INTERVAL 1 HOUR),INTERVAL TIMESTAMPDIFF(SECOND,UTC_TIMESTAMP(),NOW()) SECOND),INTERVAL 24 HOUR) AS open_window FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date AND status='open' FOR UPDATE",[rows.at(-1).day]);if(!periods[0]?.open_window)fail('The allocation window is closed.');
 const requirements=await getMonthlyDebt(c,memberId,rows.at(-1).day);const plans=distribute(rows,requirements,values);
 for(const plan of plans){const v=plan.values;await c.query("UPDATE pending_member_deposits SET loan_payment=?,compassion_loan_payment=?,business_payment=?,external_business_payment=?,target_savings=?,ordinary_savings=?,loan_allocation_mode='separate',status='ready_to_post',member_authorized_at=NOW() WHERE pending_deposit_id=?",[...FIELDS.map(key=>v[key]),plan.id]);}
 await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(NULL,'authorize_topup_group','pending_deposit_group',?,?,?)",[root,JSON.stringify(rows),JSON.stringify({memberId,plans})]);return plans;
}
async function checkPostingOrder(c,deposit){const map=await links(c),root=map.get(Number(deposit.pending_deposit_id))||Number(deposit.pending_deposit_id);if(!map.has(Number(deposit.pending_deposit_id))&&![...map.values()].includes(root))return false;const rows=await family(c,root,deposit.member_id);for(const row of rows){if(Number(row.pending_deposit_id)===Number(deposit.pending_deposit_id))break;if(row.status!=='posted')fail(`Post the earlier linked payment ${row.pending_deposit_id} first so reserved charges are collected once.`);}return true;}
module.exports={links,family,previewTopup,distribute,authorizeGroup,checkPostingOrder};

async function assertIndependentRecalculation(c,id){
 const topology=await links(c),root=topology.get(Number(id))||Number(id);
 const siblings=[...topology].filter(([child,parent])=>parent===root).map(([child])=>child);
 if(!siblings.length)return;
 const [rows]=await c.query("SELECT pending_deposit_id FROM pending_member_deposits WHERE pending_deposit_id IN (?) AND status NOT IN ('posted','cancelled')",[[root,...siblings]]);
 if(rows.length>1)fail('These linked payments share reserved charges. Review and post the authorized group in payment order; do not recalculate an individual linked payment.');
}
module.exports.assertIndependentRecalculation=assertIndependentRecalculation;
