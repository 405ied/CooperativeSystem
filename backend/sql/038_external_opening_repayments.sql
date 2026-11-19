ALTER TABLE member_contribution_instructions ADD COLUMN external_business_payment DECIMAL(15,2) NOT NULL DEFAULT 0;
ALTER TABLE pending_member_deposits ADD COLUMN external_business_payment DECIMAL(15,2) NOT NULL DEFAULT 0;
ALTER TABLE opening_debt_schedules MODIFY COLUMN liability_type ENUM('normal_loan','compassion_loan','internal_business','external_business') NOT NULL;
