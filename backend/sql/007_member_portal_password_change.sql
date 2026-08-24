ALTER TABLE member_portal_accounts
    ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 1
    AFTER password_hash;
