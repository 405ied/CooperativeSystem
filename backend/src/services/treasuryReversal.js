const { randomUUID } = require("node:crypto");

const {
    treasuryError,
    validateDate,
    lockOpenPeriod,
    lockCustodyAccount
} = require("./cashCustody");

const ENTITY_TYPE = "treasury_reversal";

const REVERSIBLE_TYPES = new Set([
    "bank_withdrawal",
    "expense",
    "bank_return"
]);

function validateId(value, label) {
    const id = String(value ?? "").trim();

    if (!/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n) {
        throw treasuryError(
            `${label} must be a valid ID.`,
            400,
            "INVALID_ID"
        );
    }

    return id;
}

function requiredText(value, label, maxLength) {
    if (typeof value !== "string") {
        throw treasuryError(
            `${label} is required.`,
            400,
            "INVALID_TEXT"
        );
    }

    const text = value.trim();

    if (!text || text.length > maxLength) {
        throw treasuryError(
            `${label} must contain 1 to ${maxLength} characters.`,
            400,
            "INVALID_TEXT"
        );
    }

    return text;
}

function optionalText(value, label, maxLength) {
    if (value === undefined || value === null || value === "") {
        return null;
    }

    return requiredText(value, label, maxLength);
}

function todayInNigeria() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

async function assertActiveRole(connection, userId, roleName) {
    const [rows] = await connection.query(`
        SELECT u.user_id
        FROM users u
        JOIN user_roles ur
            ON ur.user_id = u.user_id
        JOIN roles r
            ON r.role_id = ur.role_id
        WHERE u.user_id = ?
          AND u.status = 'active'
          AND r.role_name = ?
        LIMIT 1
    `, [userId, roleName]);

    if (rows.length !== 1) {
        throw treasuryError(
            "You are not authorised to perform this operation.",
            403,
            "REVERSAL_ACCESS_DENIED"
        );
    }
}

async function assertPostingDateEligible(
    connection,
    custodyId,
    postingDate
) {
    const [[protectedDate]] = await connection.query(`
        SELECT DATE_FORMAT(
            MAX(reconciliation_date),
            '%Y-%m-%d'
        ) AS latest_verified_date
        FROM cash_reconciliations
        WHERE custody_id = ?
          AND status = 'verified'
    `, [custodyId]);

    if (
        protectedDate.latest_verified_date &&
        postingDate <= protectedDate.latest_verified_date
    ) {
        throw treasuryError(
            "The requested posting date is protected by a verified reconciliation.",
            409,
            "RECONCILIATION_LOCKED"
        );
    }

    const [[latestTransaction]] = await connection.query(`
        SELECT DATE_FORMAT(
            MAX(transaction_date),
            '%Y-%m-%d'
        ) AS latest_transaction_date
        FROM treasury_transactions
        WHERE custody_id = ?
    `, [custodyId]);

    if (
        latestTransaction.latest_transaction_date &&
        postingDate < latestTransaction.latest_transaction_date
    ) {
        throw treasuryError(
            "The requested posting date precedes the latest Treasury transaction.",
            409,
            "BACKDATED_REVERSAL"
        );
    }
}

async function requestTreasuryReversal(pool, input, userId) {
    input = input || {};

    const actorId = validateId(userId, "User");

    const originalTransactionId = validateId(
        input.originalTransactionId,
        "Original transaction"
    );

    const postingDate = input.postingDate;

    validateDate(postingDate);

    if (postingDate > todayInNigeria()) {
        throw treasuryError(
            "Future reversal posting dates are not permitted.",
            400,
            "FUTURE_POSTING_DATE"
        );
    }

    const reason = requiredText(
        input.reason,
        "Reversal reason",
        500
    );

    const evidenceReference = optionalText(
        input.evidenceReference,
        "Evidence reference",
        255
    );

    const connection = await pool.getConnection();

    try {
        await connection.query(
            "SET TRANSACTION ISOLATION LEVEL READ COMMITTED"
        );

        await connection.beginTransaction();

        await assertActiveRole(
            connection,
            actorId,
            "Treasurer"
        );

        const period = await lockOpenPeriod(
            connection,
            postingDate
        );

        const custody = await lockCustodyAccount(
            connection,
            "TREASURY"
        );

        if (
            String(custody.custodian_user_id) !== actorId
        ) {
            throw treasuryError(
                "Only the assigned Treasurer may request a reversal.",
                403,
                "INVALID_CUSTODIAN"
            );
        }

        const [originals] = await connection.query(`
            SELECT
                t.*,
                DATE_FORMAT(
                    t.transaction_date,
                    '%Y-%m-%d'
                ) AS original_date,
                j.status AS journal_status
            FROM treasury_transactions t
            JOIN journal_entries j
                ON j.journal_id = t.journal_id
            WHERE t.transaction_id = ?
              AND t.custody_id = ?
            FOR UPDATE
        `, [
            originalTransactionId,
            custody.custody_id
        ]);

        if (originals.length !== 1) {
            throw treasuryError(
                "Original Treasury transaction not found.",
                404,
                "TRANSACTION_NOT_FOUND"
            );
        }

        const original = originals[0];

        if (
            !REVERSIBLE_TYPES.has(original.transaction_type) ||
            original.reversal_of_transaction_id
        ) {
            throw treasuryError(
                "This transaction type cannot be reversed.",
                409,
                "TRANSACTION_NOT_REVERSIBLE"
            );
        }

        if (original.journal_status !== "posted") {
            throw treasuryError(
                "Only posted original transactions can be reversed.",
                409,
                "JOURNAL_NOT_POSTED"
            );
        }

        if (postingDate < original.original_date) {
            throw treasuryError(
                "A reversal cannot precede its original transaction.",
                400,
                "INVALID_REVERSAL_DATE"
            );
        }

        await assertPostingDateEligible(
            connection,
            custody.custody_id,
            postingDate
        );

        const [existingReversals] = await connection.query(`
            SELECT transaction_id
            FROM treasury_transactions
            WHERE reversal_of_transaction_id = ?
            LIMIT 1
        `, [originalTransactionId]);

        if (existingReversals.length) {
            throw treasuryError(
                "This transaction has already been reversed.",
                409,
                "ALREADY_REVERSED"
            );
        }

        const [existingRequests] = await connection.query(`
            SELECT
                trr.reversal_request_id,
                ar.current_status
            FROM treasury_reversal_requests trr
            JOIN approval_requests ar
                ON ar.approval_request_id =
                   trr.approval_request_id
            WHERE trr.original_transaction_id = ?
              AND (
                  ar.current_status IN ('pending', 'approved')
                  OR trr.reversal_transaction_id IS NOT NULL
              )
            LIMIT 1
        `, [originalTransactionId]);

        if (existingRequests.length) {
            throw treasuryError(
                "An active or completed reversal request already exists.",
                409,
                "DUPLICATE_REVERSAL_REQUEST"
            );
        }

        const reference = `TRR-${randomUUID()}`;

        const [approval] = await connection.query(`
            INSERT INTO approval_requests (
                entity_type,
                entity_id,
                request_reference,
                requested_by,
                current_status,
                current_step
            )
            VALUES (?, ?, ?, ?, 'pending', 1)
        `, [
            ENTITY_TYPE,
            originalTransactionId,
            reference,
            actorId
        ]);

        const approvalRequestId = approval.insertId;

        const [request] = await connection.query(`
            INSERT INTO treasury_reversal_requests (
                original_transaction_id,
                approval_request_id,
                requested_posting_date,
                reason,
                evidence_reference
            )
            VALUES (?, ?, ?, ?, ?)
        `, [
            originalTransactionId,
            approvalRequestId,
            postingDate,
            reason,
            evidenceReference
        ]);

        const reversalRequestId = request.insertId;

        await connection.query(`
            INSERT INTO approval_actions (
                approval_request_id,
                step_no,
                action,
                acted_by,
                comments
            )
            VALUES (?, 1, 'submitted', ?, ?)
        `, [
            approvalRequestId,
            actorId,
            reason
        ]);

        await connection.query(`
            INSERT INTO audit_logs (
                user_id,
                action,
                entity_type,
                entity_id,
                after_data
            )
            VALUES (?, ?, ?, ?, ?)
        `, [
            actorId,
            "treasury_reversal_requested",
            ENTITY_TYPE,
            reversalRequestId,
            JSON.stringify({
                reference,
                originalTransactionId,
                originalReference:
                    original.transaction_reference,
                amount: original.amount,
                postingDate,
                periodId: period.period_id,
                reason,
                evidenceReference,
                status: "pending"
            })
        ]);

        await connection.commit();

        return {
            success: true,
            reversalRequestId,
            approvalRequestId,
            reference,
            originalTransactionId,
            amount: original.amount,
            postingDate,
            status: "pending",
            financialImpact: false
        };

    } catch (error) {
        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }
}

module.exports = {
    requestTreasuryReversal
};