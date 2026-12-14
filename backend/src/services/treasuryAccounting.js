
const {
    treasuryError,
    positiveAmount,
    fromKobo,
    validateDate,
    lockOpenPeriod,
    lockCustodyAccount,
    getCashBalance,
    assertSufficientCash
} = require("./cashCustody");

const crypto = require("node:crypto");

const ALLOWED_TYPES = [
    "bank_withdrawal",
    "expense",
    "bank_return"
];

function generateReference() {
    return "TRY-" + crypto.randomUUID();
}

function requiredText(value, field, maxLength) {
    const text = String(value ?? "").trim();

    if (!text || text.length > maxLength) {
        throw treasuryError(`Invalid ${field}.`);
    }

    return text;
}

function optionalText(value, field, maxLength) {
    if (value === null || value === undefined || value === "") {
        return null;
    }

    return requiredText(value, field, maxLength);
}

function validateId(value, field) {
    const id = String(value ?? "");

    if (!/^[1-9]\d*$/.test(id)) {
        throw treasuryError(`Invalid ${field}.`);
    }

    return id;
}

async function getBankAccount(connection, bankAccountId) {
    const [rows] = await connection.query(`
        SELECT
            b.bank_account_id,
            b.account_name,
            b.coa_account_id,
            a.account_code
        FROM bank_accounts b
        JOIN chart_of_accounts a
            ON a.account_id = b.coa_account_id
        WHERE b.bank_account_id = ?
          AND b.is_active = 1
          AND a.is_active = 1
          AND a.allow_posting = 1
          AND a.account_type = 'asset'
        FOR UPDATE
    `, [validateId(bankAccountId, "bank account")]);

    if (rows.length !== 1) {
        throw treasuryError(
            "Active bank account not found.",
            409,
            "BANK_NOT_CONFIGURED"
        );
    }

    return rows[0];
}

async function getExpenseCategory(connection, categoryId) {
    const [rows] = await connection.query(`
        SELECT
            c.category_id,
            c.category_name,
            c.coa_account_id
        FROM treasury_expense_categories c
        JOIN chart_of_accounts a
            ON a.account_id = c.coa_account_id
        WHERE c.category_id = ?
          AND c.is_active = 1
          AND a.is_active = 1
          AND a.allow_posting = 1
          AND a.account_type = 'expense'
        FOR UPDATE
    `, [validateId(categoryId, "expense category")]);

    if (rows.length !== 1) {
        throw treasuryError(
            "Active expenditure category not found.",
            409,
            "CATEGORY_NOT_CONFIGURED"
        );
    }

    return rows[0];
}

async function assertChronologicalPosting(
    connection,
    custodyId,
    transactionDate
) {
    const [[row]] = await connection.query(`
        SELECT DATE_FORMAT(
            MAX(transaction_date), '%Y-%m-%d'
        ) AS latest_date
        FROM treasury_transactions
        WHERE custody_id = ?
    `, [custodyId]);

    if (row.latest_date && transactionDate < row.latest_date) {
        throw treasuryError(
            "Backdated posting requires a controlled accounting review.",
            409,
            "BACKDATED_TRANSACTION"
        );
    }
}

async function createTreasuryTransaction(pool, input, userId) {
    userId = validateId(userId, "user");

    const type = input.transactionType;

    if (!ALLOWED_TYPES.includes(type)) {
        throw treasuryError("Unsupported transaction type.");
    }

    const amount = positiveAmount(input.amount);
    const decimalAmount = fromKobo(amount);
    const date = validateDate(input.transactionDate);

    const description = requiredText(
        input.description, "description", 255
    );

    const counterparty = optionalText(
        input.counterparty, "counterparty", 150
    );

    const externalReference = optionalText(
        input.externalReference, "external reference", 120
    );

    const evidenceReference = optionalText(
        input.evidenceReference, "evidence reference", 255
    );

    const reference = input.transactionReference
        ? requiredText(
            input.transactionReference,
            "transaction reference",
            60
        )
        : generateReference();

    const nigeriaToday = new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());

    if (date > nigeriaToday) {
        throw treasuryError("Future-dated transactions are not allowed.");
    }

    const connection = await pool.getConnection();

    try {
        await connection.query(
            "SET TRANSACTION ISOLATION LEVEL READ COMMITTED"
        );

        await connection.beginTransaction();

        const period = await lockOpenPeriod(connection, date);

        const custody = await lockCustodyAccount(
            connection,
            "TREASURY"
        );

        if (String(custody.custodian_user_id) !== userId) {
            throw treasuryError(
                "Only the assigned Treasurer may record this transaction.",
                403,
                "INVALID_CUSTODIAN"
            );
        }

        const [existing] = await connection.query(`
            SELECT transaction_id
            FROM treasury_transactions
            WHERE transaction_reference = ?
        `, [reference]);

        if (existing.length) {
            throw treasuryError(
                "This transaction reference already exists.",
                409,
                "DUPLICATE_TRANSACTION"
            );
        }

        await assertChronologicalPosting(
            connection,
            custody.custody_id,
            date
        );

const [verifiedReconciliations] = await connection.query(`
    SELECT reconciliation_id
    FROM cash_reconciliations
    WHERE custody_id = ?
      AND status = 'verified'
      AND reconciliation_date >= ?
    LIMIT 1
    FOR UPDATE
`, [custody.custody_id, date]);

if (verifiedReconciliations.length > 0) {
    throw treasuryError(
        "This transaction would affect a verified cash reconciliation.",
        409,
        "RECONCILIATION_LOCKED"
    );
}

        const balance = await getCashBalance(
            connection,
            custody.coa_account_id
        );

        let debitAccount;
        let creditAccount;
        let bankAccountId = null;
        let categoryId = null;
        let direction;

        if (type === "bank_withdrawal") {
            const bank = await getBankAccount(
                connection,
                input.bankAccountId
            );

            const bankBalance = await getCashBalance(
                connection,
                bank.coa_account_id,
                date
            );

            if (amount > bankBalance) {
                throw treasuryError(
                    "Insufficient recorded bank balance.",
                    409,
                    "INSUFFICIENT_BANK_BALANCE"
                );
            }

            debitAccount = custody.coa_account_id;
            creditAccount = bank.coa_account_id;
            bankAccountId = bank.bank_account_id;
            direction = "in";
        }

        if (type === "expense") {
            assertSufficientCash(balance, amount);

            const category = await getExpenseCategory(
                connection,
                input.categoryId
            );

            debitAccount = category.coa_account_id;
            creditAccount = custody.coa_account_id;
            categoryId = category.category_id;
            direction = "out";
        }

        if (type === "bank_return") {
            assertSufficientCash(balance, amount);

            const bank = await getBankAccount(
                connection,
                input.bankAccountId
            );

            debitAccount = bank.coa_account_id;
            creditAccount = custody.coa_account_id;
            bankAccountId = bank.bank_account_id;
            direction = "out";
        }

        if (String(debitAccount) === String(creditAccount)) {
            throw treasuryError(
                "Debit and credit accounts must be different."
            );
        }

        const [journal] = await connection.query(`
            INSERT INTO journal_entries (
                entry_date,
                reference_no,
                source_type,
                description,
                status,
                created_by
            )
            VALUES (?, ?, 'treasury_transaction', ?, 'draft', ?)
        `, [date, reference, description, userId]);

        const journalId = journal.insertId;

        await connection.query(`
            INSERT INTO journal_line_items (
                journal_id,
                account_id,
                description,
                debit,
                credit
            )
            VALUES
                (?, ?, ?, ?, 0),
                (?, ?, ?, 0, ?)
        `, [
            journalId,
            debitAccount,
            description,
            decimalAmount,
            journalId,
            creditAccount,
            description,
            decimalAmount
        ]);

        const [transaction] = await connection.query(`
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
                review_status,
                created_by
            )
            VALUES (
                ?, ?, ?, ?, ?, ?, ?, ?, ?,
                ?, ?, ?, ?, ?, 'pending', ?
            )
        `, [
            reference,
            custody.custody_id,
            period.period_id,
            date,
            type,
            direction,
            decimalAmount,
            bankAccountId,
            categoryId,
            counterparty,
            description,
            externalReference,
            evidenceReference,
            journalId,
            userId
        ]);

        await connection.query(`
            UPDATE journal_entries
            SET source_id = ?
            WHERE journal_id = ?
        `, [transaction.insertId, journalId]);

        await connection.query(
            "CALL sp_post_journal(?, ?)",
            [journalId, userId]
        );

        const newBalance = await getCashBalance(
            connection,
            custody.coa_account_id
        );

        await connection.query(`
            INSERT INTO audit_logs (
                user_id,
                action,
                entity_type,
                entity_id,
                after_data
            )
            VALUES (
                ?,
                'treasury_transaction_created',
                'treasury_transaction',
                ?,
                ?
            )
        `, [
            userId,
            transaction.insertId,
            JSON.stringify({
                reference,
                transactionType: type,
                amount: decimalAmount,
                journalId,
                periodId: period.period_id,
                previousBalance: fromKobo(balance),
                newBalance: fromKobo(newBalance)
            })
        ]);

        await connection.commit();

        return {
            success: true,
            transactionId: transaction.insertId,
            transactionReference: reference,
            journalId,
            transactionType: type,
            amount: decimalAmount,
            cashBalance: fromKobo(newBalance),
            reviewStatus: "pending"
        };

    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = {
    createTreasuryTransaction
};
