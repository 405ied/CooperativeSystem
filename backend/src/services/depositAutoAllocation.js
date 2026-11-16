const {planMonthlyDebt}=require("./monthlyDebt");
const {pendingDepositInstructions} = require('./loanAllocations');
const {kobo, naira, lockMembers} = require('./shareCapital');
const {lockDepositPeriod,periodDeadlineSql} = require('./pendingDepositControls');
const POLICY = Object.freeze({version:3, deadlineBasis:'cooperative_period_end',timezone:'Africa/Lagos',automaticDay:19,hoursBeforeClose:24, minimums:'unpaid_monthly_minimums_first',partialSplit:'proportional_monthly_minimums',split:'remaining_outstanding_after_minimums', surplus:'ordinary_savings_after_debts_cleared'});
function allocateDebtFirst(available, loan, business) {
    const total = loan + business;
    const applied = available < total ? available : total;
    // Largest-remainder rounding: every kobo has exactly one destination.
    let loanPayment = total ? applied * loan / total : 0n;
    let businessPayment = total ? applied * business / total : 0n;
    if (loanPayment + businessPayment < applied) {
        if (applied * loan % total >= applied * business % total) loanPayment++;
        else businessPayment++;
    }
    return {loanPayment, businessPayment, ordinarySavings:available-applied, targetSavings:0n,
        loanOutstanding:loan, businessOutstanding:business, remainingDebt:total-applied};
}
async function debtBalances(connection, memberId, paymentDate) {
    const [loans] = await connection.query(`SELECT fi.total_due,fi.amount_paid
        FROM financing_installments fi JOIN financing_accounts fa USING(financing_id)
        JOIN financing_products fp USING(product_id)
        WHERE fa.member_id=? AND fa.status IN ('active','restructured','defaulted')
          AND fi.status IN ('pending','partially_paid','overdue') AND fp.product_code IN ('QH-001','CL-001')
        ORDER BY fi.installment_id FOR UPDATE`,[memberId]);
    const [businesses] = await connection.query(`SELECT bi.amount_due,bi.amount_paid
        FROM business_installments bi JOIN business_transactions bt USING(business_id)
        WHERE bt.member_id=? AND bt.business_type='internal' AND bt.status IN ('active','defaulted')
          AND bi.status IN ('pending','partially_paid','overdue') ORDER BY bi.business_installment_id FOR UPDATE`,[memberId]);
    const positive = n => n > 0n ? n : 0n;
    let loan=loans.reduce((sum,row)=>sum+positive(kobo(row.total_due)-kobo(row.amount_paid)),0n);
    let business=businesses.reduce((sum,row)=>sum+positive(kobo(row.amount_due)-kobo(row.amount_paid)),0n);
    const [openings] = await connection.query(`SELECT opening_balance_id,status,normal_loan_outstanding,
        compassion_loan_outstanding,internal_business_outstanding FROM member_opening_balances
        WHERE member_id=? AND effective_date<=? AND status IN ('draft','posted') FOR UPDATE`,[memberId,paymentDate]);
    for(const opening of openings) {
        if(opening.status==='draft' && [opening.normal_loan_outstanding,opening.compassion_loan_outstanding,opening.internal_business_outstanding].some(v=>kobo(v)>0n)) {
            const error=new Error('Opening debt must be verified and posted before automatic allocation.');error.code='UNPOSTED_OPENING_DEBT';throw error;
        }
        if(opening.status!=='posted')continue;
        const [repayments]=await connection.query(`SELECT liability_type,amount FROM member_opening_liability_repayments
            WHERE opening_balance_id=? AND member_id=? AND reversed_at IS NULL FOR UPDATE`,[opening.opening_balance_id,memberId]);
        const paid=repayments.reduce((map,row)=>{map[row.liability_type]=(map[row.liability_type]||0n)+kobo(row.amount);return map;},{});
        loan+=positive(kobo(opening.normal_loan_outstanding)-(paid.normal_loan||0n));
        loan+=positive(kobo(opening.compassion_loan_outstanding)-(paid.compassion_loan||0n));
        business+=positive(kobo(opening.internal_business_outstanding)-(paid.internal_business||0n));
    }
    return {loan,business};
}
async function finalizePendingDeposit({pool,id,postPayment,actorId=1,automatic=false,dryRun=false}) {
    const connection=await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [owners]=await connection.query("SELECT member_id,DATE_FORMAT(payment_date,'%Y-%m-%d') AS payment_date FROM pending_member_deposits WHERE pending_deposit_id=?",[id]);
        if(!owners.length){await connection.rollback();return {skipped:true,reason:'not_found'};}
        await lockMembers(connection,[owners[0].member_id]);
        const allocationPeriod=await lockDepositPeriod(connection,owners[0].payment_date);
        const [rows]=await connection.query(`SELECT pd.*,DATE_FORMAT(payment_date,'%Y-%m-%d') AS normalized_payment_date,
            NOW()>=DATE_SUB(?,INTERVAL 24 HOUR) AS fallback_due
            FROM pending_member_deposits pd WHERE pending_deposit_id=? FOR UPDATE`,[allocationPeriod.allocation_deadline,id]);
        const deposit=rows[0];
        if(deposit.status!==(automatic?'awaiting_member':'ready_to_post') ||
            (automatic && (!Number(deposit.fallback_due)||deposit.member_authorized_at))) {
            await connection.rollback();return {skipped:true,reason:'not_eligible'};
        }
        if(deposit.receipt_id) {
            const [[linked]]=await connection.query('SELECT status FROM receipts WHERE receipt_id=? FOR UPDATE',[deposit.receipt_id]);
            if(!linked || linked.status!=='reversed'){const error=new Error('A linked receipt already exists; review this deposit before posting.');error.code='EXISTING_RECEIPT';throw error;}
        }
        const compulsory=typeof deposit.compulsory_allocations==='string'?JSON.parse(deposit.compulsory_allocations):(deposit.compulsory_allocations||{});
        let plan;
        const compulsoryOnly = !automatic && !deposit.member_authorized_at && kobo(deposit.distributable_amount || 0) === 0n;
        const execution={connection,compulsoryOnly};
        if(automatic)execution.planInstructions=async({availableKobo,monthlyRequirements})=>{
            if(monthlyRequirements){
                plan=planMonthlyDebt(monthlyRequirements,availableKobo);
                return {loanPayment:Number(naira(plan.normalLoanPayment)),compassionLoanPayment:Number(naira(plan.compassionLoanPayment)),loanAllocationMode:"separate",businessPayment:Number(naira(plan.businessPayment)),ordinarySavings:Number(naira(plan.ordinarySavings)),targetSavings:0};
            }
            const balances=await debtBalances(connection,deposit.member_id,deposit.normalized_payment_date);
            plan=allocateDebtFirst(availableKobo,balances.loan,balances.business);
            return Object.fromEntries(['loanPayment','businessPayment','ordinarySavings','targetSavings'].map(key=>[key,Number(naira(plan[key]))]));
        };
        let status=200,body;
        const response={status(code){status=code;return this;},json(value){body=value;return this;}};
        await postPayment({user:{userId:actorId},body:{memberId:deposit.member_id,paymentMethodId:deposit.payment_method_id,
            bankAccountId:deposit.bank_account_id,paymentDate:deposit.normalized_payment_date,totalAmount:Number(deposit.amount),
            externalReference:deposit.external_reference,instructions:automatic?{}:pendingDepositInstructions(deposit,compulsory),
            scheduledAllocationOverride:true,disableStandingInstruction:true,requireRequestedAllocations:true}},response,execution);
        if(status>=400||!body?.success){const error=new Error(body?.message||'Deposit posting failed.');error.status=status;error.code=body?.code||'POSTING_FAILED';throw error;}
        const receipt=body.receipt;
        if(automatic){
            if(!plan)throw new Error('Automatic plan was not generated.');
            const applied=receipt.allocations;
            if(kobo(applied.normalLoan)+kobo(applied.compassionLoan)!==plan.loanPayment || kobo(applied.internalBusiness)!==plan.businessPayment ||
                kobo(applied.ordinarySavings)!==plan.ordinarySavings || kobo(applied.targetSavings)!==0n) {
                const error=new Error('Debt balances changed or the posting differs from the approved fallback policy.');error.code='AUTO_ALLOCATION_MISMATCH';throw error;
            }
        }
        const [[journal]]=await connection.query(`SELECT COALESCE(SUM(debit),0) AS debit,COALESCE(SUM(credit),0) AS credit
            FROM journal_line_items WHERE journal_id=?`,[receipt.journalId]);
        const [[allocated]]=await connection.query('SELECT COALESCE(SUM(amount),0) AS amount FROM receipt_allocations WHERE receipt_id=?',[receipt.receiptId]);
        if(kobo(journal.debit)!==kobo(journal.credit)||kobo(journal.debit)!==kobo(deposit.amount)||kobo(allocated.amount)!==kobo(deposit.amount))
            throw new Error('Receipt and journal do not reconcile; deposit not posted.');
        await connection.query(`UPDATE pending_member_deposits SET status='posted',receipt_id=?,posted_at=NOW()
            WHERE pending_deposit_id=?`,[receipt.receiptId,id]);
        if(automatic)await connection.query("UPDATE receipts SET purpose='Automatic fallback allocation: loan and internal business first' WHERE receipt_id=?",[receipt.receiptId]);
        const after={policy:automatic?POLICY:null,source:automatic?'system_fallback':compulsoryOnly?'compulsory_only':'member_authorized',receiptId:receipt.receiptId,journalId:receipt.journalId,
            allocation:receipt.allocations,plan:plan?Object.fromEntries(Object.entries(plan).map(([key,value])=>[key,naira(value)])):null};
        await connection.query(`INSERT INTO audit_logs (user_id,action,entity_type,entity_id,before_data,after_data)
            VALUES (?,?, 'pending_member_deposit',?,?,?)`,[actorId,automatic?'auto_allocate_deposit':'finalize_member_deposit',id,JSON.stringify(deposit),JSON.stringify(after)]);
        // Pending state, receipt, debt repayments, journal and audit commit together.
        if(dryRun)await connection.rollback();else await connection.commit();
        return {success:true,dryRun,id,...after,receipt};
    }catch(error){await connection.rollback();throw error;}finally{connection.release();}
}
async function runAutomaticBatch({pool,postPayment,dryRun=false,limit=2}) {
    const [rows]=await pool.query(`SELECT pd.pending_deposit_id FROM pending_member_deposits pd JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date
        WHERE pd.status='awaiting_member' AND pd.member_authorized_at IS NULL
          AND NOW()>=DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR)
          AND NOT EXISTS (SELECT 1 FROM audit_logs a WHERE a.entity_type='pending_member_deposit'
            AND a.entity_id=pd.pending_deposit_id AND a.action='auto_allocate_failed'
            AND a.created_at>DATE_SUB(NOW(),INTERVAL 15 MINUTE))
        ORDER BY cp.end_date,pd.pending_deposit_id LIMIT ?`,[limit]);
    const results=[];
    for(const row of rows){
        try{results.push(await finalizePendingDeposit({pool,id:row.pending_deposit_id,postPayment,automatic:true,dryRun}));}
        catch(error){
            results.push({id:row.pending_deposit_id,failed:true,code:error.code||'POSTING_FAILED'});
            if(!dryRun)await pool.query(`INSERT INTO audit_logs (user_id,action,entity_type,entity_id,after_data)
                VALUES (1,'auto_allocate_failed','pending_member_deposit',?,?)`,[row.pending_deposit_id,JSON.stringify({code:error.code||'POSTING_FAILED',requiresReview:true})]);
        }
    }
    const [[pending]]=await pool.query(`SELECT COUNT(*) AS count FROM pending_member_deposits pd JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date
        WHERE pd.status='awaiting_member' AND pd.member_authorized_at IS NULL AND NOW()>=DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR)`);
    return {success:true,policy:POLICY,posted:results.filter(x=>x.success).length,failed:results.filter(x=>x.failed).length,
        remaining:Number(pending.count),results};
}
module.exports={POLICY,allocateDebtFirst,debtBalances,finalizePendingDeposit,runAutomaticBatch};
