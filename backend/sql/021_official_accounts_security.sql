ALTER TABLE users
    ADD COLUMN office_title VARCHAR(80) NULL AFTER full_name,
    ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 1 AFTER password_hash,
    ADD COLUMN password_changed_at DATETIME NULL AFTER must_change_password;

INSERT INTO roles (role_name, description) VALUES
('President', 'Executive oversight and final management approvals'),
('Vice President', 'Executive oversight and delegated management approvals'),
('Treasurer', 'Treasury, business execution and cheque-control responsibilities'),
('Financial Secretary', 'Restricted authority for opening balances, reconciliation and controlled financial records'),
('Assistant Financial Secretary', 'Assisted financial data entry without reversal authority'),
('Ex Officio', 'Executive advisory and read-only oversight access'),
('PRO', 'Public relations and restricted cooperative information access'),
('Manager', 'Management and approval functions'),
('Accountant', 'Accounting, reconciliation and financial reporting functions'),
('Cashier', 'Receipt and payment processing'),
('Auditor', 'Read-only audit and reporting access')
ON DUPLICATE KEY UPDATE description = VALUES(description);

UPDATE roles SET role_name = 'Manager' WHERE role_name = 'manager';
UPDATE roles SET role_name = 'Accountant' WHERE role_name = 'accountant';
UPDATE roles SET role_name = 'Cashier' WHERE role_name = 'cashier';
UPDATE roles SET role_name = 'Auditor' WHERE role_name = 'auditor';
