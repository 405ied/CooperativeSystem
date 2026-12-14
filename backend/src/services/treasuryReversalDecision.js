const { randomUUID } = require("node:crypto");

const {
    treasuryError,
    toKobo,
    fromKobo,
    validateDate,
    lockOpenPeriod,
    lockCustodyAccount,
    getCashBalance
} = require("./cashCustody");

const ENTITY_TYPE = "treasury_reversal";

const REVERSIBLE_TYPES = new Set([
    "bank_withdrawal",
    "expense",
    "bank_return"
]);

function fail(message, code, status = 409) {
    throw treasuryError(message, status, code);
}

function validId(value) {
    const id = String(value ?? "").trim();

    if (
        !/^[1-9]\d{0,18}$/.test(id) ||
        BigInt(id) > 9223372036854775807n
    ) {
        fail("Invalid record identifier.", "INVALID_ID", 400);
    }

    return id;
}

function requiredRemarks(value) {
    if (typeof value !== "string") {
        fail(
            "Decision remarks are required.",
            "REMARKS_REQUIRED",
            400
        );
    }

    const remarks = value.trim();

    if (!remarks || remarks.length > 500) {
        fail(
            "Remarks must contain 1 to 500 characters.",
            "INVALID_REMARKS",
            400
        );
    }

    return remarks;
}

function todayInNigeria() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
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

async function assertFinancialSecretary(c, userId) {
    const [rows] = await c.query(`
        SELECT u.user_id
        FROM users u
        JOIN user_roles ur
            ON ur.user_id = u.user_id
        JOIN roles r
            ON r.role_id = ur.role_id
        WHERE u.user_id = ?
          AND u.status = 'active'
          AND r.role_name = 'Financial Secretary'
        LIMIT 1
    `, [userId]);

    if (rows.length !== 1) {
        fail(
            "Only the Financial Secretary may decide reversal requests.",
            "REVERSAL_ACCESS_DENIED",
            403
        );
    }
}

async function loadRequest(c, requestId, lock = false) {
    const [rows] = await c.query(`
        SELECT
            trr.*,
            ar.request_reference,
            ar.current_status,
            ar.current_step,
            ar.requested_by,
            ar.entity_id AS approval_entity_id,
            DATE_FORMAT(
                trr.requested_posting_date,
                '%Y-%m-%d'
            ) AS posting_date
        FROM treasury_reversal_requests trr
        JOIN approval_requests ar
            ON ar.approval_request_id =
               trr.approval_request_id
        WHERE trr.reversal_request_id = ?
          AND ar.entity_type = 'treasury_reversal'
        ${lock ? "FOR UPDATE" : ""}
    `, [requestId]);

    if (rows.length !== 1) {
        fail(
            "Reversal request not found.",
            "REVERSAL_REQUEST_NOT_FOUND",
            404
        );
    }

    return rows[0];
}

function assertPendingRequest(request, userId) {
    if (String(request.requested_by) === userId) {
        fail(
            "You cannot decide your own reversal request.",
            "SELF_APPROVAL",
            403
        );
    }

    if (
        request.current_status !== "pending" ||
        request.reversal_transaction_id !== null
    ) {
        fail(
            "This reversal request has already been decided.",
            "REQUEST_ALREADY_DECIDED"
        );
    }

    if (
        String(request.approval_entity_id) !==
        String(request.original_transaction_id) ||
        Number(request.current_step) !== 1
    ) {
        fail(
            "Approval request integrity validation failed.",
            "INVALID_APPROVAL_LINK"
        );
    }
}

async function loadOriginal(c, transactionId, custodyId) {
    const [rows] = await c.query(`
        SELECT
            t.*,
            j.status AS journal_status,
            j.source_type AS journal_source_type,
            j.source_id AS journal_source_id,
            j.reversal_of_journal_id,
            DATE_FORMAT(
                t.transaction_date,
                '%Y-%m-%d'
            ) AS original_date,
            DATE_FORMAT(
                j.entry_date,
                '%Y-%m-%d'
            ) AS journal_date
        FROM treasury_transactions t
        JOIN journal_entries j
            ON j.journal_id = t.journal_id
        WHERE t.transaction_id = ?
          AND t.custody_id = ?
        FOR UPDATE
    `, [transactionId, custodyId]);

    if (rows.length !== 1) {
        fail(
            "Original Treasury transaction not found.",
            "TRANSACTION_NOT_FOUND",
            404
        );
    }

    return rows[0];
}

async function assertPostingDate(c, custodyId, date) {
    const [[record]] = await c.query(`
        SELECT DATE_FORMAT(
            MAX(reconciliation_date),
            '%Y-%m-%d'
        ) AS protected_date
        FROM cash_reconciliations
        WHERE custody_id = ?
          AND status = 'verified'
    `, [custodyId]);

    if (
        record.protected_date &&
        date <= record.protected_date
    ) {
        fail(
            "The posting date is protected by a verified reconciliation.",
            "RECONCILIATION_LOCKED"
        );
    }

    const [[latest]] = await c.query(`
        SELECT DATE_FORMAT(
            MAX(transaction_date),
            '%Y-%m-%d'
        ) AS latest_date
        FROM treasury_transactions
        WHERE custody_id = ?
    `, [custodyId]);

    if (latest.latest_date && date < latest.latest_date) {
        fail(
            "The reversal posting date precedes later Treasury transactions.",
            "BACKDATED_REVERSAL"
        );
    }
}

async function assertNotReversed(c, original) {
    const [transactions] = await c.query(`
        SELECT transaction_id
        FROM treasury_transactions
        WHERE reversal_of_transaction_id = ?
        LIMIT 1
    `, [original.transaction_id]);

    const [journals] = await c.query(`
        SELECT journal_id
        FROM journal_entries
        WHERE reversal_of_journal_id = ?
        LIMIT 1
    `, [original.journal_id]);

    if (transactions.length || journals.length) {
        fail(
            "The original transaction has already been reversed or has an existing reversal journal.",
            "ALREADY_REVERSED"
        );
    }
}

async function getOriginalLines(c, journalId) {
    const [lines] = await c.query(`
        SELECT
            line_id,
            account_id,
            member_id,
            description,
            debit,
            credit
        FROM journal_line_items
        WHERE journal_id = ?
        ORDER BY line_id
        FOR UPDATE
    `, [journalId]);

    if (lines.length !== 2) {
        fail(
            "The original Treasury journal must contain exactly two accounting lines.",
            "INVALID_ORIGINAL_JOURNAL"
        );
    }

    let debits = 0n;
    let credits = 0n;

    for (const line of lines) {
        const debit = toKobo(line.debit);
        const credit = toKobo(line.credit);

        if (
            debit < 0n ||
            credit < 0n ||
            (debit > 0n && credit > 0n) ||
            (debit === 0n && credit === 0n)
        ) {
            fail(
                "Invalid original accounting line.",
                "INVALID_ORIGINAL_JOURNAL"
            );
        }

        debits += debit;
        credits += credit;
    }

    if (debits !== credits || debits <= 0n) {
        fail(
            "The original journal is not balanced.",
            "UNBALANCED_ORIGINAL_JOURNAL"
        );
    }

    return { lines, debits, credits };
}

async function lockAccounts(c, lines) {
    const ids = [...new Set(
        lines.map(line => String(line.account_id))
    )];

    ids.sort((a, b) =>
        BigInt(a) < BigInt(b) ? -1 :
        BigInt(a) > BigInt(b) ? 1 : 0
    );

    const accounts = new Map();

    for (const id of ids) {
        const [[account]] = await c.query(`
            SELECT
                account_id,
                account_code,
                account_name,
                account_type,
                is_active,
                allow_posting
            FROM chart_of_accounts
            WHERE account_id = ?
            FOR UPDATE
        `, [id]);

        if (
            !account ||
            Number(account.is_active) !== 1 ||
            Number(account.allow_posting) !== 1
        ) {
            fail(
                "An original ledger account is unavailable for posting.",
                "ACCOUNT_NOT_POSTABLE"
            );
        }

        accounts.set(id, account);
    }

    return accounts;
}

async function validateOriginalAccounting(
    c,
    original,
    custody,
    journal
) {
    const amount = toKobo(original.amount);

    if (amount <= 0n || journal.debits !== amount) {
        fail(
            "Transaction amount does not agree with the original journal.",
            "ORIGINAL_AMOUNT_MISMATCH"
        );
    }

    const cashLines = journal.lines.filter(
        line =>
            String(line.account_id) ===
            String(custody.coa_account_id)
    );

    if (cashLines.length !== 1) {
        fail(
            "The original journal does not contain exactly one Treasury cash line.",
            "INVALID_CASH_LINE"
        );
    }

    const cashLine = cashLines[0];

    const counterpart = journal.lines.find(
        line => line !== cashLine
    );

    if (
        journal.lines.some(line => line.member_id !== null)
    ) {
        fail(
            "Member-linked journals require a separate correction workflow.",
            "INVALID_ORIGINAL_JOURNAL"
        );
    }

    const expectedDirection =
        original.transaction_type === "bank_withdrawal"
            ? "in"
            : "out";

    const actualDirection =
        toKobo(cashLine.debit) > 0n ? "in" : "out";

    if (
        actualDirection !== expectedDirection ||
        original.direction !== expectedDirection
    ) {
        fail(
            "Original transaction direction does not agree with its journal.",
            "INVALID_CASH_DIRECTION"
        );
    }

    if (original.transaction_type === "expense") {
        const [[category]] = await c.query(`
            SELECT coa_account_id
            FROM treasury_expense_categories
            WHERE category_id = ?
            FOR UPDATE
        `, [original.category_id]);

        if (
            !category ||
            String(category.coa_account_id) !==
            String(counterpart.account_id)
        ) {
            fail(
                "Original expense account does not agree with its category.",
                "INVALID_EXPENSE_ACCOUNT"
            );
        }
    } else {
        const [[bank]] = await c.query(`
            SELECT coa_account_id
            FROM bank_accounts
            WHERE bank_account_id = ?
            FOR UPDATE
        `, [original.bank_account_id]);

        if (
            !bank ||
            String(bank.coa_account_id) !==
            String(counterpart.account_id)
        ) {
            fail(
                "Original bank account does not agree with its journal.",
                "INVALID_BANK_ACCOUNT"
            );
        }
    }

    return {
        amount,
        cashLine,
        counterpart,
        reversalDirection:
            actualDirection === "in" ? "out" : "in"
    };
}

async function assertAvailableFunds(
    c,
    lines,
    accounts,
    custody,
    postingDate
) {
    for (const line of lines) {
        const account = accounts.get(
            String(line.account_id)
        );

        const reversalCredit = toKobo(line.debit);

        if (
            account.account_type !== "asset" ||
            reversalCredit <= 0n
        ) {
            continue;
        }

        const balanceAtDate = await getCashBalance(
            c,
            account.account_id,
            postingDate
        );

        const currentBalance = await getCashBalance(
            c,
            account.account_id
        );

        if (
            balanceAtDate < reversalCredit ||
            currentBalance < reversalCredit
        ) {
            const isTreasury =
                String(account.account_id) ===
                String(custody.coa_account_id);

            fail(
                `Insufficient funds in ${account.account_name}.`,
                isTreasury
                    ? "INSUFFICIENT_CASH"
                    : "INSUFFICIENT_BANK_FUNDS"
            );
        }
    }
}

async function recordDecision(
    c,
    request,
    userId,
    decision,
    remarks
) {
    const [updated] = await c.query(`
        UPDATE approval_requests
        SET current_status = ?
        WHERE approval_request_id = ?
          AND current_status = 'pending'
    `, [
        decision,
        request.approval_request_id
    ]);

    if (updated.affectedRows !== 1) {
        fail(
            "The request has already been decided.",
            "REQUEST_ALREADY_DECIDED"
        );
    }

    await c.query(`
        INSERT INTO approval_actions (
            approval_request_id,
            step_no,
            action,
            acted_by,
            comments
        )
        VALUES (?, 1, ?, ?, ?)
    `, [
        request.approval_request_id,
        decision,
        userId,
        remarks
    ]);
}

async function audit(
    c,
    userId,
    action,
    requestId,
    data
) {
    await c.query(`
        INSERT INTO audit_logs (
            user_id,
            action,
            entity_type,
            entity_id,
            after_data
        )
        VALUES (?, ?, ?, ?, ?)
    `, [
        userId,
        action,
        ENTITY_TYPE,
        requestId,
        JSON.stringify(data)
    ]);
}

async function rejectTreasuryReversal(
    pool,
    requestId,
    input,
    userId
) {
    requestId = validId(requestId);
    userId = validId(userId);

    const remarks = requiredRemarks(input?.remarks);

    return atomic(pool, async c => {
        await assertFinancialSecretary(c, userId);

        const custody = await lockCustodyAccount(
            c, "TREASURY"
        );

        const request = await loadRequest(
            c, requestId, true
        );

        assertPendingRequest(request, userId);

        await loadOriginal(
            c,
            request.original_transaction_id,
            custody.custody_id
        );

        await recordDecision(
            c,
            request,
            userId,
            "rejected",
            remarks
        );

        const result = {
            success: true,
            reversalRequestId: requestId,
            approvalRequestId:
                request.approval_request_id,
            status: "rejected",
            financialImpact: false,
            remarks
        };

        await audit(
            c,
            userId,
            "treasury_reversal_rejected",
            requestId,
            result
        );

        return result;
    });
}

async function approveTreasuryReversal(
    pool,
    requestId,
    input,
    userId
) {
    requestId = validId(requestId);
    userId = validId(userId);

    if (input?.financialConfirmation !== true) {
        fail(
            "Explicit financial confirmation is required.",
            "FINANCIAL_CONFIRMATION_REQUIRED",
            400
        );
    }

    const remarks = requiredRemarks(input?.remarks);

    return atomic(pool, async c => {
        await assertFinancialSecretary(c, userId);

        const preliminary = await loadRequest(
            c, requestId
        );

        assertPendingRequest(preliminary, userId);

        const postingDate = validateDate(
            preliminary.posting_date
        );

        if (postingDate > todayInNigeria()) {
            fail(
                "Future reversal posting is prohibited.",
                "FUTURE_POSTING_DATE",
                400
            );
        }

        const period = await lockOpenPeriod(
            c, postingDate
        );

        const custody = await lockCustodyAccount(
            c, "TREASURY"
        );

        const original = await loadOriginal(
            c,
            preliminary.original_transaction_id,
            custody.custody_id
        );

        const request = await loadRequest(
            c, requestId, true
        );

        assertPendingRequest(request, userId);

        if (
            request.posting_date !== postingDate ||
            String(request.original_transaction_id) !==
            String(original.transaction_id)
        ) {
            fail(
                "The request changed during approval.",
                "REQUEST_CHANGED"
            );
        }

        if (
            String(original.created_by) === userId
        ) {
            fail(
                "You cannot approve a reversal of your own original transaction.",
                "SELF_APPROVAL",
                403
            );
        }

        if (
            !REVERSIBLE_TYPES.has(
                original.transaction_type
            ) ||
            original.reversal_of_transaction_id ||
            original.reversal_of_journal_id
        ) {
            fail(
                "The original transaction cannot be reversed.",
                "TRANSACTION_NOT_REVERSIBLE"
            );
        }

        if (
            original.journal_status !== "posted" ||
            original.journal_source_type !==
                "treasury_transaction" ||
            String(original.journal_source_id) !==
                String(original.transaction_id) ||
            original.original_date !==
                original.journal_date
        ) {
            fail(
                "Original journal integrity validation failed.",
                "INVALID_ORIGINAL_JOURNAL"
            );
        }

        if (postingDate < original.original_date) {
            fail(
                "A reversal cannot precede its original transaction.",
                "INVALID_REVERSAL_DATE",
                400
            );
        }

        await assertPostingDate(
            c,
            custody.custody_id,
            postingDate
        );

        await assertNotReversed(c, original);

        const journal = await getOriginalLines(
            c, original.journal_id
        );

        const accounting =
            await validateOriginalAccounting(
                c,
                original,
                custody,
                journal
            );

        const accounts = await lockAccounts(
            c, journal.lines
        );

        const cashAccount = accounts.get(
            String(custody.coa_account_id)
        );

        const counterpartAccount = accounts.get(
            String(accounting.counterpart.account_id)
        );

        const expectedCounterpartType =
            original.transaction_type === "expense"
                ? "expense"
                : "asset";

        if (
            cashAccount.account_type !== "asset" ||
            counterpartAccount.account_type !==
                expectedCounterpartType
        ) {
            fail(
                "Original ledger account types are inconsistent.",
                "INVALID_ACCOUNT_TYPE"
            );
        }

        await assertAvailableFunds(
            c,
            journal.lines,
            accounts,
            custody,
            postingDate
        );

        const previousBalance = await getCashBalance(
            c, custody.coa_account_id
        );

        const reference = `TRV-${randomUUID()}`;

        const description =
            `Reversal of ${original.transaction_reference}`;

        const [newJournal] = await c.query(`
            INSERT INTO journal_entries (
                entry_date,
                reference_no,
                source_type,
                description,
                status,
                created_by,
                approved_by,
                reversal_of_journal_id
            )
            VALUES (?, ?, 'treasury_transaction',
                    ?, 'draft', ?, ?, ?)
        `, [
            postingDate,
            reference,
            description,
            userId,
            userId,
            original.journal_id
        ]);

        const reversalJournalId = newJournal.insertId;

        for (const line of journal.lines) {
            await c.query(`
                INSERT INTO journal_line_items (
                    journal_id,
                    account_id,
                    member_id,
                    description,
                    debit,
                    credit
                )
                VALUES (?, ?, ?, ?, ?, ?)
            `, [
                reversalJournalId,
                line.account_id,
                line.member_id,
                description,
                fromKobo(toKobo(line.credit)),
                fromKobo(toKobo(line.debit))
            ]);
        }

        const [newTransaction] = await c.query(`
            INSERT INTO treasury_transactions (
                transaction_reference,
                custody_id,
                period_id,
                transaction_date,
                transaction_type,
                direction,
                amount,
                bank_account_id,
                category_id,
                counterparty,
                description,
                external_reference,
                evidence_reference,
                journal_id,
                reversal_of_transaction_id,
                review_status,
                created_by
            )
            VALUES (
                ?, ?, ?, ?, 'reversal',
                ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
                'reviewed', ?
            )
        `, [
            reference,
            custody.custody_id,
            period.period_id,
            postingDate,
            accounting.reversalDirection,
            fromKobo(accounting.amount),
            original.bank_account_id,
            original.category_id,
            original.counterparty,
            description,
            request.request_reference,
            request.evidence_reference,
            reversalJournalId,
            original.transaction_id,
            userId
        ]);

        const reversalTransactionId =
            newTransaction.insertId;

        await c.query(`
            UPDATE journal_entries
            SET source_id = ?
            WHERE journal_id = ?
        `, [
            reversalTransactionId,
            reversalJournalId
        ]);

        await c.query(
            "CALL sp_post_journal(?, ?)",
            [reversalJournalId, userId]
        );

        const [[posted]] = await c.query(`
            SELECT status
            FROM journal_entries
            WHERE journal_id = ?
        `, [reversalJournalId]);

        if (posted?.status !== "posted") {
            fail(
                "Reversal journal posting was unsuccessful.",
                "REVERSAL_POSTING_FAILED"
            );
        }

        const newBalance = await getCashBalance(
            c, custody.coa_account_id
        );

        const expectedBalance =
            previousBalance +
            (
                accounting.reversalDirection === "in"
                    ? accounting.amount
                    : -accounting.amount
            );

        if (
            newBalance !== expectedBalance ||
            newBalance < 0n
        ) {
            fail(
                "Reversal cash balance verification failed.",
                "REVERSAL_BALANCE_MISMATCH"
            );
        }

        const [linked] = await c.query(`
            UPDATE treasury_reversal_requests
            SET reversal_transaction_id = ?
            WHERE reversal_request_id = ?
              AND reversal_transaction_id IS NULL
        `, [
            reversalTransactionId,
            requestId
        ]);

        if (linked.affectedRows !== 1) {
            fail(
                "The reversal request has already been linked.",
                "ALREADY_REVERSED"
            );
        }

        await recordDecision(
            c,
            request,
            userId,
            "approved",
            remarks
        );

        await c.query(`
            INSERT INTO treasury_transaction_reviews (
                transaction_id,
                reviewed_by,
                decision,
                remarks
            )
            VALUES (?, ?, 'reviewed', ?)
        `, [
            reversalTransactionId,
            userId,
            remarks
        ]);

        const result = {
            success: true,
            reversalRequestId: requestId,
            approvalRequestId:
                request.approval_request_id,
            originalTransactionId:
                original.transaction_id,
            originalJournalId:
                original.journal_id,
            reversalTransactionId,
            reversalJournalId,
            reference,
            postingDate,
            amount: fromKobo(accounting.amount),
            direction: accounting.reversalDirection,
            previousBalance: fromKobo(previousBalance),
            newBalance: fromKobo(newBalance),
            financialConfirmation: true,
            financialImpact: true,
            remarks,
            status: "approved"
        };

        await audit(
            c,
            userId,
            "treasury_reversal_approved",
            requestId,
            result
        );

        return result;
    });
}

module.exports = {
    approveTreasuryReversal,
    rejectTreasuryReversal
};