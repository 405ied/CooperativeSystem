ALTER TABLE members
    ADD COLUMN is_special_member BOOLEAN NOT NULL DEFAULT FALSE AFTER membership_no;
