ALTER TABLE member_portal_accounts
    ADD COLUMN transaction_pin_hash VARCHAR(255) NULL,
    ADD COLUMN pin_failed_attempts INT NOT NULL DEFAULT 0,
    ADD COLUMN pin_locked_until DATETIME NULL,
    ADD COLUMN transaction_pin_changed_at DATETIME NULL;

ALTER TABLE financing_applications
    MODIFY COLUMN status ENUM('draft','awaiting_guarantors','guarantor_declined','submitted','under_review','approved','rejected','cancelled') NOT NULL DEFAULT 'draft',
    ADD COLUMN requires_guarantors TINYINT(1) NOT NULL DEFAULT 0;

CREATE TABLE IF NOT EXISTS loan_application_guarantors (
    loan_application_guarantor_id BIGINT NOT NULL AUTO_INCREMENT,
    application_id BIGINT NOT NULL,
    guarantor_member_id BIGINT NOT NULL,
    guarantor_position TINYINT UNSIGNED NOT NULL,
    status ENUM('pending','accepted','declined','released') NOT NULL DEFAULT 'pending',
    liability_declaration VARCHAR(500) NOT NULL,
    requested_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    responded_at DATETIME NULL,
    response_ip VARCHAR(45) NULL,
    response_user_agent VARCHAR(255) NULL,
    PRIMARY KEY (loan_application_guarantor_id),
    UNIQUE KEY uq_application_guarantor (application_id, guarantor_member_id),
    UNIQUE KEY uq_application_position (application_id, guarantor_position),
    KEY idx_guarantor_pending (guarantor_member_id, status),
    CONSTRAINT fk_lag_application FOREIGN KEY (application_id) REFERENCES financing_applications(application_id),
    CONSTRAINT fk_lag_member FOREIGN KEY (guarantor_member_id) REFERENCES members(member_id),
    CONSTRAINT chk_lag_position CHECK (guarantor_position IN (1, 2))
) ENGINE=InnoDB;
