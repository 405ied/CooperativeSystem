const {pendingPeriodDeposits} = require("../services/pendingDepositControls");
const express = require("express");
const pool = require("../db");
const { getCooperativeFeeSettings } = require("../services/feeSettings");
const { isBeforeOrInOpeningBalanceMonth } = require("../services/openingBalanceBaseline");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();
const {freezeBook}=require("../services/monthlyAccountBook");
const { getTreasuryClosureReadiness } = require("../services/treasuryClosure");
const { getReceiptAllocationReadiness } = require("../services/receiptAllocationReadiness");
const { lockCustodyAccount } = require("../services/cashCustody");

router.get(
    "/",
    authenticateToken,
    async (req, res) => {
        try {
            const [rows] = await pool.query(
                `
                SELECT
                    cp.period_id,
                    cp.period_year,
                    cp.period_month,
                    cp.period_name,
                    DATE_FORMAT(cp.start_date, '%Y-%m-%d') AS start_date,
                    DATE_FORMAT(cp.end_date, '%Y-%m-%d') AS end_date,
                    cp.status,
                    COUNT(mml.levy_id) AS levy_records,
                    COALESCE(SUM(mml.development_levy_due), 0) AS levy_accrued,
                    COALESCE(SUM(mml.development_levy_paid), 0) AS levy_collected
                FROM cooperative_periods cp
                LEFT JOIN member_monthly_levies mml
                    ON mml.period_year = cp.period_year
                   AND mml.period_month = cp.period_month
                GROUP BY
                    cp.period_id,
                    cp.period_year,
                    cp.period_month,
                    cp.period_name,
                    cp.start_date,
                    cp.end_date,
                    cp.status
                ORDER BY cp.period_year DESC, cp.period_month DESC
                `
            );

            return res.json({
                success: true,
                periods: rows.map((row) => ({
                    periodId: row.period_id,
                    periodYear: Number(row.period_year),
                    periodMonth: Number(row.period_month),
                    periodName: row.period_name,
                    startDate: row.start_date,
                    endDate: row.end_date,
                    status: row.status,
                    levyRecords: Number(row.levy_records),
                    levyAccrued: Number(row.levy_accrued),
                    levyCollected: Number(row.levy_collected)
                }))
            });
        } catch (error) {
            console.error("Cooperative period list error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to load cooperative periods." });
        }
    }
);

router.get(
    "/:periodId/history",
    authenticateToken,
    async (req, res) => {
        try {
            const periodId = Number(req.params.periodId);
            if (!Number.isInteger(periodId) || periodId <= 0) {
                return res.status(400).json({ success: false, message: "A valid cooperative period ID is required." });
            }

            const [rows] = await pool.query(
                `
                SELECT
                    h.*,
                    u.username,
                    u.full_name
                FROM cooperative_period_status_history h
                LEFT JOIN users u
                    ON u.user_id = h.changed_by
                WHERE h.period_id = ?
                ORDER BY h.history_id DESC
                `,
                [periodId]
            );

            return res.json({
                success: true,
                history: rows.map((row) => ({
                    historyId: row.history_id,
                    oldStatus: row.old_status,
                    newStatus: row.new_status,
                    reason: row.reason,
                    changedBy: row.full_name || row.username || `User ${row.changed_by}`,
                    changedAt: row.changed_at || row.created_at || null
                }))
            });
        } catch (error) {
            console.error("Cooperative period history error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to load period history." });
        }
    }
);


/*
|--------------------------------------------------------------------------
| DATE HELPERS
|--------------------------------------------------------------------------
|
| Cooperative month:
|
| 21st of named month
| through
| 20th of following month
|
| Example:
| July 2026 = 2026-07-21 through 2026-08-20
|
*/

function pad2(value) {
    return String(value).padStart(
        2,
        "0"
    );
}


function getPeriodDates(
    periodYear,
    periodMonth
) {

    const year =
        Number(periodYear);

    const month =
        Number(periodMonth);

    if (
        !Number.isInteger(year) ||
        !Number.isInteger(month) ||
        month < 1 ||
        month > 12
    ) {
        throw new Error(
            "Valid period year and month are required."
        );
    }


    const startDate =
        `${year}-${pad2(month)}-21`;


    let nextYear =
        year;

    let nextMonth =
        month + 1;


    if (
        nextMonth === 13
    ) {
        nextMonth = 1;
        nextYear += 1;
    }


    const endDate =
        `${nextYear}-${pad2(nextMonth)}-20`;


    const periodName =
        new Date(
            Date.UTC(
                year,
                month - 1,
                1
            )
        )
            .toLocaleString(
                "en-US",
                {
                    month:
                        "long",
                    year:
                        "numeric",
                    timeZone:
                        "UTC"
                }
            );


    return {
        startDate,
        endDate,
        periodName
    };
}


/*
|--------------------------------------------------------------------------
| OPEN COOPERATIVE PERIOD
|--------------------------------------------------------------------------
|
| POST /api/periods/open
|
| Body:
|
| {
|   "periodYear": 2026,
|   "periodMonth": 9
| }
|
*/

router.post(
    "/open",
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


            const periodYear =
                Number(
                    req.body.periodYear
                );

            const periodMonth =
                Number(
                    req.body.periodMonth
                );


            if (
                !Number.isInteger(
                    periodYear
                ) ||
                !Number.isInteger(
                    periodMonth
                ) ||
                periodMonth < 1 ||
                periodMonth > 12
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "Valid periodYear and periodMonth are required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. CALCULATE PERIOD DATES
            |--------------------------------------------------------------------------
            */

            const {
                startDate,
                endDate,
                periodName
            } =
                getPeriodDates(
                    periodYear,
                    periodMonth
                );


            /*
            |--------------------------------------------------------------------------
            | 2. LOAD DEVELOPMENT LEVY SETTING
            |--------------------------------------------------------------------------
            */

            const feeSettings = await getCooperativeFeeSettings(connection, startDate);
            const developmentLevy = feeSettings.development_levy_monthly;


            if (
                developmentLevy <= 0
            ) {
                throw new Error(
                    "Development Levy setting must be greater than zero."
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 3. LOAD REQUIRED GL ACCOUNTS
            |--------------------------------------------------------------------------
            */

            const [glRows] =
                await connection.query(
                    `
                    SELECT
                        account_code,
                        account_id

                    FROM chart_of_accounts

                    WHERE account_code IN (
                        '1130',
                        '4060'
                    )

                      AND is_active = TRUE
                    `
                );


            const gl = {};


            for (
                const row of
                glRows
            ) {

                gl[
                    row.account_code
                ] =
                    row.account_id;
            }


            if (
                !gl["1130"]
            ) {
                throw new Error(
                    "Development Levy Receivable GL account 1130 is not configured."
                );
            }


            if (
                !gl["4060"]
            ) {
                throw new Error(
                    "Development Levy Income GL account 4060 is not configured."
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 4. CREATE OR LOAD COOPERATIVE PERIOD
            |--------------------------------------------------------------------------
            */

            const [existingPeriodRows] =
                await connection.query(
                    `
                    SELECT
                        period_id,
                        status

                    FROM cooperative_periods

                    WHERE period_year = ?
                      AND period_month = ?

                    FOR UPDATE
                    `,
                    [
                        periodYear,
                        periodMonth
                    ]
                );


            let periodId;


            if (
                existingPeriodRows.length >
                0
            ) {

                const existingPeriod = existingPeriodRows[0];

                // Prevent ordinary opening from reopening a closed period
                // The existing period row is already locked FOR UPDATE.
                if (existingPeriod.status !== "open") {
                    await connection.rollback();

                    return res.status(409).json({
                        success: false,
                        code: "PERIOD_REOPEN_REQUIRED",
                        message:
                            "This accounting period is closed. Use the authorized period reopening process.",
                        periodId: existingPeriod.period_id
                    });
                }

                // Preserve existing period metadata and status.
                // Continue only with the existing missing-levy workflow.
                periodId = existingPeriod.period_id;

            } else {

                const [periodResult] =
                    await connection.query(
                        `
                        INSERT INTO cooperative_periods
                        (
                            period_year,
                            period_month,
                            period_name,
                            start_date,
                            end_date,
                            status
                        )
                        VALUES
                        (
                            ?, ?, ?, ?, ?,
                            'open'
                        )
                        `,
                        [
                            periodYear,
                            periodMonth,
                            periodName,
                            startDate,
                            endDate
                        ]
                    );


                periodId =
                    periodResult.insertId;
            }


            /*
            |--------------------------------------------------------------------------
            | 5. LOAD ACTIVE MEMBERS
            |--------------------------------------------------------------------------
            */

            const [members] =
                await connection.query(
                    `
                    SELECT
                        member_id,
                        membership_no

                    FROM members

                    WHERE status = 'active'

                    ORDER BY member_id

                    FOR UPDATE
                    `
                );


            let createdLevies = 0;

            let existingLevies = 0;
            let excludedByOpeningBaseline = 0;


            /*
            |--------------------------------------------------------------------------
            | 6. CREATE MISSING DEVELOPMENT LEVIES
            |--------------------------------------------------------------------------
            |
            | IMPORTANT:
            |
            | Development Levy accrues whether or not
            | the member pays during the period.
            |
            | Fisebililah/Fine is NOT created here.
            |
            */

            for (
                const member of
                members
            ) {

                if (await isBeforeOrInOpeningBalanceMonth(connection, member.member_id, periodYear, periodMonth)) {
                    excludedByOpeningBaseline += 1;
                    continue;
                }

                const [levyRows] =
                    await connection.query(
                        `
                        SELECT
                            levy_id

                        FROM member_monthly_levies

                        WHERE member_id = ?

                          AND period_year = ?

                          AND period_month = ?

                        LIMIT 1

                        FOR UPDATE
                        `,
                        [
                            member.member_id,
                            periodYear,
                            periodMonth
                        ]
                    );


                if (
                    levyRows.length > 0
                ) {

                    existingLevies += 1;

                    continue;
                }


                await connection.query(
                    `
                    INSERT INTO member_monthly_levies
                    (
                        member_id,
                        period_year,
                        period_month,
                        development_levy_due,
                        development_levy_paid,
                        status,
                        paid_date
                    )
                    VALUES
                    (
                        ?, ?, ?, ?,
                        0.00,
                        'unpaid',
                        NULL
                    )
                    `,
                    [
                        member.member_id,
                        periodYear,
                        periodMonth,
                        developmentLevy
                    ]
                );


                createdLevies += 1;
            }


            /*
            |--------------------------------------------------------------------------
            | 7. POST DEVELOPMENT LEVY ACCRUAL JOURNAL
            |--------------------------------------------------------------------------
            |
            | Only NEW levy rows are accrued.
            |
            | Dr 1130 Development Levy Receivable
            | Cr 4060 Development Levy Income
            |
            */

            let journalId =
                null;


            const totalAccrued =
                Number(
                    (
                        createdLevies *
                        developmentLevy
                    ).toFixed(2)
                );


            if (
                totalAccrued > 0
            ) {

                const journalReference =
                    `DEVLEVY-${periodYear}-${pad2(
                        periodMonth
                    )}-${Date.now()}`;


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
                            ?,
                            ?,
                            'development_levy_accrual',
                            ?,
                            ?,
                            'draft',
                            ?
                        )
                        `,
                        [
                            startDate,
                            journalReference,
                            periodId,

                            `Development Levy accrual for ${periodName}`,

                            req.user.userId
                        ]
                    );


                journalId =
                    journalResult.insertId;


                /*
                 * Debit receivable.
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
                        ?, 0.00
                    )
                    `,
                    [
                        journalId,
                        gl["1130"],

                        `Development Levy Receivable - ${periodName}`,

                        totalAccrued
                    ]
                );


                /*
                 * Credit income.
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
                        gl["4060"],

                        `Development Levy Income - ${periodName}`,

                        totalAccrued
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


            /*
            |--------------------------------------------------------------------------
            | 8. COMMIT
            |--------------------------------------------------------------------------
            */

            await connection.commit();


            return res.status(201).json({
                success: true,

                message:
                    "Cooperative period opened and Development Levies accrued successfully.",

                cooperativePeriod: {
                    periodId,
                    periodName,
                    periodYear,
                    periodMonth,
                    startDate,
                    endDate,
                    status:
                        "open"
                },

                developmentLevy: {
                    amountPerMember:
                        developmentLevy,

                    activeMembers:
                        members.length,

                    newlyAccruedMembers:
                        createdLevies,

                    alreadyExisting:
                        existingLevies,

                    excludedByOpeningBaseline,

                    totalAccrued,

                    journalId
                },

                feasibilityLevy: {
                    amountPerMember:
                        feeSettings.feasibility_levy,

                    accruedAtPeriodOpening:
                        false,

                    rule:
                        "Charged once only when the member makes a qualifying payment during the cooperative period."
                }
            });


        } catch (error) {

            await connection.rollback();


            console.error(
                "Open cooperative period error:",
                error
            );


            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to open cooperative period."
            });


        } finally {

            connection.release();
        }
    }
);

/*
|--------------------------------------------------------------------------
| CLOSE COOPERATIVE PERIOD
|--------------------------------------------------------------------------
|
| POST /api/periods/:periodId/close
|
| Body:
|
| {
|   "reason": "September cooperative period completed and reconciled."
| }
|
*/

router.post(
    "/:periodId/close",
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

            await connection.query(
                "SET TRANSACTION ISOLATION LEVEL READ COMMITTED"
            );

            await connection.beginTransaction();

            const periodId =
                Number(
                    req.params.periodId
                );

            const reason =
                String(
                    req.body.reason || ""
                ).trim();


            if (
                !periodId
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "A valid cooperative period ID is required."
                });
            }


            if (
                !reason
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "A reason is required when closing a cooperative period."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. LOCK PERIOD
            |--------------------------------------------------------------------------
            */

            const [periodRows] =
                await connection.query(
                    `
                    SELECT
                        period_id,
                        period_name,

                        DATE_FORMAT(
                            start_date,
                            '%Y-%m-%d'
                        ) AS start_date,

                        DATE_FORMAT(
                            end_date,
                            '%Y-%m-%d'
                        ) AS end_date,

                        status

                    FROM cooperative_periods

                    WHERE period_id = ?

                    FOR UPDATE
                    `,
                    [periodId]
                );


            if (
                periodRows.length === 0
            ) {

                await connection.rollback();

                return res.status(404).json({
                    success: false,

                    message:
                        "Cooperative period not found."
                });
            }


            const period =
                periodRows[0];


            if (
                period.status ===
                "closed"
            ) {

                await connection.rollback();

                return res.status(409).json({
                    success: false,

                    message:
                        "This cooperative period is already closed."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 2. CHECK FOR UNPOSTED RECEIPTS
            |--------------------------------------------------------------------------
            |
            | We should not close a period while receipts
            | inside it are still pending or confirmed.
            |
            */

            const pendingDeposits = await pendingPeriodDeposits(connection,period.start_date,period.end_date,true);
            if (pendingDeposits.count) {
                await connection.rollback();
                return res.status(409).json({success:false,message:`The period cannot be closed: ${pendingDeposits.count} confirmed member deposit(s), totalling NGN ${pendingDeposits.amount.toFixed(2)}, remain unposted. Resolve their allocations first.`});
            }

            const [unpostedRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS pending_count

                    FROM receipts

                    WHERE DATE(receipt_date)
                          BETWEEN ? AND ?

                      AND status IN (
                          'pending',
                          'confirmed'
                      )
                    `,
                    [
                        period.start_date,
                        period.end_date
                    ]
                );


            const pendingReceipts =
                Number(
                    unpostedRows[0]
                        ?.pending_count || 0
                );


            if (
                pendingReceipts > 0
            ) {

                await connection.rollback();

                return res.status(409).json({
                    success: false,

                    message:
                        `The cooperative period cannot be closed because ${pendingReceipts} receipt(s) are still pending or awaiting posting.`
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 3. CLOSE PERIOD
            |--------------------------------------------------------------------------
            */

            // Receipt allocation closure enforcement
            // The cooperative period row is already locked.
            const receiptAllocationReadiness =
                await getReceiptAllocationReadiness(
                    connection,
                    period
                );

            if (receiptAllocationReadiness.ready !== true) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    code: "RECEIPT_ALLOCATION_CLOSURE_BLOCKED",
                    message:
                        "The cooperative period contains unresolved receipt allocation differences.",
                    receiptAllocationReadiness
                });
            }

            // Treasury period closure enforcement
            // The cooperative period row is already locked.
            await lockCustodyAccount(connection, "TREASURY");

            const treasuryReadiness =
                await getTreasuryClosureReadiness(
                    connection,
                    period
                );

            if (treasuryReadiness.ready !== true) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    code: "PERIOD_CLOSURE_BLOCKED",
                    message:
                        "The cooperative period does not satisfy Treasury closure requirements.",
                    treasuryReadiness
                });
            }

            await connection.query(
                `
                UPDATE cooperative_periods

                SET status = 'closed'

                WHERE period_id = ?
                `,
                [periodId]
            );
            await connection.query(
                `
                INSERT INTO cooperative_period_status_history
                (
                    period_id,
                    old_status,
                    new_status,
                    reason,
                    changed_by
                )
                VALUES
                (
                    ?,
                    'open',
                    'closed',
                    ?,
                    ?
                )
                `,
                [
                    periodId,
                    reason,
                    req.user.userId
                ]
            );

            // Final report and period close commit together; readiness never precedes reconciliation.
            await freezeBook(connection,periodId,req.user.userId);
            await connection.commit();


            return res.json({
                success: true,

                message:
                    "Cooperative period closed successfully. Its monthly account book is ready in Reports.",

                cooperativePeriod: {
                    periodId:
                        period.period_id,

                    periodName:
                        period.period_name,

                    startDate:
                        period.start_date,

                    endDate:
                        period.end_date,

                    status:
                        "closed",

                    reason
                }
            });


        } catch (error) {

            await connection.rollback();

            if (error.code === 'ER_LOCK_WAIT_TIMEOUT' || error.code === 'ER_LOCK_DEADLOCK') {
                return res.status(409).json({
                    success: false,
                    code: 'PERIOD_CLOSE_CONFLICT',
                    message: 'Another transaction interrupted closing. Refresh the period status and try again.'
                });
            }

            const clientError = Number.isInteger(error.status) && error.status >= 400 && error.status < 500;
            if (!clientError) console.error('Close cooperative period error', error.code, error.errno);
            return res.status(clientError ? error.status : 500).json({
                success: false,
                message: clientError && error.message ? error.message : 'Unable to close cooperative period.'
            });

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| REOPEN COOPERATIVE PERIOD
|--------------------------------------------------------------------------
|
| POST /api/periods/:periodId/reopen
|
| Reopening is more sensitive than closing,
| so only senior roles are allowed.
|
*/

router.post(
    "/:periodId/reopen",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            await connection.beginTransaction();

            const periodId =
                Number(
                    req.params.periodId
                );

            const reason =
                String(
                    req.body.reason || ""
                ).trim();


            if (
                !periodId
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "A valid cooperative period ID is required."
                });
            }


            if (
                !reason
            ) {

                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        "A reason is required when reopening a cooperative period."
                });
            }


            const [periodRows] =
                await connection.query(
                    `
                    SELECT
                        period_id,
                        period_name,

                        DATE_FORMAT(
                            start_date,
                            '%Y-%m-%d'
                        ) AS start_date,

                        DATE_FORMAT(
                            end_date,
                            '%Y-%m-%d'
                        ) AS end_date,

                        status

                    FROM cooperative_periods

                    WHERE period_id = ?

                    FOR UPDATE
                    `,
                    [periodId]
                );


            if (
                periodRows.length === 0
            ) {

                await connection.rollback();

                return res.status(404).json({
                    success: false,

                    message:
                        "Cooperative period not found."
                });
            }


            const period =
                periodRows[0];


            if (
                period.status ===
                "open"
            ) {

                await connection.rollback();

                return res.status(409).json({
                    success: false,

                    message:
                        "This cooperative period is already open."
                });
            }


            await connection.query(
                `
                UPDATE cooperative_periods

                SET status = 'open'

                WHERE period_id = ?
                `,
                [periodId]
            );
await connection.query(
    `
    INSERT INTO cooperative_period_status_history
    (
        period_id,
        old_status,
        new_status,
        reason,
        changed_by
    )
    VALUES
    (
        ?,
        'closed',
        'open',
        ?,
        ?
    )
    `,
    [
        periodId,
        reason,
        req.user.userId
    ]
);

            await connection.commit();


            return res.json({
                success: true,

                message:
                    "Cooperative period reopened successfully.",

                cooperativePeriod: {
                    periodId:
                        period.period_id,

                    periodName:
                        period.period_name,

                    startDate:
                        period.start_date,

                    endDate:
                        period.end_date,

                    status:
                        "open",

                    reason
                }
            });


        } catch (error) {

            await connection.rollback();

            if (error.code === 'ER_LOCK_WAIT_TIMEOUT' || error.code === 'ER_LOCK_DEADLOCK') {
                return res.status(409).json({
                    success: false,
                    code: 'PERIOD_REOPEN_CONFLICT',
                    message: 'Another transaction interrupted reopening. Refresh the period status and try again.'
                });
            }

            console.error('Reopen cooperative period error', error.code, error.errno);
            return res.status(500).json({
                success: false,
                message: 'Unable to reopen cooperative period.'
            });

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| COOPERATIVE PERIOD SUMMARY / PRE-CLOSE RECONCILIATION
|--------------------------------------------------------------------------
|
| GET /api/periods/:periodId/summary
|
*/

router.get(
    "/:periodId/summary",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant",
        "Cashier"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            const periodId =
                Number(
                    req.params.periodId
                );

            if (
                !periodId
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "A valid cooperative period ID is required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. LOAD PERIOD
            |--------------------------------------------------------------------------
            */

            const [periodRows] =
                await connection.query(
                    `
                    SELECT
                        period_id,
                        period_year,
                        period_month,
                        period_name,

                        DATE_FORMAT(
                            start_date,
                            '%Y-%m-%d'
                        ) AS start_date,

                        DATE_FORMAT(
                            end_date,
                            '%Y-%m-%d'
                        ) AS end_date,

                        status

                    FROM cooperative_periods

                    WHERE period_id = ?

                    LIMIT 1
                    `,
                    [periodId]
                );


            if (
                periodRows.length === 0
            ) {
                return res.status(404).json({
                    success: false,
                    message:
                        "Cooperative period not found."
                });
            }


            const period =
                periodRows[0];


            /*
            |--------------------------------------------------------------------------
            | 2. ACTIVE MEMBERS
            |--------------------------------------------------------------------------
            */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS active_members

                    FROM members

                    WHERE status = 'active'
                    `
                );


            const activeMembers =
                Number(
                    memberRows[0]
                        ?.active_members || 0
                );


            /*
            |--------------------------------------------------------------------------
            | 3. DEVELOPMENT LEVY SUMMARY
            |--------------------------------------------------------------------------
            */

            const [developmentRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS member_records,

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
                        ) AS outstanding

                    FROM member_monthly_levies mml
                    JOIN cooperative_periods cp
                      ON cp.period_year = mml.period_year
                     AND cp.period_month = mml.period_month
                    LEFT JOIN member_opening_balances mob
                      ON mob.member_id = mml.member_id
                     AND mob.status IN ('draft', 'posted')
                     AND mob.effective_date <= ?

                    WHERE mml.period_year = ?
                      AND mml.period_month = ?
                      AND (mob.member_id IS NULL OR mml.period_year > 2026
                           OR (mml.period_year = 2026 AND mml.period_month > 9))
                    `,
                    [
                        period.end_date,
                        period.period_year,
                        period.period_month
                    ]
                );


            const developmentLevy = {
                memberRecords:
                    Number(
                        developmentRows[0]
                            ?.member_records || 0
                    ),

                accrued:
                    Number(
                        developmentRows[0]
                            ?.total_due || 0
                    ),

                collected:
                    Number(
                        developmentRows[0]
                            ?.total_paid || 0
                    ),

                outstanding:
                    Number(
                        developmentRows[0]
                            ?.outstanding || 0
                    )
            };


            /*
            |--------------------------------------------------------------------------
            | 4. Fisebililah/Fine SUMMARY
            |--------------------------------------------------------------------------
            */

            const [feasibilityRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS triggered_members,

                        COALESCE(
                            SUM(
                                feasibility_fee_paid
                            ),
                            0
                        ) AS total_collected

                    FROM member_period_fees

                    WHERE period_id = ?

                      AND feasibility_fee_paid > 0
                    `,
                    [periodId]
                );


            const feasibilityLevy = {
                triggeredMembers:
                    Number(
                        feasibilityRows[0]
                            ?.triggered_members || 0
                    ),

                collected:
                    Number(
                        feasibilityRows[0]
                            ?.total_collected || 0
                    )
            };


            /*
            |--------------------------------------------------------------------------
            | 5. RECEIPT SUMMARY
            |--------------------------------------------------------------------------
            */

            const [receiptSummaryRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS posted_receipts,

                        COALESCE(
                            SUM(amount),
                            0
                        ) AS total_received

                    FROM receipts

                    WHERE DATE(receipt_date)
                          BETWEEN ? AND ?

                      AND status = 'posted'
                    `,
                    [
                        period.start_date,
                        period.end_date
                    ]
                );


            const receipts = {
                postedCount:
                    Number(
                        receiptSummaryRows[0]
                            ?.posted_receipts || 0
                    ),

                totalReceived:
                    Number(
                        receiptSummaryRows[0]
                            ?.total_received || 0
                    )
            };


            /*
            |--------------------------------------------------------------------------
            | 6. UNPOSTED RECEIPTS
            |--------------------------------------------------------------------------
            */

            const [pendingRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS pending_count,

                        COALESCE(
                            SUM(amount),
                            0
                        ) AS pending_amount

                    FROM receipts

                    WHERE DATE(receipt_date)
                          BETWEEN ? AND ?

                      AND status IN (
                          'pending',
                          'confirmed'
                      )
                    `,
                    [
                        period.start_date,
                        period.end_date
                    ]
                );


            receipts.pendingCount =
                Number(
                    pendingRows[0]
                        ?.pending_count || 0
                );

            receipts.pendingAmount =
                Number(
                    pendingRows[0]
                        ?.pending_amount || 0
                );


            /*
            |--------------------------------------------------------------------------
            | 7. RECEIPT ALLOCATION SUMMARY
            |--------------------------------------------------------------------------
            */

            const [allocationRows] =
                await connection.query(
                    `
                    SELECT
                        ra.allocation_type,

                        COALESCE(
                            SUM(
                                ra.amount
                            ),
                            0
                        ) AS total_amount

                    FROM receipt_allocations ra

                    JOIN receipts r
                        ON r.receipt_id =
                           ra.receipt_id

                    WHERE DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status =
                          'posted'

                    GROUP BY
                        ra.allocation_type
                    `,
                    [
                        period.start_date,
                        period.end_date
                    ]
                );


            const allocationMap = {};


            for (
                const row of
                allocationRows
            ) {

                allocationMap[
                    row.allocation_type
                ] =
                    Number(
                        row.total_amount
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | 8. NORMAL + COMPASSION LOAN REPAYMENTS
            |--------------------------------------------------------------------------
            */

            const [loanRows] =
                await connection.query(
                    `
                    SELECT
                        fp.product_code,

                        COALESCE(
                            SUM(
                                ra.amount
                            ),
                            0
                        ) AS total_paid

                    FROM receipt_allocations ra

                    JOIN receipts r
                        ON r.receipt_id =
                           ra.receipt_id

                    JOIN financing_accounts fa
                        ON fa.financing_id =
                           ra.financing_id

                    JOIN financing_products fp
                        ON fp.product_id =
                           fa.product_id

                    WHERE ra.allocation_type =
                          'financing_repayment'

                      AND DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status =
                          'posted'

                    GROUP BY
                        fp.product_code
                    `,
                    [
                        period.start_date,
                        period.end_date
                    ]
                );


            let normalLoanRepayments = 0;

            let compassionLoanRepayments = 0;


            for (
                const row of
                loanRows
            ) {

                if (
                    row.product_code ===
                    "QH-001"
                ) {

                    normalLoanRepayments +=
                        Number(
                            row.total_paid
                        );

                } else if (
                    row.product_code ===
                    "CL-001"
                ) {

                    compassionLoanRepayments +=
                        Number(
                            row.total_paid
                        );
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 9. BANK RECEIPTS BY BANK ACCOUNT
            |--------------------------------------------------------------------------
            */

            const [bankRows] =
                await connection.query(
                    `
                    SELECT
                        ba.bank_account_id,
                        ba.bank_name,
                        ba.account_name,
                        ba.account_number,

                        COUNT(
                            r.receipt_id
                        ) AS receipt_count,

                        COALESCE(
                            SUM(
                                r.amount
                            ),
                            0
                        ) AS total_received

                    FROM receipts r

                    JOIN bank_accounts ba
                        ON ba.bank_account_id =
                           r.bank_account_id

                    WHERE DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status =
                          'posted'

                    GROUP BY
                        ba.bank_account_id,
                        ba.bank_name,
                        ba.account_name,
                        ba.account_number

                    ORDER BY
                        ba.bank_name
                    `,
                    [
                        period.start_date,
                        period.end_date
                    ]
                );


            /*
            |--------------------------------------------------------------------------
            | 10. CONTROL TOTAL
            |--------------------------------------------------------------------------
            |
            | All allocation totals should equal
            | all posted receipts for the period.
            |
            */

            const totalAllocated =
                Number(
                    allocationRows
                        .reduce(
                            (
                                sum,
                                row
                            ) =>
                                sum +
                                Number(
                                    row.total_amount || 0
                                ),
                            0
                        )
                        .toFixed(2)
                );


            const allocationDifference =
                Number(
                    (
                        receipts.totalReceived -
                        totalAllocated
                    ).toFixed(2)
                );


            /*
            |--------------------------------------------------------------------------
            | 11. CLOSE READINESS
            |--------------------------------------------------------------------------
            */

            const unpostedDeposits = await pendingPeriodDeposits(connection,period.start_date,period.end_date);

            const receiptAllocationReadiness =
                await getReceiptAllocationReadiness(
                    connection,
                    period
                );

            const treasuryReadiness =
                await getTreasuryClosureReadiness(
                    connection,
                    period
                );

            const structuredBlockers = [];

            if (unpostedDeposits.count > 0) {
                structuredBlockers.push({
                    code: "UNPOSTED_DEPOSITS",
                    source: "collections",
                    count: unpostedDeposits.count,
                    amount: unpostedDeposits.amount,
                    message:
                        `${unpostedDeposits.count} confirmed deposit(s), totalling NGN ${unpostedDeposits.amount.toFixed(2)}, have not been posted.`
                });
            }

            if (receipts.pendingCount > 0) {
                structuredBlockers.push({
                    code: "PENDING_RECEIPTS",
                    source: "collections",
                    count: receipts.pendingCount,
                    message:
                        `${receipts.pendingCount} receipt(s) are still pending or confirmed.`
                });
            }

            structuredBlockers.push(
                ...receiptAllocationReadiness.blockers.map(
                    blocker => ({
                        ...blocker,
                        source: "receipt_allocation"
                    })
                ),
                ...treasuryReadiness.blockers.map(
                    blocker => ({
                        ...blocker,
                        source: "treasury"
                    })
                )
            );

            const closeReady =
                unpostedDeposits.count === 0 &&
                receipts.pendingCount === 0 &&
                receiptAllocationReadiness.ready === true &&
                treasuryReadiness.ready === true &&
                structuredBlockers.length === 0;

            const closeBlockers =
                structuredBlockers.map(
                    blocker => blocker.message
                );


            /*
            |--------------------------------------------------------------------------
            | 12. RETURN SUMMARY
            |--------------------------------------------------------------------------
            */

            return res.json({
                success: true,

                summary: {

                    cooperativePeriod: {
                        periodId:
                            period.period_id,

                        periodName:
                            period.period_name,

                        periodYear:
                            period.period_year,

                        periodMonth:
                            period.period_month,

                        startDate:
                            period.start_date,

                        endDate:
                            period.end_date,

                        status:
                            period.status
                    },


                    membership: {
                        activeMembers
                    },


                    developmentLevy,


                    feasibilityLevy,


                    receipts,


                    allocations: {

                        registrationFees:
                            Number(
                                allocationMap
                                    .registration_fee || 0
                            ),

                        bylawFees:
                            Number(
                                allocationMap
                                    .bylaw_fee || 0
                            ),

                        passbookFees:
                            Number(
                                allocationMap
                                    .passbook_fee || 0
                            ),

                        developmentLevy:
                            Number(
                                allocationMap
                                    .development_levy || 0
                            ),

                        feasibilityLevy:
                            feasibilityLevy
                                .collected,

                        shareCapital:
                            Number(
                                allocationMap
                                    .shares || 0
                            ),

                        normalLoanRepayments:
                            Number(
                                normalLoanRepayments
                                    .toFixed(2)
                            ),

                        compassionLoanRepayments:
                            Number(
                                compassionLoanRepayments
                                    .toFixed(2)
                            ),

                        internalBusinessRepayments:
                            Number(
                                allocationMap
                                    .internal_business_repayment || 0
                            ),

                        targetSavings:
                            Number(
                                allocationMap
                                    .target_savings || 0
                            ),

                        ordinarySavings:
                            Number(
                                allocationMap
                                    .savings || 0
                            )
                    },


                    bankReceipts:
                        bankRows.map(
                            bank => ({
                                bankAccountId:
                                    bank.bank_account_id,

                                bankName:
                                    bank.bank_name,

                                accountName:
                                    bank.account_name,

                                accountNumber:
                                    bank.account_number,

                                receiptCount:
                                    Number(
                                        bank.receipt_count
                                    ),

                                totalReceived:
                                    Number(
                                        bank.total_received
                                    )
                            })
                        ),


                    reconciliation: {
                        postedReceipts:
                            receipts.totalReceived,

                        totalAllocated,

                        difference:
                            allocationDifference,

                        balanced: receiptAllocationReadiness.ready === true
                    },


                    closeReadiness: {
                        unpostedDeposits,
                        ready:
                            closeReady,

                        blockers: closeBlockers,
                        structuredBlockers,
                        receiptAllocation: receiptAllocationReadiness,
                        treasury: treasuryReadiness
                    }
                }
            });


        } catch (error) {

            console.error(
                "Cooperative period summary error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to generate cooperative period summary."
            });

        } finally {

            connection.release();
        }
    }
);
module.exports = router;
