const {additionalContext,openingCommitments}=require('./additionalLoan');
const { evaluateRetirementEligibility } = require("./retirementEligibility");

async function getMemberEligibility(
    connection,
    memberId
) {
    // -----------------------------------------
    // 1. Member + salary/rank
    // -----------------------------------------

    const [memberRows] =
    await connection.query(
        `
        SELECT
            m.member_id,
            m.membership_no,
            m.first_name,
            m.last_name,
            m.status,
            m.date_of_birth,
            m.first_appointment_date,
            m.rank_id,
            m.actual_monthly_salary,
            m.is_special_member,

            nr.rank_code,
            nr.rank_name,
            nr.minimum_salary,
            nr.maximum_salary,
            nr.eligibility_salary,

            CASE WHEN m.is_special_member = TRUE
                 THEN dsi.eligibility_salary
                 ELSE COALESCE(m.actual_monthly_salary, nr.eligibility_salary)
            END AS applicable_monthly_salary,
            dsi.rank_code AS eligibility_cap_rank_code,
            dsi.rank_name AS eligibility_cap_rank_name

        FROM members m

        LEFT JOIN nis_ranks nr
            ON nr.rank_id = m.rank_id
        LEFT JOIN nis_ranks dsi
            ON dsi.rank_code = 'DSI'

        WHERE m.member_id = ?

        LIMIT 1
        `,
        [memberId]
    );

    if (memberRows.length === 0) {
        throw new Error(
            "Member not found."
        );
    }

    const member =
        memberRows[0];
    const retirementEligibility = evaluateRetirementEligibility({
        dateOfBirth: member.date_of_birth,
        firstAppointmentDate: member.first_appointment_date,
        isSpecialMember: Boolean(member.is_special_member)
    });

    const monthlySalary =
    Number(
        member.applicable_monthly_salary
    );

if (
    !Number.isFinite(monthlySalary) ||
    monthlySalary <= 0
) {
    throw new Error(
        "Member rank/salary has not been configured."
    );
}
    if (member.status !== "active") {
        throw new Error(
            "Member is not active."
        );
    }

if (
    !Number.isFinite(monthlySalary) ||
    monthlySalary <= 0
) {
    throw new Error(
        "Member rank/salary has not been configured."
    );
}

    // -----------------------------------------
    // 2. Rules
    // -----------------------------------------

    const [settingRows] =
        await connection.query(
            `
            SELECT
                setting_key,
                setting_value
            FROM system_settings
            WHERE setting_key IN (
                'loan_savings_multiplier',
                'salary_repayment_cap_percent'
            )
            `
        );

    const settings = {};

    for (const row of settingRows) {
        settings[row.setting_key] =
            Number(row.setting_value);
    }

    const savingsMultiplier =
        settings.loan_savings_multiplier || 2;

    const salaryCapPercent =
        settings.salary_repayment_cap_percent || 80;

    // -----------------------------------------
    // 3. Ordinary savings + shares and capital balance
    //
    // Credits increase savings.
    // Debits reduce savings.
    // -----------------------------------------

    const [savingsRows] =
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
                ) AS savings_balance
            FROM member_accounts ma
            JOIN member_account_types mat
                ON mat.account_type_id =
                   ma.account_type_id
            LEFT JOIN member_ledger_entries mle
                ON mle.member_account_id =
                   ma.member_account_id
            WHERE ma.member_id = ?
              AND mat.code IN ('ORD_SAV', 'ORD-SAV')
              AND ma.status = 'active'
            `,
            [memberId]
        );

    const ordinarySavings =
        Number(
            savingsRows[0]
                ?.savings_balance || 0
        );

    const [shareRows] = await connection.query(
        `SELECT COALESCE(SUM(CASE WHEN mle.direction = 'credit' THEN mle.amount ELSE -mle.amount END), 0) AS share_balance
         FROM member_accounts ma
         JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
         LEFT JOIN member_ledger_entries mle ON mle.member_account_id = ma.member_account_id
         WHERE ma.member_id = ? AND mat.code IN ('SHARES', 'SHARE') AND ma.status = 'active'`,
        [memberId]
    );

    const shareCapital = Number(shareRows[0]?.share_balance || 0);
    const qualifyingSavingsAndShares = Number((ordinarySavings + shareCapital).toFixed(2));

    const maximumNormalLoanBySavings =
        qualifyingSavingsAndShares *
        savingsMultiplier;

    // -----------------------------------------
    // 3b. Existing normal-loan principal
    //
    // Additional normal loans are allowed, but
    // existing outstanding principal plus the
    // new principal must remain within 2x savings.
    // The earliest open normal loan controls the
    // final maturity date of any additional loan.
    // -----------------------------------------

    const [normalLoanRows] =
        await connection.query(
            `
            SELECT
                fa.financing_id,
                fa.financing_no,
                fa.first_due_date,
                fa.maturity_date,
                COALESCE(
                    SUM(
                        GREATEST(
                            fi.total_due - fi.amount_paid,
                            0
                        )
                    ),
                    0
                ) AS outstanding_principal
            FROM financing_accounts fa
            JOIN financing_products fp
                ON fp.product_id = fa.product_id
            LEFT JOIN financing_installments fi
                ON fi.financing_id = fa.financing_id
            WHERE fa.member_id = ?
              AND fa.status IN ('approved', 'active', 'restructured', 'defaulted')
              AND fp.product_code = 'QH-001'
            GROUP BY
                fa.financing_id,
                fa.financing_no,
                fa.first_due_date,
                fa.maturity_date
            ORDER BY fa.financing_id
            `,
            [memberId]
        );

    const [legacyRows] = await connection.query(`SELECT normal_loan_outstanding, compassion_loan_outstanding,
        internal_business_outstanding, external_business_outstanding
        FROM member_opening_balances WHERE member_id = ? AND status = 'posted' LIMIT 1`, [memberId]);
    const [legacyRepaymentRows] = await connection.query(`
        SELECT liability_type, COALESCE(SUM(amount), 0) AS amount_paid
        FROM member_opening_liability_repayments
        WHERE member_id = ? AND reversed_at IS NULL AND payment_date <= CURRENT_DATE
        GROUP BY liability_type
    `, [memberId]);
    const legacyRepayments = Object.fromEntries(legacyRepaymentRows.map((row) => [row.liability_type, Number(row.amount_paid || 0)]));
    const legacyNormalLoanOutstanding = Math.max(0, Number(legacyRows[0]?.normal_loan_outstanding || 0) - Number(legacyRepayments.normal_loan || 0));
    const legacyCompassionLoanOutstanding = Math.max(0, Number(legacyRows[0]?.compassion_loan_outstanding || 0) - Number(legacyRepayments.compassion_loan || 0));

    const existingNormalLoanOutstanding =
        Number(
            (normalLoanRows
                .reduce(
                    (sum, loan) =>
                        sum +
                        Number(
                            loan.outstanding_principal || 0
                        ),
                    0
                ) + legacyNormalLoanOutstanding)
                .toFixed(2)
        );

    const maximumAdditionalNormalLoan =
        Math.max(
            0,
            Number(
                (
                    maximumNormalLoanBySavings -
                    existingNormalLoanOutstanding
                ).toFixed(2)
            )
        );

    let initialNormalLoan =
        normalLoanRows.length > 0
            ? {
                financingId:
                    normalLoanRows[0].financing_id,

                financingNo:
                    normalLoanRows[0].financing_no,

                firstDueDate:
                    normalLoanRows[0].first_due_date,

                maturityDate:
                    normalLoanRows[0].maturity_date
            }
            : null;

    const additionalLoan=await additionalContext(connection,memberId);
    if(additionalLoan.available)initialNormalLoan={...(initialNormalLoan||{}),maturityDate:additionalLoan.maturityDate};

    // -----------------------------------------
    // 4. Active normal + compassion loan
    // monthly obligations
    // -----------------------------------------

    const [loanRows] =
        await connection.query(
            `
            SELECT
                COALESCE(
                    SUM(fa.installment_amount),
                    0
                ) AS loan_monthly_obligation
            FROM financing_accounts fa
            JOIN financing_products fp
                ON fp.product_id =
                   fa.product_id
            WHERE fa.member_id = ?
              AND fa.status IN (
                    'approved',
                    'active', 'restructured', 'defaulted'
              )
              AND fp.product_code IN (
                    'QH-001',
                    'CL-001'
              )
            `,
            [memberId]
        );

    let loanMonthlyObligation =
        Number(
            loanRows[0]
                ?.loan_monthly_obligation || 0
        );

    // -----------------------------------------
    // 5. Active internal business obligation
    // -----------------------------------------

    let businessMonthlyObligation = 0;

    try {
        const [businessRows] =
            await connection.query(
                `
                SELECT
                    COALESCE(
                        SUM(installment_amount),
                        0
                    ) AS business_monthly_obligation
                FROM business_transactions
                WHERE member_id = ?
                  AND business_type = 'internal'
                  AND status IN (
                        'approved',
                        'active'
                  )
                `,
                [memberId]
            );

        businessMonthlyObligation =
            Number(
                businessRows[0]
                    ?.business_monthly_obligation || 0
            );

    } catch (error) {
        /*
         * During development the business table
         * may not yet exist.
         */
        if (
            error.code !==
            "ER_NO_SUCH_TABLE"
        ) {
            throw error;
        }
    }

     const importedCommitments=await openingCommitments(connection,memberId);
    loanMonthlyObligation+=importedCommitments.loanMonthly;
    businessMonthlyObligation+=importedCommitments.businessMonthly;
    if(importedCommitments.issues.length){additionalLoan.available=false;additionalLoan.message=importedCommitments.issues.join(' ');}

    // -----------------------------------------
    // 6. Salary affordability
    // -----------------------------------------

    const monthlyRepaymentCap =
        Number(
            (
                monthlySalary *
                (salaryCapPercent / 100)
            ).toFixed(2)
        );

    const currentMonthlyObligation =
        Number(
            (
                loanMonthlyObligation +
                businessMonthlyObligation
            ).toFixed(2)
        );

    const availableMonthlyCapacity =
        Math.max(
            0,
            Number(
                (
                    monthlyRepaymentCap -
                    currentMonthlyObligation
                ).toFixed(2)
            )
        );

    // -----------------------------------------
    // 7. Return eligibility result
    // -----------------------------------------

    return {
        memberId:
            member.member_id,

        membershipNo:
            member.membership_no,

        memberName:
            `${member.first_name} ${member.last_name}`,

        retirementEligibility,

        salary: {
            isSpecialMember: Boolean(member.is_special_member),
            eligibilityCapRankCode: member.eligibility_cap_rank_code,
            eligibilityCapRankName: member.eligibility_cap_rank_name,
            rankId:
                member.rank_id,

            rankCode:
                member.rank_code,

            rankName:
                member.rank_name,

            minimumSalary:
                Number(
                    member.minimum_salary
                ),

            maximumSalary:
                Number(
                    member.maximum_salary
                ),

            actualMonthlySalary:
                member.actual_monthly_salary !== null
                    ? Number(
                        member.actual_monthly_salary
                    )
                    : null,

            salaryUsedForEligibility:
                monthlySalary
        },

        salaryCapPercent:
            salaryCapPercent,

        monthlyRepaymentCap:
            monthlyRepaymentCap,

        obligations: {
            loanMonthly:
                loanMonthlyObligation,

            internalBusinessMonthly:
                businessMonthlyObligation,

            totalMonthly:
                currentMonthlyObligation
        },

        availableMonthlyCapacity:
            availableMonthlyCapacity,

        ordinarySavings:
            ordinarySavings,

        shareCapital:
            shareCapital,

        qualifyingSavingsAndShares:
            qualifyingSavingsAndShares,

        savingsMultiplier:
            savingsMultiplier,

        maximumNormalLoanBySavings:
            maximumNormalLoanBySavings,

        existingNormalLoanOutstanding:
            existingNormalLoanOutstanding,

        legacyOpeningLiabilities: {
            normalLoan: legacyNormalLoanOutstanding,
            compassionLoan: legacyCompassionLoanOutstanding,
            internalBusiness: Math.max(0, Number(legacyRows[0]?.internal_business_outstanding || 0) - Number(legacyRepayments.internal_business || 0)),
            externalBusiness: Math.max(0,Number(legacyRows[0]?.external_business_outstanding || 0)-Number(legacyRepayments.external_business||0))
        },

        maximumAdditionalNormalLoan:
            maximumAdditionalNormalLoan,

        additionalLoan,
        initialNormalLoan:
            initialNormalLoan
    };
}

module.exports = {
    getMemberEligibility
};
