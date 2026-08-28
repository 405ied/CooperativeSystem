INSERT INTO roles (role_name, description)
VALUES ('General Secretary', 'Maintains and updates official cooperative membership records')
ON DUPLICATE KEY UPDATE description = VALUES(description);

CREATE TABLE IF NOT EXISTS member_profile_change_log (
    change_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    member_id BIGINT UNSIGNED NOT NULL,
    changed_by BIGINT UNSIGNED NOT NULL,
    changed_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    changed_fields JSON NOT NULL,
    PRIMARY KEY (change_id),
    KEY ix_member_profile_change_member (member_id, changed_at),
    KEY ix_member_profile_change_user (changed_by, changed_at)
);

INSERT INTO roles (role_name, description)
VALUES ('Assistant General Secretary', 'May view official cooperative membership records')
ON DUPLICATE KEY UPDATE description = VALUES(description);
