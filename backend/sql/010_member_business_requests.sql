ALTER TABLE business_transactions
    MODIFY COLUMN created_by BIGINT NULL,
    ADD COLUMN created_by_member_id BIGINT NULL AFTER created_by,
    ADD KEY idx_business_member_creator (created_by_member_id),
    ADD CONSTRAINT fk_business_member_creator
        FOREIGN KEY (created_by_member_id) REFERENCES members(member_id);
