-- Store historical development levy arrears separately from general liabilities.
-- Existing records default to zero and are not changed by this additive migration.
ALTER TABLE member_opening_balances
    ADD COLUMN development_levy_arrears DECIMAL(18,2) NOT NULL DEFAULT 0
    AFTER other_member_asset;
