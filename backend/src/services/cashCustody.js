
function treasuryError(message, status = 400, code = "TREASURY_ERROR") {
    return Object.assign(new Error(message), { status, code });
}

function toKobo(value) {
    const text = String(value ?? "").trim();

    if (!/^-?\d{1,16}(\.\d{1,2})?$/.test(text)) {
        throw treasuryError(
            "Invalid monetary amount.",
            400,
            "INVALID_AMOUNT"
        );
    }

    const negative = text.startsWith("-");
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ""] = unsigned.split(".");

    const amount =
        BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));

    return negative ? -amount : amount;
}

function fromKobo(value) {
    const amount = BigInt(value);
    const negative = amount < 0n;
    const absolute = negative ? -amount : amount;

    return (
        (negative ? "-" : "") +
        (absolute / 100n).toString() +
        "." +
        (absolute % 100n).toString().padStart(2, "0")
    );
}

function positiveAmount(value) {
    const amount = toKobo(value);

    if (amount <= 0n) {
        throw treasuryError(
            "Amount must be greater than zero.",
            400,
            "INVALID_AMOUNT"
        );
    }

    return amount;
}

function validateDate(value) {
    const date = String(value || "");

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        throw treasuryError("A valid transaction date is required.");
    }

    const parsed = new Date(date + "T00:00:00Z");

    if (
        !Number.isFinite(parsed.getTime()) ||
        parsed.toISOString().slice(0, 10) !== date
    ) {
        throw treasuryError("Invalid transaction date.");
    }

    return date;
}

async function lockOpenPeriod(connection, transactionDate) {
    const date = validateDate(transactionDate);

    const [rows] = await connection.query(`
        SELECT period_id, period_name, status
        FROM cooperative_periods
        WHERE ? BETWEEN start_date AND end_date
        FOR UPDATE
    `, [date]);

    if (rows.length !== 1 || rows[0].status !== "open") {
        throw treasuryError(
            "The transaction must belong to one open cooperative period.",
            409,
            "TREASURY_PERIOD_CLOSED"
        );
    }

    return rows[0];
}

async function lockCustodyAccount(connection, custodyCode) {
    const [rows] = await connection.query(`
        SELECT
            c.custody_id,
            c.custody_code,
            c.custody_name,
            c.custody_type,
            c.custodian_user_id,
            c.coa_account_id,
            a.account_code
        FROM cash_custody_accounts c
        JOIN chart_of_accounts a
            ON a.account_id = c.coa_account_id
        WHERE c.custody_code = ?
          AND c.is_active = 1
          AND a.is_active = 1
          AND a.allow_posting = 1
          AND a.account_type = 'asset'
        FOR UPDATE
    `, [custodyCode]);

    if (rows.length !== 1) {
        throw treasuryError(
            "Active cash custody account not found.",
            409,
            "CUSTODY_NOT_CONFIGURED"
        );
    }

    return rows[0];
}

async function getCashBalance(connection, accountId, asOfDate = null) {
    const parameters = [accountId];

    let dateFilter = "";

    if (asOfDate !== null) {
        dateFilter = "AND j.entry_date <= ?";
        parameters.push(validateDate(asOfDate));
    }

    const [[row]] = await connection.query(`
        SELECT COALESCE(
            SUM(l.debit - l.credit), 0
        ) AS balance
        FROM journal_line_items l
        JOIN journal_entries j
            ON j.journal_id = l.journal_id
        WHERE l.account_id = ?
          AND (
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
          ${dateFilter}
    `, parameters);

    return toKobo(row.balance);
}

function assertSufficientCash(balance, amount) {
    if (amount > balance) {
        throw treasuryError(
            "Insufficient cash at hand for this transaction.",
            409,
            "INSUFFICIENT_CASH"
        );
    }
}

module.exports = {
    treasuryError,
    toKobo,
    fromKobo,
    positiveAmount,
    validateDate,
    lockOpenPeriod,
    lockCustodyAccount,
    getCashBalance,
    assertSufficientCash
};
