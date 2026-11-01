-- Keep the current fee schedule through 2026 and queue the reviewed rates for 2027-01-01.
INSERT INTO system_settings (setting_key, setting_value, data_type, description)
VALUES
    ('registration_fee', '1000', 'number', 'Current one-time registration fee through December 2026'),
    ('bylaw_fee', '500', 'number', 'Current one-time by-law fee through December 2026'),
    ('passbook_fee', '500', 'number', 'Current one-time passbook fee through December 2026'),
    ('development_levy_monthly', '300', 'number', 'Current monthly development levy through December 2026'),
    ('feasibility_levy', '50', 'number', 'Current feasibility study and Fisebililah/Fine levy through December 2026'),
    ('share_capital_required', '20000', 'number', 'Required and maximum Share Capital contribution per member'),
    ('registration_fee_next', '3000', 'number', 'Registration fee effective 2027-01-01'),
    ('bylaw_fee_next', '1000', 'number', 'By-law fee effective 2027-01-01'),
    ('passbook_fee_next', '1000', 'number', 'Passbook fee effective 2027-01-01'),
    ('development_levy_monthly_next', '1000', 'number', 'Monthly development levy effective 2027-01-01'),
    ('feasibility_levy_next', '50', 'number', 'Feasibility study and Fisebililah/Fine levy remains unchanged at 50 effective 2027-01-01'),
    ('share_capital_required_next', '20000', 'number', 'Share Capital remains unchanged at 20000'),
    ('fee_schedule_effective_date', '2027-01-01', 'date', 'Reviewed fee schedule starts January 2027')
ON DUPLICATE KEY UPDATE
    setting_value = VALUES(setting_value),
    description = VALUES(description);
