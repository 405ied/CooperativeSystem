const express = require("express");
const pool = require("../db");
const PDFDocument = require("pdfkit");
const QRCode = require("qrcode");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();


/*
|--------------------------------------------------------------------------
| MEMBER COOPERATIVE-PERIOD STATEMENT
|--------------------------------------------------------------------------
|
| GET /api/reports/members/:memberId/periods/:periodId
|
*/

router.get(
    "/members/:memberId/periods/:periodId",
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

            const memberId =
                Number(req.params.memberId);

            const periodId =
                Number(req.params.periodId);

            if (
                !memberId ||
                !periodId
            ) {
                return res.status(400).json({
                    success: false,
                    message:
                        "Valid member ID and cooperative period ID are required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. MEMBER
            |--------------------------------------------------------------------------
            */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        m.member_id,
                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        m.status,

                        nr.rank_code,
                        nr.rank_name,

                        COALESCE(
                            m.actual_monthly_salary,
                            nr.eligibility_salary
                        ) AS applicable_salary

                    FROM members m

                    LEFT JOIN nis_ranks nr
                        ON nr.rank_id =
                           m.rank_id

                    WHERE m.member_id = ?

                    LIMIT 1
                    `,
                    [memberId]
                );


            if (
                memberRows.length === 0
            ) {
                return res.status(404).json({
                    success: false,
                    message:
                        "Member not found."
                });
            }


            const member =
                memberRows[0];

            /*
            |--------------------------------------------------------------------------
            | 2. COOPERATIVE PERIOD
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
            | HELPER: MEMBER ACCOUNT BALANCE AT A DATE
            |--------------------------------------------------------------------------
            */

            async function getAccountBalance(
                accountCode,
                beforeDate = null,
                throughDate = null
            ) {

                let dateCondition = "";
                const params = [
                    memberId,
                    accountCode
                ];


                if (beforeDate) {

                    dateCondition =
                        "AND mle.transaction_date < ?";

                    params.push(
                        beforeDate
                    );

                } else if (throughDate) {

                    dateCondition =
                        "AND mle.transaction_date <= ?";

                    params.push(
                        throughDate
                    );
                }


                const [rows] =
    await connection.query(
        `
        SELECT
            COALESCE(
                SUM(
                    CASE
                        WHEN mle.direction = 'credit'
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
            ON mle.source_type = 'receipt'
           AND original_receipt.receipt_id =
               mle.source_id

        WHERE ma.member_id = ?

          AND mat.code = ?

          /*
           * Exclude original ledger entries belonging
           * to receipts that have been reversed.
           */
          AND (
              mle.source_type <> 'receipt'

              OR original_receipt.status IS NULL

              OR original_receipt.status <> 'reversed'
          )

          /*
           * Exclude receipt-reversal ledger entries
           * from historical account-balance reconstruction.
           *
           * The original reversed receipt is already
           * excluded above, so including its reversal
           * would subtract the money a second time.
           */
          AND (
              mle.source_type <>
                  'receipt_reversal'
          )

          ${dateCondition}
        `,
        params
    );


                return Number(
                    rows[0]?.balance || 0
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 3. OPENING BALANCES
            |--------------------------------------------------------------------------
            */

            const openingOrdinarySavings =
                await getAccountBalance(
                    "ORD_SAV",
                    period.start_date,
                    null
                );

            const openingTargetSavings =
                await getAccountBalance(
                    "TGT_SAV",
                    period.start_date,
                    null
                );

            const openingShareCapital =
                await getAccountBalance(
                    "SHARES",
                    period.start_date,
                    null
                );


            /*
            |--------------------------------------------------------------------------
            | 4. CLOSING BALANCES
            |--------------------------------------------------------------------------
            */

            const closingOrdinarySavings =
                await getAccountBalance(
                    "ORD_SAV",
                    null,
                    period.end_date
                );

            const closingTargetSavings =
                await getAccountBalance(
                    "TGT_SAV",
                    null,
                    period.end_date
                );

            const closingShareCapital =
                await getAccountBalance(
                    "SHARES",
                    null,
                    period.end_date
                );


            /*
            |--------------------------------------------------------------------------
            | 5. RECEIPTS DURING THE COOPERATIVE PERIOD
            |--------------------------------------------------------------------------
            */

            const [receiptRows] =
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
                        r.external_reference,
                        r.status,

                        pm.code AS payment_method_code,
                        pm.name AS payment_method_name,

                        ba.bank_name,
                        ba.account_number

                    FROM receipts r

                    JOIN payment_methods pm
                        ON pm.payment_method_id =
                           r.payment_method_id

                    LEFT JOIN bank_accounts ba
                        ON ba.bank_account_id =
                           r.bank_account_id

                    WHERE r.member_id = ?

                      AND DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status = 'posted'

                    ORDER BY
                        r.receipt_date,
                        r.receipt_id
                    `,
                    [
                        memberId,
                        period.start_date,
                        period.end_date
                    ]
                );


            /*
            |--------------------------------------------------------------------------
            | 6. TOTAL RECEIPTS
            |--------------------------------------------------------------------------
            */

            const totalPaymentsReceived =
                Number(
                    receiptRows
                        .reduce(
                            (
                                sum,
                                receipt
                            ) =>
                                sum +
                                Number(
                                    receipt.amount || 0
                                ),
                            0
                        )
                        .toFixed(2)
                );


            /*
            |--------------------------------------------------------------------------
            | 7. ALLOCATION SUMMARY
            |--------------------------------------------------------------------------
            */

            const [allocationRows] =
                await connection.query(
                    `
                    SELECT
                        ra.allocation_type,

                        COALESCE(
                            SUM(ra.amount),
                            0
                        ) AS total_amount

                    FROM receipt_allocations ra

                    JOIN receipts r
                        ON r.receipt_id =
                           ra.receipt_id

                    WHERE r.member_id = ?

                      AND DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status = 'posted'

                    GROUP BY
                        ra.allocation_type
                    `,
                    [
                        memberId,
                        period.start_date,
                        period.end_date
                    ]
                );


            const allocationSummary = {};


            for (
                const row of
                allocationRows
            ) {

                allocationSummary[
                    row.allocation_type
                ] =
                    Number(
                        row.total_amount
                    );
            }


            const feasibilityLevy =
                Number(
                    allocationSummary
                        .feasibility_levy || 0
                );

            const developmentLevy =
                Number(
                    allocationSummary
                        .development_levy || 0
                );

            const registrationFee =
                Number(
                    allocationSummary
                        .registration_fee || 0
                );

            const bylawFee =
                Number(
                    allocationSummary
                        .bylaw_fee || 0
                );

            const passbookFee =
                Number(
                    allocationSummary
                        .passbook_fee || 0
                );

            const shareCapitalContribution =
                Number(
                    allocationSummary
                        .shares || 0
                );

            const targetSavingsContribution =
                Number(
                    allocationSummary
                        .target_savings || 0
                );

            const ordinarySavingsContribution =
                Number(
                    allocationSummary
                        .savings || 0
                );


            /*
            |--------------------------------------------------------------------------
            | 8. NORMAL + COMPASSION LOAN REPAYMENTS
            |--------------------------------------------------------------------------
            */

            const [loanRepaymentRows] =
                await connection.query(
                    `
                    SELECT
                        fp.product_code,

                        COALESCE(
                            SUM(ra.amount),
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

                    WHERE r.member_id = ?

                      AND ra.allocation_type =
                          'financing_repayment'

                      AND DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status = 'posted'

                    GROUP BY
                        fp.product_code
                    `,
                    [
                        memberId,
                        period.start_date,
                        period.end_date
                    ]
                );


            let normalLoanRepayment = 0;
            let compassionLoanRepayment = 0;


            for (
                const row of
                loanRepaymentRows
            ) {

                if (
                    row.product_code ===
                    "CL-001"
                ) {

                    compassionLoanRepayment +=
                        Number(
                            row.total_paid
                        );

                } else if (
                    row.product_code ===
                    "QH-001"
                ) {

                    normalLoanRepayment +=
                        Number(
                            row.total_paid
                        );
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 9. INTERNAL BUSINESS REPAYMENT
            |--------------------------------------------------------------------------
            */

            const [businessRows] =
                await connection.query(
                    `
                    SELECT
                        COALESCE(
                            SUM(ra.amount),
                            0
                        ) AS total_paid

                    FROM receipt_allocations ra

                    JOIN receipts r
                        ON r.receipt_id =
                           ra.receipt_id

                    WHERE r.member_id = ?

                      AND ra.allocation_type =
                          'internal_business_repayment'

                      AND DATE(r.receipt_date)
                          BETWEEN ? AND ?

                      AND r.status = 'posted'
                    `,
                    [
                        memberId,
                        period.start_date,
                        period.end_date
                    ]
                );


            const internalBusinessRepayment =
                Number(
                    businessRows[0]
                        ?.total_paid || 0
                );


            /*
            |--------------------------------------------------------------------------
            | 10. HISTORICAL OUTSTANDING NORMAL / COMPASSION LOANS
            |--------------------------------------------------------------------------
            |
            | Historical balance as at the cooperative-period end date.
            |
            | We:
            | 1. Include only loans already disbursed by period end.
            | 2. Start from the complete repayment schedule.
            | 3. Subtract only valid POSTED repayments made on/before period end.
            | 4. Ignore reversed receipts automatically.
            |
            */

            const [historicalLoanRows] =
                await connection.query(
                    `
                    SELECT
                        fa.financing_id,
                        fp.product_code,

                        COALESCE(
                            (
                                SELECT
                                    SUM(fi.total_due)

                                FROM financing_installments fi

                                WHERE fi.financing_id =
                                      fa.financing_id
                            ),
                            0
                        ) AS scheduled_total,

                        COALESCE(
                            (
                                SELECT
                                    SUM(ip.amount)

                                FROM installment_payments ip

                                JOIN receipt_allocations ra
                                    ON ra.allocation_id =
                                       ip.receipt_allocation_id

                                JOIN receipts r
                                    ON r.receipt_id =
                                       ra.receipt_id

                                WHERE ra.financing_id =
                                      fa.financing_id

                                  AND r.status =
                                      'posted'

                                  AND DATE(r.receipt_date)
                                      <= ?
                            ),
                            0
                        ) AS paid_as_at_period_end

                    FROM financing_accounts fa

                    JOIN financing_products fp
                        ON fp.product_id =
                           fa.product_id

                    WHERE fa.member_id = ?

                      AND fp.product_code IN (
                          'QH-001',
                          'CL-001'
                      )

                      AND EXISTS (
                          SELECT 1

                          FROM disbursements d

                          WHERE d.financing_id =
                                fa.financing_id

                            AND DATE(
                                d.disbursement_date
                            ) <= ?

                            AND d.status IN (
                                'paid',
                                'posted'
                            )
                      )
                    `,
                    [
                        period.end_date,
                        memberId,
                        period.end_date
                    ]
                );


            let outstandingNormalLoan = 0;
            let outstandingCompassionLoan = 0;


            for (
                const row of
                historicalLoanRows
            ) {

                const historicalOutstanding =
                    Math.max(
                        0,
                        Number(
                            (
                                Number(
                                    row.scheduled_total || 0
                                ) -
                                Number(
                                    row.paid_as_at_period_end || 0
                                )
                            ).toFixed(2)
                        )
                    );


                if (
                    row.product_code ===
                    "QH-001"
                ) {

                    outstandingNormalLoan =
                        Number(
                            (
                                outstandingNormalLoan +
                                historicalOutstanding
                            ).toFixed(2)
                        );

                } else if (
                    row.product_code ===
                    "CL-001"
                ) {

                    outstandingCompassionLoan =
                        Number(
                            (
                                outstandingCompassionLoan +
                                historicalOutstanding
                            ).toFixed(2)
                        );
                }
            }

            /*
            |--------------------------------------------------------------------------
            | 11. HISTORICAL OUTSTANDING INTERNAL BUSINESS
            |--------------------------------------------------------------------------
            |
            | Historical balance as at period end.
            |
            | Only businesses activated on/before the period end
            | are included.
            |
            | Posted repayments after period end do not reduce the
            | historical balance.
            |
            */

            let outstandingInternalBusiness = 0;


            try {

                const [historicalBusinessRows] =
                    await connection.query(
                        `
                        SELECT
                            bt.business_id,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            bi.amount_due
                                        )

                                    FROM business_installments bi

                                    WHERE bi.business_id =
                                          bt.business_id
                                ),
                                0
                            ) AS scheduled_total,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            bip.amount
                                        )

                                    FROM business_installment_payments bip

                                    JOIN receipt_allocations ra
                                        ON ra.allocation_id =
                                           bip.receipt_allocation_id

                                    JOIN receipts r
                                        ON r.receipt_id =
                                           ra.receipt_id

                                    WHERE ra.business_id =
                                          bt.business_id

                                      AND r.status =
                                          'posted'

                                      AND DATE(
                                          r.receipt_date
                                      ) <= ?
                                ),
                                0
                            ) AS paid_as_at_period_end

                        FROM business_transactions bt

                        WHERE bt.member_id = ?

                          AND bt.business_type =
                              'internal'

                          AND EXISTS (
                              SELECT 1

                              FROM journal_entries je

                              WHERE je.source_type =
                                    'internal_business_activation'

                                AND je.source_id =
                                    bt.business_id

                                AND je.status IN (
                                    'posted',
                                    'reversed'
                                )

                                AND je.entry_date <= ?
                          )
                        `,
                        [
                            period.end_date,
                            memberId,
                            period.end_date
                        ]
                    );


                for (
                    const row of
                    historicalBusinessRows
                ) {

                    const outstanding =
                        Math.max(
                            0,
                            Number(
                                (
                                    Number(
                                        row.scheduled_total || 0
                                    ) -
                                    Number(
                                        row.paid_as_at_period_end || 0
                                    )
                                ).toFixed(2)
                            )
                        );


                    outstandingInternalBusiness =
                        Number(
                            (
                                outstandingInternalBusiness +
                                outstanding
                            ).toFixed(2)
                        );
                }

            } catch (error) {

                if (
                    error.code !==
                    "ER_NO_SUCH_TABLE"
                ) {
                    throw error;
                }
            }
            /*
            |--------------------------------------------------------------------------
            | 12. Fisebililah/Fine STATUS FOR THIS PERIOD
            |--------------------------------------------------------------------------
            */

            const [periodFeeRows] =
                await connection.query(
                    `
                    SELECT
                        feasibility_fee_due,
                        feasibility_fee_paid,
                        status,
                        DATE_FORMAT(
                            first_payment_date,
                            '%Y-%m-%d'
                        ) AS first_payment_date

                    FROM member_period_fees

                    WHERE member_id = ?
                      AND period_id = ?

                    LIMIT 1
                    `,
                    [
                        memberId,
                        periodId
                    ]
                );


            const periodFee =
                periodFeeRows[0] || null;

            const officialFeasibilityLevy =
                periodFee
                    ? Number(
                        periodFee.feasibility_fee_paid || 0
                    )
                    : 0;
            /*
            |--------------------------------------------------------------------------
            | 13. DEVELOPMENT LEVY STATUS
            |--------------------------------------------------------------------------
            */

            const [developmentRows] =
                await connection.query(
                    `
                    SELECT
                        development_levy_due,
                        development_levy_paid,
                        status,
                        DATE_FORMAT(
                            paid_date,
                            '%Y-%m-%d'
                        ) AS paid_date

                    FROM member_monthly_levies

                    WHERE member_id = ?

                      AND period_year = ?
                      AND period_month = ?

                    LIMIT 1
                    `,
                    [
                        memberId,
                        period.period_year,
                        period.period_month
                    ]
                );


            const development =
                developmentRows[0] || null;

            /*
            |--------------------------------------------------------------------------
            | CUMULATIVE DEVELOPMENT LEVY ARREARS AS AT PERIOD END
            |--------------------------------------------------------------------------
            |
            | Includes every unpaid / partially-paid Development Levy
            | from cooperative periods ending on or before this period.
            |
            */

            const [developmentArrearsRows] =
                await connection.query(
                    `
                    SELECT
                        COALESCE(
                            SUM(
                                mml.development_levy_due -
                                mml.development_levy_paid
                            ),
                            0
                        ) AS cumulative_outstanding

                    FROM member_monthly_levies mml

                    JOIN cooperative_periods cp
                        ON cp.period_year =
                        mml.period_year

                    AND cp.period_month =
                        mml.period_month

                    WHERE mml.member_id = ?

                    AND cp.end_date <= ?

                    AND NOT EXISTS (
                        SELECT 1 FROM member_opening_balances mob
                        WHERE mob.member_id = mml.member_id
                          AND mob.status IN ('draft', 'posted')
                          AND mob.effective_date <= ?
                          AND (mml.period_year < 2026
                               OR (mml.period_year = 2026 AND mml.period_month <= 9))
                    )
                    `,
                    [
                        memberId,
                        period.end_date,
                        period.end_date
                    ]
                );


            const cumulativeDevelopmentLevyOutstanding =
                Number(
                    developmentArrearsRows[0]
                        ?.cumulative_outstanding || 0
                );

            /*
            |--------------------------------------------------------------------------
            | 14. RETURN STATEMENT
            |--------------------------------------------------------------------------
            */

            return res.json({
                success: true,

                statement: {

                    member: {
                        memberId:
                            member.member_id,

                        membershipNo:
                            member.membership_no,

                        memberName:
                            `${member.first_name} ${member.last_name}`,

                        rankCode:
                            member.rank_code,

                        rankName:
                            member.rank_name,

                        applicableSalary:
                            member.applicable_salary !== null
                                ? Number(
                                    member.applicable_salary
                                )
                                : null
                    },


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


                    openingBalances: {
                        ordinarySavings:
                            openingOrdinarySavings,

                        targetSavings:
                            openingTargetSavings,

                        shareCapital:
                            openingShareCapital
                    },


                    activity: {
                        totalPaymentsReceived,

                        feasibilityLevy:
                        officialFeasibilityLevy,

                        developmentLevy,

                        registrationFee,

                        bylawFee,

                        passbookFee,

                        shareCapitalContribution,

                        normalLoanRepayment:
                            Number(
                                normalLoanRepayment.toFixed(2)
                            ),

                        compassionLoanRepayment:
                            Number(
                                compassionLoanRepayment.toFixed(2)
                            ),

                        internalBusinessRepayment,

                        targetSavingsContribution,

                        ordinarySavingsContribution
                    },


                    closingBalances: {
                        ordinarySavings:
                            closingOrdinarySavings,

                        targetSavings:
                            closingTargetSavings,

                        shareCapital:
                            closingShareCapital
                    },


                    outstandingObligations: {

                        normalLoan:
                            Number(
                                normalLoanOutstanding
                                    .toFixed(2)
                            ),

                        compassionLoan:
                            Number(
                                compassionLoanOutstanding
                                    .toFixed(2)
                            ),

                        internalBusiness:
                            Number(
                                internalBusinessOutstanding
                                    .toFixed(2)
                            ),

                        developmentLevy:
                            Number(
                                cumulativeDevelopmentLevyOutstanding
                                    .toFixed(2)
                            ),

                        total:
                            Number(
                                (
                                    normalLoanOutstanding +
                                    compassionLoanOutstanding +
                                    internalBusinessOutstanding +
                                    cumulativeDevelopmentLevyOutstanding
                                ).toFixed(2)
                            )
                    },

                    levyStatus: {

                        feasibility: periodFee
                            ? {
                                due:
                                    Number(
                                        periodFee
                                            .feasibility_fee_due
                                    ),

                                paid:
                                    Number(
                                        periodFee
                                            .feasibility_fee_paid
                                    ),

                                status:
                                    periodFee.status,

                                firstPaymentDate:
                                    periodFee.first_payment_date
                            }
                            : {
                                due: 0,
                                paid: 0,
                                status:
                                    "not_triggered",
                                firstPaymentDate:
                                    null
                            },


                        development: development
                            ? {
                                due:
                                    Number(
                                        development
                                            .development_levy_due
                                    ),

                                paid:
                                    Number(
                                        development
                                            .development_levy_paid
                                    ),

                                status:
                                    development.status,

                                paidDate:
                                    development.paid_date
                            }
                            : null
                    },


                    receipts:
                        receiptRows.map(
                            receipt => ({
                                receiptId:
                                    receipt.receipt_id,

                                receiptNo:
                                    receipt.receipt_no,

                                receiptDate:
                                    receipt.receipt_date,

                                amount:
                                    Number(
                                        receipt.amount
                                    ),

                                paymentMethod:
                                    receipt.payment_method_name,

                                paymentMethodCode:
                                    receipt.payment_method_code,

                                bankName:
                                    receipt.bank_name,

                                bankAccountNumber:
                                    receipt.account_number,

                                reference:
                                    receipt.external_reference,

                                status:
                                    receipt.status
                            })
                        )
                }
            });


        } catch (error) {

            console.error(
                "Member period statement error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to generate member cooperative-period statement."
            });

        } finally {

            connection.release();
        }
    }
);

/*
|--------------------------------------------------------------------------
| COOPERATIVE PERIOD MEMBER ARREARS REPORT
|--------------------------------------------------------------------------
|
| GET /api/reports/periods/:periodId/member-arrears
|
*/

router.get(
    "/periods/:periodId/member-arrears",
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

            if (!periodId) {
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
            | 2. LOAD ACTIVE MEMBERS
            |--------------------------------------------------------------------------
            */

            const [members] =
                await connection.query(
                    `
                    SELECT
                        m.member_id,
                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        nr.rank_code,
                        nr.rank_name

                    FROM members m

                    LEFT JOIN nis_ranks nr
                        ON nr.rank_id =
                           m.rank_id

                    WHERE m.status =
                          'active'

                    ORDER BY
                        m.membership_no
                    `
                );


            const memberReports = [];


            for (
                const member of
                members
            ) {

                /*
                |--------------------------------------------------------------------------
                | 3. DEVELOPMENT LEVY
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
                            ) AS due,

                            COALESCE(
                                SUM(
                                    development_levy_paid
                                ),
                                0
                            ) AS paid,

                            COALESCE(
                                SUM(
                                    development_levy_due -
                                    development_levy_paid
                                ),
                                0
                            ) AS outstanding

                        FROM member_monthly_levies

                        WHERE member_id = ?

                        AND period_year = ?

                        AND period_month = ?
                        `,
                        [
                            member.member_id,
                            period.period_year,
                            period.period_month
                        ]
                    );
                    const [priorDevelopmentRows] =
                        await connection.query(
                            `
                            SELECT
                                COALESCE(
                                    SUM(
                                        development_levy_due -
                                        development_levy_paid
                                    ),
                                    0
                                ) AS prior_arrears

                            FROM member_monthly_levies mml

                            WHERE mml.member_id = ?

                            AND (
                                mml.period_year < ?

                                OR (
                                    mml.period_year = ?
                                    AND mml.period_month < ?
                                )
                            )
                            AND NOT EXISTS (
                                SELECT 1 FROM member_opening_balances mob
                                WHERE mob.member_id = mml.member_id
                                  AND mob.status IN ('draft', 'posted')
                                  AND mob.effective_date <= ?
                                  AND (mml.period_year < 2026
                                       OR (mml.period_year = 2026 AND mml.period_month <= 9))
                            )
                            `,
                            [
                                member.member_id,
                                period.period_year,
                                period.period_year,
                                period.period_month,
                                period.end_date
                            ]
                        );
                const priorDevelopmentArrears =
                    Number(
                        priorDevelopmentRows[0]
                            ?.prior_arrears || 0
                    );
                const developmentDue =
                    Number(
                        developmentRows[0]
                            ?.due || 0
                    );

                const developmentPaid =
                    Number(
                        developmentRows[0]
                            ?.paid || 0
                    );

                const developmentOutstanding =
                    Number(
                        developmentRows[0]
                            ?.outstanding || 0
                    );
                const totalDevelopmentArrears =
                    Number(
                        (
                            priorDevelopmentArrears +
                            developmentOutstanding
                        ).toFixed(2)
                    );

                /*
                |--------------------------------------------------------------------------
                | 4. Fisebililah/Fine STATUS
                |--------------------------------------------------------------------------
                */

                const [feasibilityRows] =
                    await connection.query(
                        `
                        SELECT
                            feasibility_fee_due,
                            feasibility_fee_paid,
                            status,

                            DATE_FORMAT(
                                first_payment_date,
                                '%Y-%m-%d'
                            ) AS first_payment_date

                        FROM member_period_fees

                        WHERE member_id = ?
                          AND period_id = ?

                        LIMIT 1
                        `,
                        [
                            member.member_id,
                            periodId
                        ]
                    );


                const feasibility =
                    feasibilityRows[0] || null;


                /*
                |--------------------------------------------------------------------------
                | 5. HISTORICAL NORMAL / COMPASSION LOAN OUTSTANDING
                |--------------------------------------------------------------------------
                */

                const [loanRows] =
                    await connection.query(
                        `
                        SELECT
                            fp.product_code,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            fi.total_due
                                        )

                                    FROM financing_installments fi

                                    WHERE fi.financing_id =
                                          fa.financing_id
                                ),
                                0
                            ) AS scheduled_total,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            ip.amount
                                        )

                                    FROM installment_payments ip

                                    JOIN receipt_allocations ra
                                        ON ra.allocation_id =
                                           ip.receipt_allocation_id

                                    JOIN receipts r
                                        ON r.receipt_id =
                                           ra.receipt_id

                                    WHERE ra.financing_id =
                                          fa.financing_id

                                      AND r.status =
                                          'posted'

                                      AND DATE(
                                          r.receipt_date
                                      ) <= ?
                                ),
                                0
                            ) AS paid_as_at_period_end

                        FROM financing_accounts fa

                        JOIN financing_products fp
                            ON fp.product_id =
                               fa.product_id

                        WHERE fa.member_id = ?

                          AND fp.product_code IN (
                              'QH-001',
                              'CL-001'
                          )

                          AND EXISTS (
                              SELECT 1

                              FROM disbursements d

                              WHERE d.financing_id =
                                    fa.financing_id

                                AND DATE(
                                    d.disbursement_date
                                ) <= ?

                                AND d.status IN (
                                    'paid',
                                    'posted'
                                )
                          )
                        `,
                        [
                            period.end_date,
                            member.member_id,
                            period.end_date
                        ]
                    );


                let normalLoan = 0;
                let compassionLoan = 0;


                for (
                    const row of
                    loanRows
                ) {

                    const outstanding =
                        Math.max(
                            0,
                            Number(
                                (
                                    Number(
                                        row.scheduled_total || 0
                                    ) -
                                    Number(
                                        row.paid_as_at_period_end || 0
                                    )
                                ).toFixed(2)
                            )
                        );


                    if (
                        row.product_code ===
                        "QH-001"
                    ) {

                        normalLoan +=
                            outstanding;

                    } else if (
                        row.product_code ===
                        "CL-001"
                    ) {

                        compassionLoan +=
                            outstanding;
                    }
                }


                normalLoan =
                    Number(
                        normalLoan.toFixed(2)
                    );

                compassionLoan =
                    Number(
                        compassionLoan.toFixed(2)
                    );


                /*
                |--------------------------------------------------------------------------
                | 6. HISTORICAL INTERNAL BUSINESS OUTSTANDING
                |--------------------------------------------------------------------------
                */

                let internalBusiness = 0;


                const [businessRows] =
                    await connection.query(
                        `
                        SELECT
                            bt.business_id,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            bi.amount_due
                                        )

                                    FROM business_installments bi

                                    WHERE bi.business_id =
                                          bt.business_id
                                ),
                                0
                            ) AS scheduled_total,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            bip.amount
                                        )

                                    FROM business_installment_payments bip

                                    JOIN receipt_allocations ra
                                        ON ra.allocation_id =
                                           bip.receipt_allocation_id

                                    JOIN receipts r
                                        ON r.receipt_id =
                                           ra.receipt_id

                                    WHERE ra.business_id =
                                          bt.business_id

                                      AND r.status =
                                          'posted'

                                      AND DATE(
                                          r.receipt_date
                                      ) <= ?
                                ),
                                0
                            ) AS paid_as_at_period_end

                        FROM business_transactions bt

                        WHERE bt.member_id = ?

                          AND bt.business_type =
                              'internal'

                          AND EXISTS (
                              SELECT 1

                              FROM journal_entries je

                              WHERE je.source_type =
                                    'internal_business_activation'

                                AND je.source_id =
                                    bt.business_id

                                AND je.entry_date <= ?
                          )
                        `,
                        [
                            period.end_date,
                            member.member_id,
                            period.end_date
                        ]
                    );


                for (
                    const row of
                    businessRows
                ) {

                    internalBusiness +=
                        Math.max(
                            0,
                            Number(
                                (
                                    Number(
                                        row.scheduled_total || 0
                                    ) -
                                    Number(
                                        row.paid_as_at_period_end || 0
                                    )
                                ).toFixed(2)
                            )
                        );
                }


                internalBusiness =
                    Number(
                        internalBusiness.toFixed(2)
                    );


                /*
                |--------------------------------------------------------------------------
                | 7. TOTAL MEMBER OUTSTANDING
                |--------------------------------------------------------------------------
                */

                const totalOutstanding =
                    Number(
                        (
                            totalDevelopmentArrears +
                            normalLoan +
                            compassionLoan +
                            internalBusiness
                        ).toFixed(2)
    );


                memberReports.push({

                    memberId:
                        member.member_id,

                    membershipNo:
                        member.membership_no,

                    memberName:
                        `${member.first_name} ${member.last_name}`,

                    rankCode:
                        member.rank_code,

                    rankName:
                        member.rank_name,


                    developmentLevy: {
                        currentPeriod: {
                            due:
                                developmentDue,

                            paid:
                                developmentPaid,

                            outstanding:
                                developmentOutstanding
                        },

                        priorArrears:
                            priorDevelopmentArrears,

                        totalArrears:
                            totalDevelopmentArrears
},

                    feasibilityLevy: feasibility
                        ? {
                            triggered:
                                true,

                            due:
                                Number(
                                    feasibility
                                        .feasibility_fee_due
                                ),

                            paid:
                                Number(
                                    feasibility
                                        .feasibility_fee_paid
                                ),

                            status:
                                feasibility.status,

                            firstPaymentDate:
                                feasibility
                                    .first_payment_date
                        }
                        : {
                            triggered:
                                false,

                            due:
                                0,

                            paid:
                                0,

                            status:
                                "not_triggered",

                            firstPaymentDate:
                                null
                        },


                    obligations: {
                        normalLoan,

                        compassionLoan,

                        internalBusiness
                    },


                    totalOutstanding
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 8. COOPERATIVE-WIDE TOTALS
            |--------------------------------------------------------------------------
            */

            const totals =
                memberReports.reduce(
                    (
                        result,
                        member
                    ) => {

                        result
                            .developmentLevyDue +=
                            member
                                .developmentLevy
                                .currentPeriod
                                .due;

                        result
                            .developmentLevyPaid +=
                            member
                                .developmentLevy
                                .currentPeriod
                                .paid;

                        result
                            .developmentLevyOutstanding +=
                            member
                                .developmentLevy
                                .currentPeriod
                                .outstanding;

                        result
                            .priorDevelopmentLevyArrears +=
                            member
                                .developmentLevy
                                .priorArrears;

                        result
                            .totalDevelopmentLevyArrears +=
                            member
                                .developmentLevy
                                .totalArrears;
                        result
                            .feasibilityLevyPaid +=
                            member
                                .feasibilityLevy
                                .paid;

                        result
                            .normalLoanOutstanding +=
                            member
                                .obligations
                                .normalLoan;

                        result
                            .compassionLoanOutstanding +=
                            member
                                .obligations
                                .compassionLoan;

                        result
                            .internalBusinessOutstanding +=
                            member
                                .obligations
                                .internalBusiness;

                        result
                            .totalOutstanding +=
                            member.totalOutstanding;


                        return result;
                    },
                    {
                        developmentLevyDue: 0,
                        developmentLevyPaid: 0,
                        developmentLevyOutstanding: 0,

                        priorDevelopmentLevyArrears: 0,
                        totalDevelopmentLevyArrears: 0,

                        feasibilityLevyPaid: 0,

                        normalLoanOutstanding: 0,
                        compassionLoanOutstanding: 0,
                        internalBusinessOutstanding: 0,

                        totalOutstanding: 0
                    }
                );


            for (
                const key of
                Object.keys(totals)
            ) {

                totals[key] =
                    Number(
                        Number(
                            totals[key]
                        ).toFixed(2)
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | 9. RETURN REPORT
            |--------------------------------------------------------------------------
            */

            return res.json({
                success: true,

                report: {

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


                    memberCount:
                        memberReports.length,


                    totals,


                    members:
                        memberReports
                }
            });


        } catch (error) {

            console.error(
                "Member arrears report error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to generate cooperative member arrears report."
            });

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| MEMBER DETAILED ACCOUNT STATEMENT
|--------------------------------------------------------------------------
|
| GET /api/reports/members/:memberId/periods/:periodId/account-statement
|
| Produces a transaction-by-transaction statement suitable for:
|
| - member portal
| - printing
| - PDF generation
| - period reconciliation
|
*/

router.get(
    "/members/:memberId/periods/:periodId/account-statement",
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

            const memberId =
                Number(
                    req.params.memberId
                );

            const periodId =
                Number(
                    req.params.periodId
                );


            if (
                !memberId ||
                !periodId
            ) {

                return res.status(400).json({
                    success: false,

                    message:
                        "Valid member ID and cooperative period ID are required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. MEMBER
            |--------------------------------------------------------------------------
            */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        m.member_id,
                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        nr.rank_code,
                        nr.rank_name,

                        COALESCE(
                            m.actual_monthly_salary,
                            nr.eligibility_salary
                        ) AS applicable_salary

                    FROM members m

                    LEFT JOIN nis_ranks nr
                        ON nr.rank_id =
                           m.rank_id

                    WHERE m.member_id = ?

                    LIMIT 1
                    `,
                    [memberId]
                );


            if (
                memberRows.length === 0
            ) {

                return res.status(404).json({
                    success: false,

                    message:
                        "Member not found."
                });
            }


            const member =
                memberRows[0];


            /*
            |--------------------------------------------------------------------------
            | 2. COOPERATIVE PERIOD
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
            | 3. HELPER: HISTORICAL MEMBER ACCOUNT BALANCE
            |--------------------------------------------------------------------------
            |
            | Reversed receipts and their reversal entries are excluded.
            |
            */

            async function getAccountBalance(
                accountCode,
                beforeDate = null,
                throughDate = null
            ) {

                let dateCondition = "";

                const params = [
                    memberId,
                    accountCode
                ];


                if (
                    beforeDate
                ) {

                    dateCondition =
                        "AND DATE(mle.transaction_date) < ?";

                    params.push(
                        beforeDate
                    );

                } else if (
                    throughDate
                ) {

                    dateCondition =
                        "AND DATE(mle.transaction_date) <= ?";

                    params.push(
                        throughDate
                    );
                }


                const [rows] =
                    await connection.query(
                        `
                        SELECT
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

                        WHERE ma.member_id = ?

                          AND mat.code = ?

                          AND (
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

                          ${dateCondition}
                        `,
                        params
                    );


                return Number(
                    rows[0]
                        ?.balance || 0
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 4. OPENING BALANCES
            |--------------------------------------------------------------------------
            */

            const openingOrdinarySavings =
                await getAccountBalance(
                    "ORD_SAV",
                    period.start_date,
                    null
                );


            const openingTargetSavings =
                await getAccountBalance(
                    "TGT_SAV",
                    period.start_date,
                    null
                );


            const openingShares =
                await getAccountBalance(
                    "SHARES",
                    period.start_date,
                    null
                );


            let runningOrdinarySavings =
                openingOrdinarySavings;

            let runningTargetSavings =
                openingTargetSavings;

            let runningShares =
                openingShares;


            /*
            |--------------------------------------------------------------------------
            | 5. POSTED RECEIPTS
            |--------------------------------------------------------------------------
            */

            const [receiptRows] =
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
                        r.external_reference,

                        pm.code AS payment_method_code,
                        pm.name AS payment_method_name,

                        ba.bank_name,
                        ba.account_number

                    FROM receipts r

                    JOIN payment_methods pm
                        ON pm.payment_method_id =
                           r.payment_method_id

                    LEFT JOIN bank_accounts ba
                        ON ba.bank_account_id =
                           r.bank_account_id

                    WHERE r.member_id = ?

                      AND DATE(
                          r.receipt_date
                      ) BETWEEN ? AND ?

                      AND r.status =
                          'posted'

                    ORDER BY
                        r.receipt_date,
                        r.receipt_id
                    `,
                    [
                        memberId,
                        period.start_date,
                        period.end_date
                    ]
                );


            const transactions = [];


            /*
            |--------------------------------------------------------------------------
            | 6. BUILD TRANSACTION LINES
            |--------------------------------------------------------------------------
            */

            for (
                const receipt of
                receiptRows
            ) {

                const [allocationRows] =
                    await connection.query(
                        `
                        SELECT
                            allocation_type,
                            amount

                        FROM receipt_allocations

                        WHERE receipt_id = ?

                        ORDER BY allocation_id
                        `,
                        [
                            receipt.receipt_id
                        ]
                    );


                const allocation = {
                    developmentLevy: 0,
                    feasibilityLevy: 0,

                    registrationFee: 0,
                    bylawFee: 0,
                    passbookFee: 0,

                    shareCapital: 0,

                    normalLoan: 0,
                    compassionLoan: 0,

                    internalBusiness: 0,

                    targetSavings: 0,
                    ordinarySavings: 0,

                    other: 0
                };


                /*
                 * Financing repayment needs product type.
                 */

                const [financingRows] =
                    await connection.query(
                        `
                        SELECT
                            ra.amount,
                            fp.product_code

                        FROM receipt_allocations ra

                        JOIN financing_accounts fa
                            ON fa.financing_id =
                               ra.financing_id

                        JOIN financing_products fp
                            ON fp.product_id =
                               fa.product_id

                        WHERE ra.receipt_id = ?

                          AND ra.allocation_type =
                              'financing_repayment'
                        `,
                        [
                            receipt.receipt_id
                        ]
                    );


                for (
                    const row of
                    allocationRows
                ) {

                    const amount =
                        Number(
                            row.amount || 0
                        );


                    switch (
                        row.allocation_type
                    ) {

                        case "development_levy":

                            allocation
                                .developmentLevy +=
                                amount;

                            break;


                        case "feasibility_levy":

                            allocation
                                .feasibilityLevy +=
                                amount;

                            break;


                        case "registration_fee":

                            allocation
                                .registrationFee +=
                                amount;

                            break;


                        case "bylaw_fee":

                            allocation
                                .bylawFee +=
                                amount;

                            break;


                        case "passbook_fee":

                            allocation
                                .passbookFee +=
                                amount;

                            break;


                        case "shares":

                            allocation
                                .shareCapital +=
                                amount;

                            break;


                        case "internal_business_repayment":

                            allocation
                                .internalBusiness +=
                                amount;

                            break;


                        case "target_savings":

                            allocation
                                .targetSavings +=
                                amount;

                            break;


                        case "savings":

                            allocation
                                .ordinarySavings +=
                                amount;

                            break;


                        case "financing_repayment":

                            /*
                             * Classified separately below.
                             */

                            break;


                        default:

                            allocation.other +=
                                amount;

                            break;
                    }
                }


                for (
                    const row of
                    financingRows
                ) {

                    if (
                        row.product_code ===
                        "CL-001"
                    ) {

                        allocation
                            .compassionLoan +=
                            Number(
                                row.amount
                            );

                    } else {

                        allocation
                            .normalLoan +=
                            Number(
                                row.amount
                            );
                    }
                }


                /*
                 * Update running savings balances.
                 */

                runningOrdinarySavings =
                    Number(
                        (
                            runningOrdinarySavings +
                            allocation
                                .ordinarySavings
                        ).toFixed(2)
                    );


                runningTargetSavings =
                    Number(
                        (
                            runningTargetSavings +
                            allocation
                                .targetSavings
                        ).toFixed(2)
                    );


                runningShares =
                    Number(
                        (
                            runningShares +
                            allocation
                                .shareCapital
                        ).toFixed(2)
                    );


                transactions.push({

                    receiptId:
                        receipt.receipt_id,

                    receiptNo:
                        receipt.receipt_no,

                    date:
                        receipt.receipt_date,

                    amountReceived:
                        Number(
                            receipt.amount
                        ),

                    paymentMethod:
                        receipt.payment_method_name,

                    paymentMethodCode:
                        receipt.payment_method_code,

                    bankName:
                        receipt.bank_name,

                    bankAccountNumber:
                        receipt.account_number,

                    externalReference:
                        receipt.external_reference,


                    allocation: {

                        levies: {
                            development:
                                Number(
                                    allocation
                                        .developmentLevy
                                        .toFixed(2)
                                ),

                            feasibility:
                                Number(
                                    allocation
                                        .feasibilityLevy
                                        .toFixed(2)
                                )
                        },


                        onboarding: {
                            registration:
                                Number(
                                    allocation
                                        .registrationFee
                                        .toFixed(2)
                                ),

                            bylaw:
                                Number(
                                    allocation
                                        .bylawFee
                                        .toFixed(2)
                                ),

                            passbook:
                                Number(
                                    allocation
                                        .passbookFee
                                        .toFixed(2)
                                )
                        },


                        repayments: {
                            normalLoan:
                                Number(
                                    allocation
                                        .normalLoan
                                        .toFixed(2)
                                ),

                            compassionLoan:
                                Number(
                                    allocation
                                        .compassionLoan
                                        .toFixed(2)
                                ),

                            internalBusiness:
                                Number(
                                    allocation
                                        .internalBusiness
                                        .toFixed(2)
                                )
                        },


                        savings: {
                            target:
                                Number(
                                    allocation
                                        .targetSavings
                                        .toFixed(2)
                                ),

                            ordinary:
                                Number(
                                    allocation
                                        .ordinarySavings
                                        .toFixed(2)
                                ),

                            shares:
                                Number(
                                    allocation
                                        .shareCapital
                                        .toFixed(2)
                                )
                        },


                        other:
                            Number(
                                allocation
                                    .other
                                    .toFixed(2)
                            )
                    },


                    runningBalances: {
                        ordinarySavings:
                            runningOrdinarySavings,

                        targetSavings:
                            runningTargetSavings,

                        shareCapital:
                            runningShares
                    }
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 7. CLOSING BALANCES
            |--------------------------------------------------------------------------
            */

            const closingOrdinarySavings =
                await getAccountBalance(
                    "ORD_SAV",
                    null,
                    period.end_date
                );


            const closingTargetSavings =
                await getAccountBalance(
                    "TGT_SAV",
                    null,
                    period.end_date
                );


            const closingShares =
                await getAccountBalance(
                    "SHARES",
                    null,
                    period.end_date
                );


            /*
            |--------------------------------------------------------------------------
            | 8. PERIOD DEVELOPMENT LEVY
            |--------------------------------------------------------------------------
            */

            const [developmentRows] =
                await connection.query(
                    `
                    SELECT
                        development_levy_due,
                        development_levy_paid,

                        (
                            development_levy_due -
                            development_levy_paid
                        ) AS outstanding,

                        status,

                        DATE_FORMAT(
                            paid_date,
                            '%Y-%m-%d'
                        ) AS paid_date

                    FROM member_monthly_levies

                    WHERE member_id = ?

                      AND period_year = ?

                      AND period_month = ?

                    LIMIT 1
                    `,
                    [
                        memberId,
                        period.period_year,
                        period.period_month
                    ]
                );


            const development =
                developmentRows[0] || null;


            /*
            |--------------------------------------------------------------------------
            | 9. PRIOR DEVELOPMENT LEVY ARREARS
            |--------------------------------------------------------------------------
            */

            const [priorDevelopmentRows] =
                await connection.query(
                    `
                    SELECT
                        COALESCE(
                            SUM(
                                development_levy_due -
                                development_levy_paid
                            ),
                            0
                        ) AS arrears

                    FROM member_monthly_levies mml

                    WHERE mml.member_id = ?

                      AND (
                          mml.period_year < ?

                          OR (
                              mml.period_year = ?
                              AND mml.period_month < ?
                          )
                      )
                      AND NOT EXISTS (
                          SELECT 1 FROM member_opening_balances mob
                          WHERE mob.member_id = mml.member_id
                            AND mob.status IN ('draft', 'posted')
                            AND mob.effective_date <= ?
                            AND (mml.period_year < 2026
                                 OR (mml.period_year = 2026 AND mml.period_month <= 9))
                      )
                    `,
                    [
                        memberId,
                        period.period_year,
                        period.period_year,
                        period.period_month,
                        period.end_date
                    ]
                );


            const priorDevelopmentArrears =
                Number(
                    priorDevelopmentRows[0]
                        ?.arrears || 0
                );


            /*
            |--------------------------------------------------------------------------
            | 10. Fisebililah/Fine
            |--------------------------------------------------------------------------
            */

            const [feasibilityRows] =
                await connection.query(
                    `
                    SELECT
                        feasibility_fee_due,
                        feasibility_fee_paid,
                        status,

                        DATE_FORMAT(
                            first_payment_date,
                            '%Y-%m-%d'
                        ) AS first_payment_date

                    FROM member_period_fees

                    WHERE member_id = ?
                      AND period_id = ?

                    LIMIT 1
                    `,
                    [
                        memberId,
                        periodId
                    ]
                );


            const feasibility =
                feasibilityRows[0] || null;


            /*
            |--------------------------------------------------------------------------
            | 11. HISTORICAL LOAN OUTSTANDING
            |--------------------------------------------------------------------------
            */

            const [loanRows] =
                await connection.query(
                    `
                    SELECT
                        fp.product_code,

                        COALESCE(
                            (
                                SELECT
                                    SUM(
                                        fi.total_due
                                    )

                                FROM financing_installments fi

                                WHERE fi.financing_id =
                                      fa.financing_id
                            ),
                            0
                        ) AS scheduled_total,

                        COALESCE(
                            (
                                SELECT
                                    SUM(
                                        ip.amount
                                    )

                                FROM installment_payments ip

                                JOIN receipt_allocations ra
                                    ON ra.allocation_id =
                                       ip.receipt_allocation_id

                                JOIN receipts r
                                    ON r.receipt_id =
                                       ra.receipt_id

                                WHERE ra.financing_id =
                                      fa.financing_id

                                  AND r.status =
                                      'posted'

                                  AND DATE(
                                      r.receipt_date
                                  ) <= ?
                            ),
                            0
                        ) AS paid_as_at_period_end

                    FROM financing_accounts fa

                    JOIN financing_products fp
                        ON fp.product_id =
                           fa.product_id

                    WHERE fa.member_id = ?

                      AND fp.product_code IN (
                          'QH-001',
                          'CL-001'
                      )

                      AND EXISTS (
                          SELECT 1

                          FROM disbursements d

                          WHERE d.financing_id =
                                fa.financing_id

                            AND DATE(
                                d.disbursement_date
                            ) <= ?

                            AND d.status IN (
                                'paid',
                                'posted'
                            )
                      )
                    `,
                    [
                        period.end_date,
                        memberId,
                        period.end_date
                    ]
                );


            let normalLoanOutstanding = 0;

            let compassionLoanOutstanding = 0;


            for (
                const row of
                loanRows
            ) {

                const outstanding =
                    Math.max(
                        0,
                        Number(
                            (
                                Number(
                                    row.scheduled_total || 0
                                ) -
                                Number(
                                    row.paid_as_at_period_end || 0
                                )
                            ).toFixed(2)
                        )
                    );


                if (
                    row.product_code ===
                    "QH-001"
                ) {

                    normalLoanOutstanding +=
                        outstanding;

                } else {

                    compassionLoanOutstanding +=
                        outstanding;
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 12. HISTORICAL INTERNAL BUSINESS OUTSTANDING
            |--------------------------------------------------------------------------
            */

            const [businessRows] =
                await connection.query(
                    `
                    SELECT
                        bt.business_id,

                        COALESCE(
                            (
                                SELECT
                                    SUM(
                                        bi.amount_due
                                    )

                                FROM business_installments bi

                                WHERE bi.business_id =
                                      bt.business_id
                            ),
                            0
                        ) AS scheduled_total,

                        COALESCE(
                            (
                                SELECT
                                    SUM(
                                        bip.amount
                                    )

                                FROM business_installment_payments bip

                                JOIN receipt_allocations ra
                                    ON ra.allocation_id =
                                       bip.receipt_allocation_id

                                JOIN receipts r
                                    ON r.receipt_id =
                                       ra.receipt_id

                                WHERE ra.business_id =
                                      bt.business_id

                                  AND r.status =
                                      'posted'

                                  AND DATE(
                                      r.receipt_date
                                  ) <= ?
                            ),
                            0
                        ) AS paid_as_at_period_end

                    FROM business_transactions bt

                    WHERE bt.member_id = ?

                      AND bt.business_type =
                          'internal'

                      AND EXISTS (
                          SELECT 1

                          FROM journal_entries je

                          WHERE je.source_type =
                                'internal_business_activation'

                            AND je.source_id =
                                bt.business_id

                            AND je.entry_date <= ?
                      )
                    `,
                    [
                        period.end_date,
                        memberId,
                        period.end_date
                    ]
                );


            let internalBusinessOutstanding = 0;


            for (
                const row of
                businessRows
            ) {

                internalBusinessOutstanding +=
                    Math.max(
                        0,
                        Number(
                            (
                                Number(
                                    row.scheduled_total || 0
                                ) -
                                Number(
                                    row.paid_as_at_period_end || 0
                                )
                            ).toFixed(2)
                        )
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | 13. PERIOD TOTALS
            |--------------------------------------------------------------------------
            */

            const totals = {
                received: 0,

                developmentLevy: 0,
                feasibilityLevy: 0,

                normalLoan: 0,
                compassionLoan: 0,
                internalBusiness: 0,

                targetSavings: 0,
                ordinarySavings: 0,
                shareCapital: 0,

                registrationFee: 0,
                bylawFee: 0,
                passbookFee: 0
            };


            for (
                const transaction of
                transactions
            ) {

                totals.received +=
                    transaction.amountReceived;

                totals.developmentLevy +=
                    transaction
                        .allocation
                        .levies
                        .development;

                totals.feasibilityLevy +=
                    transaction
                        .allocation
                        .levies
                        .feasibility;

                totals.normalLoan +=
                    transaction
                        .allocation
                        .repayments
                        .normalLoan;

                totals.compassionLoan +=
                    transaction
                        .allocation
                        .repayments
                        .compassionLoan;

                totals.internalBusiness +=
                    transaction
                        .allocation
                        .repayments
                        .internalBusiness;

                totals.targetSavings +=
                    transaction
                        .allocation
                        .savings
                        .target;

                totals.ordinarySavings +=
                    transaction
                        .allocation
                        .savings
                        .ordinary;

                totals.shareCapital +=
                    transaction
                        .allocation
                        .savings
                        .shares;

                totals.registrationFee +=
                    transaction
                        .allocation
                        .onboarding
                        .registration;

                totals.bylawFee +=
                    transaction
                        .allocation
                        .onboarding
                        .bylaw;

                totals.passbookFee +=
                    transaction
                        .allocation
                        .onboarding
                        .passbook;
            }


            for (
                const key of
                Object.keys(totals)
            ) {

                totals[key] =
                    Number(
                        totals[key]
                            .toFixed(2)
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | 14. RETURN MEMBER STATEMENT
            |--------------------------------------------------------------------------
            */

            return res.json({
                success: true,

                statement: {

                    organization: {
                        name:
                            "NIS Al-Ameen Interest-Free Multipurpose Cooperative Society",

                        currency:
                            "NGN",

                        currencySymbol:
                            "₦"
                    },


                    member: {
                        memberId:
                            member.member_id,

                        membershipNo:
                            member.membership_no,

                        memberName:
                            `${member.first_name} ${member.last_name}`,

                        rankCode:
                            member.rank_code,

                        rankName:
                            member.rank_name,

                        applicableSalary:
                            member.applicable_salary !== null
                                ? Number(
                                    member.applicable_salary
                                )
                                : null
                    },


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
                            period.status
                    },


                    openingBalances: {
                        ordinarySavings:
                            openingOrdinarySavings,

                        targetSavings:
                            openingTargetSavings,

                        shareCapital:
                            openingShares
                    },


                    transactions,


                    periodTotals:
                        totals,


                    closingBalances: {
                        ordinarySavings:
                            closingOrdinarySavings,

                        targetSavings:
                            closingTargetSavings,

                        shareCapital:
                            closingShares
                    },


                    levies: {

                        development: {
                            priorArrears:
                                priorDevelopmentArrears,

                            currentPeriodDue:
                                development
                                    ? Number(
                                        development
                                            .development_levy_due
                                    )
                                    : 0,

                            currentPeriodPaid:
                                development
                                    ? Number(
                                        development
                                            .development_levy_paid
                                    )
                                    : 0,

                            currentPeriodOutstanding:
                                development
                                    ? Number(
                                        development
                                            .outstanding
                                    )
                                    : 0,

                            status:
                                development
                                    ?.status || "not_created",

                            paidDate:
                                development
                                    ?.paid_date || null
                        },


                        feasibility: feasibility
                            ? {
                                triggered:
                                    true,

                                due:
                                    Number(
                                        feasibility
                                            .feasibility_fee_due
                                    ),

                                paid:
                                    Number(
                                        feasibility
                                            .feasibility_fee_paid
                                    ),

                                status:
                                    feasibility.status,

                                firstPaymentDate:
                                    feasibility
                                        .first_payment_date
                            }
                            : {
                                triggered:
                                    false,

                                due:
                                    0,

                                paid:
                                    0,

                                status:
                                    "not_triggered",

                                firstPaymentDate:
                                    null
                            }
                    },


                    outstandingObligations: {
                        normalLoan:
                            Number(
                                normalLoanOutstanding
                                    .toFixed(2)
                            ),

                        compassionLoan:
                            Number(
                                compassionLoanOutstanding
                                    .toFixed(2)
                            ),

                        internalBusiness:
                            Number(
                                internalBusinessOutstanding
                                    .toFixed(2)
                            ),

                        total:
                            Number(
                                (
                                    normalLoanOutstanding +
                                    compassionLoanOutstanding +
                                    internalBusinessOutstanding +
                                    priorDevelopmentArrears +
                                    (
                                        development
                                            ? Number(
                                                development.outstanding
                                            )
                                            : 0
                                    )
                                ).toFixed(2)
                            )
                    },


                    transactionCount:
                        transactions.length
                }
            });


        } catch (error) {

            console.error(
                "Detailed member statement error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to generate detailed member account statement."
            });

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| MEMBER ACCOUNT STATEMENT PDF
|--------------------------------------------------------------------------
|
| GET /api/reports/members/:memberId/periods/:periodId/account-statement/pdf
|
*/

router.get(
    "/members/:memberId/periods/:periodId/account-statement/pdf",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant",
        "Cashier"
    ),
    async (req, res) => {

        try {

            const memberId =
                Number(req.params.memberId);

            const periodId =
                Number(req.params.periodId);


            if (
                !memberId ||
                !periodId
            ) {

                return res.status(400).json({
                    success: false,
                    message:
                        "Valid member ID and cooperative period ID are required."
                });
            }


            /*
             * For this first PDF version, reuse the validated
             * JSON statement endpoint rather than duplicating
             * all accounting calculations.
             */

            const internalApiBaseUrl =
                String(
                    process.env.INTERNAL_API_BASE_URL ||
                    `http://127.0.0.1:${process.env.PORT || 5000}`
                ).replace(/\/$/, "");

            const statementUrl =
                `${internalApiBaseUrl}` +
                `/api/reports/members/${memberId}` +
                `/periods/${periodId}` +
                `/account-statement`;


            const headers = {};

            if (
                req.headers.authorization
            ) {
                headers.authorization =
                    req.headers.authorization;
            }


            const statementResponse =
                await fetch(
                    statementUrl,
                    {
                        method:
                            "GET",

                        headers
                    }
                );


            const statementResult =
                await statementResponse.json();


            if (
                !statementResponse.ok ||
                !statementResult.success
            ) {

                return res
                    .status(
                        statementResponse.status
                    )
                    .json(
                        statementResult
                    );
            }


            const statement =
                statementResult.statement;


            /*
            |--------------------------------------------------------------------------
            | PDF HELPERS
            |--------------------------------------------------------------------------
            */

            const money =
                value => {

                    return (
                        "NGN " +
                        Number(
                            value || 0
                        ).toLocaleString(
                            "en-NG",
                            {
                                minimumFractionDigits: 2,
                                maximumFractionDigits: 2
                            }
                        )
                    );
                };


            const safe =
                value =>
                    value === null ||
                    value === undefined
                        ? ""
                        : String(value);


            /*
            |--------------------------------------------------------------------------
            | RESPONSE HEADERS
            |--------------------------------------------------------------------------
            */

            const fileName =
                `${statement.member.membershipNo}_` +
                `${statement.cooperativePeriod.periodName}` +
                `_Account-Statement.pdf`
                    .replace(
                        /\s+/g,
                        "-"
                    );


            res.setHeader(
                "Content-Type",
                "application/pdf"
            );

            res.setHeader(
                "Content-Disposition",
                `inline; filename="${fileName}"`
            );


            /*
            |--------------------------------------------------------------------------
            | CREATE DOCUMENT
            |--------------------------------------------------------------------------
            */

            const doc =
                new PDFDocument({
                    size:
                        "A4",

                    margin:
                        40,

                    info: {
                        Title:
                            `Account Statement - ${statement.member.memberName}`,

                        Author:
                            statement.organization.name,

                        Subject:
                            statement.cooperativePeriod.periodName
                    }
                });


            doc.pipe(res);


            /*
            |--------------------------------------------------------------------------
            | HEADER
            |--------------------------------------------------------------------------
            */

            doc
                .fontSize(16)
                .font("Helvetica-Bold")
                .text(
                    statement.organization.name,
                    {
                        align:
                            "center"
                    }
                );


            doc
                .moveDown(0.3)
                .fontSize(12)
                .text(
                    "MEMBER ACCOUNT STATEMENT",
                    {
                        align:
                            "center"
                    }
                );


            doc
                .moveDown(0.2)
                .fontSize(10)
                .font("Helvetica")
                .text(
                    `${statement.cooperativePeriod.periodName} Cooperative Period`,
                    {
                        align:
                            "center"
                    }
                );


            doc.text(
                `${statement.cooperativePeriod.startDate} to ${statement.cooperativePeriod.endDate}`,
                {
                    align:
                        "center"
                }
            );


            doc.moveDown(1.2);


            /*
            |--------------------------------------------------------------------------
            | MEMBER INFORMATION
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Member Information"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            doc.text(
                `Membership No: ${safe(
                    statement.member.membershipNo
                )}`
            );


            doc.text(
                `Member Name: ${safe(
                    statement.member.memberName
                )}`
            );


            doc.text(
                `Rank: ${safe(
                    statement.member.rankName
                )}`
            );


            doc.text(
                `Monthly Salary: ${money(
                    statement.member.applicableSalary
                )}`
            );


            doc.moveDown();


            /*
            |--------------------------------------------------------------------------
            | OPENING BALANCES
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Opening Balances"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            doc.text(
                `Ordinary Savings: ${money(
                    statement.openingBalances
                        .ordinarySavings
                )}`
            );


            doc.text(
                `Iléya or Ramadan Savings: ${money(
                    statement.openingBalances
                        .targetSavings
                )}`
            );


            doc.text(
                `Share Capital: ${money(
                    statement.openingBalances
                        .shareCapital
                )}`
            );


            doc.moveDown();


            /*
            |--------------------------------------------------------------------------
            | TRANSACTION TABLE
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Transactions"
                );


            doc.moveDown(0.5);


            const columns = {
                date: 40,
                receipt: 95,
                received: 205,
                loan: 270,
                business: 335,
                target: 410,
                ordinary: 475
            };


            const rowHeight =
                18;


            function drawTableHeader() {

                const y =
                    doc.y;


                doc
                    .font("Helvetica-Bold")
                    .fontSize(7);


                doc.text(
                    "Date",
                    columns.date,
                    y,
                    {
                        width: 52
                    }
                );


                doc.text(
                    "Receipt",
                    columns.receipt,
                    y,
                    {
                        width: 105
                    }
                );


                doc.text(
                    "Received",
                    columns.received,
                    y,
                    {
                        width: 60,
                        align:
                            "right"
                    }
                );


                doc.text(
                    "Loan",
                    columns.loan,
                    y,
                    {
                        width: 60,
                        align:
                            "right"
                    }
                );


                doc.text(
                    "Business",
                    columns.business,
                    y,
                    {
                        width: 70,
                        align:
                            "right"
                    }
                );


                doc.text(
                    "Iléya/Ramadan",
                    columns.target,
                    y,
                    {
                        width: 60,
                        align:
                            "right"
                    }
                );


                doc.text(
                    "Ordinary",
                    columns.ordinary,
                    y,
                    {
                        width: 70,
                        align:
                            "right"
                    }
                );


                doc
                    .moveTo(
                        40,
                        y + 12
                    )
                    .lineTo(
                        555,
                        y + 12
                    )
                    .stroke();


                doc.y =
                    y + rowHeight;
            }


            drawTableHeader();


            doc
                .font("Helvetica")
                .fontSize(7);


            for (
                const transaction of
                statement.transactions
            ) {

                if (
                    doc.y > 730
                ) {

                    doc.addPage();

                    drawTableHeader();

                    doc
                        .font("Helvetica")
                        .fontSize(7);
                }


                const y =
                    doc.y;


                const totalLoan =
                    Number(
                        transaction
                            .allocation
                            .repayments
                            .normalLoan || 0
                    ) +
                    Number(
                        transaction
                            .allocation
                            .repayments
                            .compassionLoan || 0
                    );


                doc.text(
                    safe(
                        transaction.date
                    ),
                    columns.date,
                    y,
                    {
                        width: 52
                    }
                );


                doc.text(
                    safe(
                        transaction.receiptNo
                    ),
                    columns.receipt,
                    y,
                    {
                        width: 105
                    }
                );


                doc.text(
                    money(
                        transaction.amountReceived
                    ),
                    columns.received,
                    y,
                    {
                        width: 60,
                        align:
                            "right"
                    }
                );


                doc.text(
                    money(
                        totalLoan
                    ),
                    columns.loan,
                    y,
                    {
                        width: 60,
                        align:
                            "right"
                    }
                );


                doc.text(
                    money(
                        transaction
                            .allocation
                            .repayments
                            .internalBusiness
                    ),
                    columns.business,
                    y,
                    {
                        width: 70,
                        align:
                            "right"
                    }
                );


                doc.text(
                    money(
                        transaction
                            .allocation
                            .savings
                            .target
                    ),
                    columns.target,
                    y,
                    {
                        width: 60,
                        align:
                            "right"
                    }
                );


                doc.text(
                    money(
                        transaction
                            .allocation
                            .savings
                            .ordinary
                    ),
                    columns.ordinary,
                    y,
                    {
                        width: 70,
                        align:
                            "right"
                    }
                );


                doc.y =
                    y + rowHeight;
            }


            doc.moveDown();


            /*
            |--------------------------------------------------------------------------
            | PERIOD TOTALS
            |--------------------------------------------------------------------------
            */

            if (
                doc.y > 630
            ) {
                doc.addPage();
            }


            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Period Totals"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            doc.text(
                `Total Received: ${money(
                    statement.periodTotals.received
                )}`
            );


            doc.text(
                `Development Levy: ${money(
                    statement.periodTotals
                        .developmentLevy
                )}`
            );


            doc.text(
                `Fisebililah/Fine: ${money(
                    statement.periodTotals
                        .feasibilityLevy
                )}`
            );


            doc.text(
                `Normal Loan Repayment: ${money(
                    statement.periodTotals
                        .normalLoan
                )}`
            );


            doc.text(
                `Compassion Loan Repayment: ${money(
                    statement.periodTotals
                        .compassionLoan
                )}`
            );


            doc.text(
                `Internal Business Repayment: ${money(
                    statement.periodTotals
                        .internalBusiness
                )}`
            );


            doc.text(
                `Iléya or Ramadan Savings: ${money(
                    statement.periodTotals
                        .targetSavings
                )}`
            );


            doc.text(
                `Ordinary Savings: ${money(
                    statement.periodTotals
                        .ordinarySavings
                )}`
            );


            doc.text(
                `Share Capital: ${money(
                    statement.periodTotals
                        .shareCapital
                )}`
            );


            doc.moveDown();


            /*
            |--------------------------------------------------------------------------
            | CLOSING BALANCES
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Closing Balances"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            doc.text(
                `Ordinary Savings: ${money(
                    statement.closingBalances
                        .ordinarySavings
                )}`
            );


            doc.text(
                `Iléya or Ramadan Savings: ${money(
                    statement.closingBalances
                        .targetSavings
                )}`
            );


            doc.text(
                `Share Capital: ${money(
                    statement.closingBalances
                        .shareCapital
                )}`
            );


            doc.moveDown();


            /*
            |--------------------------------------------------------------------------
            | OUTSTANDING OBLIGATIONS
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Outstanding Obligations"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            doc.text(
                `Normal Loan: ${money(
                    statement
                        .outstandingObligations
                        .normalLoan
                )}`
            );


            doc.text(
                `Compassion Loan: ${money(
                    statement
                        .outstandingObligations
                        .compassionLoan
                )}`
            );


            doc.text(
                `Internal Business: ${money(
                    statement
                        .outstandingObligations
                        .internalBusiness
                )}`
            );


            doc
                .font("Helvetica-Bold")
                .text(
                    `Total Outstanding: ${money(
                        statement
                            .outstandingObligations
                            .total
                    )}`
                );


            doc.moveDown(1.5);


            /*
            |--------------------------------------------------------------------------
            | FOOTER / AUTHORIZATION
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica")
                .fontSize(8)
                .text(
                    `Statement Status: ${safe(
                        statement
                            .cooperativePeriod
                            .status
                    ).toUpperCase()}`
                );


            doc.moveDown(1.5);


            const signatureY =
                doc.y;


            doc
                .moveTo(
                    60,
                    signatureY
                )
                .lineTo(
                    220,
                    signatureY
                )
                .stroke();


            doc
                .moveTo(
                    340,
                    signatureY
                )
                .lineTo(
                    500,
                    signatureY
                )
                .stroke();


            doc
                .fontSize(8)
                .font("Helvetica")
                .text(
                    "Prepared / Checked By",
                    60,
                    signatureY + 5,
                    {
                        width: 160,
                        align:
                            "center"
                    }
                );


            doc.text(
                "Authorized Officer",
                340,
                signatureY + 5,
                {
                    width: 160,
                    align:
                        "center"
                }
            );


            doc.end();


        } catch (error) {

            console.error(
                "Member account statement PDF error:",
                error
            );


            if (
                !res.headersSent
            ) {

                return res.status(500).json({
                    success: false,

                    message:
                        error.message ||
                        "Unable to generate member account statement PDF."
                });
            }


            res.end();
        }
    }
);

/*
|--------------------------------------------------------------------------
| OFFICIAL MEMBER PAYMENT RECEIPT PDF
|--------------------------------------------------------------------------
|
| GET /api/reports/receipts/:receiptId/pdf
|
*/

router.get(
    "/receipts/:receiptId/pdf",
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

            const receiptId =
                Number(
                    req.params.receiptId
                );


            if (
                !receiptId
            ) {

                return res.status(400).json({
                    success: false,

                    message:
                        "A valid receipt ID is required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. LOAD RECEIPT
            |--------------------------------------------------------------------------
            */

            const [receiptRows] =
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
                        r.external_reference,
                        r.status,

                        m.member_id,
                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        (
                            SELECT ec.customer_no
                            FROM receipt_allocations era
                            JOIN business_transactions ebt ON ebt.business_id = era.business_id
                                AND ebt.business_type = 'external'
                            JOIN external_customers ec ON ec.external_customer_id = ebt.external_customer_id
                            WHERE era.receipt_id = r.receipt_id
                              AND era.allocation_type = 'external_business_repayment'
                            LIMIT 1
                        ) AS external_customer_no,

                        (
                            SELECT ec.full_name
                            FROM receipt_allocations era
                            JOIN business_transactions ebt ON ebt.business_id = era.business_id
                                AND ebt.business_type = 'external'
                            JOIN external_customers ec ON ec.external_customer_id = ebt.external_customer_id
                            WHERE era.receipt_id = r.receipt_id
                              AND era.allocation_type = 'external_business_repayment'
                            LIMIT 1
                        ) AS external_customer_name,

                        (
                            SELECT ec.phone
                            FROM receipt_allocations era
                            JOIN business_transactions ebt ON ebt.business_id = era.business_id
                                AND ebt.business_type = 'external'
                            JOIN external_customers ec ON ec.external_customer_id = ebt.external_customer_id
                            WHERE era.receipt_id = r.receipt_id
                              AND era.allocation_type = 'external_business_repayment'
                            LIMIT 1
                        ) AS external_customer_phone,

                        nr.rank_code,
                        nr.rank_name,

                        pm.code AS payment_method_code,
                        pm.name AS payment_method_name,

                        ba.bank_name,
                        ba.account_name,
                        ba.account_number

                    FROM receipts r

                    LEFT JOIN members m
                        ON m.member_id =
                           r.member_id

                    LEFT JOIN nis_ranks nr
                        ON nr.rank_id =
                           m.rank_id

                    JOIN payment_methods pm
                        ON pm.payment_method_id =
                           r.payment_method_id

                    LEFT JOIN bank_accounts ba
                        ON ba.bank_account_id =
                           r.bank_account_id

                    WHERE r.receipt_id = ?

                    LIMIT 1
                    `,
                    [receiptId]
                );


            if (
                receiptRows.length === 0
            ) {

                return res.status(404).json({
                    success: false,

                    message:
                        "Receipt not found."
                });
            }


            const receipt =
                receiptRows[0];


            if (
                ![
                    "posted",
                    "reversed"
                ].includes(
                    receipt.status
                )
            ) {

                return res.status(400).json({
                    success: false,

                    message:
                        `Receipt PDF cannot be generated for status ${receipt.status}.`
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 2. LOAD ALLOCATIONS
            |--------------------------------------------------------------------------
            */

            const [allocationRows] =
                await connection.query(
                    `
                    SELECT
                        allocation_type,
                        amount,
                        financing_id,
                        business_id

                    FROM receipt_allocations

                    WHERE receipt_id = ?

                    ORDER BY allocation_id
                    `,
                    [receiptId]
                );


            const allocation = {
                registrationFee: 0,
                bylawFee: 0,
                passbookFee: 0,

                developmentLevy: 0,
                feasibilityLevy: 0,

                shareCapital: 0,

                normalLoan: 0,
                compassionLoan: 0,

                internalBusiness: 0,
                externalBusiness: 0,

                targetSavings: 0,
                ordinarySavings: 0,

                adminFee: 0,
                other: 0
            };


            /*
             * Pre-classify financing repayments.
             */

            const [financingRows] =
                await connection.query(
                    `
                    SELECT
                        ra.amount,
                        fp.product_code

                    FROM receipt_allocations ra

                    JOIN financing_accounts fa
                        ON fa.financing_id =
                           ra.financing_id

                    JOIN financing_products fp
                        ON fp.product_id =
                           fa.product_id

                    WHERE ra.receipt_id = ?

                      AND ra.allocation_type =
                          'financing_repayment'
                    `,
                    [receiptId]
                );


            for (
                const row of
                allocationRows
            ) {

                const amount =
                    Number(
                        row.amount || 0
                    );


                switch (
                    row.allocation_type
                ) {

                    case "registration_fee":
                        allocation.registrationFee +=
                            amount;
                        break;

                    case "bylaw_fee":
                        allocation.bylawFee +=
                            amount;
                        break;

                    case "passbook_fee":
                        allocation.passbookFee +=
                            amount;
                        break;

                    case "development_levy":
                        allocation.developmentLevy +=
                            amount;
                        break;

                    case "feasibility_levy":
                        allocation.feasibilityLevy +=
                            amount;
                        break;

                    case "shares":
                        allocation.shareCapital +=
                            amount;
                        break;

                    case "internal_business_repayment":
                        allocation.internalBusiness +=
                            amount;
                        break;

                    case "external_business_repayment":
                        allocation.externalBusiness +=
                            amount;
                        break;

                    case "target_savings":
                        allocation.targetSavings +=
                            amount;
                        break;

                    case "savings":
                        allocation.ordinarySavings +=
                            amount;
                        break;

                    case "admin_fee":
                        allocation.adminFee +=
                            amount;
                        break;

                    case "financing_repayment":
                        /*
                         * Classified below.
                         */
                        break;

                    default:
                        allocation.other +=
                            amount;
                        break;
                }
            }


            for (
                const row of
                financingRows
            ) {

                if (
                    row.product_code ===
                    "CL-001"
                ) {

                    allocation.compassionLoan +=
                        Number(
                            row.amount
                        );

                } else {

                    allocation.normalLoan +=
                        Number(
                            row.amount
                        );
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 3. PERIOD INFORMATION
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
                        ) AS end_date

                    FROM cooperative_periods

                    WHERE DATE(?) BETWEEN
                          start_date AND end_date

                    LIMIT 1
                    `,
                    [
                        receipt.receipt_date
                    ]
                );


            const period =
                periodRows[0] || null;


            /*
            |--------------------------------------------------------------------------
            | 4. HELPERS
            |--------------------------------------------------------------------------
            */

            const money =
                value =>
                    "NGN " +
                    Number(
                        value || 0
                    ).toLocaleString(
                        "en-NG",
                        {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2
                        }
                    );


            const safe =
                value =>
                    value === null ||
                    value === undefined
                        ? ""
                        : String(value);


            /*
            |--------------------------------------------------------------------------
            | 5. RESPONSE HEADERS
            |--------------------------------------------------------------------------
            */

            const fileName =
                `${receipt.receipt_no}.pdf`;


            res.setHeader(
                "Content-Type",
                "application/pdf"
            );


            res.setHeader(
                "Content-Disposition",
                `inline; filename="${fileName}"`
            );


            /*
            |--------------------------------------------------------------------------
            | 6. CREATE PDF
            |--------------------------------------------------------------------------
            */

            const doc =
                new PDFDocument({
                    size:
                        "A4",

                    margin:
                        45,

                    info: {
                        Title:
                            `Receipt ${receipt.receipt_no}`,

                        Author:
                            "NIS Al-Ameen Interest-Free Multipurpose Cooperative Society"
                    }
                });


            doc.pipe(res);


            /*
            |--------------------------------------------------------------------------
            | 7. HEADER
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(16)
                .text(
                    "NIS AL-AMEEN INTEREST-FREE",
                    {
                        align:
                            "center"
                    }
                );


            doc
                .fontSize(13)
                .text(
                    "MULTIPURPOSE COOPERATIVE SOCIETY",
                    {
                        align:
                            "center"
                    }
                );


            doc
                .moveDown(0.5)
                .fontSize(12)
                .text(
                    "OFFICIAL PAYMENT RECEIPT",
                    {
                        align:
                            "center"
                    }
                );


            doc.moveDown(1);


            /*
            |--------------------------------------------------------------------------
            | RECEIPT INFORMATION
            |--------------------------------------------------------------------------
            */

            const leftX =
                50;

            const rightX =
                320;

            let y =
                doc.y;


            doc
                .font("Helvetica-Bold")
                .fontSize(9)
                .text(
                    "Receipt No:",
                    leftX,
                    y
                );


            doc
                .font("Helvetica")
                .text(
                    receipt.receipt_no,
                    125,
                    y
                );


            doc
                .font("Helvetica-Bold")
                .text(
                    "Date:",
                    rightX,
                    y
                );


            doc
                .font("Helvetica")
                .text(
                    receipt.receipt_date,
                    370,
                    y
                );


            y += 18;


            doc
                .font("Helvetica-Bold")
                .text(
                    "Status:",
                    leftX,
                    y
                );


            doc
                .font("Helvetica")
                .text(
                    receipt.status.toUpperCase(),
                    125,
                    y
                );


            if (
                period
            ) {

                doc
                    .font("Helvetica-Bold")
                    .text(
                        "Period:",
                        rightX,
                        y
                    );


                doc
                    .font("Helvetica")
                    .text(
                        period.period_name,
                        370,
                        y
                    );
            }


            doc.y =
                y + 28;


            /*
            |--------------------------------------------------------------------------
            | MEMBER DETAILS
            |--------------------------------------------------------------------------
            */

            const isExternalCustomer =
                !receipt.member_id &&
                receipt.external_customer_no;

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    isExternalCustomer
                        ? "External Customer Details"
                        : "Member Details"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            if (isExternalCustomer) {
                doc.text(`Customer No: ${safe(receipt.external_customer_no)}`);
                doc.text(`Customer Name: ${safe(receipt.external_customer_name)}`);
                doc.text(`Phone: ${safe(receipt.external_customer_phone)}`);
            } else {
                doc.text(`Membership No: ${safe(receipt.membership_no)}`);
                doc.text(`Member Name: ${safe(receipt.first_name)} ${safe(receipt.last_name)}`);
                doc.text(`Rank: ${safe(receipt.rank_name)}`);
            }


            doc.moveDown();


            /*
            |--------------------------------------------------------------------------
            | PAYMENT DETAILS
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Payment Details"
                );


            doc.moveDown(0.4);


            doc
                .font("Helvetica")
                .fontSize(9);


            doc.text(
                `Payment Method: ${safe(
                    receipt.payment_method_name
                )}`
            );


            if (
                receipt.bank_name
            ) {

                doc.text(
                    `Receiving Bank: ${safe(
                        receipt.bank_name
                    )}`
                );


                doc.text(
                    `Bank Account: ${safe(
                        receipt.account_number
                    )}`
                );
            }


            doc.text(
                `Transaction Reference: ${safe(
                    receipt.external_reference
                )}`
            );


            doc.moveDown(0.5);


            doc
                .font("Helvetica-Bold")
                .fontSize(12)
                .text(
                    `Amount Received: ${money(
                        receipt.amount
                    )}`
                );


            doc.moveDown(1);


            /*
            |--------------------------------------------------------------------------
            | ALLOCATION BREAKDOWN
            |--------------------------------------------------------------------------
            */

            doc
                .font("Helvetica-Bold")
                .fontSize(11)
                .text(
                    "Allocation Breakdown"
                );


            doc.moveDown(0.5);


            const allocationItems = [
                [
                    "Registration Fee",
                    allocation.registrationFee
                ],
                [
                    "Bylaw Fee",
                    allocation.bylawFee
                ],
                [
                    "Passbook Fee",
                    allocation.passbookFee
                ],
                [
                    "Development Levy",
                    allocation.developmentLevy
                ],
                [
                    "Fisebililah/Fine",
                    allocation.feasibilityLevy
                ],
                [
                    "Share Capital",
                    allocation.shareCapital
                ],
                [
                    "Normal Loan Repayment",
                    allocation.normalLoan
                ],
                [
                    "Compassion Loan Repayment",
                    allocation.compassionLoan
                ],
                [
                    "Internal Business Repayment",
                    allocation.internalBusiness
                ],
                [
                    "External Business Repayment",
                    allocation.externalBusiness
                ],
                [
                    "Iléya or Ramadan Savings",
                    allocation.targetSavings
                ],
                [
                    "Ordinary Savings",
                    allocation.ordinarySavings
                ],
                [
                    "Administrative Fee",
                    allocation.adminFee
                ],
                [
                    "Other",
                    allocation.other
                ]
            ];


            let allocatedTotal =
                0;


            for (
                const [
                    label,
                    value
                ] of allocationItems
            ) {

                const amount =
                    Number(
                        value || 0
                    );


                if (
                    amount <= 0
                ) {
                    continue;
                }


                allocatedTotal +=
                    amount;


                const rowY =
                    doc.y;


                doc
                    .font("Helvetica")
                    .fontSize(9)
                    .text(
                        label,
                        60,
                        rowY,
                        {
                            width:
                                300
                        }
                    );


                doc.text(
                    money(
                        amount
                    ),
                    370,
                    rowY,
                    {
                        width:
                            150,

                        align:
                            "right"
                    }
                );


                doc.y =
                    rowY + 17;
            }


            doc
                .moveTo(
                    60,
                    doc.y + 2
                )
                .lineTo(
                    520,
                    doc.y + 2
                )
                .stroke();


            doc.y +=
                10;


            doc
                .font("Helvetica-Bold")
                .fontSize(10);


            const totalY =
                doc.y;


            doc.text(
                "Total Allocated",
                60,
                totalY
            );


            doc.text(
                money(
                    allocatedTotal
                ),
                370,
                totalY,
                {
                    width:
                        150,

                    align:
                        "right"
                }
            );


            doc.y =
                totalY + 24;


            /*
            |--------------------------------------------------------------------------
            | RECONCILIATION CHECK
            |--------------------------------------------------------------------------
            */

            const difference =
                Number(
                    (
                        Number(
                            receipt.amount
                        ) -
                        allocatedTotal
                    ).toFixed(2)
                );


            doc
                .font("Helvetica")
                .fontSize(8)
                .text(
                    Math.abs(
                        difference
                    ) <= 0.009
                        ? "Receipt allocation reconciled successfully."
                        : `WARNING: Allocation difference ${money(
                            difference
                        )}`
                );


            doc.moveDown(2);


            /*
            |--------------------------------------------------------------------------
            | SIGNATURES
            |--------------------------------------------------------------------------
            */

            if (
                doc.y > 690
            ) {
                doc.addPage();
            }


            const signatureY =
                doc.y + 20;


            doc
                .moveTo(
                    60,
                    signatureY
                )
                .lineTo(
                    220,
                    signatureY
                )
                .stroke();


            doc
                .moveTo(
                    340,
                    signatureY
                )
                .lineTo(
                    500,
                    signatureY
                )
                .stroke();


            doc
                .font("Helvetica")
                .fontSize(8)
                .text(
                    "Received / Posted By",
                    60,
                    signatureY + 5,
                    {
                        width:
                            160,

                        align:
                            "center"
                    }
                );


            doc.text(
                "Authorized Officer",
                340,
                signatureY + 5,
                {
                    width:
                        160,

                    align:
                        "center"
                }
            );


            doc.moveDown(4);


            /*
            |--------------------------------------------------------------------------
            | FOOTER
            |--------------------------------------------------------------------------
            */

            doc
                .fontSize(7)
                .font("Helvetica")
                .text(
                    "Computer-generated receipt. Financial records remain subject to the cooperative's approved books and audit controls.",
                    {
                        align:
                            "center"
                    }
                );


            if (
                receipt.status ===
                "reversed"
            ) {

                doc
                    .moveDown()
                    .font("Helvetica-Bold")
                    .fontSize(16)
                    .text(
                        "REVERSED",
                        {
                            align:
                                "center"
                        }
                    );
            }

                const verificationBaseUrl =
                    process.env.PUBLIC_BASE_URL ||
                    `http://localhost:${process.env.PORT || 5000}`;

                const verificationUrl =
                    `${verificationBaseUrl}` +
                    `/api/verify/receipt/` +
                    encodeURIComponent(
                        receipt.receipt_no
                    );

                const qrDataUrl =
                    await QRCode.toDataURL(
                        verificationUrl,
                        {
                            margin: 1,
                            width: 180
                        }
                    );

                const qrBuffer =
                    Buffer.from(
                        qrDataUrl.split(",")[1],
                        "base64"
                    );


                if (
                    doc.y > 650
                ) {
                    doc.addPage();
                }


                doc
                    .font("Helvetica-Bold")
                    .fontSize(9)
                    .text(
                        "Verify Receipt",
                        {
                            align:
                                "center"
                        }
                    );


                doc.moveDown(0.4);


                const qrX =
                    (
                        doc.page.width -
                        90
                    ) / 2;


                doc.image(
                    qrBuffer,
                    qrX,
                    doc.y,
                    {
                        width: 90,
                        height: 90
                    }
                );


                doc.y += 100;


                doc
                    .font("Helvetica")
                    .fontSize(7)
                    .text(
                        `Scan to verify receipt ${receipt.receipt_no}`,
                        {
                            align:
                                "center"
                        }
                    );

            doc.end();


        } catch (error) {

            console.error(
                "Receipt PDF error:",
                error
            );


            if (
                !res.headersSent
            ) {

                return res.status(500).json({
                    success: false,

                    message:
                        error.message ||
                        "Unable to generate receipt PDF."
                });
            }


            res.end();

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| MEMBER MULTI-PERIOD ACCOUNT HISTORY
|--------------------------------------------------------------------------
|
| GET /api/reports/members/:memberId/account-history
|
| Optional query:
|
| ?fromPeriodId=1&toPeriodId=3
|
*/

router.get(
    "/members/:memberId/account-history",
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

            const memberId =
                Number(
                    req.params.memberId
                );

            const fromPeriodId =
                req.query.fromPeriodId
                    ? Number(
                        req.query.fromPeriodId
                    )
                    : null;

            const toPeriodId =
                req.query.toPeriodId
                    ? Number(
                        req.query.toPeriodId
                    )
                    : null;


            if (
                !memberId
            ) {

                return res.status(400).json({
                    success: false,

                    message:
                        "A valid member ID is required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. LOAD MEMBER
            |--------------------------------------------------------------------------
            */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        m.member_id,
                        m.membership_no,
                        m.first_name,
                        m.last_name,

                        nr.rank_code,
                        nr.rank_name

                    FROM members m

                    LEFT JOIN nis_ranks nr
                        ON nr.rank_id =
                           m.rank_id

                    WHERE m.member_id = ?

                    LIMIT 1
                    `,
                    [memberId]
                );


            if (
                memberRows.length === 0
            ) {

                return res.status(404).json({
                    success: false,

                    message:
                        "Member not found."
                });
            }


            const member =
                memberRows[0];

            const [openingBalanceRows] = await connection.query(`
                SELECT effective_date, ordinary_savings, target_savings, share_capital,
                       normal_loan_outstanding, compassion_loan_outstanding,
                       internal_business_outstanding, external_business_outstanding,
                       other_member_asset, development_levy_arrears,
                       other_member_liability, status
                FROM member_opening_balances
                WHERE member_id = ? AND status IN ('draft', 'posted')
                LIMIT 1
            `, [memberId]);
            const uploadedOpeningBalance = openingBalanceRows[0] || null;
            const [openingLiabilityRepaymentRows] = await connection.query(`
                SELECT liability_type, amount,
                       DATE_FORMAT(payment_date, '%Y-%m-%d') AS payment_date
                FROM member_opening_liability_repayments
                WHERE member_id = ? AND reversed_at IS NULL
                ORDER BY payment_date, repayment_id
            `, [memberId]);
            const openingLiabilityPaidAsOf = (liabilityType, cutoffDate) => {
                const cutoff = cutoffDate instanceof Date ? cutoffDate.toISOString().slice(0, 10) : String(cutoffDate || "").slice(0, 10);
                return openingLiabilityRepaymentRows
                .filter((row) => row.liability_type === liabilityType && row.payment_date <= cutoff)
                .reduce((sum, row) => sum + Number(row.amount || 0), 0);
            };
            const [[reportDateRow]] = await connection.query("SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS report_date");
            const reportDate = reportDateRow.report_date;

            const [currentAccountRows] = await connection.query(`
                SELECT mat.category,
                       COALESCE(SUM(CASE WHEN mle.direction = 'credit' THEN mle.amount ELSE -mle.amount END), 0) AS balance
                FROM member_accounts ma
                JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
                LEFT JOIN member_ledger_entries mle ON mle.member_account_id = ma.member_account_id
                LEFT JOIN receipts original_receipt
                  ON mle.source_type = 'receipt' AND original_receipt.receipt_id = mle.source_id
                WHERE ma.member_id = ?
                  AND mat.code IN ('ORD_SAV', 'ORD-SAV', 'TGT_SAV', 'TGT-SAV', 'SHARES', 'SHARE')
                  AND (mle.source_type IS NULL OR mle.source_type <> 'receipt' OR original_receipt.status IS NULL OR original_receipt.status <> 'reversed')
                  AND (mle.source_type IS NULL OR mle.source_type <> 'receipt_reversal')
                  AND (mle.value_date IS NULL OR DATE(mle.value_date) <= CURDATE())
                GROUP BY mat.category
            `, [memberId]);
            const currentBalanceByCategory = Object.fromEntries(currentAccountRows.map((row) => [row.category, Number(row.balance || 0)]));
            const openingIsDraft = uploadedOpeningBalance?.status === 'draft';
            const currentBalances = {
                ordinarySavings: currentBalanceByCategory.savings || 0,
                targetSavings: currentBalanceByCategory.target_savings || 0,
                shareCapital: currentBalanceByCategory.share_capital || 0
            };
            if (openingIsDraft) {
                currentBalances.ordinarySavings += Number(uploadedOpeningBalance.ordinary_savings || 0);
                currentBalances.targetSavings += Number(uploadedOpeningBalance.target_savings || 0);
                currentBalances.shareCapital += Number(uploadedOpeningBalance.share_capital || 0);
            }

            /*
            |--------------------------------------------------------------------------
            | 2. LOAD COOPERATIVE PERIODS
            |--------------------------------------------------------------------------
            */

            let periodSql =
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

                WHERE 1 = 1
                `;


            const periodParams = [];


            if (
                fromPeriodId
            ) {

                periodSql +=
                    `
                    AND period_id >= ?
                    `;

                periodParams.push(
                    fromPeriodId
                );
            }


            if (
                toPeriodId
            ) {

                periodSql +=
                    `
                    AND period_id <= ?
                    `;

                periodParams.push(
                    toPeriodId
                );
            }


            periodSql +=
                `
                ORDER BY
                    start_date ASC,
                    period_id ASC
                `;


            const [periodRows] =
                await connection.query(
                    periodSql,
                    periodParams
                );


            if (
                periodRows.length === 0
            ) {

                return res.status(404).json({
                    success: false,

                    message:
                        "No cooperative periods found for the requested range."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 3. BUILD EACH PERIOD SUMMARY
            |--------------------------------------------------------------------------
            */

            const periods = [];


            for (
                const period of
                periodRows
            ) {

                /*
                 * Opening balances
                 */

                async function getBalance(
                    accountCodes,
                    beforeDate = null,
                    throughDate = null
                ) {

                    let dateCondition = "";

                    const params = [
                        memberId,
                        accountCodes
                    ];


                    if (
                        beforeDate
                    ) {

                        dateCondition =
                            "AND DATE(COALESCE(mle.value_date, mle.transaction_date)) < ?";

                        params.push(
                            beforeDate
                        );

                    } else if (
                        throughDate
                    ) {

                        dateCondition =
                            "AND DATE(COALESCE(mle.value_date, mle.transaction_date)) <= ?";

                        params.push(
                            throughDate
                        );
                    }


                    const [rows] =
                        await connection.query(
                            `
                            SELECT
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

                            WHERE ma.member_id = ?

                              AND mat.code IN (?)

                              AND (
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

                              ${dateCondition}
                            `,
                            params
                        );


                    return Number(
                        rows[0]
                            ?.balance || 0
                    );
                }


                const openingOrdinarySavings =
                    await getBalance(
                        ["ORD_SAV", "ORD-SAV"],
                        period.start_date,
                        null
                    );


                const openingTargetSavings =
                    await getBalance(
                        ["TGT_SAV", "TGT-SAV"],
                        period.start_date,
                        null
                    );


                const openingShares =
                    await getBalance(
                        ["SHARES", "SHARE"],
                        period.start_date,
                        null
                    );


                const closingOrdinarySavings =
                    await getBalance(
                        ["ORD_SAV", "ORD-SAV"],
                        null,
                        period.end_date
                    );


                const closingTargetSavings =
                    await getBalance(
                        ["TGT_SAV", "TGT-SAV"],
                        null,
                        period.end_date
                    );


                const closingShares =
                    await getBalance(
                        ["SHARES", "SHARE"],
                        null,
                        period.end_date
                    );


                /*
                |--------------------------------------------------------------------------
                | RECEIPTS + ALLOCATIONS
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

                        WHERE r.member_id = ?

                          AND DATE(
                              r.receipt_date
                          ) BETWEEN ? AND ?

                          AND r.status =
                              'posted'

                        GROUP BY
                            ra.allocation_type
                        `,
                        [
                            memberId,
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


                const [receiptRows] =
                    await connection.query(
                        `
                        SELECT
                            COUNT(*) AS receipt_count,

                            COALESCE(
                                SUM(
                                    amount
                                ),
                                0
                            ) AS total_received

                        FROM receipts

                        WHERE member_id = ?

                          AND DATE(
                              receipt_date
                          ) BETWEEN ? AND ?

                          AND status =
                              'posted'
                        `,
                        [
                            memberId,
                            period.start_date,
                            period.end_date
                        ]
                    );


                /*
                |--------------------------------------------------------------------------
                | NORMAL / COMPASSION LOAN REPAYMENTS
                |--------------------------------------------------------------------------
                */

                const [loanRepaymentRows] =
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

                        WHERE r.member_id = ?

                          AND ra.allocation_type =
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
                            memberId,
                            period.start_date,
                            period.end_date
                        ]
                    );


                let normalLoanRepayment = 0;

                let compassionLoanRepayment = 0;


                for (
                    const row of
                    loanRepaymentRows
                ) {

                    if (
                        row.product_code ===
                        "QH-001"
                    ) {

                        normalLoanRepayment +=
                            Number(
                                row.total_paid
                            );

                    } else if (
                        row.product_code ===
                        "CL-001"
                    ) {

                        compassionLoanRepayment +=
                            Number(
                                row.total_paid
                            );
                    }
                }

                const [openingLoanRepaymentRows] = await connection.query(`
                    SELECT liability_type, COALESCE(SUM(r.amount), 0) AS total_paid
                    FROM member_opening_liability_repayments r
                    JOIN receipts rc ON rc.receipt_id = r.receipt_id
                    WHERE r.member_id = ? AND r.reversed_at IS NULL
                      AND rc.status = 'posted'
                      AND r.payment_date BETWEEN ? AND ?
                    GROUP BY liability_type
                `, [memberId, period.start_date, period.end_date]);
                for (const row of openingLoanRepaymentRows) {
                    if (row.liability_type === "normal_loan") normalLoanRepayment += Number(row.total_paid || 0);
                    if (row.liability_type === "compassion_loan") compassionLoanRepayment += Number(row.total_paid || 0);
                }


                /*
                |--------------------------------------------------------------------------
                | DEVELOPMENT LEVY
                |--------------------------------------------------------------------------
                */

                const [developmentRows] =
                    await connection.query(
                        `
                        SELECT
                            development_levy_due,
                            development_levy_paid,

                            (
                                development_levy_due -
                                development_levy_paid
                            ) AS outstanding,

                            status,

                            DATE_FORMAT(
                                paid_date,
                                '%Y-%m-%d'
                            ) AS paid_date

                        FROM member_monthly_levies

                        WHERE member_id = ?

                          AND period_year = ?

                          AND period_month = ?

                        LIMIT 1
                        `,
                        [
                            memberId,
                            period.period_year,
                            period.period_month
                        ]
                    );


                const development =
                    developmentRows[0] || null;

                
                /*
                |--------------------------------------------------------------------------
                | Fisebililah/Fine
                |--------------------------------------------------------------------------
                */

                const [feasibilityRows] =
                    await connection.query(
                        `
                        SELECT
                            feasibility_fee_due,
                            feasibility_fee_paid,
                            status,

                            DATE_FORMAT(
                                first_payment_date,
                                '%Y-%m-%d'
                            ) AS first_payment_date

                        FROM member_period_fees

                        WHERE member_id = ?
                          AND period_id = ?

                        LIMIT 1
                        `,
                        [
                            memberId,
                            period.period_id
                        ]
                    );


                const feasibility =
                    feasibilityRows[0] || null;


                /*
                |--------------------------------------------------------------------------
                | HISTORICAL LOAN OUTSTANDING
                |--------------------------------------------------------------------------
                */

                const [loanRows] =
                    await connection.query(
                        `
                        SELECT
                            fp.product_code,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            fi.total_due
                                        )

                                    FROM financing_installments fi

                                    WHERE fi.financing_id =
                                          fa.financing_id
                                ),
                                0
                            ) AS scheduled_total,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            ip.amount
                                        )

                                    FROM installment_payments ip

                                    JOIN receipt_allocations ra
                                        ON ra.allocation_id =
                                           ip.receipt_allocation_id

                                    JOIN receipts r
                                        ON r.receipt_id =
                                           ra.receipt_id

                                    WHERE ra.financing_id =
                                          fa.financing_id

                                      AND r.status =
                                          'posted'

                                      AND DATE(
                                          r.receipt_date
                                      ) <= ?
                                ),
                                0
                            ) AS paid_as_at_period_end

                        FROM financing_accounts fa

                        JOIN financing_products fp
                            ON fp.product_id =
                               fa.product_id

                        WHERE fa.member_id = ?

                          AND fp.product_code IN (
                              'QH-001',
                              'CL-001'
                          )

                          AND EXISTS (
                              SELECT 1

                              FROM disbursements d

                              WHERE d.financing_id =
                                    fa.financing_id

                                AND DATE(
                                    d.disbursement_date
                                ) <= ?

                                AND d.status IN (
                                    'paid',
                                    'posted'
                                )
                          )
                        `,
                        [
                            period.end_date,
                            memberId,
                            period.end_date
                        ]
                    );


                let normalLoanOutstanding = 0;
                let compassionLoanOutstanding = 0;


                for (
                    const row of
                    loanRows
                ) {

                    const outstanding =
                        Math.max(
                            0,
                            Number(
                                (
                                    Number(
                                        row.scheduled_total || 0
                                    ) -
                                    Number(
                                        row.paid_as_at_period_end || 0
                                    )
                                ).toFixed(2)
                            )
                        );


                    if (
                        row.product_code ===
                        "QH-001"
                    ) {

                        normalLoanOutstanding +=
                            outstanding;

                    } else {

                        compassionLoanOutstanding +=
                            outstanding;
                    }
                }


                /*
                |--------------------------------------------------------------------------
                | HISTORICAL INTERNAL BUSINESS OUTSTANDING
                |--------------------------------------------------------------------------
                */

                const [businessRows] =
                    await connection.query(
                        `
                        SELECT
                            bt.business_id,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            bi.amount_due
                                        )

                                    FROM business_installments bi

                                    WHERE bi.business_id =
                                          bt.business_id
                                ),
                                0
                            ) AS scheduled_total,

                            COALESCE(
                                (
                                    SELECT
                                        SUM(
                                            bip.amount
                                        )

                                    FROM business_installment_payments bip

                                    JOIN receipt_allocations ra
                                        ON ra.allocation_id =
                                           bip.receipt_allocation_id

                                    JOIN receipts r
                                        ON r.receipt_id =
                                           ra.receipt_id

                                    WHERE ra.business_id =
                                          bt.business_id

                                      AND r.status =
                                          'posted'

                                      AND DATE(
                                          r.receipt_date
                                      ) <= ?
                                ),
                                0
                            ) AS paid_as_at_period_end

                        FROM business_transactions bt

                        WHERE bt.member_id = ?

                          AND bt.business_type =
                              'internal'

                          AND EXISTS (
                              SELECT 1

                              FROM journal_entries je

                              WHERE je.source_type =
                                    'internal_business_activation'

                                AND je.source_id =
                                    bt.business_id

                                AND je.entry_date <= ?
                          )
                        `,
                        [
                            period.end_date,
                            memberId,
                            period.end_date
                        ]
                    );


                let internalBusinessOutstanding = 0;


                for (
                    const row of
                    businessRows
                ) {

                    internalBusinessOutstanding +=
                        Math.max(
                            0,
                            Number(
                                (
                                    Number(
                                        row.scheduled_total || 0
                                    ) -
                                    Number(
                                        row.paid_as_at_period_end || 0
                                    )
                                ).toFixed(2)
                            )
                        );
                }

                const openingBalanceApplies = uploadedOpeningBalance &&
                    String(uploadedOpeningBalance.effective_date).slice(0, 10) <= period.end_date;
                const openingNormalLoanOutstanding = openingBalanceApplies ? Math.max(0, Number(uploadedOpeningBalance.normal_loan_outstanding || 0) - openingLiabilityPaidAsOf("normal_loan", period.end_date)) : 0;
                const openingCompassionLoanOutstanding = openingBalanceApplies ? Math.max(0, Number(uploadedOpeningBalance.compassion_loan_outstanding || 0) - openingLiabilityPaidAsOf("compassion_loan", period.end_date)) : 0;
                const openingInternalBusinessOutstanding = openingBalanceApplies ? Math.max(0, Number(uploadedOpeningBalance.internal_business_outstanding || 0) - openingLiabilityPaidAsOf("internal_business", period.end_date)) : 0;
                const openingExternalBusinessOutstanding = openingBalanceApplies ? Math.max(0,Number(uploadedOpeningBalance.external_business_outstanding || 0)-openingLiabilityPaidAsOf("external_business",period.end_date)) : 0;
                const openingOtherMemberLiability = openingBalanceApplies ? Number(uploadedOpeningBalance.other_member_liability || 0) : 0;
                const openingDevelopmentLevyArrears = openingBalanceApplies ? Math.max(0, Number(uploadedOpeningBalance.development_levy_arrears || 0) - openingLiabilityPaidAsOf("development_levy_arrears", period.end_date)) : 0;

/*
                |--------------------------------------------------------------------------
                | CUMULATIVE DEVELOPMENT LEVY ARREARS AS AT PERIOD END
                |--------------------------------------------------------------------------
                */

                const [developmentArrearsRows] =
                    await connection.query(
                        `
                        SELECT
                            COALESCE(
                                SUM(
                                    mml.development_levy_due -
                                    mml.development_levy_paid
                                ),
                                0
                            ) AS cumulative_outstanding

                        FROM member_monthly_levies mml

                        JOIN cooperative_periods cp
                            ON cp.period_year =
                            mml.period_year

                        AND cp.period_month =
                            mml.period_month

                        WHERE mml.member_id = ?

                        AND cp.end_date <= ?

                        AND NOT EXISTS (
                            SELECT 1
                            FROM member_opening_balances mob
                            WHERE mob.member_id = mml.member_id
                              AND mob.status IN ('draft', 'posted')
                              AND mob.effective_date <= ?
                              AND (mml.period_year < 2026
                                   OR (mml.period_year = 2026 AND mml.period_month <= 9))
                        )
                        `,
                        [
                            memberId,
                            period.end_date,
                            period.end_date
                        ]
                    );


                const cumulativeDevelopmentLevyOutstanding =
                    Number(
                        developmentArrearsRows[0]
                            ?.cumulative_outstanding || 0
                    );
                /*
                |--------------------------------------------------------------------------
                | PUSH PERIOD
                |--------------------------------------------------------------------------
                */

                periods.push({

                    periodId:
                        period.period_id,

                    periodName:
                        period.period_name,

                    startDate:
                        period.start_date,

                    endDate:
                        period.end_date,

                    status:
                        period.status,


                    openingBalances: {
                        ordinarySavings:
                            openingOrdinarySavings,

                        targetSavings:
                            openingTargetSavings,

                        shareCapital:
                            openingShares
                    },


                    activity: {
                        receiptCount:
                            Number(
                                receiptRows[0]
                                    ?.receipt_count || 0
                            ),

                        totalReceived:
                            Number(
                                receiptRows[0]
                                    ?.total_received || 0
                            ),

                        developmentLevy:
                            Number(
                                allocationMap
                                    .development_levy || 0
                            ),

                        registrationFee:
                            Number(
                                allocationMap
                                    .registration_fee || 0
                            ),

                        bylawFee:
                            Number(
                                allocationMap
                                    .bylaw_fee || 0
                            ),

                        passbookFee:
                            Number(
                                allocationMap
                                    .passbook_fee || 0
                            ),    

                        feasibilityLevy:
                            feasibility
                                ? Number(
                                    feasibility
                                        .feasibility_fee_paid
                                )
                                : 0,

                        normalLoanRepayment:
                            Number(
                                normalLoanRepayment
                                    .toFixed(2)
                            ),

                        compassionLoanRepayment:
                            Number(
                                compassionLoanRepayment
                                    .toFixed(2)
                            ),

                        internalBusinessRepayment:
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
                            ),

                        shareCapital:
                            Number(
                                allocationMap
                                    .shares || 0
                            )
                    },


                    closingBalances: {
                        ordinarySavings:
                            closingOrdinarySavings,

                        targetSavings:
                            closingTargetSavings,

                        shareCapital:
                            closingShares
                    },


                    levies: {

                        development: development
                            ? {
                                due:
                                    Number(
                                        development
                                            .development_levy_due
                                    ),

                                paid:
                                    Number(
                                        development
                                            .development_levy_paid
                                    ),

                                outstanding:
                                    Number(
                                        development
                                            .outstanding
                                    ),

                                status:
                                    development.status,

                                paidDate:
                                    development
                                        .paid_date
                            }
                            : {
                                due: 0,
                                paid: 0,
                                outstanding: 0,
                                status:
                                    "not_created",
                                paidDate:
                                    null
                            },


                        feasibility: feasibility
                            ? {
                                triggered:
                                    true,

                                due:
                                    Number(
                                        feasibility
                                            .feasibility_fee_due
                                    ),

                                paid:
                                    Number(
                                        feasibility
                                            .feasibility_fee_paid
                                    ),

                                status:
                                    feasibility.status,

                                firstPaymentDate:
                                    feasibility
                                        .first_payment_date
                            }
                            : {
                                triggered:
                                    false,

                                due: 0,
                                paid: 0,

                                status:
                                    "not_triggered",

                                firstPaymentDate:
                                    null
                            }
                    },


                    outstandingObligations: {

                        normalLoan:
                            Number(
                                (normalLoanOutstanding + openingNormalLoanOutstanding)
                                    .toFixed(2)
                            ),

                        compassionLoan:
                            Number(
                                (compassionLoanOutstanding + openingCompassionLoanOutstanding)
                                    .toFixed(2)
                            ),

                        internalBusiness:
                            Number(
                                (internalBusinessOutstanding + openingInternalBusinessOutstanding)
                                    .toFixed(2)
                            ),

                        externalBusiness:
                            Number(openingExternalBusinessOutstanding.toFixed(2)),

                        otherMemberLiability:
                            Number(openingOtherMemberLiability.toFixed(2)),

                        developmentLevyArrears:
                            Number(openingDevelopmentLevyArrears.toFixed(2)),

                        developmentLevy:
                            Number(
                                cumulativeDevelopmentLevyOutstanding
                                    .toFixed(2)
                            ),

                        total:
                            Number(
                                (
                                    normalLoanOutstanding + openingNormalLoanOutstanding +
                                    compassionLoanOutstanding + openingCompassionLoanOutstanding +
                                    internalBusinessOutstanding + openingInternalBusinessOutstanding +
                                    openingExternalBusinessOutstanding +
                                    openingOtherMemberLiability +
                                    openingDevelopmentLevyArrears +
                                    cumulativeDevelopmentLevyOutstanding
                                ).toFixed(2)
                            )
                    }
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 4. OVERALL SUMMARY
            |--------------------------------------------------------------------------
            */

            const firstPeriod =
                periods[0];

            const lastPeriod =
                periods[
                    periods.length - 1
                ];

            const [currentOpeningRows] = await connection.query(`
                SELECT normal_loan_outstanding, compassion_loan_outstanding,
                       internal_business_outstanding, external_business_outstanding,
                       development_levy_arrears, other_member_liability
                FROM member_opening_balances
                WHERE member_id = ? AND status IN ('draft', 'posted')
                  AND effective_date <= CURRENT_DATE
                LIMIT 1
            `, [memberId]);
            const currentOpening = currentOpeningRows[0] || {};

            const [currentLoanRows] = await connection.query(`
                SELECT fp.product_code,
                       COALESCE(SUM(fi.total_due - fi.amount_paid), 0) AS outstanding
                FROM financing_accounts fa
                JOIN financing_products fp ON fp.product_id = fa.product_id
                JOIN financing_installments fi ON fi.financing_id = fa.financing_id
                WHERE fa.member_id = ? AND fp.product_code IN ('QH-001', 'CL-001')
                GROUP BY fp.product_code
            `, [memberId]);
            const currentLoans = { normal: 0, compassion: 0 };
            for (const row of currentLoanRows) {
                if (row.product_code === 'QH-001') currentLoans.normal = Number(row.outstanding || 0);
                if (row.product_code === 'CL-001') currentLoans.compassion = Number(row.outstanding || 0);
            }

            const [currentBusinessRows] = await connection.query(`
                SELECT COALESCE(SUM(bi.amount_due - bi.amount_paid), 0) AS outstanding
                FROM business_transactions bt
                JOIN business_installments bi ON bi.business_id = bt.business_id
                WHERE bt.member_id = ? AND bt.business_type = 'internal'
                  AND bt.status IN ('approved', 'active', 'fully_paid', 'defaulted')
            `, [memberId]);

            const [currentLevyRows] = await connection.query(`
                SELECT COALESCE(SUM(mml.development_levy_due - mml.development_levy_paid), 0) AS outstanding
                FROM member_monthly_levies mml
                JOIN cooperative_periods cp
                  ON cp.period_year = mml.period_year AND cp.period_month = mml.period_month
                WHERE mml.member_id = ? AND cp.start_date <= CURRENT_DATE
                  AND NOT EXISTS (
                      SELECT 1
                      FROM member_opening_balances mob
                      WHERE mob.member_id = mml.member_id
                        AND mob.status IN ('draft', 'posted')
                        AND mob.effective_date <= CURRENT_DATE
                        AND (mml.period_year < 2026
                             OR (mml.period_year = 2026 AND mml.period_month <= 9))
                  )
            `, [memberId]);

            const endingObligations = {
                normalLoan: Number((currentLoans.normal + Math.max(0, Number(currentOpening.normal_loan_outstanding || 0) - openingLiabilityPaidAsOf("normal_loan", reportDate))).toFixed(2)),
                compassionLoan: Number((currentLoans.compassion + Math.max(0, Number(currentOpening.compassion_loan_outstanding || 0) - openingLiabilityPaidAsOf("compassion_loan", reportDate))).toFixed(2)),
                internalBusiness: Number((Number(currentBusinessRows[0]?.outstanding || 0) + Math.max(0, Number(currentOpening.internal_business_outstanding || 0) - openingLiabilityPaidAsOf("internal_business", reportDate))).toFixed(2)),
                externalBusiness: Number(Math.max(0,Number(currentOpening.external_business_outstanding || 0)-openingLiabilityPaidAsOf("external_business",reportDate)).toFixed(2)),
                otherMemberLiability: Number(Number(currentOpening.other_member_liability || 0).toFixed(2)),
                developmentLevyArrears: Math.max(0, Number(currentOpening.development_levy_arrears || 0) - openingLiabilityPaidAsOf("development_levy_arrears", reportDate)),
                developmentLevy: Number(Number(currentLevyRows[0]?.outstanding || 0).toFixed(2))
            };
            endingObligations.total = Number((
                endingObligations.normalLoan + endingObligations.compassionLoan +
                endingObligations.internalBusiness + endingObligations.externalBusiness +
                endingObligations.otherMemberLiability + endingObligations.developmentLevyArrears + endingObligations.developmentLevy
            ).toFixed(2));


            const overall = {

                periodCount:
                    periods.length,

                totalReceived:
                    0,

                developmentLevy:
                    0,

                feasibilityLevy:
                    0,

                normalLoanRepayment:
                    0,

                compassionLoanRepayment:
                    0,

                internalBusinessRepayment:
                    0,

                targetSavings:
                    0,

                ordinarySavings:
                    0,

                shareCapital:
                    0,

                registrationFee: 
                    0,

                bylawFee: 
                    0,

                passbookFee: 
                    0,
            };


            for (
                const period of
                periods
            ) {

                overall.totalReceived +=
                    period.activity
                        .totalReceived;

                overall.developmentLevy +=
                    period.activity
                        .developmentLevy;

                overall.feasibilityLevy +=
                    period.activity
                        .feasibilityLevy;

                overall.normalLoanRepayment +=
                    period.activity
                        .normalLoanRepayment;

                overall.compassionLoanRepayment +=
                    period.activity
                        .compassionLoanRepayment;

                overall.internalBusinessRepayment +=
                    period.activity
                        .internalBusinessRepayment;

                overall.targetSavings +=
                    period.activity
                        .targetSavings;

                overall.ordinarySavings +=
                    period.activity
                        .ordinarySavings;

                overall.shareCapital +=
                    period.activity
                        .shareCapital;

                overall.registrationFee +=
                    period.activity.registrationFee;

                overall.bylawFee +=
                    period.activity.bylawFee;

                overall.passbookFee +=
                    period.activity.passbookFee;
            }


            for (
                const key of
                Object.keys(overall)
            ) {

                overall[key] =
                    Number(
                        Number(
                            overall[key]
                        ).toFixed(2)
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | 5. RETURN
            |--------------------------------------------------------------------------
            */

            return res.json({
                success: true,

                history: {

                    member: {
                        memberId:
                            member.member_id,

                        membershipNo:
                            member.membership_no,

                        memberName:
                            `${member.first_name} ${member.last_name}`,

                        rankCode:
                            member.rank_code,

                        rankName:
                            member.rank_name
                    },


                    range: {
                        fromPeriodId:
                            firstPeriod.periodId,

                        fromPeriodName:
                            firstPeriod.periodName,

                        toPeriodId:
                            lastPeriod.periodId,

                        toPeriodName:
                            lastPeriod.periodName
                    },


                    openingBalances:
                        firstPeriod
                            .openingBalances,

                    uploadedOpeningBalance: uploadedOpeningBalance ? {
                        effectiveDate: String(uploadedOpeningBalance.effective_date).slice(0, 10),
                        status: uploadedOpeningBalance.status,
                        ordinarySavings: Number(uploadedOpeningBalance.ordinary_savings || 0),
                        targetSavings: Number(uploadedOpeningBalance.target_savings || 0),
                        shareCapital: Number(uploadedOpeningBalance.share_capital || 0),
                        normalLoanOutstanding: Number(uploadedOpeningBalance.normal_loan_outstanding || 0),
                        compassionLoanOutstanding: Number(uploadedOpeningBalance.compassion_loan_outstanding || 0),
                        internalBusinessOutstanding: Number(uploadedOpeningBalance.internal_business_outstanding || 0),
                        externalBusinessOutstanding: Number(uploadedOpeningBalance.external_business_outstanding || 0),
                        otherMemberAsset: Number(uploadedOpeningBalance.other_member_asset || 0),
                        developmentLevyArrears: Number(uploadedOpeningBalance.development_levy_arrears || 0),
                        otherMemberLiability: Number(uploadedOpeningBalance.other_member_liability || 0)
                    } : null,

                    currentBalances,


                    overallActivity:
                        overall,


                    closingBalances:
                        lastPeriod
                            .closingBalances,


                    endingObligations:
                        endingObligations,


                    periods
                }
            });


        } catch (error) {

            console.error(
                "Member account history error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to generate member account history."
            });

        } finally {

            connection.release();
        }
    }
);
/*
|--------------------------------------------------------------------------
| MEMBER MULTI-PERIOD ACCOUNT HISTORY PDF
|--------------------------------------------------------------------------
|
| GET /api/reports/members/:memberId/account-history/pdf
|
| Optional:
| ?fromPeriodId=1&toPeriodId=3
|
*/

router.get(
    "/members/:memberId/account-history/pdf",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant",
        "Cashier"
    ),
    async (req, res) => {

        try {

            const memberId =
                Number(
                    req.params.memberId
                );

            if (!memberId) {
                return res.status(400).json({
                    success: false,
                    message:
                        "A valid member ID is required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. BUILD INTERNAL JSON ENDPOINT URL
            |--------------------------------------------------------------------------
            */

            const internalApiBaseUrl =
                String(
                    process.env.INTERNAL_API_BASE_URL ||
                    `http://127.0.0.1:${process.env.PORT || 5000}`
                ).replace(/\/$/, "");

            const queryParams =
                new URLSearchParams();


            if (
                req.query.fromPeriodId
            ) {
                queryParams.set(
                    "fromPeriodId",
                    req.query.fromPeriodId
                );
            }


            if (
                req.query.toPeriodId
            ) {
                queryParams.set(
                    "toPeriodId",
                    req.query.toPeriodId
                );
            }


            const queryString =
                queryParams.toString();


            const historyUrl =
                `${internalApiBaseUrl}` +
                `/api/reports/members/${memberId}` +
                `/account-history` +
                (
                    queryString
                        ? `?${queryString}`
                        : ""
                );


            const headers = {};


            if (
                req.headers.authorization
            ) {
                headers.authorization =
                    req.headers.authorization;
            }


            const historyResponse =
                await fetch(
                    historyUrl,
                    {
                        method:
                            "GET",

                        headers
                    }
                );


            const historyResult =
                await historyResponse.json();


            if (
                !historyResponse.ok ||
                !historyResult.success
            ) {

                return res
                    .status(
                        historyResponse.status
                    )
                    .json(
                        historyResult
                    );
            }


            const history =
                historyResult.history;


            /*
            |--------------------------------------------------------------------------
            | 2. HELPERS
            |--------------------------------------------------------------------------
            */

            const money =
                value =>
                    "NGN " +
                    Number(
                        value || 0
                    ).toLocaleString(
                        "en-NG",
                        {
                            minimumFractionDigits: 2,
                            maximumFractionDigits: 2
                        }
                    );


            const safe =
                value =>
                    value === null ||
                    value === undefined
                        ? ""
                        : String(value);


            /*
            |--------------------------------------------------------------------------
            | 3. RESPONSE HEADERS
            |--------------------------------------------------------------------------
            */

            const fileName =
                `${history.member.membershipNo}_` +
                `${history.range.fromPeriodName}_to_` +
                `${history.range.toPeriodName}_History.pdf`
                    .replace(
                        /\s+/g,
                        "-"
                    );


            res.setHeader(
                "Content-Type",
                "application/pdf"
            );


            res.setHeader(
                "Content-Disposition",
                `inline; filename="${fileName}"`
            );


            /*
            |--------------------------------------------------------------------------
            | 4. CREATE PDF
            |--------------------------------------------------------------------------
            */

            const doc = new PDFDocument({
                size: "A4", margin: 36, bufferPages: true,
                info: {
                    Title: `Account History - ${history.member.memberName}`,
                    Author: "NIS Al-Ameen Interest-Free Multipurpose Cooperative Society"
                }
            });
            doc.pipe(res);

            const left = 36;
            const width = doc.page.width - 72;
            const gap = 14;
            const half = (width - gap) / 2;
            const bottom = doc.page.height - 54;
            const bodySize = 9;
            const measure = (text, w, bold = false, size = bodySize) => {
                doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size);
                return doc.heightOfString(safe(text), { width: w });
            };
            const write = (text, x, y, w, bold = false, size = bodySize, align = "left") => {
                doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size)
                    .fillColor("#172b3a").text(safe(text), x, y, { width: w, align });
            };
            function ensureSpace(height) {
                if (doc.y + height <= bottom) return false;
                doc.addPage();
                write("MEMBER ACCOUNT HISTORY - continued", left, 36, width, true, 8);
                doc.y = 54;
                return true;
            }
            const balances = b => [
                ["Ordinary Savings", money(b.ordinarySavings)],
                ["Iléya or Ramadan Savings", money(b.targetSavings)],
                ["Share Capital", money(b.shareCapital)]
            ];
            const activity = a => [
                ["Total Received", money(a.totalReceived)],
                ["Development Levy", money(a.developmentLevy)],
                ["Fisebililah/Fine", money(a.feasibilityLevy)],
                ["Normal Loan Repayment", money(a.normalLoanRepayment)],
                ["Compassion Loan Repayment", money(a.compassionLoanRepayment)],
                ["Internal Business Repayment", money(a.internalBusinessRepayment)],
                ["Iléya or Ramadan Savings", money(a.targetSavings)],
                ["Ordinary Savings", money(a.ordinarySavings)],
                ["Share Capital", money(a.shareCapital)]
            ];
            const obligations = o => [
                ["Normal Loan", money(o.normalLoan)],
                ["Compassion Loan", money(o.compassionLoan)],
                ["Internal Business", money(o.internalBusiness)],
                ["Development Levy Arrears", money(o.developmentLevy)],
                ["Total Outstanding", money(o.total)]
            ];
            // Measure both columns before drawing, including wrapped labels and amounts.
            const rowHeight = row => row ? Math.max(
                measure(row[0], half * 0.58 - 6),
                measure(row[1], half * 0.42)
            ) + 3 : 0;
            function pairHeight(titles, rows) {
                return Math.max(...titles.map(t => measure(t, half, true))) + 7 +
                    Array.from({ length: Math.max(...rows.map(r => r.length)) }, (_, i) =>
                        Math.max(...rows.map(r => rowHeight(r[i])))).reduce((a, b) => a + b, 0) + 8;
            }
            function pair(titles, rows) {
                ensureSpace(pairHeight(titles, rows));
                let y = doc.y;
                titles.forEach((t, i) => write(t, left + i * (half + gap), y, half, true));
                y += Math.max(...titles.map(t => measure(t, half, true))) + 7;
                for (let i = 0; i < Math.max(...rows.map(r => r.length)); i++) {
                    const h = Math.max(...rows.map(r => rowHeight(r[i])));
                    doc.y = y;
                    if (ensureSpace(h + 8)) {
                        y = doc.y;
                        titles.forEach((t, c) => write(t + " (continued)", left + c * (half + gap), y, half, true));
                        y += Math.max(...titles.map(t => measure(t + " (continued)", half, true))) + 7;
                    }
                    rows.forEach((r, c) => {
                        if (!r[i]) return;
                        const x = left + c * (half + gap);
                        const bold = r[i][0] === "Total Outstanding";
                        write(r[i][0], x, y, half * 0.58 - 6, bold);
                        write(r[i][1], x + half * 0.58, y, half * 0.42, bold, bodySize, "right");
                    });
                    y += h;
                }
                doc.x = left;
                doc.y = y + 8;
            }

            write("NIS AL-AMEEN INTEREST-FREE", left, 36, width, true, 13, "center");
            write("MULTIPURPOSE COOPERATIVE SOCIETY", left, 53, width, true, 11, "center");
            write("MEMBER MULTI-PERIOD ACCOUNT HISTORY", left, 70, width, true, 10, "center");
            write(`${history.range.fromPeriodName} to ${history.range.toPeriodName}`, left, 85, width, false, 9, "center");
            doc.y += 10;
            pair(["Member Details", ""], [[
                ["Membership No", safe(history.member.membershipNo)],
                ["Member Name", safe(history.member.memberName)]
            ], [["Rank", safe(history.member.rankName)]]]);
            pair(["Opening Balances", "Closing Balances"], [balances(history.openingBalances), balances(history.closingBalances)]);

            const tableWidths = [85, 78, 69, 70, 76, 72, width - 450];
            const tableTitles = ["Period", "Received", "Dev Levy", "Loan", "Business", "Iléya/Ramadan", "Ordinary"];
            const tableHeight = cells => Math.max(...cells.map((v, i) => measure(v, tableWidths[i] - 6, false, 8))) + 8;
            function tableRow(cells, header = false) {
                const y = doc.y;
                const h = tableHeight(cells);
                if (header) doc.rect(left, y, width, h).fill("#eaf0f4");
                let x = left;
                cells.forEach((v, i) => {
                    write(v, x + 3, y + 4, tableWidths[i] - 6, header, 8, i ? "right" : "left");
                    x += tableWidths[i];
                });
                doc.y = y + h;
                doc.x = left;
            }
            function summaryHeader() {
                const y = doc.y;
                write("Period-by-Period Summary", left, y, width, true, 10);
                doc.y = y + 17;
                tableRow(tableTitles, true);
            }
            ensureSpace(70);
            summaryHeader();
            for (const period of history.periods) {
                const totalLoanRepayment = Number(period.activity.normalLoanRepayment || 0) +
                    Number(period.activity.compassionLoanRepayment || 0);
                const cells = [safe(period.periodName), money(period.activity.totalReceived),
                    money(period.activity.developmentLevy), money(totalLoanRepayment),
                    money(period.activity.internalBusinessRepayment), money(period.activity.targetSavings),
                    money(period.activity.ordinarySavings)];
                if (ensureSpace(tableHeight(cells))) summaryHeader();
                tableRow(cells);
            }
            doc.y += 12;
            pair(["Overall Activity", "Ending Outstanding Obligations"], [[
                ["Periods Covered", safe(history.overallActivity.periodCount)],
                ...activity(history.overallActivity),
                ["Registration Fee", money(history.overallActivity.registrationFee)],
                ["Bylaw Fee", money(history.overallActivity.bylawFee)],
                ["Passbook Fee", money(history.overallActivity.passbookFee)]
            ], obligations(history.endingObligations)]);

            for (const period of history.periods) {
                const pairs = [
                    [["Opening Balances", "Closing Balances"], [balances(period.openingBalances), balances(period.closingBalances)]],
                    [["Activity", "Activity (continued)"], (() => {
                        const rows = [["Receipts", safe(period.activity.receiptCount)], ...activity(period.activity)];
                        return [rows.slice(0, 5), rows.slice(5)];
                    })()],
                    [["Levy Position", "Outstanding Obligations"], [[
                        ["Development Levy Due", money(period.levies.development.due)],
                        ["Development Levy Paid", money(period.levies.development.paid)],
                        ["Development Levy Outstanding", money(period.levies.development.outstanding)],
                        ["Fisebililah/Fine Paid", money(period.levies.feasibility.paid)]
                    ], obligations(period.outstandingObligations)]]
                ];
                const title = `Period Details - ${safe(period.periodName)}`;
                const dates = `${period.startDate} to ${period.endDate}`;
                const headingHeight = measure(title, width, true, 10) + measure(dates, width, false, 8) + 14;
                const blockHeight = headingHeight + pairs.reduce((sum, p) => sum + pairHeight(...p), 0);
                // Keep a normal month together; oversized content can flow by section/row.
                ensureSpace(blockHeight <= bottom - 54 ? blockHeight : headingHeight + pairHeight(...pairs[0]));
                let y = doc.y;
                doc.moveTo(left, y).lineTo(left + width, y).strokeColor("#afbdc6").stroke();
                write(title, left, y + 6, width, true, 10);
                y += measure(title, width, true, 10) + 8;
                write(dates, left, y, width, false, 8);
                doc.y = y + measure(dates, width, false, 8) + 6;
                pairs.forEach(p => pair(...p));
            }

            const pages = doc.bufferedPageRange();
            for (let i = pages.start; i < pages.start + pages.count; i++) {
                doc.switchToPage(i);
                const y = doc.page.height - 46;
                write("Computer-generated multi-period member account history.", left, y, width - 75, false, 7);
                write(`Page ${i + 1} of ${pages.count}`, left + width - 75, y, 75, false, 7, "right");
            }
            doc.end();


        } catch (error) {

            console.error(
                "Member account history PDF error:",
                error
            );


            if (
                !res.headersSent
            ) {

                return res.status(500).json({
                    success: false,

                    message:
                        error.message ||
                        "Unable to generate member account history PDF."
                });
            }


            res.end();
        }
    }
);

module.exports = router;
