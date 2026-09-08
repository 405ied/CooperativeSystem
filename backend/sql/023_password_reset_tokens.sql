CREATE TABLE password_reset_tokens (
    password_reset_token_id BIGINT NOT NULL AUTO_INCREMENT,
    account_type ENUM('staff','member') NOT NULL,
    account_id BIGINT NOT NULL,
    email VARCHAR(255) NOT NULL,
    token_hash CHAR(64) NOT NULL,
    expires_at DATETIME NOT NULL,
    used_at DATETIME NULL,
    requested_ip VARCHAR(45) NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (password_reset_token_id),
    UNIQUE KEY uq_password_reset_token_hash (token_hash),
    KEY idx_password_reset_account (account_type, account_id, created_at),
    KEY idx_password_reset_expiry (expires_at, used_at)
) ENGINE=InnoDB;
