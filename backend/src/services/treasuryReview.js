
const {
    treasuryError,
    toKobo,
    fromKobo,
    validateDate,
    lockOpenPeriod,
    lockCustodyAccount,
    getCashBalance
} = require("./cashCustody");

function validId(value) {
    const id = String(value ?? "");

    if (!/^[1-9]\d*$/.test(id)) {
        throw treasuryError("Invalid record identifier.");
    }

    return id;
}

function cleanRemarks(value, required = false) {
    const remarks = String(value ?? "").trim();

    if (remarks.length > 500 || (required && !remarks)) {
        throw treasuryError("Valid remarks are required.");
    }

    return remarks || null;
}

async function atomic(pool, work) {
    const c = await pool.getConnection();

    try {
        await c.query(
            "SET TRANSACTION ISOLATION LEVEL READ COMMITTED"
        );

        await c.beginTransaction();

        const result = await work(c);

        await c.commit();

        return result;

    } catch (error) {
        await c.rollback();
        throw error;
    } finally {
        c.release();
    }
}

async function assertRole(c, userId, allowedRoles) {
    const [rows] = await c.query(`
        SELECT r.role_name
        FROM users u
        JOIN user_roles ur ON ur.user_id = u.user_id
        JOIN roles r ON r.role_id = ur.role_id
        WHERE u.user_id = ?
          AND u.status = 'active'
    `, [userId]);

    if (!rows.some(r => allowedRoles.includes(r.role_name))) {
        throw treasuryError(
            "You are not authorized for this operation.",
            403,
            "FORBIDDEN"
        );
    }
}

async function audit(c, userId, action, entity, id, data) {
    await c.query(`
        INSERT INTO audit_logs (
            user_id, action, entity_type,
            entity_id, after_data
        )
        VALUES (?, ?, ?, ?, ?)
    `, [
        userId, action, entity, id,
        JSON.stringify(data)
    ]);
}

async function reviewTransaction(pool, transactionId, input, userId) {
    transactionId = validId(transactionId);
    userId = validId(userId);

    const decision = input.decision;

    if (!["reviewed", "queried"].includes(decision)) {
        throw treasuryError("Invalid review decision.");
    }

    const remarks = cleanRemarks(
        input.remarks,
        decision === "queried"
    );

    return atomic(pool, async c => {
        await assertRole(c, userId, [
            "Financial Secretary", "President"
        ]);

        // Executive review period protection
        // Lock the cooperative period before Treasury custody.

        const [[candidate]] = await c.query(`
            SELECT
                t.period_id,
                DATE_FORMAT(
                    t.transaction_date, '%Y-%m-%d'
                ) AS date_text
            FROM treasury_transactions t
            JOIN cash_custody_accounts ca
                ON ca.custody_id = t.custody_id
            WHERE t.transaction_id = ?
              AND ca.custody_code = 'TREASURY'
        `, [transactionId]);

        if (!candidate) {
            throw treasuryError(
                "Treasury transaction not found.", 404
            );
        }

        const period = await lockOpenPeriod(
            c, candidate.date_text
        );

        if (
            String(period.period_id) !==
            String(candidate.period_id)
        ) {
            throw treasuryError(
                "Treasury transaction period does not match its date.",
                409,
                "TRANSACTION_PERIOD_MISMATCH"
            );
        }

        const custody = await lockCustodyAccount(
            c, "TREASURY"
        );

        const [[transaction]] = await c.query(`
            SELECT
                transaction_id,
                created_by,
                review_status,
                journal_id,
                period_id,
                DATE_FORMAT(
                    transaction_date, '%Y-%m-%d'
                ) AS date_text
            FROM treasury_transactions
            WHERE transaction_id = ?
              AND custody_id = ?
            FOR UPDATE
        `, [transactionId, custody.custody_id]);

        if (!transaction) {
            throw treasuryError(
                "Treasury transaction not found.", 404
            );
        }

        if (
            String(transaction.period_id) !==
                String(period.period_id) ||
            transaction.date_text !== candidate.date_text
        ) {
            throw treasuryError(
                "Treasury transaction period changed during review.",
                409,
                "TRANSACTION_PERIOD_MISMATCH"
            );
        }

        if (String(transaction.created_by) === userId) {
            throw treasuryError(
                "You cannot review your own transaction.",
                403,
                "SELF_REVIEW"
            );
        }

        if (transaction.review_status === decision) {
            throw treasuryError(
                "This review status is already recorded.",
                409
            );
        }

        await c.query(`
            INSERT INTO treasury_transaction_reviews (
                transaction_id,
                reviewed_by,
                decision,
                remarks
            )
            VALUES (?, ?, ?, ?)
        `, [
            transactionId, userId, decision, remarks
        ]);

        await c.query(`
            UPDATE treasury_transactions
            SET review_status = ?
            WHERE transaction_id = ?
        `, [decision, transactionId]);

        await audit(
            c, userId,
            "treasury_transaction_reviewed",
            "treasury_transaction",
            transactionId,
            {
                previousStatus: transaction.review_status,
                decision,
                remarks
            }
        );

        return {
            success: true,
            transactionId,
            reviewStatus: decision
        };
    });
}

async function submitReconciliation(pool, input, userId) {
    userId = validId(userId);

    const date = validateDate(input.reconciliationDate);
    const physical = toKobo(input.physicalBalance);
    const remarks = cleanRemarks(input.remarks);

    if (physical < 0n) {
        throw treasuryError(
            "Physical cash cannot be negative."
        );
    }

    const today = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());

    if (date > today) {
        throw treasuryError(
            "Future reconciliation dates are not allowed."
        );
    }

    return atomic(pool, async c => {
        await assertRole(c, userId, ["Treasurer"]);

        const period = await lockOpenPeriod(c, date);

        const custody = await lockCustodyAccount(
            c, "TREASURY"
        );

        if (String(custody.custodian_user_id) !== userId) {
            throw treasuryError(
                "Only the assigned Treasurer may reconcile cash.",
                403
            );
        }

        const book = await getCashBalance(
            c, custody.coa_account_id, date
        );

        const variance = physical - book;

        if (variance !== 0n && !remarks) {
            throw treasuryError(
                "Explain the difference between physical and book cash."
            );
        }

        const [existing] = await c.query(`
            SELECT reconciliation_id, status
            FROM cash_reconciliations
            WHERE custody_id = ?
              AND reconciliation_date = ?
              AND status IN ('submitted', 'verified', 'queried')
            FOR UPDATE
        `, [custody.custody_id, date]);

        if (existing.some(r => r.status === "verified")) {
            throw treasuryError(
                "A verified reconciliation already exists for this date.",
                409
            );
        }

        await c.query(`
            UPDATE cash_reconciliations
            SET status = 'superseded'
            WHERE custody_id = ?
              AND reconciliation_date = ?
              AND status IN ('submitted', 'queried')
        `, [custody.custody_id, date]);

        const [result] = await c.query(`
            INSERT INTO cash_reconciliations (
                custody_id,
                period_id,
                reconciliation_date,
                book_balance,
                physical_balance,
                status,
                remarks,
                submitted_by
            )
            VALUES (?, ?, ?, ?, ?, 'submitted', ?, ?)
        `, [
            custody.custody_id,
            period.period_id,
            date,
            fromKobo(book),
            fromKobo(physical),
            remarks,
            userId
        ]);

        const data = {
            reconciliationId: result.insertId,
            bookBalance: fromKobo(book),
            physicalBalance: fromKobo(physical),
            variance: fromKobo(variance),
            status: "submitted"
        };

        await audit(
            c, userId,
            "cash_reconciliation_submitted",
            "cash_reconciliation",
            result.insertId,
            data
        );

        return { success: true, ...data };
    });
}

async function verifyReconciliation(pool, reconciliationId, input, userId) {
    reconciliationId = validId(reconciliationId);
    userId = validId(userId);

    const decision = input.decision;

    if (!["verified", "queried"].includes(decision)) {
        throw treasuryError("Invalid verification decision.");
    }

    const remarks = cleanRemarks(
        input.remarks,
        decision === "queried"
    );

    return atomic(pool, async c => {
        await assertRole(c, userId, ["Financial Secretary"]);

        // Lock the cooperative period before cash custody.
        const [[candidate]] = await c.query(`
            SELECT
                period_id,
                DATE_FORMAT(
                    reconciliation_date, '%Y-%m-%d'
                ) AS date_text
            FROM cash_reconciliations
            WHERE reconciliation_id = ?
        `, [reconciliationId]);

        if (!candidate) {
            throw treasuryError(
                "Reconciliation not found.", 404
            );
        }

        const period = await lockOpenPeriod(
            c, candidate.date_text
        );

        if (
            String(period.period_id) !==
            String(candidate.period_id)
        ) {
            throw treasuryError(
                "Reconciliation period does not match its date.",
                409,
                "RECONCILIATION_PERIOD_MISMATCH"
            );
        }

        const custody = await lockCustodyAccount(
            c, "TREASURY"
        );

        const [[record]] = await c.query(`
            SELECT *,
                DATE_FORMAT(
                    reconciliation_date, '%Y-%m-%d'
                ) AS date_text
            FROM cash_reconciliations
            WHERE reconciliation_id = ?
              AND custody_id = ?
            FOR UPDATE
        `, [reconciliationId, custody.custody_id]);

        if (!record) {
            throw treasuryError(
                "Reconciliation not found.", 404
            );
        }

        if (
            String(record.period_id) !==
                String(period.period_id) ||
            record.date_text !== candidate.date_text
        ) {
            throw treasuryError(
                "Reconciliation period changed during verification.",
                409,
                "RECONCILIATION_PERIOD_MISMATCH"
            );
        }

        if (record.status !== "submitted") {
            throw treasuryError(
                "Only submitted reconciliations may be verified.",
                409
            );
        }

        if (String(record.submitted_by) === userId) {
            throw treasuryError(
                "You cannot verify your own reconciliation.",
                403
            );
        }

        if (decision === "verified") {
            const currentBook = await getCashBalance(
                c,
                custody.coa_account_id,
                record.date_text
            );

            if (currentBook !== toKobo(record.book_balance)) {
                throw treasuryError(
                    "The ledger has changed. Request a fresh reconciliation.",
                    409,
                    "RECONCILIATION_OUTDATED"
                );
            }

            if (toKobo(record.variance) !== 0n) {
                throw treasuryError(
                    "Resolve the cash variance before verification.",
                    409,
                    "UNRESOLVED_VARIANCE"
                );
            }
        }

        await c.query(`
            UPDATE cash_reconciliations
            SET status = ?,
                verified_by = ?,
                verified_at = CURRENT_TIMESTAMP,
                verification_remarks = ?
            WHERE reconciliation_id = ?
        `, [
            decision, userId, remarks, reconciliationId
        ]);

        await audit(
            c, userId,
            "cash_reconciliation_reviewed",
            "cash_reconciliation",
            reconciliationId,
            { decision, remarks }
        );

        return {
            success: true,
            reconciliationId,
            status: decision
        };
    });
}

module.exports = {
    reviewTransaction,
    submitReconciliation,
    verifyReconciliation
};
