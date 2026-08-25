ALTER TABLE members
    ADD COLUMN service_number VARCHAR(40) NULL AFTER membership_no,
    ADD COLUMN first_appointment_date DATE NULL AFTER date_of_birth,
    ADD COLUMN command_name VARCHAR(150) NULL AFTER address,
    ADD COLUMN next_of_kin_name VARCHAR(150) NULL AFTER actual_monthly_salary,
    ADD COLUMN next_of_kin_relationship VARCHAR(80) NULL AFTER next_of_kin_name,
    ADD COLUMN next_of_kin_phone VARCHAR(25) NULL AFTER next_of_kin_relationship,
    ADD COLUMN next_of_kin_email VARCHAR(120) NULL AFTER next_of_kin_phone,
    ADD COLUMN next_of_kin_address VARCHAR(255) NULL AFTER next_of_kin_email,
    ADD UNIQUE KEY uq_members_service_number (service_number);
