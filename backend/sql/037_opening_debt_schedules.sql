CREATE TABLE IF NOT EXISTS opening_debt_schedules (
 schedule_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT PRIMARY KEY,
 opening_balance_id BIGINT NOT NULL,
 member_id BIGINT NOT NULL,
 liability_type ENUM('normal_loan','compassion_loan','internal_business') NOT NULL,
 principal_at_start DECIMAL(15,2) NOT NULL,
 repaid_at_start DECIMAL(15,2) NOT NULL,
 remaining_months INT NOT NULL,
 version INT NOT NULL DEFAULT 1,
 first_period_id BIGINT NOT NULL,
 created_by BIGINT NOT NULL,
 updated_by BIGINT NOT NULL,
 updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
 UNIQUE KEY uq_opening_debt_schedule(opening_balance_id,liability_type),
 KEY ix_debt_schedule_member(member_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;
