CREATE TABLE IF NOT EXISTS membership_number_sequences (
    sequence_name VARCHAR(40) NOT NULL,
    next_serial INT UNSIGNED NOT NULL,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (sequence_name)
);

INSERT INTO membership_number_sequences (sequence_name, next_serial)
SELECT
    'cooperative_membership',
    COALESCE(
        MAX(
            CASE
                WHEN membership_no REGEXP '[0-9]+$'
                THEN CAST(REGEXP_SUBSTR(membership_no, '[0-9]+$') AS UNSIGNED)
                ELSE 0
            END
        ),
        0
    ) + 1
FROM members
ON DUPLICATE KEY UPDATE
    next_serial = GREATEST(next_serial, VALUES(next_serial));
