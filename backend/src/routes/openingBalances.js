const {CHANNELS,wholeInstallment}=require("../services/monthlyDebt");
const {FinancialValidationError}=require("../services/shareCapital");
const express = require("express");
const pool = require("../db");
const { authenticateToken, requireRole } = require("../middleware/auth");
const router = express.Router();
const openingDate = require("../services/openingDate");
const replacement = require("../services/openingReplacement");
const correction = require("../services/openingReversal");
const controlRoles = requireRole("Super Administrator", "Financial Secretary");
const { kobo, naira, lockMembers, shareBalance, validateOpeningShares, postLedgerEntries } = require("../services/shareCapital");
const SHARE_CAPITAL_MAX = 20000;
const amountFields = ["ordinarySavings", "targetSavings", "shareCapital", "normalLoanOutstanding", "compassionLoanOutstanding", "internalBusinessOutstanding", "externalBusinessOutstanding", "otherMemberAsset", "developmentLevyArrears", "otherMemberLiability"];
const columns = { ordinarySavings: "ordinary_savings", targetSavings: "target_savings", shareCapital: "share_capital", normalLoanOutstanding: "normal_loan_outstanding", compassionLoanOutstanding: "compassion_loan_outstanding", internalBusinessOutstanding: "internal_business_outstanding", externalBusinessOutstanding: "external_business_outstanding", otherMemberAsset: "other_member_asset", developmentLevyArrears: "development_levy_arrears", otherMemberLiability: "other_member_liability" };
const dateValue = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || "").slice(0, 10);
const responseRow = (row) => row && ({ openingBalanceId: row.opening_balance_id, memberId: row.member_id, effectiveDate: dateValue(row.effective_date), ...Object.fromEntries(amountFields.map((key) => [key, Number(row[columns[key]] || 0)])), sourceReference: row.source_reference, notes: row.notes, status: row.status, postedAt: row.posted_at });

router.get("/members/:memberId", authenticateToken, controlRoles, async (req, res) => {
    const connection = await pool.getConnection();
    try {
    await connection.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
    await connection.beginTransaction();

    const [rows] = await connection.query("SELECT *, DATE_FORMAT(effective_date,'%Y-%m-%d') AS effective_date FROM member_opening_balances WHERE member_id = ? ORDER BY opening_balance_id DESC LIMIT 1", [Number(req.params.memberId)]);
    let adjustments = [];
    let adjustmentSchemaReady = true;
    if (rows[0]) {
        try {
            [adjustments] = await connection.query(`
                SELECT a.adjustment_id, a.adjustment_type, a.from_field, a.to_field, a.amount,
                       a.reason, a.before_data, a.after_data, a.created_at, u.username AS adjusted_by_name
                FROM member_opening_balance_adjustments a
                LEFT JOIN users u ON u.user_id = a.adjusted_by
                WHERE a.opening_balance_id = ? ORDER BY a.created_at DESC, a.adjustment_id DESC
            `, [rows[0].opening_balance_id]);
        } catch (error) {
            if (error.code !== "ER_NO_SUCH_TABLE") throw error;
            adjustmentSchemaReady = false;
        }
    }
    if (rows[0]) {
        const [corrections] = await connection.query(`
            SELECT a.audit_id, a.before_data, a.after_data, a.created_at, u.username AS adjusted_by_name
            FROM audit_logs a LEFT JOIN users u ON u.user_id = a.user_id
            WHERE a.entity_type = 'member_opening_balance' AND a.entity_id = ? AND a.action = 'correct_share_capital'
            ORDER BY a.audit_id DESC`, [rows[0].opening_balance_id]);
        const shareCorrections = corrections.map(item => {
            const before = typeof item.before_data === "string" ? JSON.parse(item.before_data) : item.before_data;
            const after = typeof item.after_data === "string" ? JSON.parse(item.after_data) : item.after_data;
            return { ...item, adjustment_id: `audit-${item.audit_id}`, adjustment_type: "share_capital_correction",
                from_field: "share_capital", to_field: "share_capital", amount: Number(before.shareCapital) - Number(after.shareCapital),
                reason: after.reason, previousShareCapital: Number(before.shareCapital), correctedShareCapital: Number(after.shareCapital) };
        });
        adjustments = [...shareCorrections, ...adjustments].sort((a, b) => new Date(b.created_at) - new Date(a.created_at));
    }
    const current = await shareBalance(connection, Number(req.params.memberId));
    const member = await correction.identity(connection, Number(req.params.memberId));
    let reversal = null, dateCorrection=null;
    if (rows[0] && rows[0].status !== "draft") {
        const row = rows[0];
        const last = await correction.latest(connection, row.opening_balance_id);
        const [terms] = await connection.query(
            "SELECT * FROM opening_debt_schedules WHERE opening_balance_id=? ORDER BY schedule_id",
            [row.opening_balance_id]);
        if(row.status==="posted") dateCorrection=await openingDate.state(connection,row,req.user,terms);
        reversal = {
            last, revision: correction.revision(member, row, terms),
            canDecide: req.user?.roles?.includes("Super Administrator") &&
                String(req.user.userId) !== String(last?.actor) &&
                String(req.user.userId) !== String(row.posted_by)
        };
    }
    const replacementState = await replacement.state(connection, rows[0], req.user);
    await connection.commit();

    res.json({ success: true, member, reversal, dateCorrection, replacement:replacementState,
        replacesOpeningId: rows[0]?.replaces_opening_id ?? null, balance: responseRow(rows[0]), adjustments, adjustmentSchemaReady,
        draftRevision: rows[0]?.status === "draft" ? correction.revision(member,rows[0],[]) : null,
        shareCapitalBalance: Number(current) / 100,
        shareCapitalAvailable: Math.max(0, 20000 - Number(current) / 100) });
    } catch (error) {
        await connection.rollback();
        return res.status(500).json({
            success: false,
            message: "Unable to load opening balances."
        });
    } finally {
        connection.release();
    }
});

router.put("/members/:memberId", authenticateToken, controlRoles, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        const memberId = Number(req.params.memberId);
        const values = Object.fromEntries(amountFields.map((key) => [key, naira(kobo(req.body[key] === "" || req.body[key] == null ? "0" : req.body[key]))]));
        if (!memberId || amountFields.some((key) => !Number.isFinite(Number(values[key])) || Number(values[key]) < 0)) return res.status(400).json({ success: false, message: "Opening balances must be valid amounts of zero or greater." });
        if (values.shareCapital > SHARE_CAPITAL_MAX) {
            return res.status(400).json({ success: false, message: `Shares and capital cannot exceed ₦${SHARE_CAPITAL_MAX.toLocaleString()} per member.` });
        }
        const effectiveDate = String(req.body.effectiveDate || "").trim();
        const sourceReference = String(req.body.sourceReference || "").trim();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(effectiveDate) || !sourceReference) return res.status(400).json({ success: false, message: "Effective date and source reference are required." });
        await connection.beginTransaction();
        await lockMembers(connection, [memberId]);
        const [existing] = await connection.query("SELECT * FROM member_opening_balances WHERE member_id = ? FOR UPDATE", [memberId]);
        if (existing[0] && existing[0].status !== "draft") { await connection.rollback(); return res.status(409).json({ success: false, message: "Posted opening balances cannot be overwritten." }); }
        await validateOpeningShares(connection, memberId, values.shareCapital);
        await connection.query(`INSERT INTO member_opening_balances
            (member_id,effective_date,ordinary_savings,target_savings,share_capital,normal_loan_outstanding,compassion_loan_outstanding,internal_business_outstanding,external_business_outstanding,other_member_asset,development_levy_arrears,other_member_liability,source_reference,notes,created_by,updated_by)
            VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE effective_date=VALUES(effective_date),ordinary_savings=VALUES(ordinary_savings),target_savings=VALUES(target_savings),share_capital=VALUES(share_capital),normal_loan_outstanding=VALUES(normal_loan_outstanding),compassion_loan_outstanding=VALUES(compassion_loan_outstanding),internal_business_outstanding=VALUES(internal_business_outstanding),external_business_outstanding=VALUES(external_business_outstanding),other_member_asset=VALUES(other_member_asset),development_levy_arrears=VALUES(development_levy_arrears),other_member_liability=VALUES(other_member_liability),source_reference=VALUES(source_reference),notes=VALUES(notes),updated_by=VALUES(updated_by)`,
        [memberId,effectiveDate,...amountFields.map((key)=>values[key]),sourceReference,String(req.body.notes||"").trim()||null,req.user.userId,req.user.userId]);
        const [saved] = await connection.query("SELECT * FROM member_opening_balances WHERE member_id = ?", [memberId]);
        await connection.query(`INSERT INTO audit_logs (user_id,action,entity_type,entity_id,before_data,after_data)
            VALUES (?,'save_draft','member_opening_balance',?,?,?)`,
            [req.user.userId, saved[0].opening_balance_id, JSON.stringify(existing[0] || null), JSON.stringify(saved[0])]);
        await connection.commit();
        res.json({ success: true, message: "Opening balances saved as an editable draft." });
    } catch (error) { await connection.rollback(); res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Unable to save opening balances.", code: error.status ? error.code : undefined }); }
    finally { connection.release(); }
});

router.post("/members/:memberId/reclassify-development-arrears", authenticateToken, controlRoles, async (req, res) => {
    const memberId = Number(req.params.memberId);
    const amount = Number(req.body?.amount);
    const reason = String(req.body?.reason || "").trim();
    if (!Number.isSafeInteger(memberId) || memberId <= 0 || !Number.isFinite(amount) || amount <= 0 || Math.round(amount * 100) !== amount * 100 || reason.length < 5 || reason.length > 500) {
        return res.status(400).json({ success: false, message: "Enter a positive amount to the nearest kobo and a reason of 5–500 characters." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query(`
            SELECT opening_balance_id, development_levy_arrears, other_member_liability, status
            FROM member_opening_balances WHERE member_id = ? AND status = 'posted' LIMIT 1 FOR UPDATE
        `, [memberId]);
        if (!rows.length || rows[0].status !== "posted") {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "A posted opening balance is required for a liability reclassification." });
        }
        const opening = rows[0];
        const currentOtherLiability = Number(opening.other_member_liability || 0);
        const currentArrears = Number(opening.development_levy_arrears || 0);
        if (amount > currentOtherLiability + 0.001) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `The amount cannot exceed the current Other Member Liability balance of ₦${currentOtherLiability.toFixed(2)}.` });
        }
        const nextOtherLiability = Number((currentOtherLiability - amount).toFixed(2));
        const nextArrears = Number((currentArrears + amount).toFixed(2));
        const before = { otherMemberLiability: currentOtherLiability, developmentLevyArrears: currentArrears };
        const after = { otherMemberLiability: nextOtherLiability, developmentLevyArrears: nextArrears };
        await connection.query(`
            UPDATE member_opening_balances
            SET other_member_liability = ?, development_levy_arrears = ?, updated_by = ?
            WHERE opening_balance_id = ? AND status = 'posted'
        `, [nextOtherLiability, nextArrears, req.user.userId, opening.opening_balance_id]);
        await connection.query(`
            INSERT INTO member_opening_balance_adjustments
                (opening_balance_id, member_id, adjustment_type, from_field, to_field,
                 amount, reason, before_data, after_data, adjusted_by)
            VALUES (?, ?, 'liability_reclassification', 'other_member_liability',
                    'development_levy_arrears', ?, ?, ?, ?, ?)
        `, [opening.opening_balance_id, memberId, amount, reason, JSON.stringify(before), JSON.stringify(after), req.user.userId]);
        await connection.commit();
        return res.json({ success: true, message: `₦${amount.toFixed(2)} was moved from Other Member Liability to Development Levy Due Hold. Total liabilities are unchanged.`, balance: after });
    } catch (error) {
        await connection.rollback();
        if (error.code === "ER_NO_SUCH_TABLE") return res.status(503).json({ success: false, migrationRequired: "backend/sql/034_opening_balance_adjustments.sql", message: "Apply migration 034 before recording posted opening-balance corrections." });
        return res.status(500).json({ success: false, message: "Unable to reclassify the posted opening balance." });
    } finally { connection.release(); }
});

router.post("/members/:memberId/post", authenticateToken, controlRoles, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const memberId = Number(req.params.memberId);
        await lockMembers(connection, [memberId]);
        const [rows] = await connection.query("SELECT *, DATE_FORMAT(effective_date,'%Y-%m-%d') AS effective_date FROM member_opening_balances WHERE member_id = ? AND status = 'draft' FOR UPDATE", [memberId]);
        if (!rows.length) { await connection.rollback(); return res.status(409).json({ success: false, message: "An editable draft is required before posting." }); }
        const member = await correction.identity(connection,memberId,true);
        if (!member.number || !member.name || req.body?.membershipNo !== member.number ||
            req.body?.memberName !== member.name || req.body?.expectedRevision !== correction.revision(member,rows[0],[])) {
            await connection.rollback();
            return res.status(409).json({success:false,message:"Reload and verify the member and saved amounts before posting."});
        }
        const row = rows[0]; const reference = `OPEN-${row.opening_balance_id}`;
        if (Number(row.share_capital || 0) > SHARE_CAPITAL_MAX) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `Cannot post this opening balance: shares and capital exceed the ₦${SHARE_CAPITAL_MAX.toLocaleString()} per-member maximum.` });
        }
        await validateOpeningShares(connection, memberId, row.share_capital);
        const postings = [["ORD_SAV",row.ordinary_savings,"Opening ordinary savings"],["TGT_SAV",row.target_savings,"Opening Iléya or Ramadan Savings"],["SHARES",row.share_capital,"Opening shares and capital"]];
        for (const [code, value, narration] of postings) if (Number(value) > 0) {
            const [accounts] = await connection.query(`SELECT ma.member_account_id FROM member_accounts ma JOIN member_account_types mat ON mat.account_type_id=ma.account_type_id WHERE ma.member_id=? AND mat.code=? LIMIT 1`, [memberId,code]);
            if (!accounts.length) throw new Error(`Required ${code} member account is missing.`);
            await postLedgerEntries(connection, [{ accountId: accounts[0].member_account_id, valueDate: row.effective_date, direction: "credit", amount: value, reference, sourceType: "opening_balance", sourceId: row.opening_balance_id, narration }]);
        }
        await connection.query("UPDATE member_opening_balances SET status='posted',posted_by=?,posted_at=NOW(),updated_by=? WHERE opening_balance_id=?", [req.user.userId,req.user.userId,row.opening_balance_id]);
        await connection.query(`INSERT INTO audit_logs (user_id,action,entity_type,entity_id,before_data,after_data)
            VALUES (?,'post','member_opening_balance',?,?,?)`, [req.user.userId, row.opening_balance_id, JSON.stringify(row), JSON.stringify({status:"posted",reference})]);
        await connection.commit(); res.json({ success: true, message: "Verified opening balances posted successfully." });
    } catch (error) { await connection.rollback(); res.status(error.status || 500).json({ success: false, message: error.status ? error.message : "Unable to post opening balances.", code: error.status ? error.code : undefined }); }
    finally { connection.release(); }
});

router.get('/members/:memberId/repayment-schedules',authenticateToken,controlRoles,async(req,res)=>{
 try{
  const id=Number(req.params.memberId);
  const [[opening]]=await pool.query('SELECT * FROM member_opening_balances WHERE member_id=? ORDER BY opening_balance_id DESC LIMIT 1',[id]);
  if(opening?.status==="reversed") return res.json({success:true,schemaReady:true,schedules:[],periods:[],debts:[]});
  const [periods]=await pool.query("SELECT period_id,period_name,DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date FROM cooperative_periods WHERE status='open' AND end_date>=CURDATE() ORDER BY start_date");
  let schedules=[],schemaReady=true;
  try{[schedules]=await pool.query('SELECT * FROM opening_debt_schedules WHERE member_id=? AND opening_balance_id=?',[id,opening?.opening_balance_id??null]);}catch(e){if(e.code!=='ER_NO_SUCH_TABLE')throw e;schemaReady=false;}
  const [paid]=await pool.query('SELECT liability_type,SUM(amount) AS amount FROM member_opening_liability_repayments WHERE member_id=? AND reversed_at IS NULL GROUP BY liability_type',[id]);
  const totals=Object.fromEntries(paid.map(x=>[x.liability_type,Number(x.amount)]));
  const debts=CHANNELS.map(([type,, ,column,label])=>({type,label,outstanding:Math.max(0,Number(opening?.[column]||0)-Number(totals[type]||0))}));
  return res.json({success:true,schemaReady,schedules,periods,debts});
 }catch(e){return res.status(500).json({success:false,message:'Unable to load repayment schedules.'});}
});
router.put('/members/:memberId/repayment-schedules/:type',authenticateToken,controlRoles,async(req,res)=>{
 const c=await pool.getConnection();
 try{
  const id=Number(req.params.memberId),type=req.params.type,channel=CHANNELS.find(x=>x[0]===type);
  const mode=req.body.repaymentMode||'installments';
  const months=mode==='overdue'?0:Number(req.body.remainingMonths),periodId=Number(req.body.firstPeriodId),reason=String(req.body.reason||'').trim();
  if(!channel||!['installments','overdue'].includes(mode)||(mode==='overdue'&&type!=='external_business')||!Number.isInteger(months)||months<(mode==='overdue'?0:1)||months>600||!Number.isSafeInteger(periodId)||periodId<1||reason.length<5||reason.length>500)return res.status(400).json({success:false,message:'Enter 1–600 remaining monthly payments, or choose already overdue for external business, with an open recovery period and a supporting reason.'});
  await c.beginTransaction();await lockMembers(c,[id]);
  const [[opening]]=await c.query("SELECT * FROM member_opening_balances WHERE member_id=? AND status='posted' FOR UPDATE",[id]);
  if(!opening)throw new FinancialValidationError('Post the verified opening balance before setting its repayment terms.','OPENING_NOT_POSTED');
  const [[period]]=await c.query("SELECT period_id FROM cooperative_periods WHERE period_id=? AND status='open' AND end_date>=CURDATE() FOR UPDATE",[periodId]);
  if(!period)throw new FinancialValidationError('The first repayment period must be open.','PERIOD_CLOSED');
  const [[paid]]=await c.query("SELECT COALESCE(SUM(amount),0) AS total FROM member_opening_liability_repayments WHERE opening_balance_id=? AND liability_type=? AND reversed_at IS NULL",[opening.opening_balance_id,type]);
  const principal=kobo(opening[channel[3]])-kobo(paid.total);if(principal<=0n)throw new FinancialValidationError('There is no outstanding balance for this debt.','NO_OUTSTANDING_DEBT');
  if(type==='compassion_loan' && (principal+BigInt(months)-1n)/BigInt(months)>2000000n)throw new FinancialValidationError('Compassion-loan monthly repayments cannot exceed NGN 20,000 under a new remaining-term schedule. Verify the number of payments.','COMPASSION_SCHEDULE_REVIEW');
  const [[before]]=await c.query('SELECT * FROM opening_debt_schedules WHERE opening_balance_id=? AND liability_type=? FOR UPDATE',[opening.opening_balance_id,type]);
  if(Number(req.body.version||0)!==Number(before?.version||0))throw new FinancialValidationError('The schedule changed. Reload before saving.','SCHEDULE_CHANGED');
  await c.query(`INSERT INTO opening_debt_schedules(opening_balance_id,member_id,liability_type,principal_at_start,repaid_at_start,remaining_months,first_period_id,created_by,updated_by) VALUES(?,?,?,?,?,?,?,?,?) ON DUPLICATE KEY UPDATE principal_at_start=VALUES(principal_at_start),repaid_at_start=VALUES(repaid_at_start),remaining_months=VALUES(remaining_months),first_period_id=VALUES(first_period_id),updated_by=VALUES(updated_by),version=version+1`,[opening.opening_balance_id,id,type,naira(principal),paid.total,months,periodId,req.user.userId,req.user.userId]);
  const [[after]]=await c.query('SELECT * FROM opening_debt_schedules WHERE opening_balance_id=? AND liability_type=?',[opening.opening_balance_id,type]);
  await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(?,'set_opening_debt_schedule','member',?,?,?)",[req.user.userId,id,JSON.stringify(before||null),JSON.stringify({schedule:after,reason,repaymentMode:mode})]);
  await c.commit();return res.json({success:true,message:mode==='overdue'?'External debt marked already overdue. The full unpaid balance is due from the selected recovery period. Debt is unchanged; recheck unposted allocations.':'Repayment term saved. Outstanding debt is unchanged. Recheck unposted allocations against the new term.',schedule:after,monthlyMinimum:Number(naira(wholeInstallment(principal,months)))});
 }catch(e){await c.rollback();
  if(req.params.type==='external_business' && ['ER_WARN_DATA_TRUNCATED','WARN_DATA_TRUNCATED'].includes(e.code))return res.status(503).json({success:false,message:'Install migration 038 before setting external-debt terms.'});
  return res.status(e.code==='ER_NO_SUCH_TABLE'?503:e.status||500).json({success:false,message:e.code==='ER_NO_SUCH_TABLE'?'Install repayment-schedule migration 037 first.':e.status?e.message:'Unable to save repayment terms.'});}
 finally{c.release();}
});

router.post("/members/:memberId/effective-date",authenticateToken,controlRoles,correction.handler(pool,openingDate.processDate));
router.post("/members/:memberId/reversal", authenticateToken, controlRoles, correction.handler(pool));

router.post("/members/:memberId/replacement", authenticateToken, controlRoles,
    correction.handler(pool, replacement.processReplacement(columns)));

module.exports = router;
