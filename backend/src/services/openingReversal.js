"use strict";

const { createHash } = require("node:crypto");
const { kobo, postLedgerEntries } = require("./shareCapital");

function check(ok, message, status = 409) {
    if (!ok) throw Object.assign(new Error(message), { publicStatus: status });
}

async function identity(c, id, lock = false) {
    const [[member]] = await c.query(`
        SELECT member_id AS memberId, membership_no AS number,
               CONCAT_WS(' ',first_name,NULLIF(middle_name,''),last_name) AS name
        FROM members WHERE member_id=?` + (lock ? " FOR UPDATE" : ""), [id]);
    check(member, "Member not found.", 404);
    return member;
}

function confirmMember(member, body) {
    check(member.number && member.name && body?.membershipNo === member.number &&
        body?.memberName === member.name, "Confirm the member name and membership number again.", 409);
}

async function latest(c, openingId, lock = false) {
    const [[event]] = await c.query(`
        SELECT audit_id,user_id,action,after_data,created_at FROM audit_logs
        WHERE entity_type='opening_reversal' AND entity_id=?
        ORDER BY audit_id DESC LIMIT 1` + (lock ? " FOR UPDATE" : ""), [openingId]);
    if (!event) return null;
    const data = typeof event.after_data === "string" ? JSON.parse(event.after_data) : event.after_data;
    return { id: String(event.audit_id), actor: event.user_id, action: event.action,
        reason: data.reason, revision: data.revision, date: event.created_at,
        requestId: data.requestId, reference: data.reference, decisionReason: data.decisionReason };
}

function revision(member, row, terms) {
    // Keep pre-OB2 approval hashes stable across the additive schema change.
    const snapshot = {...row};
    delete snapshot.active_slot;
    if (snapshot.replaces_opening_id == null) delete snapshot.replaces_opening_id;
    return createHash("sha256").update(JSON.stringify([member, snapshot, terms])).digest("hex");
}

// Only a pristine opening is eligible. Never debit unrelated credits.
function matchCredits(row, entries) {
    const expected = new Map([["ORD_SAV", row.ordinary_savings],
        ["TGT_SAV", row.target_savings], ["SHARES", row.share_capital]]
        .filter(([, value]) => kobo(value) > 0n));
    const message = "Ledger activity or an unmatched opening entry requires manual reconciliation.";
    check(entries.length === expected.size, message);
    for (const item of entries) {
        check(expected.has(item.code) && item.direction === "credit" &&
            item.source_type === "opening_balance" &&
            String(item.source_id) === String(row.opening_balance_id) &&
            item.reference_no === "OPEN-" + row.opening_balance_id &&
            item.day === row.effective_date && kobo(item.amount) === kobo(expected.get(item.code)), message);
        expected.delete(item.code);
    }
}

const dependencies = [
    ["receipts", "member_id", "receipt"],
    ["pending_member_deposits", "member_id", "deposit"],
    ["financing_applications", "member_id", "financing application"],
    ["financing_accounts", "member_id", "financing account"],
    ["business_transactions", "member_id", "business transaction"],
    ["loan_application_guarantors", "guarantor_member_id", "loan guarantee"],
    ["external_business_guarantees", "guarantor_member_id", "guarantee"],
    ["member_monthly_levies", "member_id", "levy payment", " AND development_levy_paid>0"]
];

async function inspect(c, row, options={}) {
    const id = row.member_id;
    const key = row.opening_balance_id;
    const [periods] = await c.query(`
        SELECT period_id,status,DATE_FORMAT(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR),'%Y-%m-%d') AS today
        FROM cooperative_periods WHERE DATE(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR))
        BETWEEN start_date AND end_date FOR UPDATE`);
    check(periods.length === 1 && periods[0].status === "open",
        "A single open cooperative period is required for today's correction.");
    const {today, period_id} = periods[0];
    check(row.effective_date <= today, "Future openings require manual review.");
    const [closed] = await c.query(`SELECT period_id FROM cooperative_periods
        WHERE status='closed' AND end_date>=DATE(?) AND start_date<=? LIMIT 1 FOR UPDATE`,
        [row.posted_at, today]);
    check(!closed.length, "A period has closed since posting. Review the historical accounts first.");
    let pending=[];
    for (const [table, column, kind, filter = ""] of dependencies) {
        if(options.date && table==="pending_member_deposits"){
            const [deposits]=await c.query("SELECT *,DATE_FORMAT(payment_date,'%Y-%m-%d') day FROM pending_member_deposits WHERE member_id=? ORDER BY pending_deposit_id FOR UPDATE",[id]);
            check(deposits.every(d=>d.status==="awaiting_member" && d.day>options.date && d.day<=today),
                "Existing deposit requires manual reconciliation.");
            pending=deposits;
            continue;
        }
        const [rows] = await c.query("SELECT 1 FROM " + table + " WHERE " + column +
            "=?" + filter + " LIMIT 1 FOR UPDATE", [id]);
        check(!rows.length, "Existing " + kind + " requires manual reconciliation.");
    }
    for (const table of ["member_opening_liability_repayments", "member_opening_balance_adjustments"]) {
        const [rows] = await c.query("SELECT 1 FROM " + table +
            " WHERE opening_balance_id=? OR member_id=? LIMIT 1 FOR UPDATE", [key,id]);
        check(!rows.length, "Previous repayment or correction requires manual reconciliation.");
    }
    const [changes] = await c.query(`SELECT audit_id FROM audit_logs WHERE entity_type='member_opening_balance'
        AND entity_id=? AND action='correct_share_capital' LIMIT 1 FOR UPDATE`, [key]);
    check(!changes.length, "A share correction requires manual reconciliation.");
    const [entries] = await c.query(`SELECT l.*, t.code, DATE_FORMAT(l.value_date,'%Y-%m-%d') AS day
        FROM member_accounts a JOIN member_account_types t USING(account_type_id)
        JOIN member_ledger_entries l USING(member_account_id)
        WHERE a.member_id=? ORDER BY l.member_ledger_id FOR UPDATE`, [id]);
    // Every historical credit must have a matching debit on the same account.
    // Only the current posted opening may contribute unmatched credits.
    const [history] = await c.query(`SELECT *,DATE_FORMAT(effective_date,'%Y-%m-%d') effective_date
        FROM member_opening_balances WHERE member_id=? AND status='reversed' FOR UPDATE`, [id]);
    const priorPairs=[];
    let current = entries;
    for (const prior of history) {
        const belongs = item => String(item.source_id) === String(prior.opening_balance_id) &&
            ["opening_balance","opening_reversal"].includes(item.source_type);
        const pair = current.filter(belongs);
        const credits = pair.filter(item => item.source_type === "opening_balance");
        matchCredits(prior, credits);
        const reversal = await latest(c,prior.opening_balance_id,true);
        check(reversal?.action === "approve" && reversal.reference === "OPEN-REV-"+prior.opening_balance_id &&
            pair.length === 2*credits.length && credits.every(credit => pair.some(debit =>
                debit.direction === "debit" && debit.source_type === "opening_reversal" &&
                debit.reference_no === reversal.reference && debit.member_account_id === credit.member_account_id &&
                kobo(debit.amount) === kobo(credit.amount))), "Unverified prior reversal. Reconcile the ledger first.");
        for(const credit of credits)priorPairs.push({credit,debit:pair.find(d=>
            d.direction==="debit" && d.member_account_id===credit.member_account_id)});
        current = current.filter(item => !belongs(item));
    }
    if (row.status === "reversed") check(!current.length,"Additional ledger activity requires manual reconciliation.");
    else matchCredits(row, current);
    return {entries:current, today, period_id,priorPairs,pending};
}

async function processCorrection(c, id, actor, body) {
    const { action, requestId, expectedRevision } = body;
    check(["request","approve","reject"].includes(action), "Invalid decision.", 400);
    const reason = typeof body.reason === "string" ? body.reason.trim() : "";
    check(reason.length >= 10 && reason.length <= 500, "Enter a reason of 10–500 characters.", 400);
    const [roles] = await c.query(`SELECT r.role_name FROM user_roles ur JOIN roles r USING(role_id)
        JOIN users u USING(user_id) WHERE u.user_id=? AND u.status='active' FOR UPDATE`, [actor]);
    check(roles.some(r => r.role_name === "Super Administrator" ||
        (action === "request" && r.role_name === "Financial Secretary")), "Insufficient authority.", 403);
    const member = await identity(c,id,true);
    confirmMember(member,body);
    const [[row]] = await c.query(`SELECT *, DATE_FORMAT(effective_date,'%Y-%m-%d') AS effective_date
        FROM member_opening_balances WHERE member_id=? ORDER BY opening_balance_id DESC LIMIT 1 FOR UPDATE`, [id]);
    check(row?.status === "posted" && row.posted_at && row.posted_by &&
        String(row.opening_balance_id) === String(body.openingBalanceId), "Reload the posted opening.");
    const key = row.opening_balance_id;
    const last = await latest(c,key,true);
    const requesting = action === "request";
    if (requesting) {
        const [[date]]=await c.query("SELECT action FROM audit_logs WHERE entity_type='opening_date' AND entity_id=? ORDER BY audit_id DESC LIMIT 1 FOR UPDATE",[key]);
        check(!date || date.action==="reject","A pending or completed date correction requires review.");
        check(!last || last.action === "reject", "A request already exists.");
        check((last?.id ?? null) === requestId, "Reload the latest decision.");
    } else {
        check(last?.action === "request" && requestId === last.id, "No matching pending request.");
        check(String(actor) !== String(last.actor) && String(actor) !== String(row.posted_by),
            "An administrator independent of the requester and original poster must decide.", 403);
    }
    const data = { member, reason: requesting ? reason : last.reason,
        requestId, decisionReason: requesting ? undefined : reason };
    if (action !== "reject") {
        const [terms] = await c.query(`SELECT * FROM opening_debt_schedules
            WHERE opening_balance_id=? ORDER BY schedule_id FOR UPDATE`, [key]);
        check(terms.every(t => String(t.member_id) === String(id)), "Schedule ownership mismatch.");
        data.revision = revision(member,row,terms);
        check(data.revision === expectedRevision && (requesting || last.revision === data.revision),
            "Opening or schedules changed. Reload and review before proceeding.");
        const {entries, today, period_id} = await inspect(c,row);
        Object.assign(data,{terms, entries, today, period_id});
        if (!requesting) {
            data.reference = "OPEN-REV-" + key;
            if (entries.length) await postLedgerEntries(c, entries.map(entry => ({
                accountId: entry.member_account_id, valueDate: today, direction: "debit",
                amount: entry.amount, reference: data.reference, sourceType: "opening_reversal",
                sourceId: key, narration: "Reversal of " + entry.reference_no + " / request " + requestId
            })));
            const [change] = await c.query(`UPDATE member_opening_balances SET status='reversed',updated_by=?
                WHERE opening_balance_id=? AND member_id=? AND status='posted'`,[actor,key,id]);
            check(change.affectedRows === 1, "Opening changed during approval.");
            data.status = "reversed";
        }
    }
    const [log] = await c.query(`INSERT INTO audit_logs
        (user_id,action,entity_type,entity_id,before_data,after_data)
        VALUES (?,?,'opening_reversal',?,?,?)`,[actor,action,key,JSON.stringify(row),JSON.stringify(data)]);
    check(log.affectedRows === 1, "Correction audit failed.");
    return {success:true, action, reference:data.reference};
}

function handler(pool, processAction = processCorrection) {
    return async (req,res) => {
        let c;
        try {
            const id = Number(req.params.memberId);
            check(Number.isSafeInteger(id) && id>0, "Invalid member.",400);
            c = await pool.getConnection();
            await c.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ");
            await c.beginTransaction();
            const result = await processAction(c,id,req.user.userId,req.body || {});
            await c.commit();
            return res.json(result);
        } catch (error) {
            try { await c?.rollback(); } catch { c.destroy(); c=null; }
            if (error instanceof require("./shareCapital").FinancialValidationError) {
                return res.status(409).json({success:false,message:error.message});
            }
            const contention = [1205,1213].includes(error.errno);
            return res.status(error.publicStatus || (contention ? 409 : 500)).json({success:false,
                message:error.publicStatus ? error.message : "Could not confirm correction. Reload and check its status."});
        } finally { c?.release(); }
    };
}
module.exports = {identity,confirmMember,latest,revision,handler,inspect,check};
