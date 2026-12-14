const {
    treasuryError,
    toKobo,
    fromKobo,
    validateDate
} = require("./cashCustody");

async function getTreasuryCashBook(pool, input) {
    const startDate = validateDate(input.startDate);
    const endDate = validateDate(input.endDate);

    if (startDate > endDate) {
        throw treasuryError(
            "Start date must not exceed end date."
        );
    }

    const connection = await pool.getConnection();

    try {
        await connection.query(
            "SET TRANSACTION ISOLATION LEVEL REPEATABLE READ"
        );

        await connection.query(
            "START TRANSACTION WITH CONSISTENT SNAPSHOT, READ ONLY"
        );

        const [[custody]] = await connection.query(`
            SELECT
                custody_id,
                custody_name,
                coa_account_id
            FROM cash_custody_accounts
            WHERE custody_code = 'TREASURY'
              AND is_active = 1
        `);

        if (!custody) {
            throw treasuryError(
                "Treasury custody account is not configured.",
                409,
                "CUSTODY_NOT_CONFIGURED"
            );
        }

        const postedCondition = `
            (
                j.status = 'posted'
                OR (
                    j.status = 'reversed'
                    AND EXISTS (
                        SELECT 1
                        FROM journal_entries r
                        WHERE r.reversal_of_journal_id = j.journal_id
                          AND r.status = 'posted'
                    )
                )
            )
        `;

        const [[opening]] = await connection.query(`
            SELECT
                COALESCE(
                    SUM(l.debit - l.credit), 0
                ) AS balance
            FROM journal_line_items l
            JOIN journal_entries j
                ON j.journal_id = l.journal_id
            WHERE l.account_id = ?
              AND j.entry_date < ?
              AND ${postedCondition}
        `, [
            custody.coa_account_id,
            startDate
        ]);

        const [records] = await connection.query(`
            SELECT
                j.journal_id,
                j.reference_no,
                DATE_FORMAT(
                    j.entry_date, '%Y-%m-%d'
                ) AS transaction_date,
                j.description,
                j.source_type,
                j.reversal_of_journal_id,
                t.transaction_id,
                t.transaction_type,
                t.review_status,
                t.counterparty,
                c.category_name,
                b.account_name AS bank_account,
                t.reversal_of_transaction_id,
                original_t.transaction_type
                    AS original_transaction_type,
                original_t.transaction_reference
                    AS original_transaction_reference,
                DATE_FORMAT(
                    original_t.transaction_date, '%Y-%m-%d'
                ) AS original_transaction_date,
                original_t.amount
                    AS original_transaction_amount,
                original_c.category_name
                    AS original_category_name,
                original_b.account_name
                    AS original_bank_account,
                original_t.journal_id
                    AS original_journal_id,
                linked_t.transaction_id
                    AS linked_reversal_transaction_id,
                linked_t.transaction_reference
                    AS linked_reversal_reference,
                DATE_FORMAT(
                    linked_j.entry_date, '%Y-%m-%d'
                ) AS linked_reversal_date,
                linked_j.journal_id
                    AS linked_reversal_journal_id,
                SUM(l.debit) AS cash_in,
                SUM(l.credit) AS cash_out
            FROM journal_line_items l
            JOIN journal_entries j
                ON j.journal_id = l.journal_id
            LEFT JOIN treasury_transactions t
                ON t.journal_id = j.journal_id
            LEFT JOIN treasury_expense_categories c
                ON c.category_id = t.category_id
            LEFT JOIN bank_accounts b
                ON b.bank_account_id = t.bank_account_id
            LEFT JOIN treasury_transactions original_t
                ON original_t.transaction_id =
                   t.reversal_of_transaction_id
            LEFT JOIN treasury_expense_categories original_c
                ON original_c.category_id =
                   original_t.category_id
            LEFT JOIN bank_accounts original_b
                ON original_b.bank_account_id =
                   original_t.bank_account_id
            LEFT JOIN treasury_transactions linked_t
                ON linked_t.reversal_of_transaction_id =
                   t.transaction_id
               AND linked_t.transaction_type = 'reversal'
               AND linked_t.custody_id = t.custody_id
            LEFT JOIN journal_entries linked_j
                ON linked_j.journal_id = linked_t.journal_id
               AND linked_j.reversal_of_journal_id = j.journal_id
               AND linked_j.status = 'posted'
            WHERE l.account_id = ?
              AND j.entry_date BETWEEN ? AND ?
              AND ${postedCondition}
            GROUP BY
                j.journal_id,
                j.reference_no,
                j.entry_date,
                j.description,
                j.source_type,
                j.reversal_of_journal_id,
                t.transaction_id,
                t.transaction_type,
                t.review_status,
                t.counterparty,
                c.category_name,
                b.account_name,
                t.reversal_of_transaction_id,
                original_t.transaction_type,
                original_t.transaction_reference,
                original_t.transaction_date,
                original_t.amount,
                original_c.category_name,
                original_b.account_name,
                original_t.journal_id,
                linked_t.transaction_id,
                linked_t.transaction_reference,
                linked_j.entry_date,
                linked_j.journal_id
            ORDER BY
                j.entry_date ASC,
                j.journal_id ASC
        `, [
            custody.coa_account_id,
            startDate,
            endDate
        ]);

        const openingBalance = toKobo(opening.balance);

        let runningBalance = openingBalance;
        let totalCashIn = 0n;
        let totalCashOut = 0n;

        const transactions = records.map(record => {
            // Cash Book accounting traceability
            const hasForwardLink =
                record.linked_reversal_transaction_id != null;

            const validForwardLink =
                hasForwardLink &&
                record.linked_reversal_journal_id != null &&
                record.linked_reversal_date != null &&
                record.linked_reversal_date >=
                    record.transaction_date;

            const validOriginalLink =
                record.reversal_of_transaction_id != null &&
                record.original_journal_id != null &&
                record.reversal_of_journal_id != null &&
                String(record.original_journal_id) ===
                    String(record.reversal_of_journal_id) &&
                record.original_transaction_reference &&
                record.original_transaction_date &&
                record.original_transaction_date <=
                    record.transaction_date &&
                String(record.original_journal_id) !==
                    String(record.journal_id);

            let accountingStatus = "original";

            if (record.transaction_type === "reversal") {
                accountingStatus = validOriginalLink
                    ? "reversal_entry"
                    : "unverified_link";

            } else if (hasForwardLink) {
                accountingStatus = !validForwardLink
                    ? "unverified_link"
                    : record.linked_reversal_date <= endDate
                        ? "reversed"
                        : "original";

            } else if (
                record.reversal_of_journal_id != null
            ) {
                accountingStatus = "unverified_link";

            } else if (record.transaction_id == null) {
                accountingStatus = "other_entry";
            }

            const cashIn = toKobo(record.cash_in);
            const cashOut = toKobo(record.cash_out);

            totalCashIn += cashIn;
            totalCashOut += cashOut;
            runningBalance += cashIn - cashOut;

            return {
                ...record,
                accounting_status: accountingStatus,
                accounting_status_as_of: endDate,
                reversal_posted_after_period:
                    Boolean(
                        validForwardLink &&
                        record.linked_reversal_date > endDate
                    ),
                cash_in: fromKobo(cashIn),
                cash_out: fromKobo(cashOut),
                running_balance: fromKobo(runningBalance)
            };
        });

        await connection.commit();

        return {
            custodyName: custody.custody_name,
            startDate,
            endDate,
            openingBalance: fromKobo(openingBalance),
            totalCashIn: fromKobo(totalCashIn),
            totalCashOut: fromKobo(totalCashOut),
            closingBalance: fromKobo(runningBalance),
            transactionCount: transactions.length,
            transactions
        };

    } catch (error) {
        await connection.rollback();
        throw error;
    } finally {
        connection.release();
    }
}

module.exports = {
    getTreasuryCashBook
};