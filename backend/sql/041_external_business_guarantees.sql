CREATE TABLE IF NOT EXISTS external_business_guarantees (
 business_id BIGINT NOT NULL PRIMARY KEY,
 guarantor_member_id BIGINT NOT NULL,
 status ENUM('pending','accepted','declined') NOT NULL DEFAULT 'pending',
 terms_digest CHAR(64) NOT NULL,
 terms_snapshot JSON NOT NULL,
 liability_declaration TEXT NOT NULL,
 requested_by BIGINT NOT NULL,
 requested_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 responded_at DATETIME NULL,
 response_ip VARCHAR(64) NULL,
 response_user_agent VARCHAR(255) NULL,
 KEY guarantor_status (guarantor_member_id,status)
) ENGINE=InnoDB;
