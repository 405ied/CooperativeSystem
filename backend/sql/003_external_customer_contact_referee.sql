ALTER TABLE external_customers
    ADD COLUMN contact_person_name VARCHAR(150) NULL AFTER identification_no,
    ADD COLUMN contact_person_phone VARCHAR(25) NULL AFTER contact_person_name,
    ADD COLUMN contact_person_email VARCHAR(120) NULL AFTER contact_person_phone,
    ADD COLUMN referee_member_id BIGINT NULL AFTER contact_person_email,
    ADD KEY idx_external_customer_referee (referee_member_id),
    ADD CONSTRAINT fk_external_customer_referee
        FOREIGN KEY (referee_member_id) REFERENCES members(member_id);
