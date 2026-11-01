let schemaReady = false;
let schemaInFlight = null;

async function ensureOpeningLiabilityRepaymentsSchema(pool) {
    if (schemaReady) return;
    if (schemaInFlight) return schemaInFlight;
    schemaInFlight = pool.query(`
        CREATE TABLE IF NOT EXISTS member_opening_liability_repayments (
            repayment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
            opening_balance_id BIGINT UNSIGNED NOT NULL,
            member_id BIGINT UNSIGNED NOT NULL,
            receipt_id BIGINT UNSIGNED NOT NULL,
            liability_type VARCHAR(40) NOT NULL,
            amount DECIMAL(15,2) NOT NULL,
            payment_date DATE NOT NULL,
            reversed_at DATETIME NULL,
            reversed_by BIGINT UNSIGNED NULL,
            created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
            PRIMARY KEY (repayment_id),
            UNIQUE KEY uq_opening_liability_receipt_type (receipt_id, liability_type),
            KEY idx_opening_liability_member_type_date (member_id, liability_type, payment_date, reversed_at),
            KEY idx_opening_liability_opening_balance (opening_balance_id)
        )
    `).then(() => {
        schemaReady = true;
    }).finally(() => {
        schemaInFlight = null;
    });
    return schemaInFlight;
}

module.exports = ensureOpeningLiabilityRepaymentsSchema;
