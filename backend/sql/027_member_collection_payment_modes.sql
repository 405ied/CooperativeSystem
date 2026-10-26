INSERT INTO payment_methods (code, name, is_active)
VALUES ('BANK_SCHEDULE', 'Scheduled Bank Deduction', TRUE)
ON DUPLICATE KEY UPDATE
    name = VALUES(name),
    is_active = VALUES(is_active);
