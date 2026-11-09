-- Apply before deploying separate compassion-loan allocation fields.
-- Existing combined instructions and authorized deposits retain their meaning.
ALTER TABLE member_contribution_instructions
    ADD COLUMN compassion_loan_payment DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER loan_payment,
    ADD COLUMN loan_allocation_mode ENUM('combined','separate') NOT NULL DEFAULT 'combined' AFTER compassion_loan_payment;
ALTER TABLE pending_member_deposits
    ADD COLUMN compassion_loan_payment DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER loan_payment,
    ADD COLUMN loan_allocation_mode ENUM('combined','separate') NOT NULL DEFAULT 'combined' AFTER compassion_loan_payment;
