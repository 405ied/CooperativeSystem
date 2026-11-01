-- The January 2027 fee review does not increase the feasibility levy.
INSERT INTO system_settings (setting_key, setting_value, data_type, description)
VALUES (
    'feasibility_levy_next',
    '50',
    'number',
    'Feasibility study and Fisebililah/Fine levy remains unchanged at 50 effective 2027-01-01'
)
ON DUPLICATE KEY UPDATE
    setting_value = VALUES(setting_value),
    description = VALUES(description);
