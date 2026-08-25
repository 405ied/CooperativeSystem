INSERT INTO roles (role_name, description)
VALUES (
    'Financial Secretary',
    'Restricted authority for historical balance migration, receipt reversals and financial record controls'
)
ON DUPLICATE KEY UPDATE description = VALUES(description);
