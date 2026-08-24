ALTER TABLE pending_member_deposits
    ADD COLUMN protected_amount DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER amount,
    ADD COLUMN distributable_amount DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER protected_amount,
    ADD COLUMN compulsory_allocations JSON NULL AFTER distributable_amount;
