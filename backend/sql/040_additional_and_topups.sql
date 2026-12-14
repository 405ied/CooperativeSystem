CREATE TABLE IF NOT EXISTS additional_loan_requests (
 application_id BIGINT NOT NULL PRIMARY KEY,
 base_financing_id BIGINT NULL,
 base_opening_balance_id BIGINT NULL,
 first_due_date DATE NOT NULL,
 maturity_date DATE NOT NULL,
 created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
) ENGINE=InnoDB;
CREATE TABLE IF NOT EXISTS pending_deposit_topups (
 pending_deposit_id BIGINT NOT NULL PRIMARY KEY,
 parent_deposit_id BIGINT NOT NULL,
 linked_by BIGINT NOT NULL,
 linked_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
 KEY parent_idx(parent_deposit_id)
) ENGINE=InnoDB;
