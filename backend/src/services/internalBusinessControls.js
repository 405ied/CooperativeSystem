const {lockMembers,FinancialValidationError}=require('./shareCapital');
const productOf=b=>Number(b.profit_percent)===5&&Number(b.tenure_months)===3?'RAMADAN_FOODSTUFF':Number(b.profit_percent)===5&&Number(b.tenure_months)===4?'ILEYA_RAM':'STANDARD_INTERNAL';
async function assertAvailable(c,memberId,product,exclude=0){
 const [rows]=await c.query("SELECT business_id,business_no,profit_percent,tenure_months,status FROM business_transactions WHERE member_id=? AND business_type='internal' AND business_id<>? AND status IN ('pending','approved','active','defaulted') AND (status IN ('pending','approved') OR selling_price>total_paid) FOR UPDATE",[memberId,exclude]);
 const existing=rows.find(b=>productOf(b)===product);
 if(existing)throw new FinancialValidationError(`This member already has an outstanding ${product.replaceAll('_',' ').toLowerCase()} application or transaction (${existing.business_no}). Clear it or cancel an unused application first.`,'BUSINESS_PRODUCT_ALREADY_OPEN');
 if(product==='STANDARD_INTERNAL'){
 const [[row]]=await c.query("SELECT COALESCE(SUM(GREATEST(o.internal_business_outstanding-COALESCE(p.paid,0),0)),0) AS outstanding FROM member_opening_balances o LEFT JOIN (SELECT opening_balance_id,SUM(amount) AS paid FROM member_opening_liability_repayments WHERE liability_type='internal_business' AND reversed_at IS NULL GROUP BY opening_balance_id) p USING(opening_balance_id) WHERE o.member_id=? AND o.status IN ('draft','posted')",[memberId]);
 if(Number(row.outstanding)>0)throw new FinancialValidationError('Clear the imported internal-business balance before applying for another standard internal business.','OPENING_BUSINESS_OUTSTANDING');
 }
}
async function cancelUnused(c,id,actorId,reason){
 if(String(reason||'').trim().length<5||String(reason).length>500)throw new FinancialValidationError('Enter a cancellation reason of 5â€“500 characters.','CANCELLATION_REASON_REQUIRED');
 const [[owner]]=await c.query('SELECT member_id FROM business_transactions WHERE business_id=? AND business_type=\'internal\'',[id]);
 if(!owner)throw new FinancialValidationError('Internal business not found.','BUSINESS_NOT_FOUND');
 await lockMembers(c,[owner.member_id]);
 const [[before]]=await c.query('SELECT * FROM business_transactions WHERE business_id=? FOR UPDATE',[id]);
 if(!['pending','approved'].includes(before.status)||Number(before.total_paid)!==0)throw new FinancialValidationError('Only unused pending or approved applications can be cancelled here. Active or paid transactions require a financial correction review.','BUSINESS_CANNOT_CANCEL');
 const [paid]=await c.query('SELECT business_installment_id FROM business_installments WHERE business_id=? AND amount_paid>0 LIMIT 1 FOR UPDATE',[id]);
 const [journals]=await c.query("SELECT journal_id FROM journal_entries WHERE source_type='internal_business_activation' AND source_id=? LIMIT 1 FOR UPDATE",[id]);
 const [allocations]=await c.query('SELECT business_id FROM receipt_allocations WHERE business_id=? LIMIT 1 FOR UPDATE',[id]);
 if(paid.length||journals.length||allocations.length)throw new FinancialValidationError('This transaction has financial links and must be reviewed before cancellation.','BUSINESS_HAS_FINANCIAL_LINKS');
 await c.query("UPDATE business_transactions SET status='cancelled' WHERE business_id=?",[id]);
 const after={...before,status:'cancelled',reason:String(reason).trim()};
 await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(?,'cancel_unused_business','business_transaction',?,?,?)",[actorId,id,JSON.stringify(before),JSON.stringify(after)]);
 return after;
}
module.exports={productOf,assertAvailable,cancelUnused};
