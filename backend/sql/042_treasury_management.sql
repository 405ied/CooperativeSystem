
-- Migration 042: Treasury Management
-- NIS Al-Ameen Cooperative Management System
-- Schema preparation only.
-- No opening balances or financial journals are created.

CREATE TABLE IF NOT EXISTS cash_custody_accounts (
    custody_id BIGINT NOT NULL AUTO_INCREMENT,
    custody_code VARCHAR(30) NOT NULL,
    custody_name VARCHAR(120) NOT NULL,
    custody_type ENUM('treasury','transport') NOT NULL,
    custodian_user_id BIGINT NULL,
    coa_account_id INT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (custody_id),
    UNIQUE KEY uq_custody_code (custody_code),
    UNIQUE KEY uq_custody_gl (coa_account_id),

    FOREIGN KEY (custodian_user_id)
        REFERENCES users(user_id),

    FOREIGN KEY (coa_account_id)
        REFERENCES chart_of_accounts(account_id)
);

CREATE TABLE IF NOT EXISTS treasury_expense_categories (
    category_id INT NOT NULL AUTO_INCREMENT,
    category_code VARCHAR(30) NOT NULL,
    category_name VARCHAR(120) NOT NULL,
    coa_account_id INT NOT NULL,
    is_active BOOLEAN NOT NULL DEFAULT TRUE,

    PRIMARY KEY (category_id),
    UNIQUE KEY uq_treasury_category (category_code),

    FOREIGN KEY (coa_account_id)
        REFERENCES chart_of_accounts(account_id)
);

CREATE TABLE IF NOT EXISTS treasury_transactions (
    transaction_id BIGINT NOT NULL AUTO_INCREMENT,
    transaction_reference VARCHAR(60) NOT NULL,
    custody_id BIGINT NOT NULL,
    period_id INT NOT NULL,
    transaction_date DATE NOT NULL,

    transaction_type ENUM(
        'bank_withdrawal',
        'cash_receipt',
        'expense',
        'bank_return',
        'opening_balance',
        'reversal'
    ) NOT NULL,

    direction ENUM('in','out') NOT NULL,
    amount DECIMAL(18,2) NOT NULL,

    bank_account_id INT NULL,
    category_id INT NULL,
    counterparty VARCHAR(150) NULL,
    description VARCHAR(500) NOT NULL,
    external_reference VARCHAR(120) NULL,
    evidence_reference VARCHAR(255) NULL,

    journal_id BIGINT NOT NULL,
    reversal_of_transaction_id BIGINT NULL,

    review_status ENUM(
        'pending',
        'reviewed',
        'queried'
    ) NOT NULL DEFAULT 'pending',

    created_by BIGINT NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (transaction_id),
    UNIQUE KEY uq_treasury_reference
        (transaction_reference),
    UNIQUE KEY uq_treasury_journal
        (journal_id),
    UNIQUE KEY uq_treasury_reversal
        (reversal_of_transaction_id),

    KEY idx_treasury_custody_date
        (custody_id, transaction_date),

    KEY idx_treasury_period
        (period_id),

    CONSTRAINT chk_treasury_amount
        CHECK (amount > 0),

    CONSTRAINT chk_treasury_direction
        CHECK (
            (transaction_type IN (
                'bank_withdrawal',
                'cash_receipt',
                'opening_balance'
            ) AND direction = 'in')
            OR
            (transaction_type IN (
                'expense',
                'bank_return'
            ) AND direction = 'out')
            OR transaction_type = 'reversal'
        ),

    CONSTRAINT chk_treasury_bank
        CHECK (
            transaction_type NOT IN (
                'bank_withdrawal','bank_return'
            )
            OR bank_account_id IS NOT NULL
        ),

    CONSTRAINT chk_treasury_expense
        CHECK (
            transaction_type <> 'expense'
            OR category_id IS NOT NULL
        ),

    CONSTRAINT chk_treasury_reversal
        CHECK (
            (transaction_type = 'reversal'
                AND reversal_of_transaction_id IS NOT NULL)
            OR
            (transaction_type <> 'reversal'
                AND reversal_of_transaction_id IS NULL)
        ),

    FOREIGN KEY (custody_id)
        REFERENCES cash_custody_accounts(custody_id),

    FOREIGN KEY (period_id)
        REFERENCES cooperative_periods(period_id),

    FOREIGN KEY (bank_account_id)
        REFERENCES bank_accounts(bank_account_id),

    FOREIGN KEY (category_id)
        REFERENCES treasury_expense_categories(category_id),

    FOREIGN KEY (journal_id)
        REFERENCES journal_entries(journal_id),

    FOREIGN KEY (created_by)
        REFERENCES users(user_id),

    FOREIGN KEY (reversal_of_transaction_id)
        REFERENCES treasury_transactions(transaction_id)
);

CREATE TABLE IF NOT EXISTS treasury_transaction_reviews (
    review_id BIGINT NOT NULL AUTO_INCREMENT,
    transaction_id BIGINT NOT NULL,
    reviewed_by BIGINT NOT NULL,

    decision ENUM(
        'reviewed',
        'queried'
    ) NOT NULL,

    remarks VARCHAR(500) NULL,
    reviewed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (review_id),

    FOREIGN KEY (transaction_id)
        REFERENCES treasury_transactions(transaction_id),

    FOREIGN KEY (reviewed_by)
        REFERENCES users(user_id)
);

CREATE TABLE IF NOT EXISTS cash_reconciliations (
    reconciliation_id BIGINT NOT NULL AUTO_INCREMENT,
    custody_id BIGINT NOT NULL,
    period_id INT NOT NULL,
    reconciliation_date DATE NOT NULL,

    book_balance DECIMAL(18,2) NOT NULL,
    physical_balance DECIMAL(18,2) NOT NULL,

    variance DECIMAL(18,2)
        GENERATED ALWAYS AS (
            physical_balance - book_balance
        ) STORED,

    status ENUM(
        'submitted',
        'verified',
        'queried',
        'superseded'
    ) NOT NULL DEFAULT 'submitted',

    remarks VARCHAR(500) NULL,
    submitted_by BIGINT NOT NULL,
    submitted_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,

    verified_by BIGINT NULL,
    verified_at DATETIME NULL,
    verification_remarks VARCHAR(500) NULL,

    PRIMARY KEY (reconciliation_id),

    KEY idx_reconciliation_period
        (custody_id, period_id, status),

    CONSTRAINT chk_physical_balance
        CHECK (physical_balance >= 0),

    FOREIGN KEY (custody_id)
        REFERENCES cash_custody_accounts(custody_id),

    FOREIGN KEY (period_id)
        REFERENCES cooperative_periods(period_id),

    FOREIGN KEY (submitted_by)
        REFERENCES users(user_id),

    FOREIGN KEY (verified_by)
        REFERENCES users(user_id)
);
