const bcrypt = require("bcrypt");

const PIN_PATTERN = /^\d{4,6}$/;

async function setMemberPin(connection, portalAccountId, pin) {
    if (!PIN_PATTERN.test(String(pin || ""))) {
        const error = new Error("Transaction PIN must contain 4 to 6 digits.");
        error.status = 400;
        throw error;
    }
    const hash = await bcrypt.hash(String(pin), 12);
    await connection.query(`UPDATE member_portal_accounts
        SET transaction_pin_hash = ?, transaction_pin_changed_at = NOW(),
            pin_failed_attempts = 0, pin_locked_until = NULL
        WHERE member_portal_account_id = ?`, [hash, portalAccountId]);
}

async function verifyMemberPin(connection, portalAccountId, pin) {
    const [rows] = await connection.query(`SELECT transaction_pin_hash, pin_failed_attempts, pin_locked_until
        FROM member_portal_accounts WHERE member_portal_account_id = ? FOR UPDATE`, [portalAccountId]);
    const account = rows[0];
    if (!account?.transaction_pin_hash) {
        const error = new Error("Set your transaction PIN before authorizing this request.");
        error.status = 409; error.code = "PIN_SETUP_REQUIRED"; throw error;
    }
    if (account.pin_locked_until && new Date(account.pin_locked_until) > new Date()) {
        const error = new Error("Transaction PIN is temporarily locked. Try again after 15 minutes.");
        error.status = 423; throw error;
    }
    if (!PIN_PATTERN.test(String(pin || "")) || !(await bcrypt.compare(String(pin), account.transaction_pin_hash))) {
        const attempts = Number(account.pin_failed_attempts || 0) + 1;
        await connection.query(`UPDATE member_portal_accounts SET pin_failed_attempts = ?,
            pin_locked_until = CASE WHEN ? >= 5 THEN DATE_ADD(NOW(), INTERVAL 15 MINUTE) ELSE NULL END
            WHERE member_portal_account_id = ?`, [attempts, attempts, portalAccountId]);
        const error = new Error(attempts >= 5 ? "Transaction PIN locked for 15 minutes." : "Invalid transaction PIN.");
        error.status = attempts >= 5 ? 423 : 401; throw error;
    }
    await connection.query(`UPDATE member_portal_accounts SET pin_failed_attempts = 0, pin_locked_until = NULL
        WHERE member_portal_account_id = ?`, [portalAccountId]);
}

module.exports = { PIN_PATTERN, setMemberPin, verifyMemberPin };
