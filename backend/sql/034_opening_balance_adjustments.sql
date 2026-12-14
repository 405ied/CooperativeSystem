CREATE TABLE IF NOT EXISTS member_opening_balance_adjustments (
    adjustment_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    opening_balance_id BIGINT UNSIGNED NOT NULL,
    member_id BIGINT UNSIGNED NOT NULL,
    adjustment_type ENUM('liability_reclassification') NOT NULL,
    from_field VARCHAR(50) NOT NULL,
    to_field VARCHAR(50) NOT NULL,
    amount DECIMAL(15,2) NOT NULL,
    reason VARCHAR(500) NOT NULL,
    before_data JSON NOT NULL,
    after_data JSON NOT NULL,
    adjusted_by BIGINT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (adjustment_id),
    KEY ix_opening_balance_adjustment_opening (opening_balance_id, created_at),
    KEY ix_opening_balance_adjustment_member (member_id, created_at),
    KEY ix_opening_balance_adjustment_actor (adjusted_by, created_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
