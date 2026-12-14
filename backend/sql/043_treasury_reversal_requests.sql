-- Migration 043
-- Controlled Treasury Reversal Requests
-- Reuses existing approval and accounting infrastructure.

CREATE TABLE treasury_reversal_requests (
    reversal_request_id BIGINT NOT NULL AUTO_INCREMENT,

    original_transaction_id BIGINT NOT NULL,

    approval_request_id BIGINT NOT NULL,

    requested_posting_date DATE NOT NULL,

    reason VARCHAR(500) NOT NULL,

    evidence_reference VARCHAR(255) DEFAULT NULL,

    reversal_transaction_id BIGINT DEFAULT NULL,

    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (reversal_request_id),

    UNIQUE KEY uq_trr_approval (
        approval_request_id
    ),

    UNIQUE KEY uq_trr_reversal_transaction (
        reversal_transaction_id
    ),

    KEY idx_trr_original_transaction (
        original_transaction_id
    ),

    KEY idx_trr_posting_date (
        requested_posting_date
    ),

    CONSTRAINT fk_trr_original_transaction
        FOREIGN KEY (original_transaction_id)
        REFERENCES treasury_transactions(transaction_id),

    CONSTRAINT fk_trr_approval_request
        FOREIGN KEY (approval_request_id)
        REFERENCES approval_requests(approval_request_id),

    CONSTRAINT fk_trr_reversal_transaction
        FOREIGN KEY (reversal_transaction_id)
        REFERENCES treasury_transactions(transaction_id),

    CONSTRAINT chk_trr_distinct_transactions
        CHECK (
            reversal_transaction_id IS NULL
            OR reversal_transaction_id <> original_transaction_id
        ),

    CONSTRAINT chk_trr_reason
        CHECK (CHAR_LENGTH(TRIM(reason)) > 0)

) ENGINE=InnoDB
  DEFAULT CHARSET=utf8mb4
  COLLATE=utf8mb4_unicode_ci;