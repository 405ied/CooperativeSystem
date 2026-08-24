CREATE TABLE IF NOT EXISTS member_contribution_instructions (
    instruction_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    member_id BIGINT NOT NULL,
    loan_payment DECIMAL(15,2) NOT NULL DEFAULT 0,
    business_payment DECIMAL(15,2) NOT NULL DEFAULT 0,
    target_savings DECIMAL(15,2) NOT NULL DEFAULT 0,
    ordinary_savings DECIMAL(15,2) NOT NULL DEFAULT 0,
    status ENUM('active', 'paused') NOT NULL DEFAULT 'active',
    authorized_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (instruction_id),
    UNIQUE KEY uq_member_contribution_instruction (member_id),
    CONSTRAINT fk_contribution_instruction_member
        FOREIGN KEY (member_id) REFERENCES members(member_id)
) ENGINE=InnoDB;
