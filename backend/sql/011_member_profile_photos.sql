ALTER TABLE members
    ADD COLUMN profile_photo_file_name VARCHAR(255) NULL,
    ADD COLUMN profile_photo_storage_key VARCHAR(255) NULL,
    ADD COLUMN profile_photo_mime_type VARCHAR(100) NULL,
    ADD COLUMN profile_photo_updated_at DATETIME NULL;
