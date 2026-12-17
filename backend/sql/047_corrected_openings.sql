-- OB2. Apply once before enabling replacement requests. Keep historical rows.
-- Multiple NULL slots are permitted, but only one live slot per member.
ALTER TABLE member_opening_balances
    ADD COLUMN replaces_opening_id BIGINT NULL,
    ADD COLUMN active_slot TINYINT GENERATED ALWAYS AS
        (CASE WHEN status = 'reversed' THEN NULL ELSE 1 END) STORED,
    ADD UNIQUE KEY uq_opening_active (member_id, active_slot),
    ADD UNIQUE KEY uq_opening_successor (replaces_opening_id),
    ADD CONSTRAINT fk_replaced_opening FOREIGN KEY (replaces_opening_id)
        REFERENCES member_opening_balances(opening_balance_id),
    DROP INDEX uq_member_opening_balance;
