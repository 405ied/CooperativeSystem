const {onboardingFulfilled}=require("./onboardingEligibility");
const { getCooperativeFeeSettings } = require("./feeSettings");
const { isBeforeOrInOpeningBalanceMonth } = require("./openingBalanceBaseline");

const ensureMemberObligations = async (connection, { memberId, effectiveDate, userId }) => {
    const [members] = await connection.query(
        `SELECT member_id, membership_no, joined_date, DATE_FORMAT(joined_date,'%Y-%m-%d') AS onboarding_date,
                (DATE(?) >= joined_date) AS effective_on_or_after_joining
         FROM members WHERE member_id = ? LIMIT 1 FOR UPDATE`,
        [effectiveDate, memberId]
    );
    if (!members.length) throw new Error("Member not found while initializing obligations.");

    // A historical opening snapshot is not a new admission. Do not invent
    // onboarding assessments for an existing member when collecting a deposit.
    // Any explicitly recorded unpaid fees remain available to the posting engine.
    const [openingBaseline] = await connection.query(`
        SELECT 1 FROM member_opening_balances ob JOIN members m ON m.member_id=ob.member_id
        WHERE ob.member_id=? AND ob.status IN ('draft','posted')
          AND ob.effective_date>=m.joined_date LIMIT 1
    `, [memberId]);
    if (!openingBaseline.length && !await onboardingFulfilled(connection,memberId)) {
    const onboardingSettings = await getCooperativeFeeSettings(connection, members[0].onboarding_date);
    const onboarding = [
        ["registration_fee", onboardingSettings.registration_fee],
        ["bylaw_fee", onboardingSettings.bylaw_fee],
        ["passbook_fee", onboardingSettings.passbook_fee],
    ];

    for (const [chargeType, amountDue] of onboarding) {
        await connection.query(`
            UPDATE member_onboarding_charges
            SET amount_due = ?,
                status = CASE WHEN amount_paid > 0 THEN 'partially_paid' ELSE 'unpaid' END
            WHERE member_id = ? AND charge_type = ?
              AND status IN ('unpaid', 'partially_paid')
              AND amount_paid < ? AND amount_due <> ?
        `, [amountDue, memberId, chargeType, amountDue, amountDue]);
        await connection.query(`
            INSERT INTO member_onboarding_charges
                (member_id, charge_type, amount_due, amount_paid, status)
            VALUES (?, ?, ?, 0.00, 'unpaid')
            ON DUPLICATE KEY UPDATE onboarding_charge_id = onboarding_charge_id
        `, [memberId, chargeType, amountDue]);
    }

    }

    if (!Number(members[0].effective_on_or_after_joining)) {
        return { developmentLevyCreated: false };
    }

    const [periodRows] = await connection.query(`
        SELECT period_id, period_year, period_month, period_name, DATE_FORMAT(start_date,'%Y-%m-%d') AS levy_effective_date
        FROM cooperative_periods
        WHERE ? BETWEEN start_date AND end_date
        LIMIT 1
        FOR UPDATE
    `, [effectiveDate]);
    if (!periodRows.length) return { developmentLevyCreated: false };

    const period = periodRows[0];
    if (await isBeforeOrInOpeningBalanceMonth(connection, memberId, period.period_year, period.period_month)) {
        return { developmentLevyCreated: false };
    }
    // The levy belongs to the cooperative period, even when assessed or paid later.
    const settings = await getCooperativeFeeSettings(connection, period.levy_effective_date);
    const developmentLevy = settings.development_levy_monthly;
    const [levyResult] = await connection.query(`
        INSERT IGNORE INTO member_monthly_levies
            (member_id, period_year, period_month, development_levy_due,
             development_levy_paid, status, paid_date)
        VALUES (?, ?, ?, ?, 0.00, 'unpaid', NULL)
    `, [memberId, period.period_year, period.period_month, developmentLevy]);

    if (levyResult.affectedRows === 0) return { developmentLevyCreated: false };

    const [accounts] = await connection.query(`
        SELECT account_code, account_id
        FROM chart_of_accounts
        WHERE account_code IN ('1130', '4060') AND is_active = TRUE
    `);
    const gl = Object.fromEntries(accounts.map((row) => [row.account_code, row.account_id]));
    if (!gl["1130"] || !gl["4060"]) {
        throw new Error("Development Levy Receivable (1130) or Income (4060) is not configured.");
    }

    const reference = `DEVLEVY-${period.period_year}-${String(period.period_month).padStart(2, "0")}-M${memberId}-${Date.now()}`;
    const description = `Development Levy accrual for ${members[0].membership_no} - ${period.period_name}`;
    const [journalResult] = await connection.query(`
        INSERT INTO journal_entries
            (entry_date, reference_no, source_type, source_id, description, status, created_by)
        VALUES (?, ?, 'development_levy_accrual', ?, ?, 'draft', ?)
    `, [effectiveDate, reference, period.period_id, description, userId]);

    await connection.query(`
        INSERT INTO journal_line_items
            (journal_id, account_id, member_id, description, debit, credit)
        VALUES (?, ?, ?, ?, ?, 0.00), (?, ?, ?, ?, 0.00, ?)
    `, [
        journalResult.insertId, gl["1130"], memberId, description, developmentLevy,
        journalResult.insertId, gl["4060"], memberId, description, developmentLevy,
    ]);
    await connection.query("CALL sp_post_journal(?, ?)", [journalResult.insertId, userId]);

    return { developmentLevyCreated: true, journalId: journalResult.insertId };
};

module.exports = { ensureMemberObligations };
