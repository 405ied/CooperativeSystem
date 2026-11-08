// All ledger writers must use the caller's transaction and this service.
// Parent-member locks serialize even the first posting to an empty account.
const MAX_KOBO = 2000000n;
class FinancialValidationError extends Error {
    constructor(message, code = "SHARE_CAPITAL_LIMIT") {
        super(message); this.code = code; this.status = 409;
    }
}
function kobo(value) {
    const text = String(value ?? "0");
    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
        throw new FinancialValidationError("Amounts must be non-negative numbers with at most two decimal places.", "INVALID_AMOUNT");
    }
    const [whole, fraction = ""] = text.split(".");
    const result = BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
    if (result > 999999999999999999n) throw new FinancialValidationError("Amount is too large.", "INVALID_AMOUNT");
    return result;
}
const naira = value => `${value / 100n}.${String(value % 100n).padStart(2, "0")}`;
const isShares = row => row.category === "share_capital" || ["SHARE", "SHARES"].includes(row.code);
async function lockMembers(connection, memberIds) {
    const ids = [...new Set(memberIds.map(Number))].sort((a, b) => a - b);
    for (const id of ids) {
        if (!Number.isSafeInteger(id) || id <= 0) throw new FinancialValidationError("Invalid member.", "INVALID_MEMBER");
        const [rows] = await connection.query("SELECT member_id FROM members WHERE member_id = ? FOR UPDATE", [id]);
        if (!rows.length) throw new FinancialValidationError("Member does not exist.", "INVALID_MEMBER");
    }
}
async function shareBalance(connection, memberId, locking = false) {
    // Locking reads see the latest committed ledger under REPEATABLE READ,
    // including updates committed after this transaction's earlier reads.
    // Shared metadata locks avoid taking an exclusive lock on the account-type
    // rows common to every member, while still seeing newly committed accounts.
    const [accounts] = await connection.query(`SELECT ma.member_account_id
        FROM member_accounts ma JOIN member_account_types mat USING (account_type_id)
        WHERE ma.member_id = ? AND (mat.category = 'share_capital' OR mat.code IN ('SHARE', 'SHARES'))
        ${locking ? "FOR SHARE" : ""}`, [memberId]);
    if (!accounts.length) return 0n;
    const [rows] = await connection.query(`SELECT mle.direction, mle.amount
        FROM member_ledger_entries mle WHERE mle.member_account_id IN (?)
        ${locking ? "FOR UPDATE" : ""}`, [accounts.map(account => account.member_account_id)]);
    return rows.reduce((sum, row) => sum + (row.direction === "credit" ? kobo(row.amount) : -kobo(row.amount)), 0n);
}
function checkLimit(current, delta) {
    if (current + delta > MAX_KOBO && delta >= 0n) {
        throw new FinancialValidationError("Share capital would exceed the ₦20,000 cumulative limit. Refresh the balance and reduce the amount.");
    }
}
async function validateOpeningShares(connection, memberId, amount) {
    await lockMembers(connection, [memberId]);
    const delta = kobo(amount);
    if (delta > MAX_KOBO) checkLimit(0n, delta);
    checkLimit(await shareBalance(connection, memberId, true), delta);
}
async function postLedgerEntries(connection, entries) {
    if (!entries.length) return;
    const amounts = entries.map(entry => {
        if (!["credit", "debit"].includes(entry.direction)) throw new FinancialValidationError("Invalid ledger direction.", "INVALID_DIRECTION");
        const amount = kobo(entry.amount);
        if (amount <= 0n) throw new FinancialValidationError("Ledger amounts must be positive.", "INVALID_AMOUNT");
        return amount;
    });
    const accountIds = [...new Set(entries.map(entry => entry.accountId))];
    const [accounts] = await connection.query(`SELECT ma.member_account_id, ma.member_id, mat.code, mat.category
        FROM member_accounts ma JOIN member_account_types mat USING (account_type_id)
        WHERE ma.member_account_id IN (?)`, [accountIds]);
    const byId = new Map(accounts.map(account => [String(account.member_account_id), account]));
    for (const entry of entries) if (!byId.has(String(entry.accountId))) throw new FinancialValidationError("Member account does not exist.", "INVALID_ACCOUNT");
    await lockMembers(connection, accounts.map(account => account.member_id));
    const deltas = new Map();
    entries.forEach((entry, index) => {
        const account = byId.get(String(entry.accountId));
        if (isShares(account)) deltas.set(account.member_id, (deltas.get(account.member_id) || 0n) + (entry.direction === "credit" ? amounts[index] : -amounts[index]));
    });
    for (const [memberId, delta] of deltas) checkLimit(await shareBalance(connection, memberId, true), delta);
    // Validate the entire batch before inserting either side of a transfer.
    for (const [index, entry] of entries.entries()) {
        await connection.query(`INSERT INTO member_ledger_entries
            (member_account_id,transaction_date,value_date,direction,amount,reference_no,source_type,source_id,narration)
            VALUES (?,COALESCE(?,NOW()),COALESCE(?,CURDATE()),?,?,?,?,?,?)`,
        [entry.accountId, entry.transactionDate || null, entry.valueDate || null, entry.direction,
            naira(amounts[index]), entry.reference, entry.sourceType, entry.sourceId, entry.narration]);
    }
}
module.exports = { MAX_KOBO, FinancialValidationError, kobo, naira, isShares, lockMembers, shareBalance, checkLimit, validateOpeningShares, postLedgerEntries };
