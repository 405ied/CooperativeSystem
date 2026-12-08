const {createHash}=require("node:crypto");
const {checkPostingOrder}=require('./depositTopups');
const {allocationDigest,isAutomaticPrepared}=require("./automaticReview");
const {planAutomaticAllocation,loadAutomaticContext}=require("./automaticPriority");
const {allocationValues,pendingDepositInstructions} = require('./loanAllocations');
const {kobo, naira, lockMembers} = require('./shareCapital');
const {lockDepositPeriod,periodDeadlineSql} = require('./pendingDepositControls');
const POLICY = Object.freeze({version:9,standingInstructions:'monthly_minimums_then_unfulfilled_active_instruction',rounding:'whole_naira_debt_repayments_residue_to_normal_or_savings',priority:['business_foodstuff_3m_ram_4m_commodity_10m','compassion_loan','normal_loan','instructed_target_savings','ordinary_savings'],businessExtra:'clear_outstanding_before_loans_without_standing_instruction',compassionExtra:'fallback_period_limit_authorized_standing_prepayment_allowed',review:'staff_final_post_required', deadlineBasis:'cooperative_period_end',timezone:'Africa/Lagos',automaticDay:19,hoursBeforeClose:24, minimums:'standing_monthly_minimums_first_fallback_business_clearance_first',partialSplit:'business_first_then_compassion_then_normal',split:'foodstuff_then_ram_then_commodity_with_overdue_external_recovery_priority', surplus:'ordinary_savings_after_permitted_repayments'});
function allocateDebtFirst(available, loan, business) {
    const total = loan + business;
    const applied = available < total ? available : total;
    const businessPayment = (available < business ? available : business)/100n*100n;
    const remainder = available-businessPayment;
    const loanPayment = (remainder < loan ? remainder : loan)/100n*100n;
    return {loanPayment, businessPayment, ordinarySavings:available-businessPayment-loanPayment, targetSavings:0n,
        loanOutstanding:loan, businessOutstanding:business, remainingDebt:total-businessPayment-loanPayment};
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
const staffAllocationFields = {
    loanPayment: "normalLoan", compassionLoanPayment: "compassionLoan",
    businessPayment: "internalBusiness", externalBusinessPayment: "externalBusiness",
    targetSavings: "targetSavings", ordinarySavings: "ordinarySavings"
};
const protectedFields = ["shares","feasibilityLevy","developmentLevy","developmentLevyArrears","registrationFee","bylawFee","passbookFee"];

function staffAllocationInstructions(deposit, allocation) {
    const amounts = allocationValues(allocation);
    const total = Object.values(amounts).reduce((sum, amount) => sum + kobo(amount), 0n);
    if (total !== kobo(deposit.distributable_amount)) {
        const error = new Error("Allocate the full available balance across the editable fields.");
        error.code = "STAFF_ALLOCATION_TOTAL";
        error.status = 422;
        throw error;
    }
    return { ...amounts, loanAllocationMode: "separate" };
}

function staffAllocationDigest(deposit, instructions) {
    return createHash("sha256").update(JSON.stringify([allocationDigest(deposit), instructions])).digest("hex");
}

function staffAllocationIssues(instructions, compulsory, applied) {
    const issues = [];
    if (Object.entries(staffAllocationFields).some(([field, key]) => kobo(instructions[field]) !== kobo(applied[key] || 0))) {
        issues.push("The calculated posting differs from the edited amounts. Check current debt balances and savings eligibility.");
    }
    if (protectedFields.some(key => kobo(applied[key] || 0) !== kobo(compulsory[key] || 0))) {
        issues.push("Compulsory deductions have changed. Recalculate and prepare the deposit again.");
    }
    return issues;
}

async function finalizePendingDeposit({pool,id,postPayment,actorId=1,automatic=false,dryRun=false,staffAllocation,reviewDigest}) {
    const connection=await pool.getConnection();
    try {
        // Owner lookup precedes the member lock; later reads must see a
        // transaction that committed while we were waiting for that lock.
        await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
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
        const linkedTopup=await checkPostingOrder(connection,deposit);
        const automaticPrepared = !automatic && await isAutomaticPrepared(connection,deposit);
        if(!automatic && !deposit.member_authorized_at && kobo(deposit.distributable_amount||0)>0n && !automaticPrepared){const e=new Error('This automatic allocation changed or has no valid preparation record. Prepare it again before final posting.');e.code='AUTO_REVIEW_REQUIRED';e.status=409;throw e;}
        const compulsory=typeof deposit.compulsory_allocations==='string'?JSON.parse(deposit.compulsory_allocations):(deposit.compulsory_allocations||{});
        const edited = staffAllocation !== undefined;
        const staffInstructions = edited && automaticPrepared ? staffAllocationInstructions(deposit, staffAllocation) : null;
        if (edited && (!staffInstructions || reviewDigest !== staffAllocationDigest(deposit, staffInstructions))) {
            const error = new Error("The suggested allocation changed. Open a fresh preview before posting.");
            error.code = "AUTO_REVIEW_REQUIRED";
            error.status = 409;
            throw error;
        }
        let plan,planContext;
        const compulsoryOnly = !automatic && !deposit.member_authorized_at && kobo(deposit.distributable_amount || 0) === 0n;
        const execution={connection,compulsoryOnly,automaticAllocation:automatic||(automaticPrepared&&!edited)};
        if(automatic||(automaticPrepared&&!edited))execution.planInstructions=async({availableKobo,monthlyRequirements,automaticContext})=>{
            if(monthlyRequirements){
                planContext=automaticContext||await loadAutomaticContext(connection,deposit.member_id,deposit.normalized_payment_date);
                plan=planAutomaticAllocation(monthlyRequirements,availableKobo,planContext);
                if(automaticPrepared && (plan.normalLoanPayment!==kobo(deposit.loan_payment)||plan.compassionLoanPayment!==kobo(deposit.compassion_loan_payment||0)||plan.businessPayment!==kobo(deposit.business_payment)||plan.externalBusinessPayment!==kobo(deposit.external_business_payment||0)||plan.targetSavings!==kobo(deposit.target_savings)||plan.ordinarySavings!==kobo(deposit.ordinary_savings))){const e=new Error('The automatic allocation changed with current balances. Recalculate, then prepare and review it again.');e.code='AUTO_ALLOCATION_CHANGED';e.status=409;throw e;}
                return {loanPayment:Number(naira(plan.normalLoanPayment)),compassionLoanPayment:Number(naira(plan.compassionLoanPayment)),loanAllocationMode:"separate",externalBusinessPayment:Number(naira(plan.externalBusinessPayment||0n)),businessPayment:Number(naira(plan.businessPayment)),ordinarySavings:Number(naira(plan.ordinarySavings)),targetSavings:Number(naira(plan.targetSavings))};
            }
            const balances=await debtBalances(connection,deposit.member_id,deposit.normalized_payment_date);
            plan=allocateDebtFirst(availableKobo,balances.loan,balances.business);
            return Object.fromEntries(['loanPayment','businessPayment','ordinarySavings','targetSavings'].map(key=>[key,Number(naira(plan[key]))]));
        };
        let status=200,body;
        const response={status(code){status=code;return this;},json(value){body=value;return this;}};
        await postPayment({user:{userId:actorId},body:{memberId:deposit.member_id,paymentMethodId:deposit.payment_method_id,
            bankAccountId:deposit.bank_account_id,paymentDate:deposit.normalized_payment_date,totalAmount:Number(deposit.amount),
            externalReference:deposit.external_reference,instructions:staffInstructions||(automatic?{}:pendingDepositInstructions(deposit,compulsory)),
            scheduledAllocationOverride:true,disableStandingInstruction:true,requireRequestedAllocations:!edited}},response,execution);
        if(status>=400||!body?.success){const error=new Error(body?.message||'Deposit posting failed.');error.status=status;error.code=body?.code||'POSTING_FAILED';throw error;}
        const receipt=body.receipt;
        if (edited) {
            const issues = staffAllocationIssues(staffInstructions, compulsory, receipt.allocations);
            if (issues.length) {
                const error = new Error(issues.join(" "));
                error.code = "STAFF_ALLOCATION_CHANGED";
                error.status = 409;
                throw error;
            }
        }
        if(automatic||(automaticPrepared&&!edited)){
            if(!plan)throw new Error('Automatic plan was not generated.');
            const applied=receipt.allocations;
            if(kobo(applied.normalLoan)+kobo(applied.compassionLoan)!==plan.loanPayment || kobo(applied.internalBusiness)!==plan.businessPayment || kobo(applied.externalBusiness||0)!==(plan.externalBusinessPayment||0n) ||
                kobo(applied.ordinarySavings)!==plan.ordinarySavings || kobo(applied.targetSavings)!==plan.targetSavings) {
                const error=new Error('Debt balances changed or the posting differs from the approved fallback policy.');error.code='AUTO_ALLOCATION_MISMATCH';throw error;
            }
        }
        if(!edited&&(automaticPrepared||linkedTopup)){
            for(const key of protectedFields){
                if(kobo(receipt.allocations[key]||0)!==kobo(compulsory[key]||0)){const e=new Error('Compulsory deductions changed. Recalculate, then prepare and review the automatic allocation again.');e.code='AUTO_ALLOCATION_CHANGED';e.status=409;throw e;}
            }
        }
        const [[journal]]=await connection.query(`SELECT COALESCE(SUM(debit),0) AS debit,COALESCE(SUM(credit),0) AS credit
            FROM journal_line_items WHERE journal_id=?`,[receipt.journalId]);
        const [[allocated]]=await connection.query('SELECT COALESCE(SUM(amount),0) AS amount FROM receipt_allocations WHERE receipt_id=?',[receipt.receiptId]);
        if(kobo(journal.debit)!==kobo(journal.credit)||kobo(journal.debit)!==kobo(deposit.amount)||kobo(allocated.amount)!==kobo(deposit.amount))
            throw new Error('Receipt and journal do not reconcile; deposit not posted.');
        await connection.query(`UPDATE pending_member_deposits SET status='posted',receipt_id=?,posted_at=NOW()
            WHERE pending_deposit_id=?`,[receipt.receiptId,id]);
        if(edited)await connection.query("UPDATE receipts SET purpose='Staff-edited deposit allocation' WHERE receipt_id=?",[receipt.receiptId]);
        if(automaticPrepared&&!edited)await connection.query("UPDATE receipts SET purpose='Staff-approved automatic allocation' WHERE receipt_id=?",[receipt.receiptId]);
        if(automatic)await connection.query("UPDATE receipts SET purpose='Automatic fallback allocation: loan and internal business first' WHERE receipt_id=?",[receipt.receiptId]);
        const after={instructionContext:planContext?{standing:planContext.standing,alreadyPaid:planContext.paid}:null,policy:(automatic||automaticPrepared)?POLICY:null,source:edited?'staff_edited_automatic':automatic?'system_fallback':automaticPrepared?'staff_approved_automatic':compulsoryOnly?'compulsory_only':'member_authorized',receiptId:receipt.receiptId,journalId:receipt.journalId,
            staffInstructions,allocation:receipt.allocations,plan:plan?Object.fromEntries(Object.entries(plan).map(([key,value])=>[key,naira(value)])):null};
        await connection.query(`INSERT INTO audit_logs (user_id,action,entity_type,entity_id,before_data,after_data)
            VALUES (?,?, 'pending_member_deposit',?,?,?)`,[actorId,automatic?'auto_allocate_deposit':'finalize_member_deposit',id,JSON.stringify(deposit),JSON.stringify(after)]);
        // Pending state, receipt, debt repayments, journal and audit commit together.
        if(dryRun)await connection.rollback();else await connection.commit();
        return {success:true,dryRun,id,...after,receipt};
    }catch(error){await connection.rollback();throw error;}finally{connection.release();}
}

async function prepareAutomaticAllocation({pool,id,postPayment,actorId=1,dryRun=false}){
 const c=await pool.getConnection();
 try{
  await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await c.beginTransaction();
  const [[owner]]=await c.query("SELECT member_id,DATE_FORMAT(payment_date,'%Y-%m-%d') AS payment_date FROM pending_member_deposits WHERE pending_deposit_id=?",[id]);
  if(!owner){await c.rollback();return {skipped:true,reason:'not_found'};}
  await lockMembers(c,[owner.member_id]);
  const period=await lockDepositPeriod(c,owner.payment_date);
  const [[d]]=await c.query("SELECT pd.*,DATE_FORMAT(payment_date,'%Y-%m-%d') AS normalized_payment_date,NOW()>=DATE_SUB(?,INTERVAL 24 HOUR) AS fallback_due FROM pending_member_deposits pd WHERE pending_deposit_id=? FOR UPDATE",[period.allocation_deadline,id]);
  if(d.status!=='awaiting_member'||d.member_authorized_at||!Number(d.fallback_due)){await c.rollback();return {skipped:true,reason:'not_eligible'};}
  if(d.receipt_id){const [[receipt]]=await c.query('SELECT status FROM receipts WHERE receipt_id=? FOR UPDATE',[d.receipt_id]);if(receipt?.status!=='reversed'){const e=new Error('A linked posted receipt must be reviewed first.');e.code='EXISTING_RECEIPT';e.status=409;throw e;}}
  try{await checkPostingOrder(c,d);}catch(e){if(e.code==='TOPUP_REVIEW_REQUIRED'){await c.rollback();return {skipped:true,reason:'earlier_linked_payment_unposted'};}throw e;}
  let plan,planContext,code=200,body;
  // All temporary receipt, levy and ledger writes are undone before saving the plan.
  // The member/deposit locks were taken before the savepoint and remain held.
  await c.query('SAVEPOINT auto_plan_preview');
  await postPayment({user:{userId:actorId},body:{memberId:d.member_id,paymentMethodId:d.payment_method_id,bankAccountId:d.bank_account_id,paymentDate:d.normalized_payment_date,totalAmount:Number(d.amount),externalReference:d.external_reference,instructions:{},scheduledAllocationOverride:true,disableStandingInstruction:true,requireRequestedAllocations:true,previewOnly:true}}, {status(n){code=n;return this},json(x){body=x;return this}}, {connection:c,previewSavepoint:true,automaticAllocation:true,planInstructions:async({availableKobo,monthlyRequirements,automaticContext})=>{
   planContext=automaticContext||await loadAutomaticContext(c,d.member_id,d.normalized_payment_date);
   plan=planAutomaticAllocation(monthlyRequirements,availableKobo,planContext);
   return {loanPayment:Number(naira(plan.normalLoanPayment)),compassionLoanPayment:Number(naira(plan.compassionLoanPayment)),loanAllocationMode:'separate',externalBusinessPayment:Number(naira(plan.externalBusinessPayment||0n)),businessPayment:Number(naira(plan.businessPayment)),ordinarySavings:Number(naira(plan.ordinarySavings)),targetSavings:Number(naira(plan.targetSavings))};
  }});
  if(code>=400||!body?.success||!plan){const e=new Error(body?.message||'Automatic allocation could not be prepared.');e.code=body?.code||'AUTO_PREPARATION_FAILED';e.status=code>=400?code:422;throw e;}
  const preview=body.preview,a=preview.allocations;
  if(preview.monthlyDebtIssues?.length){const e=new Error(preview.monthlyDebtIssues.join(' '));e.code='MONTHLY_DEBT_MINIMUM';e.status=422;throw e;}
  if(kobo(a.normalLoan)!==plan.normalLoanPayment||kobo(a.compassionLoan)!==plan.compassionLoanPayment||kobo(a.internalBusiness)!==plan.businessPayment||kobo(a.externalBusiness||0)!==plan.externalBusinessPayment||kobo(a.ordinarySavings)!==plan.ordinarySavings||kobo(a.targetSavings)!==plan.targetSavings)throw new Error('Automatic preview does not match its debt plan.');
  const available=plan.normalLoanPayment+plan.compassionLoanPayment+plan.businessPayment+plan.externalBusinessPayment+plan.targetSavings+plan.ordinarySavings;
  const protectedAmount=kobo(d.amount)-available;
  const compulsory={...a,normalLoan:0,compassionLoan:0,internalBusiness:0,externalBusiness:0,targetSavings:0,ordinarySavings:Number(naira(available))};
  await c.query(`UPDATE pending_member_deposits SET protected_amount=?,distributable_amount=?,compulsory_allocations=?,loan_payment=?,compassion_loan_payment=?,loan_allocation_mode='separate',business_payment=?,external_business_payment=?,target_savings=?,ordinary_savings=?,status='ready_to_post',member_authorized_at=NULL WHERE pending_deposit_id=? AND status='awaiting_member'`,[naira(protectedAmount),naira(available),JSON.stringify(compulsory),naira(plan.normalLoanPayment),naira(plan.compassionLoanPayment),naira(plan.businessPayment),naira(plan.externalBusinessPayment),naira(plan.targetSavings),naira(plan.ordinarySavings),id]);
  const [[saved]]=await c.query('SELECT * FROM pending_member_deposits WHERE pending_deposit_id=?',[id]);
  const after={instructionContext:{standing:planContext?.standing||null,alreadyPaid:planContext?.paid||{}},source:'automatic_pending_staff_review',policy:POLICY,allocation:a,stateDigest:allocationDigest(saved)};
  await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(?,'prepare_auto_allocation','pending_member_deposit',?,?,?)",[actorId,id,JSON.stringify(d),JSON.stringify(after)]);
  if(dryRun)await c.rollback();else await c.commit();
  return {success:true,prepared:true,dryRun,id,allocation:a,message:'Automatic allocation prepared. Preview it and approve final posting.'};
 }catch(e){await c.rollback();if(e.code==='ER_BAD_FIELD_ERROR' && /external_business_payment/.test(e.message||'')){e.status=503;e.code='EXTERNAL_ALLOCATION_MIGRATION_REQUIRED';e.message='Install migration 038 before preparing external-debt allocations.';}throw e;}finally{c.release();}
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
        try{results.push(await prepareAutomaticAllocation({pool,id:row.pending_deposit_id,postPayment,dryRun}));}
        catch(error){
            results.push({id:row.pending_deposit_id,failed:true,code:error.code||'POSTING_FAILED'});
            if(!dryRun)await pool.query(`INSERT INTO audit_logs (user_id,action,entity_type,entity_id,after_data)
                VALUES (1,'auto_allocate_failed','pending_member_deposit',?,?)`,[row.pending_deposit_id,JSON.stringify({code:error.code||'POSTING_FAILED',requiresReview:true})]);
        }
    }
    const [[pending]]=await pool.query(`SELECT COUNT(*) AS count FROM pending_member_deposits pd JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date
        WHERE pd.status='awaiting_member' AND pd.member_authorized_at IS NULL AND NOW()>=DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR)`);
    return {success:true,policy:POLICY,posted:0,prepared:results.filter(x=>x.prepared).length,failed:results.filter(x=>x.failed).length,
        remaining:Number(pending.count),results};
}
module.exports={staffAllocationInstructions,staffAllocationDigest,staffAllocationIssues,POLICY,allocateDebtFirst,debtBalances,finalizePendingDeposit,prepareAutomaticAllocation,runAutomaticBatch};
