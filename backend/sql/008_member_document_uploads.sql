ALTER TABLE documents
    MODIFY COLUMN uploaded_by BIGINT NULL,
    ADD COLUMN uploaded_by_member_id BIGINT NULL AFTER uploaded_by,
    ADD KEY idx_document_member_uploader (uploaded_by_member_id),
    ADD CONSTRAINT fk_document_member_uploader
        FOREIGN KEY (uploaded_by_member_id) REFERENCES members(member_id);
