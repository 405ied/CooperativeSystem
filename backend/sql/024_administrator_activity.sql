CREATE TABLE IF NOT EXISTS administrator_activity (
    activity_id BIGINT NOT NULL AUTO_INCREMENT,
    user_id BIGINT NULL,
    username VARCHAR(100) NOT NULL,
    method VARCHAR(10) NOT NULL,
    route VARCHAR(255) NOT NULL,
    response_status SMALLINT NOT NULL,
    ip_address VARCHAR(45) NULL,
    occurred_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (activity_id),
    KEY ix_admin_activity_time (occurred_at),
    KEY ix_admin_activity_user_time (user_id, occurred_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE users ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 0;
ALTER TABLE member_portal_accounts ADD COLUMN session_version INT UNSIGNED NOT NULL DEFAULT 0;
