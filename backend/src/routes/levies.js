const express = require("express");
const pool = require("../db");
const { getCooperativeFeeSettings } = require("../services/feeSettings");
const { isBeforeOrInOpeningBalanceMonth } = require("../services/openingBalanceBaseline");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();

/*
|--------------------------------------------------------------------------
| GENERATE MONTHLY DEVELOPMENT LEVY
|--------------------------------------------------------------------------
*/

router.post(
    "/generate-monthly",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {
            await connection.beginTransaction();

            const {
                year,
                month
            } = req.body;

            const periodYear =
                Number(year);

            const periodMonth =
                Number(month);

            if (
                !periodYear ||
                !periodMonth ||
                periodMonth < 1 ||
                periodMonth > 12
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "A valid year and month are required."
                });
            }

            // -----------------------------------------
            // 1. Read levy amount from settings
            // -----------------------------------------

            const effectiveDate = `${periodYear}-${String(periodMonth).padStart(2, "0")}-01`;
            const feeSettings = await getCooperativeFeeSettings(connection, effectiveDate);
            const levyAmount = feeSettings.development_levy_monthly;

            if (
                !Number.isFinite(levyAmount) ||
                levyAmount <= 0
            ) {
                throw new Error(
                    "Development levy configuration is invalid."
                );
            }

            // -----------------------------------------
            // 2. Get active members
            // -----------------------------------------

            const [members] =
                await connection.query(
                    `
                    SELECT
                        member_id,
                        membership_no
                    FROM members
                    WHERE status = 'active'
                    `
                );

            let createdCount = 0;
            let skippedCount = 0;
            let excludedByOpeningBaseline = 0;

            // -----------------------------------------
            // 3. Generate monthly levy
            // -----------------------------------------

            for (const member of members) {

                if (await isBeforeOrInOpeningBalanceMonth(connection, member.member_id, periodYear, periodMonth)) {
                    excludedByOpeningBaseline++;
                    continue;
                }

                const [result] =
                    await connection.query(
                        `
                        INSERT IGNORE INTO
                        member_monthly_levies
                        (
                            member_id,
                            period_year,
                            period_month,
                            development_levy_due,
                            development_levy_paid,
                            status
                        )
                        VALUES
                        (
                            ?, ?, ?, ?,
                            0.00,
                            'unpaid'
                        )
                        `,
                        [
                            member.member_id,
                            periodYear,
                            periodMonth,
                            levyAmount
                        ]
                    );

                if (result.affectedRows === 1) {
                    createdCount++;
                } else {
                    skippedCount++;
                }
            }
// ----------------------------------------------------
// Post monthly levy accrual to General Ledger
// Only if new levy records were created.
// ----------------------------------------------------

let journalId = null;

if (createdCount > 0) {

    const [receivableRows] =
        await connection.query(
            `
            SELECT account_id
            FROM chart_of_accounts
            WHERE account_code = '1130'
              AND is_active = TRUE
            LIMIT 1
            `
        );

    const [incomeRows] =
        await connection.query(
            `
            SELECT account_id
            FROM chart_of_accounts
            WHERE account_code = '4060'
              AND is_active = TRUE
            LIMIT 1
            `
        );

    if (
        receivableRows.length === 0 ||
        incomeRows.length === 0
    ) {
        throw new Error(
            "Development Levy GL accounts 1130 and 4060 must be configured."
        );
    }

    const receivableAccountId =
        receivableRows[0].account_id;

    const incomeAccountId =
        incomeRows[0].account_id;

    const referenceNo =
        `LEVY-${periodYear}-${String(periodMonth).padStart(2, "0")}-${Date.now()}`;

    const [journalResult] =
        await connection.query(
            `
            INSERT INTO journal_entries
            (
                entry_date,
                reference_no,
                source_type,
                source_id,
                description,
                status,
                created_by
            )
            VALUES
            (
                LAST_DAY(
                    STR_TO_DATE(
                        CONCAT(?, '-', ?, '-01'),
                        '%Y-%m-%d'
                    )
                ),
                ?,
                'development_levy_accrual',
                NULL,
                ?,
                'draft',
                ?
            )
            `,
            [
                periodYear,
                periodMonth,
                referenceNo,
                `Development Levy accrual for ${periodYear}-${String(periodMonth).padStart(2, "0")}`,
                req.user.userId
            ]
        );

    journalId =
        journalResult.insertId;

    /*
     * Debit each member's Development Levy Receivable.
     */
    const [newLevies] =
        await connection.query(
            `
            SELECT
                levy_id,
                member_id,
                development_levy_due
            FROM member_monthly_levies
            WHERE period_year = ?
              AND period_month = ?
              AND created_at >=
                  DATE_SUB(NOW(), INTERVAL 5 MINUTE)
            `,
            [
                periodYear,
                periodMonth
            ]
        );

    let totalAccrual = 0;

    for (const levy of newLevies) {

        await connection.query(
            `
            INSERT INTO journal_line_items
            (
                journal_id,
                account_id,
                member_id,
                description,
                debit,
                credit
            )
            VALUES
            (
                ?, ?, ?, ?,
                ?, 0.00
            )
            `,
            [
                journalId,
                receivableAccountId,
                levy.member_id,
                `Development Levy ${periodYear}-${String(periodMonth).padStart(2, "0")}`,
                levy.development_levy_due
            ]
        );

        totalAccrual +=
            Number(
                levy.development_levy_due
            );
    }

    /*
     * Credit Development Levy Income.
     */
    await connection.query(
        `
        INSERT INTO journal_line_items
        (
            journal_id,
            account_id,
            member_id,
            description,
            debit,
            credit
        )
        VALUES
        (
            ?, ?, NULL, ?,
            0.00, ?
        )
        `,
        [
            journalId,
            incomeAccountId,
            `Development Levy Income ${periodYear}-${String(periodMonth).padStart(2, "0")}`,
            totalAccrual
        ]
    );

    await connection.query(
        `CALL sp_post_journal(?, ?)`,
        [
            journalId,
            req.user.userId
        ]
    );
}
            await connection.commit();

            return res.status(201).json({
                success: true,
                message:
                    "Monthly development levy generation completed.",
                period: {
                    year:
                        periodYear,
                    month:
                        periodMonth
                },
                levyAmount,
                activeMembers:
                    members.length,
                created:
                    createdCount,
                alreadyExisting:
                    skippedCount,
                excludedByOpeningBaseline
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Monthly levy generation error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to generate monthly development levy."
            });

        } finally {
            connection.release();
        }
    }
);


/*
|--------------------------------------------------------------------------
| MEMBER DEVELOPMENT LEVY SUMMARY
|--------------------------------------------------------------------------
*/

router.get(
    "/members/:memberId",
    authenticateToken,
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            const memberId =
                Number(
                    req.params.memberId
                );

            const [members] =
                await connection.query(
                    `
                    SELECT
                        member_id,
                        membership_no,
                        first_name,
                        last_name
                    FROM members
                    WHERE member_id = ?
                    LIMIT 1
                    `,
                    [memberId]
                );

            if (members.length === 0) {
                return res.status(404).json({
                    success: false,
                    message:
                        "Member not found."
                });
            }

            const [levies] =
                await connection.query(
                    `
                    SELECT
                        levy_id,
                        period_year,
                        period_month,
                        development_levy_due,
                        development_levy_paid,
                        (
                            development_levy_due -
                            development_levy_paid
                        ) AS outstanding,
                        status,
                        paid_date
                    FROM member_monthly_levies
                    WHERE member_id = ?
                    ORDER BY
                        period_year,
                        period_month
                    `,
                    [memberId]
                );

            const [summaryRows] =
                await connection.query(
                    `
                    SELECT
                        COALESCE(
                            SUM(
                                development_levy_due
                            ),
                            0
                        ) AS total_due,

                        COALESCE(
                            SUM(
                                development_levy_paid
                            ),
                            0
                        ) AS total_paid,

                        COALESCE(
                            SUM(
                                development_levy_due -
                                development_levy_paid
                            ),
                            0
                        ) AS total_outstanding
                    FROM member_monthly_levies
                    WHERE member_id = ?
                      AND NOT EXISTS (
                          SELECT 1 FROM member_opening_balances mob
                          WHERE mob.member_id = member_monthly_levies.member_id
                            AND mob.status IN ('draft', 'posted')
                            AND mob.effective_date <= CURRENT_DATE
                            AND (member_monthly_levies.period_year < YEAR(CASE WHEN DAY(mob.effective_date) = 1 THEN DATE_SUB(mob.effective_date, INTERVAL 1 DAY) ELSE mob.effective_date END)
                                 OR (member_monthly_levies.period_year = YEAR(CASE WHEN DAY(mob.effective_date) = 1 THEN DATE_SUB(mob.effective_date, INTERVAL 1 DAY) ELSE mob.effective_date END)
                                     AND member_monthly_levies.period_month <= MONTH(CASE WHEN DAY(mob.effective_date) = 1 THEN DATE_SUB(mob.effective_date, INTERVAL 1 DAY) ELSE mob.effective_date END)))
                      )
                    `,
                    [memberId]
                );

            return res.json({
                success: true,

                member: {
                    memberId:
                        members[0].member_id,

                    membershipNo:
                        members[0].membership_no,

                    name:
                        `${members[0].first_name} ${members[0].last_name}`
                },

                summary: {
                    totalDue:
                        Number(
                            summaryRows[0].total_due
                        ),

                    totalPaid:
                        Number(
                            summaryRows[0].total_paid
                        ),

                    totalOutstanding:
                        Number(
                            summaryRows[0].total_outstanding
                        )
                },

                levies
            });

        } catch (error) {

            console.error(
                "Member levy query error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    "Unable to retrieve member levies."
            });

        } finally {
            connection.release();
        }
    }
);

module.exports = router;
