-- Policy only: do not rewrite any member's assessed or paid fees here.
INSERT IGNORE INTO system_settings (setting_key,setting_value,data_type,description) VALUES
    ('registration_fee_previous','1000','number','Registration fee before 1 October 2026'),
    ('bylaw_fee_previous','500','number','Bylaw fee before 1 October 2026'),
    ('passbook_fee_previous','500','number','Passbook fee before 1 October 2026');

INSERT INTO system_settings (setting_key,setting_value,data_type,description) VALUES
    ('registration_fee','3000','number','One-time registration fee effective 1 October 2026'),
    ('bylaw_fee','1000','number','One-time bylaw fee effective 1 October 2026'),
    ('passbook_fee','1000','number','One-time passbook fee effective 1 October 2026'),
    ('onboarding_fee_effective_date','2026-10-01','date','Reviewed registration, bylaw and passbook fees start 1 October 2026'),
    ('development_levy_effective_date','2027-01-21','date','Monthly development levy increases when the January period opens on 21 January 2027'),
    ('development_levy_monthly','300','number','Monthly development levy before 21 January 2027'),
    ('development_levy_monthly_next','1000','number','Monthly development levy from 21 January 2027')
ON DUPLICATE KEY UPDATE setting_value=VALUES(setting_value),data_type=VALUES(data_type),description=VALUES(description);
