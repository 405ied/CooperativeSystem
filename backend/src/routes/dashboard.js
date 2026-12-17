const {STAFF_ROLES}=require('../services/staffAccess');
const express = require("express");
const pool = require("../db");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();


/*
|--------------------------------------------------------------------------
| MANAGEMENT DASHBOARD SUMMARY
|--------------------------------------------------------------------------
|
| GET /api/dashboard/summary
|
*/

router.get(
    "/summary",
    authenticateToken,
    requireRole(...STAFF_ROLES),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            /*
            |--------------------------------------------------------------------------
            | 1. CURRENT / MOST RECENT COOPERATIVE PERIOD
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

                    ORDER BY
                        start_date DESC,
                        period_id DESC

                    LIMIT 1
                    `
                );


            const currentPeriod =
                periodRows[0] || null;

            const [openPeriodRows] =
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

                    WHERE status = 'open'

                    ORDER BY
                        start_date DESC,
                        period_id DESC

                    LIMIT 1
                    `
                );


            const openPeriod =
                openPeriodRows[0] || null;

            /*
            |--------------------------------------------------------------------------
            | 2. MEMBERSHIP SUMMARY
            |--------------------------------------------------------------------------
            */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        COUNT(*) AS total_members,

                        SUM(
                            CASE
                                WHEN status = 'active'
                                THEN 1
                                ELSE 0
                            END
                        ) AS active_members,

                        SUM(
                            CASE
                                WHEN status <> 'active'
                                THEN 1
                                ELSE 0
                            END
                        ) AS inactive_members

                    FROM members
                    `
                );


            const membership = {
                total:
                    Number(
                        memberRows[0]
                            ?.total_members || 0
                    ),

                active:
                    Number(
                        memberRows[0]
                            ?.active_members || 0
                    ),

                inactive:
                    Number(
                        memberRows[0]
                            ?.inactive_members || 0
                    )
            };


            /*
            |--------------------------------------------------------------------------
            | 3. MEMBER SAVINGS + SHARE CAPITAL
            |--------------------------------------------------------------------------
            */

            const [accountRows] =
                await connection.query(
                    `
                    SELECT
                        mat.code,

                        COALESCE(
                            SUM(
                                CASE
                                    WHEN mle.direction =
                                         'credit'

                                    THEN mle.amount

                                    ELSE -mle.amount
                                END
                            ),
                            0
                        ) AS balance

                    FROM member_accounts ma

                    JOIN member_account_types mat
                        ON mat.account_type_id =
                           ma.account_type_id

                    LEFT JOIN member_ledger_entries mle
                        ON mle.member_account_id =
                           ma.member_account_id

                    LEFT JOIN receipts original_receipt
                        ON mle.source_type =
                           'receipt'

                       AND original_receipt.receipt_id =
                           mle.source_id

                    WHERE
                        (
                            mle.source_type <>
                                'receipt'

                            OR original_receipt.status
                                IS NULL

                            OR original_receipt.status <>
                                'reversed'
                        )

                        AND (
                            mle.source_type <>
                                'receipt_reversal'
                        )

                        AND mat.code IN (
                            'ORD_SAV',
                            'TGT_SAV',
                            'SHARES'
                        )

                    GROUP BY
                        mat.code
                    `
                );


            const accountBalances = {
                ordinarySavings: 0,
                targetSavings: 0,
                shareCapital: 0
            };


            for (
                const row of
                accountRows
            ) {

                const balance =
                    Number(
                        row.balance || 0
                    );


                if (
                    row.code ===
                    "ORD_SAV"
                ) {

                    accountBalances
                        .ordinarySavings =
                        balance;

                } else if (
                    row.code ===
                    "TGT_SAV"
                ) {

                    accountBalances
                        .targetSavings =
                        balance;

                } else if (
                    row.code ===
                    "SHARES"
                ) {

                    accountBalances
                        .shareCapital =
                        balance;
                }
            }


            accountBalances.totalSavings =
                Number(
                    (
                        accountBalances
                            .ordinarySavings +
                        accountBalances
                            .shareCapital
                    ).toFixed(2)
                );


            /*
            |--------------------------------------------------------------------------
            | 4. CURRENT LOAN OUTSTANDING
            |--------------------------------------------------------------------------
            */

            const [loanRows] =
                await connection.query(
                    `
                    SELECT
                        fp.product_code,

                        COALESCE(
                            SUM(
                                fi.total_due -
                                fi.amount_paid
                            ),
                            0
                        ) AS outstanding

                    FROM financing_accounts fa

                    JOIN financing_products fp
                        ON fp.product_id =
                           fa.product_id

                    JOIN financing_installments fi
                        ON fi.financing_id =
                           fa.financing_id

                    WHERE fp.product_code IN (
                        'QH-001',
                        'CL-001'
                    )

                    GROUP BY
                        fp.product_code
                    `
                );


            let openingLiabilityRows;
            try {
                [openingLiabilityRows] = await connection.query(`
                SELECT
                    COALESCE(SUM(GREATEST(mob.normal_loan_outstanding - COALESCE(repayments.normal_loan, 0), 0)), 0) AS normal_loan,
                    COALESCE(SUM(GREATEST(mob.compassion_loan_outstanding - COALESCE(repayments.compassion_loan, 0), 0)), 0) AS compassion_loan,
                    COALESCE(SUM(GREATEST(mob.internal_business_outstanding - COALESCE(repayments.internal_business, 0), 0)), 0) AS internal_business,
                    COALESCE(SUM(GREATEST(mob.external_business_outstanding-COALESCE(repayments.external_business,0),0)), 0) AS external_business,
                    COALESCE(SUM(mob.other_member_liability), 0) AS other_liabilities
                FROM member_opening_balances mob
                LEFT JOIN (
                    SELECT member_id,
                        SUM(CASE WHEN liability_type = 'normal_loan' THEN amount ELSE 0 END) AS normal_loan,
                        SUM(CASE WHEN liability_type = 'compassion_loan' THEN amount ELSE 0 END) AS compassion_loan,
                        SUM(CASE WHEN liability_type = 'internal_business' THEN amount ELSE 0 END) AS internal_business,
                        SUM(CASE WHEN liability_type='external_business' THEN amount ELSE 0 END) AS external_business
                    FROM member_opening_liability_repayments
                    WHERE reversed_at IS NULL AND payment_date <= CURRENT_DATE
                    GROUP BY member_id
                ) repayments ON repayments.member_id = mob.member_id
                WHERE mob.status IN ('draft', 'posted')
                  AND mob.effective_date <= CURRENT_DATE
                `);
            } catch (error) {
                if (error.code !== "ER_NO_SUCH_TABLE") throw error;
                [openingLiabilityRows] = await connection.query(`
                    SELECT COALESCE(SUM(normal_loan_outstanding), 0) AS normal_loan,
                           COALESCE(SUM(compassion_loan_outstanding), 0) AS compassion_loan,
                           COALESCE(SUM(internal_business_outstanding), 0) AS internal_business,
                           COALESCE(SUM(external_business_outstanding), 0) AS external_business,
                           COALESCE(SUM(other_member_liability), 0) AS other_liabilities
                    FROM member_opening_balances
                    WHERE status IN ('draft', 'posted') AND effective_date <= CURRENT_DATE
                `);
            }
            const openingLiabilities = openingLiabilityRows[0] || {};

            let normalLoanOutstanding = Number(openingLiabilities.normal_loan || 0);
            let compassionLoanOutstanding = Number(openingLiabilities.compassion_loan || 0);
            const openingInternalBusinessOutstanding = Number(openingLiabilities.internal_business || 0);
            const otherMemberLiabilities = Number(openingLiabilities.other_liabilities || 0);


            for (
                const row of
                loanRows
            ) {

                if (
                    row.product_code ===
                    "QH-001"
                ) {

                    normalLoanOutstanding = Number((normalLoanOutstanding + Number(row.outstanding || 0)).toFixed(2));

                } else if (
                    row.product_code ===
                    "CL-001"
                ) {

                    compassionLoanOutstanding = Number((compassionLoanOutstanding + Number(row.outstanding || 0)).toFixed(2));
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 5. CURRENT INTERNAL BUSINESS OUTSTANDING
            |--------------------------------------------------------------------------
            */

            const [businessRows] =
                await connection.query(
                    `
                    SELECT
                        COALESCE(
                            SUM(
                                bi.amount_due -
                                bi.amount_paid
                            ),
                            0
                        ) AS outstanding,
                        (SELECT COALESCE(SUM(GREATEST(ext.selling_price - ext.total_paid, 0)), 0)
                         FROM business_transactions ext
                         WHERE ext.business_type = 'external'
                           AND ext.status IN ('active', 'defaulted')) AS external_customers

                    FROM business_transactions bt

                    JOIN business_installments bi
                        ON bi.business_id =
                           bt.business_id

                    WHERE bt.business_type =
                          'internal'

                      AND bt.status IN (
                          'approved',
                          'active',
                          'fully_paid'
                      )
                    `
                );

            const [openingDevelopmentRows] = await connection.query(`
                SELECT
                    COALESCE(SUM(mob.development_levy_arrears), 0) AS total_due,
                    COALESCE(SUM(COALESCE(repayments.amount_paid, 0)), 0) AS total_paid,
                    COALESCE(SUM(GREATEST(mob.development_levy_arrears - COALESCE(repayments.amount_paid, 0), 0)), 0) AS outstanding
                FROM member_opening_balances mob
                LEFT JOIN (
                    SELECT member_id, SUM(amount) AS amount_paid
                    FROM member_opening_liability_repayments
                    WHERE liability_type = 'development_levy_arrears'
                      AND reversed_at IS NULL AND payment_date <= CURRENT_DATE
                    GROUP BY member_id
                ) repayments ON repayments.member_id = mob.member_id
                WHERE mob.status IN ('draft', 'posted')
                  AND mob.effective_date <= CURRENT_DATE
            `);


            const internalBusinessOutstanding = Number(businessRows[0]?.outstanding || 0)
                + openingInternalBusinessOutstanding;
            const externalMemberOpening = Number(openingLiabilities.external_business || 0);
            const externalCustomers = Number(businessRows[0].external_customers);
            const externalBusinessOutstanding = Number((externalMemberOpening + externalCustomers).toFixed(2));


            /*
            |--------------------------------------------------------------------------
            | 6. DEVELOPMENT LEVY ARREARS
            |--------------------------------------------------------------------------
            */

            const [developmentRows] =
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
                        ) AS outstanding

                    FROM member_monthly_levies mml
                    LEFT JOIN member_opening_balances mob
                      ON mob.member_id = mml.member_id
                     AND mob.status IN ('draft', 'posted')
                     AND mob.effective_date <= CURRENT_DATE
                    WHERE mob.member_id IS NULL
                       OR mml.period_year > 2026
                       OR (mml.period_year = 2026 AND mml.period_month > 9)
                    `
                );


            const developmentLevy = {
                due:
                    Number(
                        developmentRows[0]
                            ?.total_due || 0
                    ),

                paid:
                    Number(
                        developmentRows[0]
                            ?.total_paid || 0
                    ),

                outstanding:
                    Number(
                        developmentRows[0]
                            ?.outstanding || 0
                    ) + Number(openingDevelopmentRows[0]?.outstanding || 0)
            };

            developmentLevy.due += Number(openingDevelopmentRows[0]?.total_due || 0);
            developmentLevy.paid += Number(openingDevelopmentRows[0]?.total_paid || 0);


            /*
            |--------------------------------------------------------------------------
            | 7. CURRENT PERIOD RECEIPTS
            |--------------------------------------------------------------------------
            */

            let periodReceipts = {
                count: 0,
                totalReceived: 0
            };


            if (
                currentPeriod
            ) {

                const [receiptRows] =
                    await connection.query(
                        `
                        SELECT
                            COUNT(*) AS receipt_count,

                            COALESCE(
                                SUM(amount),
                                0
                            ) AS total_received

                        FROM receipts

                        WHERE DATE(receipt_date)
                              BETWEEN ? AND ?

                          AND status =
                              'posted'
                        `,
                        [
                            currentPeriod.start_date,
                            currentPeriod.end_date
                        ]
                    );


                periodReceipts = {
                    count:
                        Number(
                            receiptRows[0]
                                ?.receipt_count || 0
                        ),

                    totalReceived:
                        Number(
                            receiptRows[0]
                                ?.total_received || 0
                        )
                };
            }


            /*
            |--------------------------------------------------------------------------
            | 8. CURRENT PERIOD ALLOCATIONS
            |--------------------------------------------------------------------------
            */

            const periodAllocations = {
                developmentLevy: 0,
                feasibilityLevy: 0,

                normalLoan: 0,
                compassionLoan: 0,

                internalBusiness: 0,
                externalBusiness:0,

                targetSavings: 0,
                ordinarySavings: 0,
                shareCapital: 0
            };


            if (
                currentPeriod
            ) {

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

                        WHERE DATE(
                            r.receipt_date
                        ) BETWEEN ? AND ?

                          AND r.status =
                              'posted'

                        GROUP BY
                            ra.allocation_type
                        `,
                        [
                            currentPeriod.start_date,
                            currentPeriod.end_date
                        ]
                    );


                for (
                    const row of
                    allocationRows
                ) {

                    const amount =
                        Number(
                            row.total_amount || 0
                        );


                    switch (
                        row.allocation_type
                    ) {

                        case "development_levy":

                            periodAllocations
                                .developmentLevy +=
                                amount;

                            break;


                        case "feasibility_levy":

                            periodAllocations
                                .feasibilityLevy +=
                                amount;

                            break;


                        case "external_business_repayment":
                            periodAllocations.externalBusiness += Number(row.total_amount||row.amount||0);
                            break;

                        case "internal_business_repayment":

                            periodAllocations
                                .internalBusiness +=
                                amount;

                            break;


                        case "target_savings":

                            periodAllocations
                                .targetSavings +=
                                amount;

                            break;


                        case "savings":

                            periodAllocations
                                .ordinarySavings +=
                                amount;

                            break;


                        case "shares":

                            periodAllocations
                                .shareCapital +=
                                amount;

                            break;
                    }
                }


                /*
                 * Financing repayment classification.
                 */

                const [financingRows] =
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

                          AND DATE(
                              r.receipt_date
                          ) BETWEEN ? AND ?

                          AND r.status =
                              'posted'

                        GROUP BY
                            fp.product_code
                        `,
                        [
                            currentPeriod.start_date,
                            currentPeriod.end_date
                        ]
                    );


                for (
                    const row of
                    financingRows
                ) {

                    if (
                        row.product_code ===
                        "CL-001"
                    ) {

                        periodAllocations
                            .compassionLoan =
                            Number(
                                row.total_paid
                            );

                    } else if (
                        row.product_code ===
                        "QH-001"
                    ) {

                        periodAllocations
                            .normalLoan =
                            Number(
                                row.total_paid
                            );
                    }
                }

                let openingRepaymentRows = [];
                try {
                    [openingRepaymentRows] = await connection.query(`
                    SELECT r.liability_type, COALESCE(SUM(r.amount), 0) AS total_paid
                    FROM member_opening_liability_repayments r
                    JOIN receipts rc ON rc.receipt_id = r.receipt_id
                    WHERE r.reversed_at IS NULL AND rc.status = 'posted'
                      AND r.payment_date BETWEEN ? AND ?
                    GROUP BY r.liability_type
                    `, [currentPeriod.start_date, currentPeriod.end_date]);
                } catch (error) {
                    if (error.code !== "ER_NO_SUCH_TABLE") throw error;
                }
                for (const row of openingRepaymentRows) {
                    if (row.liability_type === "normal_loan") periodAllocations.normalLoan += Number(row.total_paid || 0);
                    if (row.liability_type === "compassion_loan") periodAllocations.compassionLoan += Number(row.total_paid || 0);
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 9. BANK RECEIPTS BY BANK
            |--------------------------------------------------------------------------
            */

            let bankReceipts = [];


            if (
                currentPeriod
            ) {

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

                        WHERE DATE(
                            r.receipt_date
                        ) BETWEEN ? AND ?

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
                            currentPeriod.start_date,
                            currentPeriod.end_date
                        ]
                    );


                bankReceipts =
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
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | 10. RECENT RECEIPTS
            |--------------------------------------------------------------------------
            */

            const [recentRows] =
                await connection.query(
                    `
                    SELECT
                        r.receipt_id,
                        r.receipt_no,

                        DATE_FORMAT(
                            r.receipt_date,
                            '%Y-%m-%d'
                        ) AS receipt_date,

                        r.amount,
                        r.status,

                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        pm.name AS payment_method

                    FROM receipts r

                    LEFT JOIN members m
                        ON m.member_id =
                           r.member_id

                    JOIN payment_methods pm
                        ON pm.payment_method_id =
                           r.payment_method_id

                    ORDER BY
                        r.created_at DESC,
                        r.receipt_id DESC

                    LIMIT 10
                    `
                );


            const recentReceipts =
                recentRows.map(
                    receipt => ({
                        receiptId:
                            receipt.receipt_id,

                        receiptNo:
                            receipt.receipt_no,

                        receiptDate:
                            receipt.receipt_date,

                        memberNo:
                            receipt.membership_no,

                        memberName:
                            `${receipt.first_name || ""} ${receipt.last_name || ""}`.trim(),

                        amount:
                            Number(
                                receipt.amount
                            ),

                        paymentMethod:
                            receipt.payment_method,

                        status:
                            receipt.status
                    })
                );


            /*
            |--------------------------------------------------------------------------
            | 11. CONSOLIDATED OUTSTANDING
            |--------------------------------------------------------------------------
            */

            const totalOutstandingObligations =
                Number(
                    (
                        normalLoanOutstanding +
                        compassionLoanOutstanding +
                        internalBusinessOutstanding +
                        externalBusinessOutstanding +
                        otherMemberLiabilities +
                        developmentLevy.outstanding
                    ).toFixed(2)
                );


            /*
            |--------------------------------------------------------------------------
            | 12. RETURN DASHBOARD
            |--------------------------------------------------------------------------
            */

            return res.json({
                success: true,

                dashboard: {

                    periods: {

    latest:
        currentPeriod
            ? {
                periodId:
                    currentPeriod.period_id,

                periodName:
                    currentPeriod.period_name,

                periodYear:
                    currentPeriod.period_year,

                periodMonth:
                    currentPeriod.period_month,

                startDate:
                    currentPeriod.start_date,

                endDate:
                    currentPeriod.end_date,

                status:
                    currentPeriod.status
            }
            : null,


    open:
        openPeriod
            ? {
                periodId:
                    openPeriod.period_id,

                periodName:
                    openPeriod.period_name,

                periodYear:
                    openPeriod.period_year,

                periodMonth:
                    openPeriod.period_month,

                startDate:
                    openPeriod.start_date,

                endDate:
                    openPeriod.end_date,

                status:
                    openPeriod.status
            }
            : null
},


                    membership,


                    memberFunds: {
                        ordinarySavings:
                            accountBalances
                                .ordinarySavings,

                        targetSavings:
                            accountBalances
                                .targetSavings,

                        totalSavings:
                            accountBalances
                                .totalSavings,

                        shareCapital:
                            accountBalances
                                .shareCapital
                    },


                    outstandingObligations: {
                        normalLoan:
                            normalLoanOutstanding,

                        compassionLoan:
                            compassionLoanOutstanding,

                        internalBusiness:
                            internalBusinessOutstanding,

                        externalBusiness: externalBusinessOutstanding,
                        externalMemberOpening,
                        externalCustomers,
                        otherMemberLiabilities,

                    developmentLevyPosition: {
                        cumulativeDue:
                            developmentLevy.due,

                        cumulativePaid:
                            developmentLevy.paid,

                        cumulativeOutstanding:
                            developmentLevy.outstanding
                    },

                        total:
                            totalOutstandingObligations
                    },


                    developmentLevy,


                    currentPeriodActivity: {
                        receipts:
                            periodReceipts,

                        allocations:
                            periodAllocations,

                        bankReceipts
                    },


                    recentReceipts
                }
            });


        } catch (error) {

            console.error(
                "Dashboard summary error:",
                error
            );


            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to load management dashboard."
            });


        } finally {

            connection.release();
        }
    }
);


module.exports = router;
