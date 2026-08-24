ALTER TABLE documents
    ADD COLUMN coverage_months INT NOT NULL DEFAULT 1 AFTER document_type;
