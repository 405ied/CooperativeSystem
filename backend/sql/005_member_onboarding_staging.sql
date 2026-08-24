CREATE TABLE IF NOT EXISTS member_onboarding_batches (
    batch_id BIGINT NOT NULL AUTO_INCREMENT,
    original_file_name VARCHAR(255) NOT NULL,
    file_sha256 CHAR(64) NOT NULL,
    status ENUM('staged', 'approved', 'rejected') NOT NULL DEFAULT 'staged',
    member_record_count INT UNSIGNED NOT NULL DEFAULT 0,
    history_record_count INT UNSIGNED NOT NULL DEFAULT 0,
    valid_count INT UNSIGNED NOT NULL DEFAULT 0,
    review_count INT UNSIGNED NOT NULL DEFAULT 0,
    invalid_count INT UNSIGNED NOT NULL DEFAULT 0,
    created_by BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    reviewed_by BIGINT NULL,
    reviewed_at TIMESTAMP NULL,
    review_notes TEXT NULL,
    PRIMARY KEY (batch_id),
    UNIQUE KEY uq_member_onboarding_file_sha256 (file_sha256),
    KEY ix_member_onboarding_status_created (status, created_at),
    CONSTRAINT fk_member_onboarding_created_by FOREIGN KEY (created_by) REFERENCES users(user_id),
    CONSTRAINT fk_member_onboarding_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES users(user_id)
) ENGINE=InnoDB;

CREATE TABLE IF NOT EXISTS member_onboarding_rows (
    row_id BIGINT NOT NULL AUTO_INCREMENT,
    batch_id BIGINT NOT NULL,
    sheet_name VARCHAR(80) NOT NULL,
    row_type VARCHAR(40) NOT NULL,
    source_row INT UNSIGNED NOT NULL,
    membership_no VARCHAR(100) NULL,
    payload_json JSON NOT NULL,
    errors_json JSON NOT NULL,
    warnings_json JSON NOT NULL,
    validation_status ENUM('valid', 'review', 'invalid') NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (row_id),
    UNIQUE KEY uq_member_onboarding_source (batch_id, sheet_name, source_row),
    KEY ix_member_onboarding_member (membership_no),
    CONSTRAINT fk_member_onboarding_row_batch FOREIGN KEY (batch_id)
        REFERENCES member_onboarding_batches(batch_id) ON DELETE RESTRICT
) ENGINE=InnoDB;

-- Intentionally no posting flag or live-table linkage. Approval confirms that
-- evidence was reviewed; a separately designed reconciliation/posting workflow
-- is required before any member or financial record can be created.
