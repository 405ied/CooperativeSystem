const {onboardingFulfilled,markOnboardingFulfilled}=require("../services/onboardingEligibility");
const { postLedgerEntries, validateOpeningShares } = require("../services/shareCapital");
const express = require("express");
const pool = require("../db");
const { authenticateToken, requireRole } = require("../middleware/auth");
const { authenticateMember } = require("../middleware/memberAuth");
const { verifyMemberPin } = require("../services/memberPin");
const { evaluateRetirementEligibility } = require("../services/retirementEligibility");

const router = express.Router();
const eventAdmins = [authenticateToken, requireRole("Super Administrator", "Manager", "Financial Secretary")];
const requestReviewers = [authenticateToken, requireRole("Super Administrator", "Manager", "General Secretary", "Financial Secretary")];
const staffDate = (value) => value instanceof Date ? value.toISOString().slice(0, 10) : String(value || "").slice(0, 10);

async function targetSavingsBalance(connection, memberId) {
    const [rows] = await connection.query(`
        SELECT COALESCE(SUM(CASE WHEN mle.direction = 'credit' THEN mle.amount ELSE -mle.amount END), 0) AS balance
        FROM member_accounts ma
        JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
        LEFT JOIN member_ledger_entries mle ON mle.member_account_id = ma.member_account_id
        LEFT JOIN receipts r ON mle.source_type = 'receipt' AND r.receipt_id = mle.source_id
        WHERE ma.member_id = ? AND ma.status = 'active' AND mat.code = 'TGT_SAV'
          AND (mle.source_type IS NULL OR mle.source_type <> 'receipt' OR r.status IS NULL OR r.status <> 'reversed')
          AND (mle.source_type IS NULL OR mle.source_type <> 'receipt_reversal')
    `, [memberId]);
    return Number(rows[0]?.balance || 0);
}

async function captureBalanceSnapshot(connection, memberId) {
    const [accountRows] = await connection.query(`
        SELECT mat.code, COALESCE(SUM(CASE WHEN mle.direction = 'credit' THEN mle.amount ELSE -mle.amount END), 0) AS balance
        FROM member_accounts ma
        JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
        LEFT JOIN member_ledger_entries mle ON mle.member_account_id = ma.member_account_id
        LEFT JOIN receipts r ON mle.source_type = 'receipt' AND r.receipt_id = mle.source_id
        WHERE ma.member_id = ?
          AND (mle.source_type IS NULL OR mle.source_type <> 'receipt' OR r.status IS NULL OR r.status <> 'reversed')
          AND (mle.source_type IS NULL OR mle.source_type <> 'receipt_reversal')
        GROUP BY mat.code
    `, [memberId]);
    const [loans] = await connection.query(`
        SELECT COALESCE(SUM(fi.total_due - fi.amount_paid), 0) AS outstanding
        FROM financing_accounts fa JOIN financing_installments fi ON fi.financing_id = fa.financing_id
        WHERE fa.member_id = ? AND fa.status IN ('approved', 'active', 'restructured', 'defaulted')
    `, [memberId]);
    const [business] = await connection.query(`
        SELECT COALESCE(SUM(bi.amount_due - bi.amount_paid), 0) AS outstanding
        FROM business_transactions bt JOIN business_installments bi ON bi.business_id = bt.business_id
        WHERE bt.member_id = ? AND bt.status IN ('approved', 'active', 'defaulted')
    `, [memberId]);
    const [opening] = await connection.query(`
        SELECT ordinary_savings, target_savings, share_capital, normal_loan_outstanding,
               compassion_loan_outstanding, internal_business_outstanding, external_business_outstanding,
               other_member_asset, development_levy_arrears, other_member_liability
        FROM member_opening_balances WHERE member_id = ? AND status IN ('draft', 'posted') LIMIT 1
    `, [memberId]);
    const [levies] = await connection.query(`
        SELECT COALESCE(SUM(development_levy_due - development_levy_paid), 0) AS outstanding
        FROM member_monthly_levies WHERE member_id = ?
    `, [memberId]);
    return {
        capturedAt: new Date().toISOString(),
        accounts: Object.fromEntries(accountRows.map(row => [row.code, Number(row.balance || 0)])),
        activeLoanInstallments: Number(loans[0]?.outstanding || 0),
        activeBusinessInstallments: Number(business[0]?.outstanding || 0),
        monthlyDevelopmentLevy: Number(levies[0]?.outstanding || 0),
        openingObligations: opening[0] ? {
            normalLoan: Number(opening[0].normal_loan_outstanding || 0),
            compassionLoan: Number(opening[0].compassion_loan_outstanding || 0),
            internalBusiness: Number(opening[0].internal_business_outstanding || 0),
            externalBusiness: Number(opening[0].external_business_outstanding || 0),
            developmentLevyArrears: Number(opening[0].development_levy_arrears || 0),
            other: Number(opening[0].other_member_liability || 0)
        } : {},
        openingBalances: opening[0] ? {
            ordinarySavings: Number(opening[0].ordinary_savings || 0),
            targetSavings: Number(opening[0].target_savings || 0),
            shares: Number(opening[0].share_capital || 0),
            otherAsset: Number(opening[0].other_member_asset || 0)
        } : {}
    };
}

router.get("/member/events", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT e.seasonal_event_id, e.event_type, e.event_year,
                   DATE_FORMAT(e.event_date, '%Y-%m-%d') AS event_date,
                   DATE_FORMAT(DATE_SUB(e.event_date, INTERVAL 30 DAY), '%Y-%m-%d') AS request_start,
                   DATE_FORMAT(e.event_date, '%Y-%m-%d') AS request_end,
                   (CURRENT_DATE BETWEEN DATE_SUB(e.event_date, INTERVAL 30 DAY) AND e.event_date) AS in_request_window,
                   e.is_open, w.withdrawal_request_id, w.requested_amount, w.approved_amount,
                   w.status AS request_status, w.review_note, w.payment_date, w.payment_reference
            FROM member_seasonal_events e
            LEFT JOIN member_savings_withdrawal_requests w
              ON w.seasonal_event_id = e.seasonal_event_id AND w.member_id = ?
            WHERE e.is_open = TRUE AND e.event_date >= CURRENT_DATE
            ORDER BY e.event_date
        `, [req.member.memberId]);
        const balance = await targetSavingsBalance(pool, req.member.memberId);
        const [reservedRows] = await pool.query(`
            SELECT COALESCE(SUM(CASE WHEN status = 'approved' THEN approved_amount ELSE requested_amount END), 0) AS reserved
            FROM member_savings_withdrawal_requests
            WHERE member_id = ? AND status IN ('submitted', 'approved')
        `, [req.member.memberId]);
        return res.json({ success: true, availableBalance: Math.max(0, balance - Number(reservedRows[0]?.reserved || 0)), events: rows });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load seasonal withdrawal options." });
    }
});

router.get("/member/withdrawals", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT w.withdrawal_request_id, w.requested_amount, w.approved_amount, w.reason, w.status,
                   w.review_note, w.payment_date, w.payment_reference, w.created_at,
                   e.event_type, e.event_year, DATE_FORMAT(e.event_date, '%Y-%m-%d') AS event_date
            FROM member_savings_withdrawal_requests w
            JOIN member_seasonal_events e ON e.seasonal_event_id = w.seasonal_event_id
            WHERE w.member_id = ? ORDER BY w.created_at DESC
        `, [req.member.memberId]);
        return res.json({ success: true, requests: rows.map(row => ({
            requestId: row.withdrawal_request_id, requestedAmount: Number(row.requested_amount),
            approvedAmount: row.approved_amount === null ? null : Number(row.approved_amount),
            reason: row.reason, status: row.status, reviewNote: row.review_note,
            paymentDate: row.payment_date, paymentReference: row.payment_reference, createdAt: row.created_at,
            eventType: row.event_type, eventYear: row.event_year, eventDate: row.event_date
        })) });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to load your withdrawal requests." }); }
});

router.post("/member/withdrawals", authenticateMember, async (req, res) => {
    const eventId = Number(req.body?.eventId);
    const amount = Number(req.body?.amount);
    const reason = String(req.body?.reason || "").trim();
    if (!Number.isInteger(eventId) || eventId <= 0 || !Number.isFinite(amount) || amount <= 0 || reason.length < 5 || reason.length > 500) {
        return res.status(400).json({ success: false, message: "Select an event, enter a positive amount, and give a short reason." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        await verifyMemberPin(connection, req.member.portalAccountId, req.body?.transactionPin);
        await connection.query("SELECT member_id FROM members WHERE member_id = ? FOR UPDATE", [req.member.memberId]);
        const [events] = await connection.query(`
            SELECT seasonal_event_id, event_type, event_year, event_date, is_open
            FROM member_seasonal_events WHERE seasonal_event_id = ? FOR UPDATE
        `, [eventId]);
        if (!events.length || !events[0].is_open) { await connection.rollback(); return res.status(404).json({ success: false, message: "Seasonal withdrawal window is not available." }); }
        const event = events[0];
        const [windowRows] = await connection.query("SELECT CURRENT_DATE BETWEEN DATE_SUB(?, INTERVAL 30 DAY) AND ? AS in_window", [event.event_date, event.event_date]);
        if (!Number(windowRows[0]?.in_window)) { await connection.rollback(); return res.status(409).json({ success: false, message: "Requests open during the 30 days before the event and close on the event date." }); }
        const [existing] = await connection.query(`SELECT withdrawal_request_id FROM member_savings_withdrawal_requests WHERE seasonal_event_id = ? AND member_id = ? LIMIT 1`, [eventId, req.member.memberId]);
        if (existing.length) { await connection.rollback(); return res.status(409).json({ success: false, message: "You already have a request for this event." }); }
        const balance = await targetSavingsBalance(connection, req.member.memberId);
        const [reservedRows] = await connection.query(`
            SELECT COALESCE(SUM(CASE WHEN status = 'approved' THEN approved_amount ELSE requested_amount END), 0) AS reserved
            FROM member_savings_withdrawal_requests WHERE member_id = ? AND status IN ('submitted', 'approved')
            FOR UPDATE
        `, [req.member.memberId]);
        const available = Math.max(0, balance - Number(reservedRows[0]?.reserved || 0));
        if (amount > available + 0.009) { await connection.rollback(); return res.status(400).json({ success: false, message: `The requested amount exceeds your available Iléya/Ramadan savings balance of NGN ${available.toFixed(2)}.` }); }
        const [insert] = await connection.query(`
            INSERT INTO member_savings_withdrawal_requests
                (seasonal_event_id, member_id, requested_amount, reason, status)
            VALUES (?, ?, ?, ?, 'submitted')
        `, [eventId, req.member.memberId, amount, reason]);
        await connection.commit();
        return res.status(201).json({ success: true, requestId: insert.insertId, message: "Withdrawal request submitted for cooperative review." });
    } catch (error) {
        await connection.rollback();
        if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "You already have a request for this event." });
        return res.status(error.status || 500).json({ success: false, message: error.message || "Unable to submit your withdrawal request." });
    } finally { connection.release(); }
});

router.post("/member/exit-requests", authenticateMember, async (req, res) => {
    const requestType = String(req.body?.requestType || "").toLowerCase();
    const reason = String(req.body?.reason || "").trim();
    if (!["exit", "retirement"].includes(requestType) || reason.length < 10 || reason.length > 1000) {
        return res.status(400).json({ success: false, message: "Choose exit or retirement and provide a reason of at least 10 characters." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        await verifyMemberPin(connection, req.member.portalAccountId, req.body?.transactionPin);
        const [members] = await connection.query("SELECT status, is_special_member, date_of_birth, first_appointment_date FROM members WHERE member_id = ? FOR UPDATE", [req.member.memberId]);
        if (!members.length || members[0].status !== "active") { await connection.rollback(); return res.status(409).json({ success: false, message: "Only active members can submit an exit or retirement request." }); }
        if (requestType === "retirement" && Boolean(members[0].is_special_member)) { await connection.rollback(); return res.status(409).json({ success: false, message: "This member already has special retired status." }); }
        const retirementEligibility = evaluateRetirementEligibility({
            dateOfBirth: members[0].date_of_birth,
            firstAppointmentDate: members[0].first_appointment_date,
            isSpecialMember: Boolean(members[0].is_special_member)
        });
        if (requestType === "retirement" && !retirementEligibility.canRequestRetirement) {
            await connection.rollback();
            return res.status(403).json({ success: false, message: retirementEligibility.datesComplete
                ? `Retirement requests open on ${retirementEligibility.retirementRequestOpensOn}, three months before the mandatory retirement date.`
                : retirementEligibility.message, retirementEligibility });
        }
        const [open] = await connection.query(`
            SELECT exit_request_id FROM member_exit_requests
            WHERE member_id = ? AND status IN ('submitted', 'under_review', 'approved_for_retirement', 'settlement_review')
            LIMIT 1 FOR UPDATE
        `, [req.member.memberId]);
        if (open.length) { await connection.rollback(); return res.status(409).json({ success: false, message: "An exit or retirement request is already being reviewed." }); }
        const snapshot = await captureBalanceSnapshot(connection, req.member.memberId);
        const [insert] = await connection.query(`
            INSERT INTO member_exit_requests (member_id, request_type, reason, balance_snapshot, status)
            VALUES (?, ?, ?, ?, 'submitted')
        `, [req.member.memberId, requestType, reason, JSON.stringify(snapshot)]);
        await connection.commit();
        return res.status(201).json({ success: true, requestId: insert.insertId, message: "Request submitted. Membership and balances remain unchanged while it is reviewed." });
    } catch (error) {
        await connection.rollback();
        return res.status(error.status || 500).json({ success: false, message: error.message || "Unable to submit your request." });
    } finally { connection.release(); }
});

router.get("/member/exit-requests", authenticateMember, async (req, res) => {
    try {
        const [memberRows] = await pool.query("SELECT date_of_birth, first_appointment_date, is_special_member FROM members WHERE member_id = ? LIMIT 1", [req.member.memberId]);
        const retirementEligibility = evaluateRetirementEligibility({
            dateOfBirth: memberRows[0]?.date_of_birth,
            firstAppointmentDate: memberRows[0]?.first_appointment_date,
            isSpecialMember: Boolean(memberRows[0]?.is_special_member)
        });
        const [rows] = await pool.query(`
            SELECT er.exit_request_id, er.request_type, er.reason, er.status, er.review_note,
                   er.created_at, er.reviewed_at, er.balance_snapshot,
                   pft.retired_membership_no
            FROM member_exit_requests er
            LEFT JOIN member_profile_transfers pft ON pft.exit_request_id = er.exit_request_id
            WHERE er.member_id = ? OR er.member_id IN (
                SELECT former_member_id FROM member_profile_transfers WHERE retired_member_id = ?
            ) ORDER BY er.created_at DESC
        `, [req.member.memberId, req.member.memberId]);
        return res.json({ success: true, retirementEligibility, requests: rows.map(row => ({
            requestId: row.exit_request_id, requestType: row.request_type, reason: row.reason,
            status: row.status, reviewNote: row.review_note, createdAt: row.created_at,
            reviewedAt: row.reviewed_at, balanceSnapshot: row.balance_snapshot,
            retiredMembershipNo: row.retired_membership_no
        })) });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to load your membership requests." }); }
});

router.get("/events", ...requestReviewers, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT e.seasonal_event_id, e.event_type, e.event_year,
            DATE_FORMAT(e.event_date, '%Y-%m-%d') AS event_date,
            DATE_FORMAT(DATE_SUB(e.event_date, INTERVAL 30 DAY), '%Y-%m-%d') AS request_start,
            e.is_open, e.updated_at,
            u.username AS updated_by_name FROM member_seasonal_events e
            JOIN users u ON u.user_id = e.updated_by ORDER BY e.event_date DESC`);
        return res.json({ success: true, events: rows });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to load seasonal event dates." }); }
});

router.post("/events", ...eventAdmins, async (req, res) => {
    const eventType = String(req.body?.eventType || "").toLowerCase();
    const eventDate = String(req.body?.eventDate || "").trim();
    if (!["ileya", "ramadan"].includes(eventType) || !/^\d{4}-\d{2}-\d{2}$/.test(eventDate) || !Number.isFinite(Date.parse(`${eventDate}T00:00:00Z`))) {
        return res.status(400).json({ success: false, message: "Choose Iléya or Ramadan and enter a valid event date." });
    }
    const eventYear = Number(eventDate.slice(0, 4));
    try {
        const [result] = await pool.query(`INSERT INTO member_seasonal_events
            (event_type, event_year, event_date, is_open, created_by, updated_by)
            VALUES (?, ?, ?, TRUE, ?, ?)
            ON DUPLICATE KEY UPDATE event_date = VALUES(event_date), is_open = TRUE, updated_by = VALUES(updated_by)`,
        [eventType, eventYear, eventDate, req.user.userId, req.user.userId]);
        return res.status(201).json({ success: true, eventId: result.insertId || null, message: "Seasonal event date saved. Requests are accepted from 30 days before the date through the event date." });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to save the event date." }); }
});

router.patch("/events/:eventId", ...eventAdmins, async (req, res) => {
    const eventId = Number(req.params.eventId);
    const isOpen = Boolean(req.body?.isOpen);
    const eventDate = req.body?.eventDate ? String(req.body.eventDate).trim() : null;
    if (!eventId || (eventDate && !/^\d{4}-\d{2}-\d{2}$/.test(eventDate))) return res.status(400).json({ success: false, message: "A valid event and date are required." });
    try {
        const [result] = await pool.query(`UPDATE member_seasonal_events
            SET event_date = COALESCE(?, event_date), event_year = COALESCE(YEAR(?), event_year),
                is_open = ?, updated_by = ? WHERE seasonal_event_id = ?`,
        [eventDate, eventDate, isOpen ? 1 : 0, req.user.userId, eventId]);
        if (!result.affectedRows) return res.status(404).json({ success: false, message: "Seasonal event not found." });
        return res.json({ success: true, message: "Seasonal event settings updated." });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to update the seasonal event." }); }
});

router.get("/withdrawals", ...requestReviewers, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT w.*, e.event_type, e.event_year,
            DATE_FORMAT(e.event_date, '%Y-%m-%d') AS event_date,
            m.membership_no, CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name
            FROM member_savings_withdrawal_requests w
            JOIN member_seasonal_events e ON e.seasonal_event_id = w.seasonal_event_id
            JOIN members m ON m.member_id = w.member_id
            ORDER BY FIELD(w.status, 'submitted', 'approved', 'paid', 'rejected', 'cancelled'), w.created_at`);
        return res.json({ success: true, requests: rows });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to load withdrawal requests." }); }
});

router.post("/withdrawals/:requestId/review", ...requestReviewers, async (req, res) => {
    const requestId = Number(req.params.requestId);
    const decision = String(req.body?.decision || "").toLowerCase();
    const note = String(req.body?.note || "").trim();
    const approvedAmount = Number(req.body?.approvedAmount);
    if (!requestId || !["approve", "reject"].includes(decision) || note.length < 3 || (decision === "approve" && (!Number.isFinite(approvedAmount) || approvedAmount <= 0))) {
        return res.status(400).json({ success: false, message: "Choose approve or reject, provide a note, and enter a valid approved amount." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query(`SELECT * FROM member_savings_withdrawal_requests WHERE withdrawal_request_id = ? FOR UPDATE`, [requestId]);
        if (!rows.length) { await connection.rollback(); return res.status(404).json({ success: false, message: "Withdrawal request not found." }); }
        const request = rows[0];
        if (request.status !== "submitted") { await connection.rollback(); return res.status(409).json({ success: false, message: "Only submitted requests can be reviewed." }); }
        if (decision === "approve" && approvedAmount > Number(request.requested_amount)) { await connection.rollback(); return res.status(400).json({ success: false, message: "Approved amount cannot exceed the member's requested amount." }); }
        await connection.query(`UPDATE member_savings_withdrawal_requests
            SET status = ?, approved_amount = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW()
            WHERE withdrawal_request_id = ?`, [decision === "approve" ? "approved" : "rejected", decision === "approve" ? approvedAmount : null, note, req.user.userId, requestId]);
        await connection.commit();
        return res.json({ success: true, message: decision === "approve" ? "Withdrawal approved for payment." : "Withdrawal request rejected." });
    } catch (error) { await connection.rollback(); return res.status(500).json({ success: false, message: "Unable to review the withdrawal request." }); }
    finally { connection.release(); }
});

router.post("/withdrawals/:requestId/pay", authenticateToken, requireRole("Super Administrator", "Financial Secretary"), async (req, res) => {
    const requestId = Number(req.params.requestId);
    const bankAccountId = Number(req.body?.bankAccountId);
    const paymentDate = String(req.body?.paymentDate || "");
    const paymentReference = String(req.body?.paymentReference || "").trim();
    if (!requestId || !bankAccountId || !/^\d{4}-\d{2}-\d{2}$/.test(paymentDate) || !paymentReference) return res.status(400).json({ success: false, message: "An approved request, payment date, bank account and transfer reference are required." });
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query(`SELECT w.*, e.event_type, m.membership_no
            FROM member_savings_withdrawal_requests w
            JOIN member_seasonal_events e ON e.seasonal_event_id = w.seasonal_event_id
            JOIN members m ON m.member_id = w.member_id
            WHERE w.withdrawal_request_id = ? FOR UPDATE`, [requestId]);
        if (!rows.length) { await connection.rollback(); return res.status(404).json({ success: false, message: "Withdrawal request not found." }); }
        const request = rows[0];
        if (request.status !== "approved") { await connection.rollback(); return res.status(409).json({ success: false, message: "Only approved requests can be paid." }); }
        await connection.query("SELECT member_id FROM members WHERE member_id = ? FOR UPDATE", [request.member_id]);
        const amount = Number(request.approved_amount || 0);
        const [periods] = await connection.query(`SELECT period_id, status FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date LIMIT 1 FOR UPDATE`, [paymentDate]);
        if (!periods.length || periods[0].status !== "open") { await connection.rollback(); return res.status(409).json({ success: false, message: "The payment date must fall in an open cooperative period." }); }
        const [bankRows] = await connection.query(`SELECT bank_account_id, coa_account_id FROM bank_accounts WHERE bank_account_id = ? AND is_active = TRUE LIMIT 1 FOR UPDATE`, [bankAccountId]);
        const [glRows] = await connection.query(`SELECT account_id FROM chart_of_accounts WHERE account_code = '2020' AND is_active = TRUE LIMIT 1`);
        if (!bankRows.length || !bankRows[0].coa_account_id || !glRows.length) throw new Error("Select an active bank account and confirm member target-savings liability account 2020 is configured.");
        const [accountRows] = await connection.query(`SELECT ma.member_account_id FROM member_accounts ma
            JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
            WHERE ma.member_id = ? AND mat.code = 'TGT_SAV' AND ma.status = 'active' FOR UPDATE`, [request.member_id]);
        if (!accountRows.length) throw new Error("Member Iléya/Ramadan savings account is not active.");
        const balance = await targetSavingsBalance(connection, request.member_id);
        const [otherReserved] = await connection.query(`SELECT COALESCE(SUM(CASE WHEN status = 'approved' THEN approved_amount ELSE requested_amount END), 0) AS reserved
            FROM member_savings_withdrawal_requests WHERE member_id = ? AND withdrawal_request_id <> ? AND status IN ('submitted', 'approved')`, [request.member_id, requestId]);
        if (amount > balance - Number(otherReserved[0]?.reserved || 0) + 0.009) { await connection.rollback(); return res.status(409).json({ success: false, message: "The member's available Iléya/Ramadan savings balance has changed or is reserved by another request. Re-review the request." }); }
        const reference = `SAVWD-${requestId}-${Date.now()}`;
        const [journal] = await connection.query(`INSERT INTO journal_entries
            (entry_date, reference_no, source_type, source_id, description, status, created_by)
            VALUES (?, ?, 'member_savings_withdrawal', ?, ?, 'draft', ?)`,
        [paymentDate, reference, requestId, `${request.event_type} savings withdrawal ${request.membership_no}`, req.user.userId]);
        await connection.query(`INSERT INTO journal_line_items
            (journal_id, account_id, member_id, description, debit, credit)
            VALUES (?, ?, ?, ?, ?, 0.00), (?, ?, ?, ?, 0.00, ?)`,
        [journal.insertId, glRows[0].account_id, request.member_id, "Iléya/Ramadan savings withdrawal", amount,
            journal.insertId, bankRows[0].coa_account_id, request.member_id, `Bank payout ${paymentReference}`, amount]);
        await postLedgerEntries(connection, [{accountId: accountRows[0].member_account_id, valueDate: paymentDate, direction: "debit", amount, reference, sourceType: "seasonal_savings_withdrawal", sourceId: requestId, narration: `${request.event_type} savings withdrawal`}]);
        await connection.query("CALL sp_post_journal(?, ?)", [journal.insertId, req.user.userId]);
        await connection.query(`UPDATE member_savings_withdrawal_requests
            SET status = 'paid', payment_date = ?, payment_reference = ?, bank_account_id = ?,
                journal_id = ?, paid_by = ?, paid_at = NOW()
            WHERE withdrawal_request_id = ?`,
        [paymentDate, paymentReference, bankAccountId, journal.insertId, req.user.userId, requestId]);
        await connection.commit();
        return res.json({ success: true, message: "Iléya/Ramadan savings withdrawal paid and recorded.", amount, journalId: journal.insertId });
    } catch (error) {
        await connection.rollback();
        if (error.status) return res.status(error.status).json({ success: false, message: error.message, code: error.code });
        return res.status(500).json({ success: false, message: error.message || "Unable to process the withdrawal." });
    } finally { connection.release(); }
});

router.get("/exit-requests", ...requestReviewers, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT er.exit_request_id, er.member_id, er.request_type, er.reason,
            er.balance_snapshot, er.status, er.review_note, er.created_at, er.reviewed_at,
            m.membership_no, CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name,
            pft.retired_membership_no
            FROM member_exit_requests er JOIN members m ON m.member_id = er.member_id
            LEFT JOIN member_profile_transfers pft ON pft.exit_request_id = er.exit_request_id
            ORDER BY FIELD(er.status, 'submitted', 'under_review', 'approved_for_retirement', 'settlement_review', 'converted', 'rejected'), er.created_at`);
        return res.json({ success: true, requests: rows });
    } catch (error) {
        console.error("Admin exit-request list error:", error.message);
        if (error.code === "ER_NO_SUCH_TABLE" || error.code === "ER_BAD_FIELD_ERROR") {
            return res.status(503).json({ success: false, migrationRequired: "backend/sql/033_member_requests_and_retirement.sql", message: "The member exit and retirement tables are not fully installed. Apply migration 033 after migration 032." });
        }
        return res.status(500).json({ success: false, message: "Unable to load exit and retirement requests." });
    }
});

router.post("/exit-requests/:requestId/review", ...requestReviewers, async (req, res) => {
    const requestId = Number(req.params.requestId);
    const decision = String(req.body?.decision || "").toLowerCase();
    const note = String(req.body?.note || "").trim();
    if (!requestId || !["start_review", "approve_retirement", "review_exit", "reject"].includes(decision) || note.length < 3) {
        return res.status(400).json({ success: false, message: "Choose a valid review decision and add a note." });
    }
    if (decision === "approve_retirement" && !(req.user.roles || []).some(role => ["Super Administrator", "General Secretary"].includes(role))) {
        return res.status(403).json({ success: false, message: "Special-retired eligibility must be approved by the Super Administrator or General Secretary." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query("SELECT * FROM member_exit_requests WHERE exit_request_id = ? FOR UPDATE", [requestId]);
        if (!rows.length) { await connection.rollback(); return res.status(404).json({ success: false, message: "Request not found." }); }
        const request = rows[0];
        if (request.status !== "submitted" && request.status !== "under_review") { await connection.rollback(); return res.status(409).json({ success: false, message: "This request is no longer awaiting review." }); }
        if (decision === "approve_retirement" && request.request_type !== "retirement") { await connection.rollback(); return res.status(400).json({ success: false, message: "Only a retirement request can be approved for special-retired conversion." }); }
        if (decision === "review_exit" && request.request_type !== "exit") { await connection.rollback(); return res.status(400).json({ success: false, message: "Only an exit request can be sent to settlement review." }); }
        const nextStatus = decision === "start_review" ? "under_review" : decision === "approve_retirement" ? "approved_for_retirement" : decision === "review_exit" ? "settlement_review" : "rejected";
        await connection.query(`UPDATE member_exit_requests SET status = ?, review_note = ?, reviewed_by = ?, reviewed_at = NOW() WHERE exit_request_id = ?`, [nextStatus, note, req.user.userId, requestId]);
        await connection.commit();
        return res.json({ success: true, status: nextStatus, message: nextStatus === "settlement_review" ? "Exit request is ready for settlement review. No funds or membership records were changed." : "Membership request review saved." });
    } catch (error) { await connection.rollback(); return res.status(500).json({ success: false, message: "Unable to save the review decision." }); }
    finally { connection.release(); }
});

router.post("/exit-requests/:requestId/convert-retirement", authenticateToken, requireRole("Super Administrator", "Financial Secretary"), async (req, res) => {
    const requestId = Number(req.params.requestId);
    const confirmation = String(req.body?.confirmMembershipNo || "").trim().toUpperCase();
    if (!requestId || !/^OS\/AS\/\d{2}\/\d{3}$/.test(confirmation)) return res.status(400).json({ success: false, message: "Confirm the new OS/AS/YY/NNN membership number to complete the transfer." });
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [requests] = await connection.query("SELECT * FROM member_exit_requests WHERE exit_request_id = ? FOR UPDATE", [requestId]);
        if (!requests.length || requests[0].status !== "approved_for_retirement") { await connection.rollback(); return res.status(409).json({ success: false, message: "An executive-approved retirement request is required." }); }
        const request = requests[0];
        const [existingTransfer] = await connection.query("SELECT profile_transfer_id FROM member_profile_transfers WHERE exit_request_id = ?", [requestId]);
        if (existingTransfer.length) { await connection.rollback(); return res.status(409).json({ success: false, message: "This profile transfer has already been completed." }); }
        const [members] = await connection.query(`SELECT * FROM members WHERE member_id = ? AND status = 'active' FOR UPDATE`, [request.member_id]);
        if (!members.length || Boolean(members[0].is_special_member)) { await connection.rollback(); return res.status(409).json({ success: false, message: "The source member must still be an active standard member." }); }
        const source = members[0];
        const joinedYear = staffDate(source.joined_date).slice(2, 4);
        if (confirmation.slice(6, 8) !== joinedYear) { await connection.rollback(); return res.status(400).json({ success: false, message: "The OS/AS membership-number year must match the member's original joining year." }); }
        const [numberOwners] = await connection.query("SELECT member_id FROM members WHERE membership_no = ? LIMIT 1 FOR UPDATE", [confirmation]);
        if (numberOwners.length) { await connection.rollback(); return res.status(409).json({ success: false, message: "That retired-member number is already in use." }); }
        const [aliasOwners] = await connection.query("SELECT member_id FROM member_membership_aliases WHERE membership_no_alias = ? LIMIT 1 FOR UPDATE", [confirmation]);
        const [loginOwners] = await connection.query("SELECT member_id FROM member_portal_accounts WHERE username = ? LIMIT 1 FOR UPDATE", [confirmation]);
        if (aliasOwners.length || loginOwners.length) { await connection.rollback(); return res.status(409).json({ success: false, message: "That retired-member number is already reserved by a membership alias or portal login." }); }
        const profileSnapshot = {
            membershipNo: source.membership_no, firstName: source.first_name, middleName: source.middle_name,
            lastName: source.last_name, phone: source.phone, email: source.email, gender: source.gender,
            dateOfBirth: source.date_of_birth, address: source.address, occupation: source.occupation,
            employer: source.employer, joinedDate: staffDate(source.joined_date), serviceNumber: source.service_number,
            firstAppointmentDate: source.first_appointment_date, commandName: source.command_name,
            rankId: source.rank_id, salary: source.actual_monthly_salary,
            nextOfKinName: source.next_of_kin_name, nextOfKinRelationship: source.next_of_kin_relationship,
            nextOfKinPhone: source.next_of_kin_phone, nextOfKinEmail: source.next_of_kin_email,
            nextOfKinAddress: source.next_of_kin_address, profilePhotoStorageKey: source.profile_photo_storage_key
        };
        const [accountRows] = await connection.query(`SELECT ma.member_account_id, ma.account_type_id, ma.account_no,
            ma.opened_date, mat.code, COALESCE(SUM(CASE WHEN mle.direction = 'credit' THEN mle.amount ELSE -mle.amount END), 0) AS balance
            FROM member_accounts ma JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
            LEFT JOIN member_ledger_entries mle ON mle.member_account_id = ma.member_account_id
            LEFT JOIN receipts r ON mle.source_type = 'receipt' AND r.receipt_id = mle.source_id
            WHERE ma.member_id = ?
              AND (mle.source_type IS NULL OR mle.source_type <> 'receipt' OR r.status IS NULL OR r.status <> 'reversed')
              AND (mle.source_type IS NULL OR mle.source_type <> 'receipt_reversal')
            GROUP BY ma.member_account_id, ma.account_type_id, ma.account_no, ma.opened_date, mat.code
            FOR UPDATE`, [source.member_id]);
        const transferSnapshot = await captureBalanceSnapshot(connection, source.member_id);
        transferSnapshot.accountBalances = Object.fromEntries(accountRows.map(row => [row.code, Number(row.balance || 0)]));
        transferSnapshot.sourceProfile = profileSnapshot;
        const archivePhone = `ARCH-${source.member_id}`;
        const archiveEmail = `archived-${source.member_id}@profile.invalid`;
        await connection.query("UPDATE members SET phone = ?, email = ? WHERE member_id = ?", [archivePhone, archiveEmail, source.member_id]);
        const [newMember] = await connection.query(`INSERT INTO members
            (branch_id, membership_no, is_special_member, service_number, first_name, middle_name, last_name,
             phone, email, gender, date_of_birth, first_appointment_date, address, occupation, employer,
             command_name, joined_date, rank_id, actual_monthly_salary, next_of_kin_name,
             next_of_kin_relationship, next_of_kin_phone, next_of_kin_email, next_of_kin_address,
             profile_photo_storage_key, status)
            VALUES (?, ?, TRUE, NULL, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, 'active')`,
        [source.branch_id, confirmation, source.first_name, source.middle_name, source.last_name,
            profileSnapshot.phone, profileSnapshot.email, source.gender, source.date_of_birth, source.address,
            source.occupation, source.employer, source.command_name, source.joined_date,
            source.next_of_kin_name, source.next_of_kin_relationship, source.next_of_kin_phone,
            source.next_of_kin_email, source.next_of_kin_address, source.profile_photo_storage_key]);
        const retiredMemberId = newMember.insertId;
        if(await onboardingFulfilled(connection,source.member_id)) await markOnboardingFulfilled(connection,retiredMemberId,req.user.userId,'Onboarding fulfillment carried forward from retired member profile '+source.member_id);
        const [transfer] = await connection.query(`INSERT INTO member_profile_transfers
            (exit_request_id, former_member_id, retired_member_id, former_membership_no,
             retired_membership_no, transfer_snapshot, transferred_by)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
        [requestId, source.member_id, retiredMemberId, source.membership_no, confirmation,
            JSON.stringify(transferSnapshot), req.user.userId]);
        const transferId = transfer.insertId;
        const [newAccounts] = await connection.query(`SELECT account_type_id, code FROM member_account_types
            WHERE is_active = TRUE AND code IN (?)`, [accountRows.map(row => row.code)]);
        const newAccountIds = new Map();
        for (const accountType of newAccounts) {
            const [inserted] = await connection.query(`INSERT INTO member_accounts
                (member_id, account_type_id, account_no, opened_date, status)
                VALUES (?, ?, ?, ?, 'active')`,
            [retiredMemberId, accountType.account_type_id, `${confirmation}-${accountType.code}`, source.joined_date]);
            newAccountIds.set(accountType.code, inserted.insertId);
        }
        for (const account of accountRows) {
            const amount = Math.abs(Number(account.balance || 0));
            if (amount <= 0.009) continue;
            const destination = newAccountIds.get(account.code);
            if (!destination) throw new Error(`No retired-member account is configured for ${account.code}.`);
            const positive = Number(account.balance) >= 0;
            const reference = `RPF-${requestId}-${account.code}`.slice(0, 60);
            await postLedgerEntries(connection, [
                {accountId: account.member_account_id, direction: positive ? "debit" : "credit", amount, reference, sourceType: "member_profile_transfer", sourceId: transferId, narration: `Transfer to retired profile ${confirmation}`},
                {accountId: destination, direction: positive ? "credit" : "debit", amount, reference, sourceType: "member_profile_transfer", sourceId: transferId, narration: `Transferred from former profile ${source.membership_no}`}
            ]);
            await connection.query("UPDATE member_accounts SET status = 'closed', closed_date = CURDATE() WHERE member_account_id = ?", [account.member_account_id]);
        }
        const [requiredAccounts] = await connection.query(`SELECT account_type_id, code FROM member_account_types WHERE is_active = TRUE AND code IN ('ORD_SAV', 'TGT_SAV', 'SHARES')`);
        for (const required of requiredAccounts) if (!newAccountIds.has(required.code)) {
            const [inserted] = await connection.query(`INSERT INTO member_accounts (member_id, account_type_id, account_no, opened_date, status) VALUES (?, ?, ?, ?, 'active')`,
                [retiredMemberId, required.account_type_id, `${confirmation}-${required.code}`, source.joined_date]);
            newAccountIds.set(required.code, inserted.insertId);
        }
        await connection.query(`UPDATE financing_accounts SET member_id = ? WHERE member_id = ? AND status IN ('approved', 'active', 'restructured', 'defaulted')`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE business_transactions SET member_id = ? WHERE member_id = ? AND status IN ('pending', 'approved', 'active', 'defaulted')`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE member_monthly_levies SET member_id = ? WHERE member_id = ? AND development_levy_paid < development_levy_due`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE member_period_fees SET member_id = ? WHERE member_id = ? AND feasibility_fee_paid < feasibility_fee_due`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE member_onboarding_charges SET member_id = ? WHERE member_id = ? AND amount_paid < amount_due`, [retiredMemberId, source.member_id]);
        const [openingRows] = await connection.query("SELECT share_capital,status FROM member_opening_balances WHERE member_id = ? FOR UPDATE", [source.member_id]);
        if (openingRows[0]?.status === "draft") await validateOpeningShares(connection, retiredMemberId, openingRows[0].share_capital);
        await connection.query(`UPDATE member_opening_balances SET member_id = ? WHERE member_id = ?`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE member_opening_liability_repayments SET member_id = ? WHERE member_id = ?`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE member_contribution_instructions SET member_id = ? WHERE member_id = ?`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE pending_member_deposits SET member_id = ? WHERE member_id = ? AND status IN ('awaiting_member', 'ready_to_post', 'processing')`, [retiredMemberId, source.member_id]);
        await connection.query(`UPDATE member_savings_withdrawal_requests SET member_id = ? WHERE member_id = ? AND status IN ('submitted', 'approved')`, [retiredMemberId, source.member_id]);
        const [portalRows] = await connection.query("SELECT member_portal_account_id FROM member_portal_accounts WHERE member_id = ? FOR UPDATE", [source.member_id]);
        if (portalRows.length) {
            await connection.query(`UPDATE member_portal_accounts SET member_id = ?, username = ?, session_version = session_version + 1 WHERE member_id = ?`,
                [retiredMemberId, confirmation, source.member_id]);
        }
        await connection.query("UPDATE members SET status = 'withdrawn', exit_date = CURDATE() WHERE member_id = ?", [source.member_id]);
        await connection.query(`INSERT INTO member_profile_change_log (member_id, changed_by, changed_fields)
            VALUES (?, ?, ?)`, [retiredMemberId, req.user.userId, JSON.stringify({
                convertedFromMemberId: source.member_id, formerMembershipNo: source.membership_no,
                retiredMembershipNo: confirmation, profileTransferId: transferId
            })]);
        await connection.query("UPDATE member_exit_requests SET status = 'converted', reviewed_by = ?, reviewed_at = NOW() WHERE exit_request_id = ?", [req.user.userId, requestId]);
        await connection.commit();
        return res.json({ success: true, retiredMemberId, membershipNo: confirmation, message: "Special retired-member profile created. Savings and shares were transferred by ledger entries, open obligations and portal access were linked to the new profile, and the former profile remains archived." });
    } catch (error) {
        await connection.rollback();
        if (error.status) return res.status(error.status).json({ success: false, message: error.message, code: error.code });
        if (error.code === "ER_DUP_ENTRY") return res.status(409).json({ success: false, message: "The retired-member number or contact information is already in use. No transfer was completed." });
        return res.status(500).json({ success: false, message: error.message || "Unable to complete the retired-member transfer." });
    } finally { connection.release(); }
});

module.exports = router;
