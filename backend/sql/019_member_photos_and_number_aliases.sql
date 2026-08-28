ALTER TABLE members ADD COLUMN profile_photo_data MEDIUMBLOB NULL AFTER profile_photo_mime_type;

CREATE TABLE IF NOT EXISTS member_membership_aliases (
    alias_id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    member_id BIGINT NOT NULL,
    membership_no_alias VARCHAR(60) NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (alias_id),
    UNIQUE KEY uq_membership_alias (membership_no_alias),
    KEY ix_membership_alias_member (member_id),
    CONSTRAINT fk_membership_alias_member FOREIGN KEY (member_id) REFERENCES members(member_id)
);
