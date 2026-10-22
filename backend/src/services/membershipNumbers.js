const MEMBERSHIP_SEQUENCE = "cooperative_membership";
const MEMBERSHIP_PREFIX = "OS/A";

function joinedYearPart(joinedDate) {
    if (joinedDate instanceof Date && !Number.isNaN(joinedDate.getTime())) {
        return String(joinedDate.getUTCFullYear()).slice(-2);
    }
    const match = String(joinedDate || "").trim().match(/^(\d{4})-/);
    if (!match) throw new Error("A valid Date Joined Cooperative is required to generate the membership number.");
    return match[1].slice(-2);
}

function formatMembershipNumber(joinedDate, serial, specialMember = false) {
    if (!Number.isInteger(serial) || serial < 1 || serial > 999) {
        throw new Error("The three-digit membership serial range has been exhausted or is invalid.");
    }
    const prefix = specialMember ? "OS/AS" : MEMBERSHIP_PREFIX;
    return `${prefix}/${joinedYearPart(joinedDate)}/${String(serial).padStart(3, "0")}`;
}

function trailingSerial(membershipNo) {
    const match = String(membershipNo || "").trim().match(/(\d+)$/);
    return match ? Number(match[1]) : null;
}

async function generateMembershipNumber(connection, joinedDate) {
    await connection.query(
        `INSERT INTO membership_number_sequences (sequence_name, next_serial)
         SELECT ?, COALESCE(MAX(CASE
             WHEN membership_no REGEXP '[0-9]+$'
             THEN CAST(REGEXP_SUBSTR(membership_no, '[0-9]+$') AS UNSIGNED)
             ELSE 0 END), 0) + 1
         FROM members
         ON DUPLICATE KEY UPDATE next_serial = GREATEST(next_serial, VALUES(next_serial))`,
        [MEMBERSHIP_SEQUENCE]
    );

    const [rows] = await connection.query(
        "SELECT next_serial FROM membership_number_sequences WHERE sequence_name = ? FOR UPDATE",
        [MEMBERSHIP_SEQUENCE]
    );
    const serial = Number(rows[0]?.next_serial);
    const membershipNo = formatMembershipNumber(joinedDate, serial);
    await connection.query(
        "UPDATE membership_number_sequences SET next_serial = next_serial + 1 WHERE sequence_name = ?",
        [MEMBERSHIP_SEQUENCE]
    );
    return { membershipNo, serial };
}

function previewHarmonization(members) {
    const serialOwners = new Map();
    return members.map((member) => {
        const serial = trailingSerial(member.membership_no);
        let proposedMembershipNo = null;
        const issues = [];
        if (!member.joined_date) issues.push("Date Joined Cooperative is missing.");
        if (!Number.isInteger(serial) || serial < 1 || serial > 999) issues.push("A valid three-digit trailing serial could not be preserved.");
        if (Number.isInteger(serial)) {
            const serialKey = `${member.is_special_member ? "OS/AS" : "OS/A"}:${serial}`;
            if (serialOwners.has(serialKey)) issues.push(`Serial duplicates member ${serialOwners.get(serialKey)}.`);
            else serialOwners.set(serialKey, member.member_id);
        }
        if (!issues.length) proposedMembershipNo = formatMembershipNumber(member.joined_date, serial, Boolean(member.is_special_member));
        return {
            memberId: member.member_id,
            memberName: [member.first_name, member.middle_name, member.last_name].filter(Boolean).join(" "),
            joinedDate: member.joined_date instanceof Date
                ? member.joined_date.toISOString().slice(0, 10)
                : member.joined_date,
            currentMembershipNo: member.membership_no,
            preservedSerial: serial,
            proposedMembershipNo,
            status: issues.length ? "review" : proposedMembershipNo === member.membership_no ? "unchanged" : "ready",
            issues
        };
    });
}

module.exports = { formatMembershipNumber, generateMembershipNumber, previewHarmonization };
