ALTER TABLE member_onboarding_batches
    MODIFY COLUMN status ENUM('staged', 'approved', 'rejected', 'posted') NOT NULL DEFAULT 'staged',
    ADD COLUMN posted_by BIGINT NULL AFTER reviewed_by,
    ADD COLUMN posted_at TIMESTAMP NULL AFTER posted_by,
    ADD COLUMN posted_member_count INT UNSIGNED NOT NULL DEFAULT 0 AFTER invalid_count,
    ADD CONSTRAINT fk_member_onboarding_posted_by FOREIGN KEY (posted_by) REFERENCES users(user_id);

ALTER TABLE member_onboarding_rows
    ADD COLUMN created_member_id BIGINT NULL AFTER membership_no,
    ADD KEY ix_member_onboarding_created_member (created_member_id),
    ADD CONSTRAINT fk_member_onboarding_created_member FOREIGN KEY (created_member_id)
        REFERENCES members(member_id) ON DELETE RESTRICT;
