const topups=require('../services/depositTopups');
const {FinancialValidationError,kobo,naira}=require("../services/shareCapital");
const {isAutomaticPrepared}=require("../services/automaticReview");
const {getMonthlyDebt,allocationIssues:monthlyAllocationIssues}=require("../services/monthlyDebt");
const {onboardingFulfilled}=require("../services/onboardingEligibility");
const {loanMode,loanBudgets,loanAllocationIssues,pendingDepositInstructions,pendingLoanResetSql} = require("../services/loanAllocations");
const {lockDepositPeriod,periodDeadlineSql} = require("../services/pendingDepositControls");
const { postLedgerEntries, lockMembers, shareBalance } = require("../services/shareCapital");
const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const pool = require("../db");
const { ensureMemberObligations } = require("../services/memberObligations");
const { getCooperativeFeeSettings } = require("../services/feeSettings");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();
const {planAutomaticAllocation,loadAutomaticContext,automaticPlanIssues}=require("../services/automaticPriority");
const { staffAllocationInstructions, staffAllocationDigest, staffAllocationIssues, finalizePendingDeposit, prepareAutomaticAllocation, runAutomaticBatch } = require("../services/depositAutoAllocation");
const { automaticAllocatorAuth } = require("../middleware/automaticAllocatorAuth");
const scheduledPaymentUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 10 * 1024 * 1024 } });

/*
|--------------------------------------------------------------------------
| MEMBER PAYMENT WATERFALL
|--------------------------------------------------------------------------
|
| Allocation priority:
|
| 1. Fisebililah/Fine
| 2. Development Levy arrears
| 3. New-member onboarding charges
|    - Registration Fee
|    - Bylaw Fee
|    - Passbook Fee
| 4. Required Share Capital, capped at ₦20,000
| 5. Due Internal Business installments
| 6. Due Normal Loan installments
| 7. Due Compassion Loan installments
| 8. Member-directed Iléya or Ramadan Savings
| 9. Remaining balance -> Ordinary Savings
|
*/

const postMemberPayment = async (req, res, execution = {}) => {

        const connection =
            execution.connection || await pool.getConnection();

        try {
            if (!execution.connection) await connection.beginTransaction();

            const {
                memberId,
                paymentMethodId,
                bankAccountId,
                paymentDate,
                totalAmount,
                externalReference,
                instructions: submittedInstructions = {}
            } = req.body;

            await lockMembers(connection, [memberId]);
            let instructions = submittedInstructions || {};

            const receivedAmount =
                Number(totalAmount);

            if (
                !memberId ||
                !paymentMethodId ||
                !paymentDate ||
                !Number.isFinite(receivedAmount) ||
                receivedAmount <= 0
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Member, payment method, payment date and a valid positive total amount are required."
                });
            }

            // Lock all matches before creating obligations, journals or receipts.
            const [periodRows] = await connection.query(`
                SELECT period_id, period_year, period_month, period_name,
                       DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date,
                       DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date, status
                FROM cooperative_periods
                WHERE ? BETWEEN start_date AND end_date
                FOR UPDATE
            `, [paymentDate]);
            if (periodRows.length !== 1) {
                await connection.rollback();
                return res.status(409).json({
                    success: false, code: 'RECEIPT_PERIOD_INVALID',
                    message: 'The payment date must match exactly one cooperative period.'
                });
            }
            const cooperativePeriod = periodRows[0];
            if (
                cooperativePeriod.status !==
                "open"
            ) {
            
                await connection.rollback();
            
                return res.status(409).json({
                    success: false,
            
                    message:
                        `The ${cooperativePeriod.period_name} cooperative period is closed. Reopen the period before posting transactions dated within it.`,
            
                    cooperativePeriod: {
                        periodId:
                            cooperativePeriod.period_id,
            
                        periodName:
                            cooperativePeriod.period_name,
            
                        status:
                            cooperativePeriod.status
                    }
                });
            }

            /*
            |--------------------------------------------------------------------------
            | MONEY HELPERS
            |--------------------------------------------------------------------------
            */

            const toKobo = (value) =>
                Math.round(
                    (Number(value) || 0) * 100
                );

            const toNaira = (value) =>
                Number(
                    (
                        Number(value) / 100
                    ).toFixed(2)
                );

            let remainingKobo =
                toKobo(receivedAmount);

            if (!req.body.disableStandingInstruction && !Object.values(instructions).some((value) => Number(value) > 0)) {
                const [standingRows] = await connection.query(`
                    SELECT *
                    FROM member_contribution_instructions
                    WHERE member_id = ? AND status = 'active'
                    LIMIT 1
                `, [memberId]);
                if (standingRows[0]) {
                    instructions = {
                        loanPayment: Number(standingRows[0].loan_payment),
                        compassionLoanPayment: Number(standingRows[0].compassion_loan_payment || 0),
                        loanAllocationMode: standingRows[0].loan_allocation_mode || "combined",
                        businessPayment: Number(standingRows[0].business_payment),
                        externalBusinessPayment:Number(standingRows[0].external_business_payment||0),
                        targetSavings: Number(standingRows[0].target_savings),
                        ordinarySavings: Number(standingRows[0].ordinary_savings)
                    };
                }
            }

            const allocations = {
                feasibilityLevy: 0,
                developmentLevy: 0,
                developmentLevyArrears: 0,

                registrationFee: 0,
                bylawFee: 0,
                passbookFee: 0,

                shares: 0,

                normalLoan: 0,
                compassionLoan: 0,
                internalBusiness: 0,
                externalBusiness:0,

                targetSavings: 0,
                ordinarySavings: 0
            };

            function allocateAvailable(
                requestedAmount
            ) {
                const requestedKobo =
                    Math.max(
                        0,
                        toKobo(
                            requestedAmount
                        )
                    );

                const allocatedKobo =
                    Math.min(
                        remainingKobo,
                        requestedKobo
                    );

                remainingKobo -=
                    allocatedKobo;

                return toNaira(
                    allocatedKobo
                );
            }

            /*
            |--------------------------------------------------------------------------
            | 1. VALIDATE MEMBER
            |--------------------------------------------------------------------------
            */

            const [memberRows] =
                await connection.query(
                    `
                    SELECT
                        member_id,
                        membership_no,
                        first_name,
                        last_name,
                        status
                    FROM members
                    WHERE member_id = ?
                    LIMIT 1
                    `,
                    [memberId]
                );

            if (
                memberRows.length === 0
            ) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Member not found."
                });
            }

            const member =
                memberRows[0];

            if (
                member.status !== "active"
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Only active members may make this payment."
                });
            }

            await ensureMemberObligations(connection, {
                memberId,
                effectiveDate: paymentDate,
                userId: req.user.userId
            });

            /*
            |--------------------------------------------------------------------------
            | 2. VALIDATE PAYMENT METHOD
            |--------------------------------------------------------------------------
            */

            const [methodRows] =
                await connection.query(
                    `
                    SELECT
                        payment_method_id,
                        code,
                        name
                    FROM payment_methods
                    WHERE payment_method_id = ?
                      AND is_active = TRUE
                    LIMIT 1
                    `,
                    [paymentMethodId]
                );

            if (
                methodRows.length === 0
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Invalid or inactive payment method."
                });
            }

            const paymentMethod =
                methodRows[0];
            const scheduledAllocation = paymentMethod.code === "BANK_SCHEDULE" || req.body.scheduledAllocationOverride === true;

            if (!['BANK', 'BANK_SCHEDULE'].includes(paymentMethod.code)) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    message: "Member collections accept Bank Transfer or Scheduled Bank Deduction only."
                });
            }

                            /*
            |--------------------------------------------------------------------------
            | PAYMENT REFERENCE CONTROL
            |--------------------------------------------------------------------------
            */

            if (
                paymentMethod.code === "BANK" &&
                !externalReference
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Bank transfer reference is required."
                });
            }
            
            /*
            |--------------------------------------------------------------------------
            | 3. LOAD COOPERATIVE SETTINGS
            |--------------------------------------------------------------------------
            */

            const settings = await getCooperativeFeeSettings(connection, paymentDate);

            const feasibilityLevy =
                settings.feasibility_levy;

            const shareCapitalCap =
                Math.min(20000, settings.share_capital_required);

            /*
            |--------------------------------------------------------------------------
            | 4. DETERMINE CASH / BANK GL ACCOUNT
            |--------------------------------------------------------------------------
            |
            | Bank transfers and scheduled deductions are tied to an
            | actual cooperative bank account.
            |
            */

            let cashOrBankAccountId;

            if (
                paymentMethod.code === "CASH"
            ) {

                const [cashRows] =
                    await connection.query(
                        `
                        SELECT account_id
                        FROM chart_of_accounts
                        WHERE account_code = '1010'
                          AND is_active = TRUE
                        LIMIT 1
                        `
                    );

                if (
                    cashRows.length === 0
                ) {
                    throw new Error(
                        "Cash on Hand account 1010 is not configured."
                    );
                }

                cashOrBankAccountId =
                    cashRows[0].account_id;

            } else {

                if (!bankAccountId) {
                    await connection.rollback();

                    return res.status(400).json({
                        success: false,
                        message:
                            `${paymentMethod.name} requires a cooperative bank account.`
                    });
                }

                const [bankRows] =
                    await connection.query(
                        `
                        SELECT
                            bank_account_id,
                            bank_name,
                            account_name,
                            account_number,
                            coa_account_id
                        FROM bank_accounts
                        WHERE bank_account_id = ?
                          AND is_active = TRUE
                        LIMIT 1
                        `,
                        [bankAccountId]
                    );

                if (
                    bankRows.length === 0
                ) {
                    await connection.rollback();

                    return res.status(400).json({
                        success: false,
                        message:
                            "Selected cooperative bank account is invalid or inactive."
                    });
                }

                if (
                    !bankRows[0].coa_account_id
                ) {
                    throw new Error(
                        "Selected bank account has no General Ledger account assigned."
                    );
                }

                cashOrBankAccountId =
                    bankRows[0].coa_account_id;
            }
            /*
            |--------------------------------------------------------------------------
            | 5. LOAD REQUIRED GL ACCOUNTS
            |--------------------------------------------------------------------------
            */

            const [glAccounts] =
                await connection.query(
                    `
                    SELECT
                        account_code,
                        account_id
                    FROM chart_of_accounts
                    WHERE account_code IN (
                        '1100',
                        '1110',
                        '1120',
                        '1130',
                        '2010',
                        '2020',
                        '3010',
                        '4070',
                        '4080',
                        '4090',
                        '4100'
                    )
                      AND is_active = TRUE
                    `
                );

            const gl = {};

            for (
                const account of glAccounts
            ) {
                gl[
                    account.account_code
                ] =
                    account.account_id;
            }

            const requiredGl = [
                "1100",
                "1130",
                "2010",
                "2020",
                "3010",
                "4070",
                "4080",
                "4090",
                "4100"
            ];

            for (
                const code of requiredGl
            ) {
                if (!gl[code]) {
                    throw new Error(
                        `Required GL account ${code} is not configured.`
                    );
                }
            }    
            
            /*
            |--------------------------------------------------------------------------
            | DUPLICATE PAYMENT REFERENCE PROTECTION
            |--------------------------------------------------------------------------
            */

            if (
                externalReference &&
                paymentMethod.code !== "CASH"
            ) {

                const [duplicateReferenceRows] =
                    await connection.query(
                        `
                        SELECT
                            receipt_id,
                            receipt_no,
                            receipt_date,
                            amount,
                            status

                        FROM receipts

                        WHERE external_reference = ?
                          AND payment_method_id = ?
                          AND status <> 'reversed'

                        LIMIT 1
                        `,
                        [
                            externalReference,
                            paymentMethodId
                        ]
                    );

                if (
                    duplicateReferenceRows.length > 0
                ) {

                    const existingReceipt =
                        duplicateReferenceRows[0];

                    await connection.rollback();

                    return res.status(409).json({
                        success: false,

                        message:
                            "This payment reference has already been recorded.",

                        existingReceipt: {
                            receiptId:
                                existingReceipt.receipt_id,

                            receiptNo:
                                existingReceipt.receipt_no,

                            amount:
                                Number(
                                    existingReceipt.amount
                                ),

                            status:
                                existingReceipt.status
                        }
                    });
                }
            }

            /*
            |--------------------------------------------------------------------------
            | 6. CREATE JOURNAL + RECEIPT
            |--------------------------------------------------------------------------
            */

            const uniquePart =
                `${Date.now()}-${memberId}`;

            const receiptNo =
                `RCP-${uniquePart}`;

            const journalReference =
                `JNL-RCP-${uniquePart}`;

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
                        'member_payment',
                        NULL,
                        ?,
                        'draft',
                        ?
                    )
                    `,
                    [
                        paymentDate,
                        journalReference,
                        `Member payment ${member.membership_no}`,
                        req.user.userId
                    ]
                );

            const journalId =
                journalResult.insertId;

            const [receiptResult] =
                await connection.query(
                    `
                    INSERT INTO receipts
                    (
                        receipt_no,
                        member_id,
                        receipt_date,
                        payment_method_id,
                        bank_account_id,
                        amount,
                        external_reference,
                        purpose,
                        status,
                        journal_id,
                        created_by
                    )
                    VALUES
                    (
                        ?, ?, ?, ?, ?, ?, ?,
                        'Member payment - automatic allocation',
                        'pending',
                        ?,
                        ?
                    )
                    `,
                    [
                        receiptNo,
                        memberId,
                        paymentDate,
                        paymentMethodId,
                        bankAccountId || null,
                        receivedAmount,
                        externalReference || null,
                        journalId,
                        req.user.userId
                    ]
                );

            const receiptId =
                receiptResult.insertId;

            // Debit the full payment amount once.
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
                    cashOrBankAccountId,
                    memberId,
                    `Payment received from ${member.membership_no}`,
                    receivedAmount
                ]
            );

            /*
            |--------------------------------------------------------------------------
            | HELPER: RECEIPT ALLOCATION
            |--------------------------------------------------------------------------
            */

            async function addReceiptAllocation({
                allocationType,
                amount,
                memberAccountId = null,
                financingId = null,
                levyId = null,
                businessId = null,
                onboardingChargeId = null
            }) {

                if (
                    Number(amount) <= 0
                ) {
                    return null;
                }

                const [result] =
                    await connection.query(
                        `
                        INSERT INTO receipt_allocations
                        (
                            receipt_id,
                            allocation_type,
                            member_account_id,
                            financing_id,
                            levy_id,
                            business_id,
                            onboarding_charge_id,
                            amount
                        )
                        VALUES
                        (
                            ?, ?, ?, ?, ?, ?, ?, ?
                        )
                        `,
                        [
                            receiptId,
                            allocationType,
                            memberAccountId,
                            financingId,
                            levyId,
                            businessId,
                            onboardingChargeId,
                            amount
                        ]
                    );

                return result.insertId;
            }

            /*
            |--------------------------------------------------------------------------
            | HELPER: CREDIT GENERAL LEDGER
            |--------------------------------------------------------------------------
            */

            async function creditGl(
                accountId,
                amount,
                narration
            ) {

                if (
                    Number(amount) <= 0
                ) {
                    return;
                }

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
                        0.00, ?
                    )
                    `,
                    [
                        journalId,
                        accountId,
                        memberId,
                        narration,
                        amount
                    ]
                );
            }

            /*
            |--------------------------------------------------------------------------
            | HELPER: POST TO MEMBER ACCOUNT
            |--------------------------------------------------------------------------
            */

            async function postMemberAccount(
                accountTypeCode,
                allocationType,
                amount,
                glAccountId,
                narration
            ) {

                if (
                    Number(amount) <= 0
                ) {
                    return;
                }

                const [accountRows] =
                    await connection.query(
                        `
                        SELECT
                            ma.member_account_id
                        FROM member_accounts ma
                        JOIN member_account_types mat
                            ON mat.account_type_id =
                               ma.account_type_id
                        WHERE ma.member_id = ?
                          AND mat.code = ?
                          AND ma.status = 'active'
                        LIMIT 1
                        `,
                        [
                            memberId,
                            accountTypeCode
                        ]
                    );

                if (
                    accountRows.length === 0
                ) {
                    throw new Error(
                        `${accountTypeCode} account is not configured for this member.`
                    );
                }

                const memberAccountId =
                    accountRows[0]
                        .member_account_id;

                await addReceiptAllocation({
                    allocationType,
                    amount,
                    memberAccountId
                });

                await postLedgerEntries(connection, [{accountId: memberAccountId, transactionDate: paymentDate, valueDate: paymentDate, direction: "credit", amount, reference: receiptNo, sourceType: "receipt", sourceId: receiptId, narration}]);

                await creditGl(
                    glAccountId,
                    amount,
                    narration
                );
            }                        
            /*
            |--------------------------------------------------------------------------
            | PRIORITY 1: Fisebililah/Fine
            |--------------------------------------------------------------------------
            |
            | ₦50 through December 2026; ₦15 from January 2027.
            |
            | Cooperative month:
            | 21st of current calendar month
            | through 20th of next calendar month.
            |
            | If no qualifying payment occurs in that period,
            | the fee does not accrue.
            |
            */

            // Opening arrears are collected before this period's levies. The
            // opening balance stores the historical total; repayments keep
            // that amount from being charged again on later receipts.
            const [openingArrearsRows] = await connection.query(`
                SELECT opening_balance_id, development_levy_arrears
                FROM member_opening_balances
                WHERE member_id = ?
                  AND status = 'posted'
                  AND effective_date <= ?
                  AND development_levy_arrears > 0
                LIMIT 1
                FOR UPDATE
            `, [memberId, paymentDate]);
            const openingArrears = openingArrearsRows[0];
            if (openingArrears) {
                const [arrearsPaidRows] = await connection.query(`
                    SELECT COALESCE(SUM(amount), 0) AS amount_paid
                    FROM member_opening_liability_repayments
                    WHERE member_id = ?
                      AND opening_balance_id = ?
                      AND liability_type = 'development_levy_arrears'
                      AND reversed_at IS NULL
                      AND payment_date <= ?
                `, [memberId, openingArrears.opening_balance_id, paymentDate]);
                const arrearsOutstanding = Math.max(
                    0,
                    Number(openingArrears.development_levy_arrears || 0) - Number(arrearsPaidRows[0]?.amount_paid || 0)
                );
                const arrearsPaidNow = allocateAvailable(arrearsOutstanding);
                if (arrearsPaidNow > 0) {
                    await addReceiptAllocation({ allocationType: "development_levy", amount: arrearsPaidNow });
                    await connection.query(`
                        INSERT INTO member_opening_liability_repayments
                            (opening_balance_id, member_id, receipt_id, liability_type, amount, payment_date)
                        VALUES (?, ?, ?, 'development_levy_arrears', ?, ?)
                    `, [openingArrears.opening_balance_id, memberId, receiptId, arrearsPaidNow, paymentDate]);
                    await creditGl(gl["1130"], arrearsPaidNow, "Opening Development Levy arrears repayment");
                    allocations.developmentLevyArrears = arrearsPaidNow;
                }
            }

            const [periodFeeRows] =
                await connection.query(
                    `
                    SELECT
                        member_period_fee_id,
                        feasibility_fee_due,
                        feasibility_fee_paid,
                        status
                    FROM member_period_fees
                    WHERE member_id = ?
                      AND period_id = ?
                    FOR UPDATE
                    `,
                    [
                        memberId,
                        cooperativePeriod.period_id
                    ]
                );

            let periodFeeRecord = null;

            if (
                periodFeeRows.length === 0
            ) {
                const [periodFeeResult] =
                    await connection.query(
                        `
                        INSERT INTO member_period_fees
                        (
                            member_id,
                            period_id,
                            feasibility_fee_due,
                            feasibility_fee_paid,
                            status,
                            first_payment_date
                        )
                        VALUES
                        (
                            ?, ?, ?,
                            0.00,
                            'not_triggered',
                            ?
                        )
                        `,
                        [
                            memberId,
                            cooperativePeriod.period_id,
                            feasibilityLevy,
                            paymentDate
                        ]
                    );

                periodFeeRecord = {
                    member_period_fee_id:
                        periodFeeResult.insertId,

                    feasibility_fee_due:
                        feasibilityLevy,

                    feasibility_fee_paid:
                        0,

                    status:
                        "not_triggered"
                };

            } else {
                periodFeeRecord =
                    periodFeeRows[0];
            }

            const recordedFeasibilityDue = Number(periodFeeRecord.feasibility_fee_due || 0);
            const recordedFeasibilityPaid = Number(periodFeeRecord.feasibility_fee_paid || 0);
            if (recordedFeasibilityDue < feasibilityLevy && recordedFeasibilityPaid < feasibilityLevy) {
                const revisedStatus = recordedFeasibilityPaid > 0 ? "partially_paid" : "not_triggered";
                await connection.query(`
                    UPDATE member_period_fees
                    SET feasibility_fee_due = ?, status = ?
                    WHERE member_period_fee_id = ?
                `, [feasibilityLevy, revisedStatus, periodFeeRecord.member_period_fee_id]);
                periodFeeRecord.feasibility_fee_due = feasibilityLevy;
                periodFeeRecord.status = revisedStatus;
            }

            const feasibilityOutstanding =
                Number(
                    (
                        Number(
                            periodFeeRecord
                                .feasibility_fee_due
                        ) -
                        Number(
                            periodFeeRecord
                                .feasibility_fee_paid
                        )
                    ).toFixed(2)
                );

            if (
                feasibilityOutstanding > 0 &&
                remainingKobo > 0
            ) {
                const feasibilityPaid =
                    allocateAvailable(
                        feasibilityOutstanding
                    );

                const newFeasibilityPaid =
                    Number(
                        (
                            Number(
                                periodFeeRecord
                                    .feasibility_fee_paid
                            ) +
                            feasibilityPaid
                        ).toFixed(2)
                    );

                const fullyPaid =
                    newFeasibilityPaid >=
                    Number(
                        periodFeeRecord
                            .feasibility_fee_due
                    );

                await connection.query(
                    `
                    UPDATE member_period_fees
                    SET
                        feasibility_fee_paid = ?,
                        status = ?,
                        first_payment_date =
                            COALESCE(
                                first_payment_date,
                                ?
                            )
                    WHERE member_period_fee_id = ?
                    `,
                    [
                        newFeasibilityPaid,

                        fullyPaid
                            ? "paid"
                            : "partially_paid",

                        paymentDate,

                        periodFeeRecord
                            .member_period_fee_id
                    ]
                );

                allocations.feasibilityLevy =
                    feasibilityPaid;

                await addReceiptAllocation({
                    allocationType:
                        "feasibility_levy",

                    amount:
                        feasibilityPaid
                });

                await creditGl(
                    gl["4070"],
                    feasibilityPaid,
                    `Fisebililah/Fine - ${cooperativePeriod.period_name}`
                );
            }


            /*
            |--------------------------------------------------------------------------
            | PRIORITY 2: DEVELOPMENT LEVY
            |--------------------------------------------------------------------------
            |
            | Development Levy:
            |
            | - ₦300 through the December period; ₦1,000 from 21 January 2027
            | - Unpaid amounts accumulate
            | - Oldest outstanding month is settled first
            | - Partial settlement is allowed
            |
            */

            const [developmentLevies] =
                await connection.query(
                    `
                    SELECT
                        mml.levy_id,
                        mml.period_year,
                        mml.period_month,
                        mml.development_levy_due,
                        mml.development_levy_paid,

                        (
                            mml.development_levy_due -
                            mml.development_levy_paid
                        ) AS outstanding,

                        cp.period_id,
                        cp.period_name,
                        cp.start_date,
                        cp.end_date

                    FROM member_monthly_levies mml

                    JOIN cooperative_periods cp
                        ON cp.period_year =
                        mml.period_year

                    AND cp.period_month =
                        mml.period_month

                    WHERE mml.member_id = ?

                    AND (
                        ? = 0
                        OR (mml.period_year = ? AND mml.period_month = ?)
                    )

                    AND NOT EXISTS (
                        SELECT 1
                        FROM member_opening_balances mob
                        WHERE mob.member_id = mml.member_id
                          AND mob.status IN ('draft', 'posted')
                          AND mob.effective_date <= ?
                          AND (mml.period_year < 2026
                               OR (mml.period_year = 2026 AND mml.period_month <= 9))
                    )

                    AND mml.development_levy_paid <
                        mml.development_levy_due

                    AND cp.start_date <= ?

                    ORDER BY
                        cp.start_date ASC,
                        mml.levy_id ASC

                    FOR UPDATE
                    `,
                    [
                        memberId,
                        scheduledAllocation ? 1 : 0,
                        cooperativePeriod.period_year,
                        cooperativePeriod.period_month,
                        paymentDate,
                        paymentDate
                    ]
                );


            for (
                const levy of
                developmentLevies
            ) {

                if (
                    remainingKobo <= 0
                ) {
                    break;
                }

                const outstanding =
                    Number(
                        levy.outstanding
                    );

                if (
                    outstanding <= 0
                ) {
                    continue;
                }


                const paidNow =
                    allocateAvailable(
                        outstanding
                    );


                if (
                    paidNow <= 0
                ) {
                    continue;
                }


                const newPaid =
                    Number(
                        (
                            Number(
                                levy.development_levy_paid
                            ) +
                            paidNow
                        ).toFixed(2)
                    );


                const fullyPaid =
                    newPaid >=
                    Number(
                        levy.development_levy_due
                    );


                const newStatus =
                    fullyPaid
                        ? "paid"
                        : "partially_paid";


                await connection.query(
                    `
                    UPDATE member_monthly_levies

                    SET
                        development_levy_paid = ?,

                        status = ?,

                        paid_date =
                            CASE
                                WHEN ? = 'paid'
                                THEN ?
                                ELSE NULL
                            END

                    WHERE levy_id = ?
                    `,
                    [
                        newPaid,
                        newStatus,
                        newStatus,
                        paymentDate,
                        levy.levy_id
                    ]
                );


                await addReceiptAllocation({
                    allocationType:
                        "development_levy",

                    amount:
                        paidNow,

                    levyId:
                        levy.levy_id
                });


                /*
                 * Development Levy income was already
                 * recognized when the monthly levy accrued.
                 *
                 * Therefore payment clears the Development
                 * Levy Receivable account (1130).
                 */

                await creditGl(
                    gl["1130"],
                    paidNow,

                    `Development Levy ${levy.period_year}-${String(
                        levy.period_month
                    ).padStart(2, "0")}`
                );


                allocations.developmentLevy =
                    Number(
                        (
                            allocations.developmentLevy +
                            paidNow
                        ).toFixed(2)
                    );
            }


            /*
            |--------------------------------------------------------------------------
            | PRIORITY 3: NEW-MEMBER ONBOARDING CHARGES
            |--------------------------------------------------------------------------
            |
            | One-time charges:
            |
            | Current fees through December 2026: Registration ₦1,000,
            | By-law ₦500, Passbook ₦500.
            | Reviewed fees from 1 October 2026: Registration ₦3,000,
            | By-law ₦1,000, Passbook ₦1,000.
            |
            | These are collected only while outstanding.
            |
            */

            const [onboardingCharges] = await onboardingFulfilled(connection,memberId) ? [[]] :
                await connection.query(
                    `
                    SELECT
                        onboarding_charge_id,
                        charge_type,
                        amount_due,
                        amount_paid,

                        (
                            amount_due -
                            amount_paid
                        ) AS outstanding

                    FROM member_onboarding_charges

                    WHERE member_id = ?

                      AND status IN (
                          'unpaid',
                          'partially_paid'
                      )

                    ORDER BY
                        FIELD(
                            charge_type,

                            'registration_fee',
                            'bylaw_fee',
                            'passbook_fee'
                        )

                    FOR UPDATE
                    `,
                    [memberId]
                );


            /*
             * Map each onboarding charge to
             * its General Ledger account.
             */

            const onboardingGl = {

                registration_fee:
                    "4080",

                bylaw_fee:
                    "4090",

                passbook_fee:
                    "4100"
            };


            /*
             * Map database charge types to
             * receipt allocation types.
             */

            const onboardingAllocationType = {

                registration_fee:
                    "registration_fee",

                bylaw_fee:
                    "bylaw_fee",

                passbook_fee:
                    "passbook_fee"
            };


            /*
             * Map database charge types to
             * our response allocation object.
             */

            const onboardingAllocationField = {

                registration_fee:
                    "registrationFee",

                bylaw_fee:
                    "bylawFee",

                passbook_fee:
                    "passbookFee"
            };


            const onboardingNarration = {

                registration_fee:
                    "Registration Fee",

                bylaw_fee:
                    "Bylaw Fee",

                passbook_fee:
                    "Passbook Fee"
            };


            for (
                const charge of
                onboardingCharges
            ) {

                if (
                    remainingKobo <= 0
                ) {
                    break;
                }


                const outstanding =
                    Number(
                        charge.outstanding
                    );


                if (
                    outstanding <= 0
                ) {
                    continue;
                }


                const paidNow =
                    allocateAvailable(
                        outstanding
                    );


                if (
                    paidNow <= 0
                ) {
                    continue;
                }


                const newPaid =
                    Number(
                        (
                            Number(
                                charge.amount_paid
                            ) +
                            paidNow
                        ).toFixed(2)
                    );


                const fullyPaid =
                    newPaid >=
                    Number(
                        charge.amount_due
                    );


                const newStatus =
                    fullyPaid
                        ? "paid"
                        : "partially_paid";


                await connection.query(
                    `
                    UPDATE member_onboarding_charges

                    SET
                        amount_paid = ?,

                        status = ?,

                        paid_date =
                            CASE
                                WHEN ? = 'paid'
                                THEN ?
                                ELSE NULL
                            END

                    WHERE onboarding_charge_id = ?
                    `,
                    [
                        newPaid,
                        newStatus,
                        newStatus,
                        paymentDate,
                        charge.onboarding_charge_id
                    ]
                );


                await addReceiptAllocation({

                    allocationType:
                        onboardingAllocationType[
                            charge.charge_type
                        ],

                    amount:
                        paidNow,

                    onboardingChargeId:
                        charge.onboarding_charge_id
                });


                await creditGl(

                    gl[
                        onboardingGl[
                            charge.charge_type
                        ]
                    ],

                    paidNow,

                    onboardingNarration[
                        charge.charge_type
                    ]
                );


                const allocationField =
                    onboardingAllocationField[
                        charge.charge_type
                    ];


                allocations[
                    allocationField
                ] =
                    Number(
                        (
                            allocations[
                                allocationField
                            ] +
                            paidNow
                        ).toFixed(2)
                    );
            }            /*
            |--------------------------------------------------------------------------
            | PRIORITY 4: REQUIRED SHARE CAPITAL
            |--------------------------------------------------------------------------
            |
            | Current rule:
            | Share Capital is capped at NGN 20,000.
            |
            | The system automatically allocates toward the outstanding
            | Share Capital requirement until the member reaches the cap.
            |
            | It must never allocate beyond the configured cap.
            |
            */

            if (
                remainingKobo > 0 &&
                shareCapitalCap > 0
            ) {

                const currentShares = Number(await shareBalance(connection, memberId, true)) / 100;

                const outstandingShareCapital =
                    Math.max(
                        0,
                        Number(
                            (
                                shareCapitalCap -
                                currentShares
                            ).toFixed(2)
                        )
                    );


                if (
                    outstandingShareCapital > 0
                ) {

                    const sharePaid =
                        allocateAvailable(
                            outstandingShareCapital
                        );


                    if (
                        sharePaid > 0
                    ) {

                        allocations.shares =
                            sharePaid;


                        await postMemberAccount(
                            "SHARES",
                            "shares",
                            sharePaid,
                            gl["3010"],
                            "Required Share Capital Contribution"
                        );
                    }
                }
            }


            /*
            |--------------------------------------------------------------------------
            | RESERVE PRIORITY 5: DUE INTERNAL BUSINESS INSTALLMENTS
            |--------------------------------------------------------------------------
            |
            | Business recovery has priority over loan recovery. The rows are
            | locked and their due balance is reserved before the loan loop runs.
            | The existing business posting block below consumes this reserve.
            |
            */

            if (execution.compulsoryOnly && remainingKobo > 0) {
                await connection.rollback();
                return res.status(409).json({success:false,code:'ALLOCATION_REVIEW_REQUIRED',
                    message:'Compulsory obligations changed. Recalculate this deposit and ask the member to allocate the remaining balance.'});
            }

            const monthlyRequirements=await getMonthlyDebt(connection,memberId,paymentDate);
            const automaticContext=execution.automaticAllocation?await loadAutomaticContext(connection,memberId,paymentDate):null;
            const monthlyAvailable=toNaira(remainingKobo);
            let priorityBusinessInstallments = [];
            let businessPriorityReserveKobo = 0;

            if (
                !scheduledAllocation && remainingKobo > 0 &&
                gl["1110"]
            ) {
                try {
                    const [rows] =
                        await connection.query(
                            `
                            SELECT
                                bi.business_installment_id,
                                bi.business_id,
                                bi.installment_no,
                                bi.due_date,
                                bi.amount_due,
                                bi.amount_paid,
                                (
                                    bi.amount_due -
                                    bi.amount_paid
                                ) AS outstanding,
                                bt.business_no
                            FROM business_installments bi
                            JOIN business_transactions bt
                                ON bt.business_id = bi.business_id
                            WHERE bt.member_id = ?
                              AND bt.business_type = 'internal'
                              AND bt.status IN ('active', 'defaulted')
                              AND bi.status IN (
                                  'pending',
                                  'partially_paid',
                                  'overdue'
                              )
                              AND bi.due_date <= ?
                            ORDER BY
                                bi.due_date ASC,
                                bi.installment_no ASC
                            FOR UPDATE
                            `,
                            [
                                memberId,
                                paymentDate
                            ]
                        );

                    priorityBusinessInstallments = rows;

                    const totalBusinessDueKobo =
                        rows.reduce(
                            (sum, installment) =>
                                sum +
                                Math.max(
                                    0,
                                    toKobo(
                                        installment.outstanding
                                    )
                                ),
                            0
                        );

                    businessPriorityReserveKobo =
                        Math.min(
                            remainingKobo,
                            totalBusinessDueKobo
                        );
                } catch (error) {
                    if (
                        error.code !==
                        "ER_NO_SUCH_TABLE"
                    ) {
                        throw error;
                    }
                }
            }

            function allocateAfterBusinessPriority(
                requestedAmount
            ) {
                const requestedKobo =
                    Math.max(
                        0,
                        toKobo(
                            requestedAmount
                        )
                    );

                const availableForLoansKobo =
                    Math.max(
                        0,
                        remainingKobo -
                        businessPriorityReserveKobo
                    );

                const allocatedKobo =
                    Math.min(
                        availableForLoansKobo,
                        requestedKobo
                    );

                remainingKobo -= allocatedKobo;

                return toNaira(
                    allocatedKobo
                );
            }

            /*
            |--------------------------------------------------------------------------
            | PRIORITY 6: DUE NORMAL + COMPASSION LOAN INSTALLMENTS
            |--------------------------------------------------------------------------
            |
            | Only ACTIVE loans are automatically collected.
            |
            | Only installments due on or before the payment date are treated
            | as compulsory repayments.
            |
            | Oldest due installment is handled first.
            |
            */

            const [loanInstallments] =
                await connection.query(
                    `
                    SELECT
                        fi.installment_id,
                        fi.financing_id,
                        fi.installment_no,
                        fi.due_date,
                        fi.total_due,
                        fi.amount_paid,

                        (
                            fi.total_due -
                            fi.amount_paid
                        ) AS outstanding,

                        fp.product_code,
                        fp.product_name,

                        fa.financing_no

                    FROM financing_installments fi

                    JOIN financing_accounts fa
                        ON fa.financing_id =
                           fi.financing_id

                    JOIN financing_products fp
                        ON fp.product_id =
                           fa.product_id

                    WHERE fa.member_id = ?

                      AND fa.status IN ('active', 'restructured', 'defaulted')

                      AND fi.status IN (
                          'pending',
                          'partially_paid',
                          'overdue'
                      )

                      AND fi.due_date <= ?

                      AND fp.product_code IN (
                          'QH-001',
                          'CL-001'
                      )

                    ORDER BY
                        CASE WHEN fp.product_code='CL-001' THEN 0 ELSE 1 END,
                        fi.due_date ASC,
                        fi.installment_no ASC

                    FOR UPDATE
                    `,
                    [
                        memberId,
                        paymentDate
                    ]
                );


            /*
             * Track loan accounts touched by this payment.
             * After allocation, we will check whether any loan
             * has become fully paid.
             */

            const touchedFinancingIds =
                new Set();


            for (
                const installment of
                (scheduledAllocation ? [] : loanInstallments)
            ) {

                if (
                    remainingKobo <= 0
                ) {
                    break;
                }


                const outstanding =
                    Number(
                        installment.outstanding
                    );


                if (
                    outstanding <= 0
                ) {
                    continue;
                }


                const paidNow =
                    allocateAfterBusinessPriority(
                        outstanding
                    );


                if (
                    paidNow <= 0
                ) {
                    continue;
                }


                const newPaid =
                    Number(
                        (
                            Number(
                                installment.amount_paid
                            ) +
                            paidNow
                        ).toFixed(2)
                    );


                const installmentFullyPaid =
                    newPaid >=
                    Number(
                        installment.total_due
                    );


                const newStatus =
                    installmentFullyPaid
                        ? "paid"
                        : "partially_paid";


                /*
                 * Create receipt allocation.
                 */

                              const allocationId =
                    await addReceiptAllocation({

                        allocationType:
                            "financing_repayment",

                        amount:
                            paidNow,

                        financingId:
                            installment.financing_id
                    });


                /*
                 * Link this receipt allocation to the
                 * exact financing installment being paid.
                 */

                await connection.query(
                    `
                    INSERT INTO installment_payments
                    (
                        installment_id,
                        receipt_allocation_id,
                        amount,
                        payment_date
                    )
                    VALUES
                    (
                        ?, ?, ?, ?
                    )
                    `,
                    [
                        installment.installment_id,
                        allocationId,
                        paidNow,
                        paymentDate
                    ]
                );


                /*
                 * Update the financing installment.
                 */

                await connection.query(
                    `
                    UPDATE financing_installments

                    SET
                        amount_paid = ?,

                        status = ?,

                        paid_date =
                            CASE
                                WHEN ? = 'paid'
                                THEN ?
                                ELSE NULL
                            END

                    WHERE installment_id = ?
                    `,
                    [
                        newPaid,
                        newStatus,
                        newStatus,
                        paymentDate,
                        installment.installment_id
                    ]
                );


                /*
                 * Accounting:
                 *
                 * Dr Cash/Bank was already posted for
                 * the full incoming receipt.
                 *
                 * Cr 1100 Member Interest-Free Loan Receivable
                 * reduces the amount owed by the member.
                 */

                await creditGl(
                    gl["1100"],
                    paidNow,
                    `Loan repayment ${installment.financing_no}`
                );


                /*
                 * Split normal and compassion loan repayments
                 * for reporting.
                 */

                if (
                    installment.product_code ===
                    "CL-001"
                ) {

                    allocations.compassionLoan =
                        Number(
                            (
                                allocations.compassionLoan +
                                paidNow
                            ).toFixed(2)
                        );

                } else {

                    allocations.normalLoan =
                        Number(
                            (
                                allocations.normalLoan +
                                paidNow
                            ).toFixed(2)
                        );
                }


                /*
                 * Remember that this financing account
                 * was touched so that we can check whether
                 * it has now been completely repaid.
                 */

                touchedFinancingIds.add(
                    installment.financing_id
                );

            }


            /*
            |--------------------------------------------------------------------------
            | CHECK WHETHER TO CLOSE LOANS
            |--------------------------------------------------------------------------
            */

            for (
                const financingId of
                touchedFinancingIds
            ) {

                const [balanceRows] =
                    await connection.query(
                        `
                        SELECT
                            COALESCE(
                                SUM(
                                    total_due -
                                    amount_paid
                                ),
                                0
                            ) AS outstanding

                        FROM financing_installments

                        WHERE financing_id = ?
                        `,
                        [financingId]
                    );


                const outstanding =
                    Number(
                        balanceRows[0]
                            ?.outstanding || 0
                    );


                if (
                    outstanding <= 0.009
                ) {

                    await connection.query(
                        `
                        UPDATE financing_accounts

                        SET status = 'fully_paid'

                        WHERE financing_id = ?
                        `,
                        [financingId]
                    );
                }
            }            /*
            |--------------------------------------------------------------------------
            | PRIORITY 5: DUE INTERNAL BUSINESS INSTALLMENTS
            |--------------------------------------------------------------------------
            |
            | Internal Business rules:
            |
            | - Member only
            | - 10% profit transaction
            | - Maximum tenure handled elsewhere
            | - Only ACTIVE internal business is auto-collected here
            | - Only installments due on/before payment date are compulsory
            |
            */

            if (
                !scheduledAllocation && remainingKobo > 0 &&
                gl["1110"]
            ) {

                try {

                const businessInstallments =
                    priorityBusinessInstallments;

                             


                    /*
                     * Track total paid per business transaction
                     * during this particular receipt.
                     */

                    const businessTotals =
                        new Map();


                    for (
                        const installment of
                        businessInstallments
                    ) {

                        if (
                            remainingKobo <= 0
                        ) {
                            break;
                        }


                        const outstanding =
                            Number(
                                installment.outstanding
                            );


                        if (
                            outstanding <= 0
                        ) {
                            continue;
                        }


                        const paidNow =
                            allocateAvailable(
                                outstanding
                            );


                        if (
                            paidNow <= 0
                        ) {
                            continue;
                        }


                        const newPaid =
                            Number(
                                (
                                    Number(
                                        installment.amount_paid
                                    ) +
                                    paidNow
                                ).toFixed(2)
                            );


                        const fullyPaid =
                            newPaid >=
                            Number(
                                installment.amount_due
                            );


                        const newStatus =
                            fullyPaid
                                ? "paid"
                                : "partially_paid";


                        /*
                         * Update exact business installment.
                         */

                        await connection.query(
                            `
                            UPDATE business_installments

                            SET
                                amount_paid = ?,

                                status = ?,

                                paid_date =
                                    CASE
                                        WHEN ? = 'paid'
                                        THEN ?
                                        ELSE NULL
                                    END

                            WHERE business_installment_id = ?
                            `,
                            [
                                newPaid,
                                newStatus,
                                newStatus,
                                paymentDate,
                                installment
                                    .business_installment_id
                            ]
                        );


                        /*
                         * Receipt allocation.
                         */

                        const allocationId =
                            await addReceiptAllocation({
                                allocationType:
                                    "internal_business_repayment",

                                amount:
                                    paidNow,

                                businessId:
                                    installment.business_id
    });

                        await connection.query(
                            `
                                INSERT INTO business_installment_payments
                            (
                                business_installment_id,
                                receipt_allocation_id,
                                amount,
                                payment_date
                            )
                            VALUES
                            (
                                ?, ?, ?, ?
                            )
                            `,
                        [
                            installment.business_installment_id,
                            allocationId,
                            paidNow,
                            paymentDate
    ]
);


                        /*
                         * Accounting:
                         *
                         * Dr Cash/Bank was already posted
                         * for the full incoming receipt.
                         *
                         * Cr 1110 Internal Business Receivable
                         * reduces what the member owes.
                         */

                        await creditGl(
                            gl["1110"],
                            paidNow,

                            `Internal Business repayment ${installment.business_no}`
                        );


                        allocations.internalBusiness =
                            Number(
                                (
                                    allocations.internalBusiness +
                                    paidNow
                                ).toFixed(2)
                            );


                        /*
                         * Accumulate how much was paid
                         * toward this business transaction.
                         */

                        const previous =
                            businessTotals.get(
                                installment.business_id
                            ) || 0;


                        businessTotals.set(

                            installment.business_id,

                            Number(
                                (
                                    previous +
                                    paidNow
                                ).toFixed(2)
                            )
                        );
                    }

                    /*
                    |--------------------------------------------------------------------------
                    | UPDATE BUSINESS TOTALS / CLOSE FULLY PAID BUSINESS
                    |--------------------------------------------------------------------------
                    */

                    for (
                        const [
                            businessId,
                            paidNow
                        ] of businessTotals
                    ) {

                        await connection.query(
                            `
                            UPDATE business_transactions

                            SET
                                total_paid =
                                    total_paid + ?

                            WHERE business_id = ?
                            `,
                            [
                                paidNow,
                                businessId
                            ]
                        );


                        const [balanceRows] =
                            await connection.query(
                                `
                                SELECT
                                    COALESCE(
                                        SUM(
                                            amount_due -
                                            amount_paid
                                        ),
                                        0
                                    ) AS outstanding

                                FROM business_installments

                                WHERE business_id = ?
                                `,
                                [businessId]
                            );


                        const outstanding =
                            Number(
                                balanceRows[0]
                                    ?.outstanding || 0
                            );


                        if (
                            outstanding <= 0.009
                        ) {

                            await connection.query(
                                `
                                UPDATE business_transactions

                                SET status =
                                    'fully_paid'

                                WHERE business_id = ?
                                `,
                                [businessId]
                            );
                        }
                    }


                } catch (error) {

                    /*
                     * During development, allow member
                     * payments to continue if the business
                     * module tables have not yet been created.
                     */

                    if (
                        error.code !==
                        "ER_NO_SUCH_TABLE"
                    ) {
                        throw error;
                    }
                }
            }
            /*
            |--------------------------------------------------------------------------
            | VOLUNTARY EXTRA LOAN REPAYMENT
            |--------------------------------------------------------------------------
            |
            | Member may pay more than the compulsory installment.
            |
            | instructions.loanPayment means:
            | "Total amount from THIS receipt I want applied to loans."
            |
            | Any compulsory loan payment already made earlier in the
            | waterfall is deducted from this requested total.
            |
            */

            if (execution.planInstructions) {
                instructions = await execution.planInstructions({ connection, availableKobo: BigInt(remainingKobo),monthlyRequirements,automaticContext });
            }

            for (const loanBudget of loanBudgets(instructions)) {
                const requestedLoanPayment = loanBudget.requested;
                const compulsoryLoanAlreadyPaid = loanBudget.keys.reduce((sum,key)=>sum+Number(allocations[key]||0),0);

            const extraLoanRequested =
                Math.max(
                    0,
                    Number(
                        (
                            requestedLoanPayment -
                            compulsoryLoanAlreadyPaid
                        ).toFixed(2)
                    )
                );

            if (
                extraLoanRequested > 0 &&
                remainingKobo > 0
            ) {

                let extraLoanRemaining =
                    Math.min(
                        extraLoanRequested,
                        toNaira(
                            remainingKobo
                        )
                    );

                const [futureLoanInstallments] =
                    await connection.query(
                        `
                        SELECT
                            fi.installment_id,
                            fi.financing_id,
                            fi.installment_no,
                            fi.due_date,
                            fi.total_due,
                            fi.amount_paid,

                            (
                                fi.total_due -
                                fi.amount_paid
                            ) AS outstanding,

                            fp.product_code,
                            fa.financing_no

                        FROM financing_installments fi

                        JOIN financing_accounts fa
                            ON fa.financing_id =
                               fi.financing_id

                        JOIN financing_products fp
                            ON fp.product_id =
                               fa.product_id

                        WHERE fa.member_id = ?

                          AND fa.status IN ('active', 'restructured', 'defaulted')

                          AND fi.status IN (
                              'pending',
                              'partially_paid',
                              'overdue'
                          )

                          AND fp.product_code IN (?)

                        ORDER BY
                            fi.due_date ASC,
                            fi.installment_no ASC

                        FOR UPDATE
                        `,
                        [memberId, loanBudget.products]
                    );


                const prepaidFinancingIds =
                    new Set();


                for (
                    const installment of
                    futureLoanInstallments
                ) {

                    if (
                        extraLoanRemaining <= 0 ||
                        remainingKobo <= 0
                    ) {
                        break;
                    }


                    const outstanding =
                        Number(
                            installment.outstanding
                        );


                    if (
                        outstanding <= 0
                    ) {
                        continue;
                    }


                    const amountWanted =
                        Math.min(
                            outstanding,
                            extraLoanRemaining
                        );


                    const paidNow =
                        allocateAvailable(
                            amountWanted
                        );


                    if (
                        paidNow <= 0
                    ) {
                        continue;
                    }


                    const newPaid =
                        Number(
                            (
                                Number(
                                    installment.amount_paid
                                ) +
                                paidNow
                            ).toFixed(2)
                        );


                    const fullyPaid =
                        newPaid >=
                        Number(
                            installment.total_due
                        );


                    const newStatus =
                        fullyPaid
                            ? "paid"
                            : "partially_paid";


                    const allocationId =
                        await addReceiptAllocation({

                            allocationType:
                                "financing_repayment",

                            amount:
                                paidNow,

                            financingId:
                                installment.financing_id
                        });


                    await connection.query(
                        `
                        INSERT INTO installment_payments
                        (
                            installment_id,
                            receipt_allocation_id,
                            amount,
                            payment_date
                        )
                        VALUES
                        (?, ?, ?, ?)
                        `,
                        [
                            installment.installment_id,
                            allocationId,
                            paidNow,
                            paymentDate
                        ]
                    );


                    await connection.query(
                        `
                        UPDATE financing_installments

                        SET
                            amount_paid = ?,
                            status = ?,

                            paid_date =
                                CASE
                                    WHEN ? = 'paid'
                                    THEN ?
                                    ELSE NULL
                                END

                        WHERE installment_id = ?
                        `,
                        [
                            newPaid,
                            newStatus,
                            newStatus,
                            paymentDate,
                            installment.installment_id
                        ]
                    );


                    await creditGl(
                        gl["1100"],
                        paidNow,

                        `Voluntary loan prepayment ${installment.financing_no}`
                    );


                    if (
                        installment.product_code ===
                        "CL-001"
                    ) {

                        allocations.compassionLoan =
                            Number(
                                (
                                    allocations.compassionLoan +
                                    paidNow
                                ).toFixed(2)
                            );

                    } else {

                        allocations.normalLoan =
                            Number(
                                (
                                    allocations.normalLoan +
                                    paidNow
                                ).toFixed(2)
                            );
                    }


                    extraLoanRemaining =
                        Number(
                            (
                                extraLoanRemaining -
                                paidNow
                            ).toFixed(2)
                        );


                    prepaidFinancingIds.add(
                        installment.financing_id
                    );
                }


                /*
                 * Close any loan completely paid through prepayment.
                 */

                for (
                    const financingId of
                    prepaidFinancingIds
                ) {

                    const [balanceRows] =
                        await connection.query(
                            `
                            SELECT
                                COALESCE(
                                    SUM(
                                        total_due -
                                        amount_paid
                                    ),
                                    0
                                ) AS outstanding

                            FROM financing_installments

                            WHERE financing_id = ?
                            `,
                            [financingId]
                        );


                    const outstanding =
                        Number(
                            balanceRows[0]
                                ?.outstanding || 0
                        );


                    if (
                        outstanding <= 0.009
                    ) {

                        await connection.query(
                            `
                            UPDATE financing_accounts
                            SET status = 'fully_paid'
                            WHERE financing_id = ?
                            `,
                            [financingId]
                        );
                    }
                }

                if (extraLoanRemaining > 0 && remainingKobo > 0) {
                    const [openingRows] = await connection.query(`
                        SELECT opening_balance_id, normal_loan_outstanding, compassion_loan_outstanding
                        FROM member_opening_balances
                        WHERE member_id = ? AND status = 'posted' AND effective_date <= ?
                        LIMIT 1 FOR UPDATE
                    `, [memberId, paymentDate]);
                    const opening = openingRows[0];
                    if (opening) {
                        const [paidRows] = await connection.query(`
                            SELECT liability_type, COALESCE(SUM(amount), 0) AS amount_paid
                            FROM member_opening_liability_repayments
                            WHERE member_id = ? AND opening_balance_id = ? AND reversed_at IS NULL
                            GROUP BY liability_type
                        `, [memberId, opening.opening_balance_id]);
                        const paidByType = Object.fromEntries(paidRows.map((row) => [row.liability_type, Number(row.amount_paid || 0)]));
                        for (const liability of [
                            { type: "normal_loan", key: "normalLoan", column: "normal_loan_outstanding" },
                            { type: "compassion_loan", key: "compassionLoan", column: "compassion_loan_outstanding" }
                        ].filter(liability => loanBudget.keys.includes(liability.key))) {
                            if (extraLoanRemaining <= 0 || remainingKobo <= 0) break;
                            const outstanding = Math.max(0, Number(opening[liability.column] || 0) - Number(paidByType[liability.type] || 0));
                            const paidNow = allocateAvailable(Math.min(outstanding, extraLoanRemaining));
                            if (paidNow <= 0) continue;
                            await addReceiptAllocation({ allocationType: "financing_repayment", amount: paidNow });
                            await connection.query(`
                                INSERT INTO member_opening_liability_repayments
                                    (opening_balance_id, member_id, receipt_id, liability_type, amount, payment_date)
                                VALUES (?, ?, ?, ?, ?, ?)
                            `, [opening.opening_balance_id, memberId, receiptId, liability.type, paidNow, paymentDate]);
                            await creditGl(gl["1100"], paidNow, `Opening ${liability.key === "normalLoan" ? "normal" : "compassion"} loan repayment`);
                            allocations[liability.key] = Number((allocations[liability.key] + paidNow).toFixed(2));
                            extraLoanRemaining = Number((extraLoanRemaining - paidNow).toFixed(2));
                        }
                    }
                }
            }
                        } // Keep normal and compassion repayment budgets separate.
            /*
            |--------------------------------------------------------------------------
            | VOLUNTARY EXTRA INTERNAL BUSINESS REPAYMENT
            |--------------------------------------------------------------------------
            |
            | instructions.businessPayment represents the TOTAL amount
            | the member wants applied to Internal Business from this receipt.
            |
            | Any compulsory Internal Business repayment already made earlier
            | in the waterfall is deducted from this requested total.
            |
            */

            const requestedBusinessPayment =
                Math.max(
                    0,
                    Number(
                        instructions.businessPayment
                    ) || 0
                );

            const compulsoryBusinessAlreadyPaid =
                Number(
                    allocations.internalBusiness
                );

            const extraBusinessRequested =
                Math.max(
                    0,
                    Number(
                        (
                            requestedBusinessPayment -
                            compulsoryBusinessAlreadyPaid
                        ).toFixed(2)
                    )
                );

            if (
                extraBusinessRequested > 0 &&
                remainingKobo > 0 &&
                gl["1110"]
            ) {

                let extraBusinessRemaining =
                    Math.min(
                        extraBusinessRequested,
                        toNaira(
                            remainingKobo
                        )
                    );

                const [futureBusinessInstallments] =
                    await connection.query(
                        `
                        SELECT
                            bi.business_installment_id,
                            bi.business_id,
                            bi.installment_no,
                            bi.due_date,
                            bi.amount_due,
                            bi.amount_paid,

                            (
                                bi.amount_due -
                                bi.amount_paid
                            ) AS outstanding,

                            bt.business_no

                        FROM business_installments bi

                        JOIN business_transactions bt
                            ON bt.business_id =
                               bi.business_id

                        WHERE bt.member_id = ?

                          AND bt.business_type =
                              'internal'

                          AND bt.status IN ('active', 'defaulted')

                          AND bi.status IN (
                              'pending',
                              'partially_paid',
                              'overdue'
                          )

                        ORDER BY
                            ${execution.automaticAllocation ? "CASE WHEN bt.profit_percent=5 AND bt.tenure_months=3 THEN 0 WHEN bt.profit_percent=5 AND bt.tenure_months=4 THEN 1 ELSE 2 END ASC," : ""}
                            bi.due_date ASC,
                            bi.installment_no ASC

                        FOR UPDATE
                        `,
                        [memberId]
                    );

                const prepaidBusinessIds =
                    new Set();

                for (
                    const installment of
                    futureBusinessInstallments
                ) {

                    if (
                        extraBusinessRemaining <= 0 ||
                        remainingKobo <= 0
                    ) {
                        break;
                    }

                    const outstanding =
                        Number(
                            installment.outstanding
                        );

                    if (
                        outstanding <= 0
                    ) {
                        continue;
                    }

                    const amountWanted =
                        Math.min(
                            outstanding,
                            extraBusinessRemaining
                        );

                    const paidNow =
                        allocateAvailable(
                            amountWanted
                        );

                    if (
                        paidNow <= 0
                    ) {
                        continue;
                    }

                    const newPaid =
                        Number(
                            (
                                Number(
                                    installment.amount_paid
                                ) +
                                paidNow
                            ).toFixed(2)
                        );

                    const fullyPaid =
                        newPaid >=
                        Number(
                            installment.amount_due
                        );

                    const newStatus =
                        fullyPaid
                            ? "paid"
                            : "partially_paid";

                    await connection.query(
                        `
                        UPDATE business_installments

                        SET
                            amount_paid = ?,
                            status = ?,

                            paid_date =
                                CASE
                                    WHEN ? = 'paid'
                                    THEN ?
                                    ELSE NULL
                                END

                        WHERE business_installment_id = ?
                        `,
                        [
                            newPaid,
                            newStatus,
                            newStatus,
                            paymentDate,
                            installment.business_installment_id
                        ]
                    );

                    const allocationId =
                        await addReceiptAllocation({
                            allocationType:
                                "internal_business_repayment",

                            amount:
                                paidNow,

                            businessId:
                                installment.business_id
    });
                        await connection.query(
                            `
                            INSERT INTO business_installment_payments
                            (
                                business_installment_id,
                                receipt_allocation_id,
                                amount,
                                payment_date
                            )
                            VALUES
                            (
                                ?, ?, ?, ?
                            )
                            `,
                        [
                            installment.business_installment_id,
                            allocationId,
                            paidNow,
                            paymentDate
                        ]
);

                    await creditGl(
                        gl["1110"],
                        paidNow,
                        `Voluntary Internal Business prepayment ${installment.business_no}`
                    );

                    allocations.internalBusiness =
                        Number(
                            (
                                allocations.internalBusiness +
                                paidNow
                            ).toFixed(2)
                        );

                    extraBusinessRemaining =
                        Number(
                            (
                                extraBusinessRemaining -
                                paidNow
                            ).toFixed(2)
                        );

                    prepaidBusinessIds.add(
                        installment.business_id
                    );
                }

                for (
                    const businessId of
                    prepaidBusinessIds
                ) {

                    const [balanceRows] =
                        await connection.query(
                            `
                            SELECT
                                COALESCE(
                                    SUM(
                                        amount_due -
                                        amount_paid
                                    ),
                                    0
                                ) AS outstanding

                            FROM business_installments

                            WHERE business_id = ?
                            `,
                            [businessId]
                        );

                    const outstanding =
                        Number(
                            balanceRows[0]
                                ?.outstanding || 0
                        );

                    if (
                        outstanding <= 0.009
                    ) {

                        await connection.query(
                            `
                            UPDATE business_transactions

                            SET status =
                                'fully_paid'

                            WHERE business_id = ?
                            `,
                            [businessId]
                        );
                    }
                }

                if (extraBusinessRemaining > 0 && remainingKobo > 0) {
                    const [openingRows] = await connection.query(`
                        SELECT opening_balance_id, internal_business_outstanding
                        FROM member_opening_balances
                        WHERE member_id = ? AND status = 'posted' AND effective_date <= ?
                        LIMIT 1 FOR UPDATE
                    `, [memberId, paymentDate]);
                    const opening = openingRows[0];
                    if (opening) {
                        const [paidRows] = await connection.query(`
                            SELECT COALESCE(SUM(amount), 0) AS amount_paid
                            FROM member_opening_liability_repayments
                            WHERE member_id = ? AND opening_balance_id = ?
                              AND liability_type = 'internal_business' AND reversed_at IS NULL
                        `, [memberId, opening.opening_balance_id]);
                        const outstanding = Math.max(0, Number(opening.internal_business_outstanding || 0) - Number(paidRows[0]?.amount_paid || 0));
                        const paidNow = allocateAvailable(Math.min(outstanding, extraBusinessRemaining));
                        if (paidNow > 0) {
                            await addReceiptAllocation({ allocationType: "internal_business_repayment", amount: paidNow });
                            await connection.query(`
                                INSERT INTO member_opening_liability_repayments
                                    (opening_balance_id, member_id, receipt_id, liability_type, amount, payment_date)
                                VALUES (?, ?, ?, 'internal_business', ?, ?)
                            `, [opening.opening_balance_id, memberId, receiptId, paidNow, paymentDate]);
                            await creditGl(gl["1110"], paidNow, "Opening internal business repayment");
                            allocations.internalBusiness = Number((allocations.internalBusiness + paidNow).toFixed(2));
                            extraBusinessRemaining = Number((extraBusinessRemaining - paidNow).toFixed(2));
                        }
                    }
                }
            }
            /*
            |--------------------------------------------------------------------------
            | PRIORITY 7: MEMBER-DIRECTED Iléya or Ramadan Savings
            |--------------------------------------------------------------------------
            |
            | Member instruction is respected only after:
            |
            | - levies
            | - onboarding obligations
            | - required Share Capital
            | - due loan repayments
            | - due internal business repayments
            |
            */

            // External imported debt is a receivable, not an ordinary-savings credit.
            const externalRequested=Number(naira(kobo(instructions.externalBusinessPayment||0)));
            if(externalRequested>0 && remainingKobo>0){
                if(!gl['1120'])throw new FinancialValidationError('External Business Receivable 1120 is not configured.','EXTERNAL_RECEIVABLE_MISSING');
                const [externalOpenings]=await connection.query(`SELECT opening_balance_id,external_business_outstanding FROM member_opening_balances WHERE member_id=? AND status='posted' AND effective_date<=? LIMIT 1 FOR UPDATE`,[memberId,paymentDate]);
                const external=externalOpenings[0];
                if(external){
                    const [[paid]]=await connection.query("SELECT COALESCE(SUM(amount),0) AS amount_paid FROM member_opening_liability_repayments WHERE opening_balance_id=? AND liability_type='external_business' AND reversed_at IS NULL",[external.opening_balance_id]);
                    const outstanding=Math.max(0,Number(external.external_business_outstanding)-Number(paid.amount_paid));
                    const amount=allocateAvailable(Math.min(externalRequested,outstanding));
                    if(amount>0){
                        await addReceiptAllocation({allocationType:'external_business_repayment',amount});
                        await connection.query("INSERT INTO member_opening_liability_repayments(opening_balance_id,member_id,receipt_id,liability_type,amount,payment_date) VALUES(?,?,?,'external_business',?,?)",[external.opening_balance_id,memberId,receiptId,amount,paymentDate]);
                        await creditGl(gl['1120'],amount,'Opening external business/loan repayment');
                        allocations.externalBusiness=amount;
                    }
                }
            }

            const requestedTargetSavings =
                Math.max(
                    0,
                    Number(
                        instructions.targetSavings
                    ) || 0
                );


            if (
                remainingKobo > 0 &&
                requestedTargetSavings > 0
            ) {

                const targetSavingsPaid =
                    allocateAvailable(
                        requestedTargetSavings
                    );


                allocations.targetSavings =
                    targetSavingsPaid;


                await postMemberAccount(

                    "TGT_SAV",

                    "target_savings",

                    targetSavingsPaid,

                    gl["2020"],

                    "Iléya or Ramadan Savings Contribution"
                );
            }


            /*
            |--------------------------------------------------------------------------
            | PRIORITY 8: RESIDUAL -> ORDINARY SAVINGS
            |--------------------------------------------------------------------------
            |
            | Ordinary Savings is the balancing destination.
            |
            | Whatever remains after all mandatory obligations
            | and member-directed Iléya or Ramadan Savings is credited here.
            |
            */

            if (
                remainingKobo > 0
            ) {

                const ordinarySavingsPaid =
                    toNaira(
                        remainingKobo
                    );


                remainingKobo = 0;


                allocations.ordinarySavings =
                    ordinarySavingsPaid;


                await postMemberAccount(

                    "ORD_SAV",

                    "savings",

                    ordinarySavingsPaid,

                    gl["2010"],

                    "Ordinary Savings Contribution"
                );
            }


            /*
            |--------------------------------------------------------------------------
            | ALLOCATION SAFETY CHECK
            |--------------------------------------------------------------------------
            |
            | Every naira received must be accounted for.
            |
            */

            const allocatedTotal =
                Number(
                    Object.values(
                        allocations
                    )
                        .reduce(
                            (
                                sum,
                                value
                            ) =>
                                sum +
                                Number(
                                    value || 0
                                ),
                            0
                        )
                        .toFixed(2)
                );


            if (
                Math.abs(
                    allocatedTotal -
                    receivedAmount
                ) > 0.009
            ) {

                throw new Error(
                    `Allocation mismatch. Received NGN ${receivedAmount.toFixed(
                        2
                    )}, allocated NGN ${allocatedTotal.toFixed(
                        2
                    )}.`
                );
            }

            const monthlyIssues=execution.automaticAllocation?automaticPlanIssues(planAutomaticAllocation(monthlyRequirements,BigInt(toKobo(monthlyAvailable)),automaticContext),allocations):monthlyAllocationIssues(monthlyRequirements,allocations,monthlyAvailable);
            if(!req.body.previewOnly && monthlyIssues.length){
                await connection.rollback();return res.status(422).json({success:false,code:'MONTHLY_DEBT_MINIMUM',message:monthlyIssues.join(' '),requirements:monthlyRequirements});
            }
            if (req.body.requireRequestedAllocations === true) {
                const requestedExternal=Number(instructions.externalBusinessPayment||0);
                const requestedBusiness = Number(instructions.businessPayment || 0);
                const appliedBusiness = Number(allocations.internalBusiness || 0);
                const requestedTargetSavings = Number(instructions.targetSavings || 0);
                const appliedTargetSavings = Number(allocations.targetSavings || 0);
                const allocationIssues = loanAllocationIssues(instructions, allocations);
                if(Number(allocations.externalBusiness||0)+0.009<requestedExternal)allocationIssues.push(`External loan/business requested ${requestedExternal.toFixed(2)} but only ${Number(allocations.externalBusiness||0).toFixed(2)} could be applied.`);

                if (appliedBusiness + 0.009 < requestedBusiness) allocationIssues.push(`Internal business repayment requested ${requestedBusiness.toFixed(2)} but only ${appliedBusiness.toFixed(2)} could be applied.`);
                if (appliedTargetSavings + 0.009 < requestedTargetSavings) allocationIssues.push(`Iléya or Ramadan savings requested ${requestedTargetSavings.toFixed(2)} but only ${appliedTargetSavings.toFixed(2)} could be applied.`);
                if (allocationIssues.length) {
                    await connection.rollback();
                    return res.status(422).json({ success: false, code: "ALLOCATION_MISMATCH", message: `This allocation does not match the member's instructions. ${allocationIssues.join(" ")} Return it to the member for correction before final posting.` });
                }
            }

            if (req.body.previewOnly) {
                const distributableAmount = Number((allocations.targetSavings + allocations.ordinarySavings).toFixed(2));
                const protectedAmount = Number((receivedAmount - distributableAmount).toFixed(2));
                if(execution.previewSavepoint)await connection.query('ROLLBACK TO SAVEPOINT auto_plan_preview');
                else await connection.rollback();
                return res.json({ success: true, preview: { protectedAmount, distributableAmount, allocations,monthlyDebt:monthlyRequirements,monthlyDebtIssues:monthlyIssues } });
            }

            /*
            |--------------------------------------------------------------------------
            | 9. POST BALANCED JOURNAL
            |--------------------------------------------------------------------------
            */

            await connection.query(
                `CALL sp_post_journal(?, ?)`,
                [
                    journalId,
                    req.user.userId
                ]
            );


            /*
            |--------------------------------------------------------------------------
            | 10. MARK RECEIPT AS POSTED
            |--------------------------------------------------------------------------
            */

            await connection.query(
                `
                UPDATE receipts
                SET status = 'posted'
                WHERE receipt_id = ?
                `,
                [receiptId]
            );


            /*
            |--------------------------------------------------------------------------
            | 11. COMMIT EVERYTHING
            |--------------------------------------------------------------------------
            */

            if (!execution.connection) await connection.commit();


            /*
            |--------------------------------------------------------------------------
            | 12. RETURN SUCCESS RESPONSE
            |--------------------------------------------------------------------------
            */

            return res.status(201).json({
                success: true,

                message:
                    "Member payment posted and automatically allocated successfully.",

                receipt: {
                    receiptId,

                    receiptNo,

                    memberId,

                    membershipNo:
                        member.membership_no,

                    memberName:
                        `${member.first_name} ${member.last_name}`,

                    paymentMethod:
                        paymentMethod.name,

                    totalAmount:
                        receivedAmount,

                    cooperativePeriod: {
                        periodId:
                        cooperativePeriod.period_id,

                    name:
                        cooperativePeriod.period_name,

                    startDate:
                        cooperativePeriod.start_date,

                    endDate:
                        cooperativePeriod.end_date
},

                    memberInstructions: {
                        externalBusinessPayment:Number(instructions.externalBusinessPayment||0),
                        compassionLoanPayment: Number(instructions.compassionLoanPayment || 0),
                        loanAllocationMode: loanMode(instructions),
                        loanPayment:
                            Number(
                                instructions.loanPayment
                            ) || 0,

                        businessPayment:
                            Number(
                                instructions.businessPayment
                            ) || 0,

                        targetSavings:
                            Number(
                                instructions.targetSavings
                            ) || 0,

                        ordinarySavingsRequested:
                            Number(
                                instructions.ordinarySavings
                            ) || 0
                    },

                    allocations,

                    journalId,

                    status:
                        "posted"
                }
            });

        } catch (error) {

            /*
            |--------------------------------------------------------------------------
            | ROLLBACK ON ANY FAILURE
            |--------------------------------------------------------------------------
            */

            await connection.rollback();

            if(error.status)return res.status(error.status).json({success:false,message:error.message,code:error.code});
            console.error(
                "Member payment error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to process member payment."
            });

        } finally {

            /*
            |--------------------------------------------------------------------------
            | ALWAYS RELEASE MYSQL CONNECTION
            |--------------------------------------------------------------------------
            */

            if (!execution.connection) connection.release();
        }
    };

router.post(
    "/member-payment",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"),
    postMemberPayment
);

router.post("/scheduled-payments/upload", authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"),
    scheduledPaymentUpload.single("scheduleFile"), async (req, res) => {
        const file = req.file;
        try {
            const paymentDate = String(req.body.paymentDate || "").trim();
            const scheduleReference = String(req.body.scheduleReference || "").trim();
            const bankAccountId = Number(req.body.bankAccountId);
            if (!file) return res.status(400).json({ success: false, message: "Choose a CSV or Excel schedule file." });
            if (!/\.(csv|xlsx|xls)$/i.test(file.originalname)) return res.status(400).json({ success: false, message: "Schedule must be a CSV or Excel file (.csv, .xlsx or .xls)." });
            const parsedPaymentDate = /^\d{4}-\d{2}-\d{2}$/.test(paymentDate)
                ? new Date(`${paymentDate}T00:00:00Z`)
                : null;
            if (!parsedPaymentDate || !Number.isFinite(parsedPaymentDate.getTime()) || parsedPaymentDate.toISOString().slice(0, 10) !== paymentDate) {
                return res.status(400).json({ success: false, message: "Enter a valid payment date." });
            }
            if (!scheduleReference || scheduleReference.length > 90) return res.status(400).json({ success: false, message: "Enter a schedule reference of up to 90 characters." });
            if (!Number.isInteger(bankAccountId) || bankAccountId <= 0) return res.status(400).json({ success: false, message: "Select the cooperative bank account that received the deductions." });

            const workbook = XLSX.read(file.buffer, { type: "buffer" });
            const firstSheet = workbook.Sheets[workbook.SheetNames[0]];
            if (!firstSheet) return res.status(400).json({ success: false, message: "The schedule file has no worksheet." });
            const records = XLSX.utils.sheet_to_json(firstSheet, { defval: "" });
            if (!records.length) return res.status(400).json({ success: false, message: "The schedule file has no payment rows." });

            const normalizedKey = (key) => String(key).toLowerCase().replace(/[^a-z0-9]/g, "");
            const membershipHeaders = new Set(["membershipnumber", "membershipno", "membernumber", "memberno"]);
            const amountHeaders = new Set(["amount", "deductionamount", "scheduledamount"]);
            const rows = records.map((record, index) => {
                const values = Object.entries(record);
                const membershipNo = String(values.find(([key]) => membershipHeaders.has(normalizedKey(key)))?.[1] || "").trim().toUpperCase();
                const amountValue = values.find(([key]) => amountHeaders.has(normalizedKey(key)))?.[1];
                const amount = Number(String(amountValue ?? "").replace(/[,₦\s]/g, ""));
                return { rowNumber: index + 2, membershipNo, amount, hasAmount: String(amountValue ?? "").trim() !== "" };
            }).filter((row) => row.membershipNo || row.hasAmount);
            if (!rows.length) return res.status(400).json({ success: false, message: "No payment rows found. Use columns named Membership Number and Amount." });

            const seen = new Set();
            const issues = [];
            for (const row of rows) {
                if (!row.membershipNo) issues.push(`Row ${row.rowNumber}: membership number is missing.`);
                if (!Number.isFinite(row.amount) || row.amount <= 0) issues.push(`Row ${row.rowNumber}: amount must be greater than zero.`);
                if (row.membershipNo && seen.has(row.membershipNo)) issues.push(`Row ${row.rowNumber}: ${row.membershipNo} appears more than once.`);
                if (row.membershipNo) seen.add(row.membershipNo);
                row.externalReference = `${scheduleReference} / ${row.membershipNo}`;
                if (row.externalReference.length > 150) issues.push(`Row ${row.rowNumber}: the schedule reference and membership number exceed the reference limit.`);
            }

            const [bankRows] = await pool.query("SELECT bank_account_id FROM bank_accounts WHERE bank_account_id = ? AND is_active = TRUE LIMIT 1", [bankAccountId]);
            if (!bankRows.length) issues.push("The selected cooperative bank account is inactive or invalid.");
            await pool.query("INSERT IGNORE INTO payment_methods (code, name, is_active) VALUES ('BANK_SCHEDULE', 'Scheduled Bank Deduction', TRUE)");
            const [methodRows] = await pool.query("SELECT payment_method_id FROM payment_methods WHERE code = 'BANK_SCHEDULE' AND is_active = TRUE LIMIT 1");
            if (!methodRows.length) issues.push("Scheduled Bank Deduction is not configured.");

            const [memberRows] = await pool.query(`
                SELECT m.member_id, m.membership_no, m.status, mma.membership_no_alias
                FROM members m LEFT JOIN member_membership_aliases mma ON mma.member_id = m.member_id
            `);
            const membersByNo = new Map();
            for (const member of memberRows) {
                membersByNo.set(String(member.membership_no || "").toUpperCase(), member);
                if (member.membership_no_alias) membersByNo.set(String(member.membership_no_alias).toUpperCase(), member);
            }
            for (const row of rows) {
                row.member = membersByNo.get(row.membershipNo);
                if (row.membershipNo && (!row.member || row.member.status !== "active")) issues.push(`Row ${row.rowNumber}: ${row.membershipNo} is not an active member.`);
                if (row.member) {
                const [existing] = await pool.query(`
                        SELECT pending_deposit_id, status FROM pending_member_deposits
                        WHERE member_id = ? AND payment_date = ? AND external_reference = ? AND status <> 'cancelled'
                        LIMIT 1
                    `, [row.member.member_id, paymentDate, row.externalReference]);
                    if (existing.length) {
                        if (existing[0].status === 'awaiting_member') {
                            row.pendingDepositId = existing[0].pending_deposit_id;
                        } else {
                            issues.push(`Row ${row.rowNumber}: ${row.membershipNo} has already authorized or posted this schedule payment.`);
                        }
                    }
                }
            }
            if (issues.length) return res.status(400).json({ success: false, message: issues.slice(0, 10).join(" "), issues, rowCount: rows.length });

            for (const row of rows) {
                let previewStatus = 200;
                let previewBody;
                const previewResponse = { status(code) { previewStatus = code; return this; }, json(body) { previewBody = body; return this; } };
                await postMemberPayment({ ...req, body: {
                    memberId: row.member.member_id,
                    paymentMethodId: methodRows[0].payment_method_id,
                    bankAccountId,
                    paymentDate,
                    totalAmount: row.amount,
                    externalReference: row.externalReference,
                    instructions: {},
                    disableStandingInstruction: true,
                    previewOnly: true
                } }, previewResponse);
                if (previewStatus >= 400 || !previewBody?.success) {
                    issues.push(`Row ${row.rowNumber} (${row.membershipNo}): ${previewBody?.message || "Unable to calculate member deductions."}`);
                } else row.preview = previewBody.preview;
            }
            if (issues.length) return res.status(400).json({ success: false, message: issues.slice(0, 10).join(" "), issues, rowCount: rows.length });

            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();
                const allocationPeriod = await lockDepositPeriod(connection,paymentDate);
                for (const row of rows) {
                    const preview = row.preview;
                    if (row.pendingDepositId) {
                        await connection.query(`
                            UPDATE pending_member_deposits
                            SET bank_account_id = ?, amount = ?, protected_amount = ?,
                                distributable_amount = ?, compulsory_allocations = ?,
                                allocation_due_at = ?,
                                confirmed_by = ?
                            WHERE pending_deposit_id = ? AND status = 'awaiting_member'
                        `, [bankAccountId, row.amount, preview.protectedAmount, preview.distributableAmount,
                            JSON.stringify(preview.allocations), allocationPeriod.allocation_deadline, req.user.userId, row.pendingDepositId]);
                    } else {
                        const [inserted] = await connection.query(`
                            INSERT INTO pending_member_deposits
                                (member_id, payment_method_id, bank_account_id, payment_date, amount,
                                 protected_amount, distributable_amount, compulsory_allocations,
                                 external_reference, allocation_due_at, confirmed_by)
                            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        `, [row.member.member_id, methodRows[0].payment_method_id, bankAccountId, paymentDate, row.amount,
                            preview.protectedAmount, preview.distributableAmount, JSON.stringify(preview.allocations),
                            row.externalReference, allocationPeriod.allocation_deadline, req.user.userId]);
                        row.pendingDepositId = inserted.insertId;
                    }
                    await connection.query(`UPDATE pending_member_deposits SET status='ready_to_post',member_authorized_at=NULL
                        WHERE pending_deposit_id=? AND status='awaiting_member' AND distributable_amount=0`,
                        [row.pendingDepositId]);
                }
                await connection.commit();
            } catch (error) {
                await connection.rollback();
                throw error;
            } finally {
                connection.release();
            }
            return res.status(201).json({
                success: true,
                message: `${rows.length} scheduled payment(s) uploaded or refreshed. Members can now authorize their allocations.`,
                scheduleReference,
                paymentDate,
                count: rows.length,
                totalAmount: Number(rows.reduce((sum, row) => sum + row.amount, 0).toFixed(2))
            });
        } catch (error) {
            console.error("Scheduled payment upload error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to upload scheduled payments." });
        }
    });

router.post("/scheduled-payments/recalculate", authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"), async (req, res) => {
        try {
            const [deposits] = await pool.query(`
                SELECT pd.pending_deposit_id, pd.member_id, pd.payment_method_id,
                       pd.bank_account_id,
                       DATE_FORMAT(pd.payment_date, '%Y-%m-%d') AS payment_date,
                       pd.amount, pd.external_reference
                FROM pending_member_deposits pd
                JOIN payment_methods pm ON pm.payment_method_id = pd.payment_method_id
                WHERE pm.code = 'BANK_SCHEDULE' AND pd.status = 'awaiting_member'
                ORDER BY pd.pending_deposit_id
            `);

            const recalculated = [];
            for (const deposit of deposits) {
                await topups.assertIndependentRecalculation(pool,deposit.pending_deposit_id);
                let previewStatus = 200;
                let previewBody;
                const previewResponse = {
                    status(code) { previewStatus = code; return this; },
                    json(body) { previewBody = body; return this; }
                };
                await postMemberPayment({ ...req, body: {
                    memberId: deposit.member_id,
                    paymentMethodId: deposit.payment_method_id,
                    bankAccountId: deposit.bank_account_id,
                    paymentDate: deposit.payment_date,
                    totalAmount: Number(deposit.amount),
                    externalReference: deposit.external_reference,
                    instructions: {},
                    disableStandingInstruction: true,
                    previewOnly: true
                } }, previewResponse);
                if (previewStatus >= 400 || !previewBody?.success) {
                    return res.status(previewStatus).json({
                        success: false,
                        message: `Unable to recalculate pending deposit #${deposit.pending_deposit_id}: ${previewBody?.message || "deduction preview failed."}`
                    });
                }
                recalculated.push({ pendingDepositId: deposit.pending_deposit_id, ...previewBody.preview });
            }

            const connection = await pool.getConnection();
            try {
                await connection.beginTransaction();
                for (const deposit of recalculated) {
                    await connection.query(`
                        UPDATE pending_member_deposits
                        SET protected_amount = ?, distributable_amount = ?, compulsory_allocations = ?
                        WHERE pending_deposit_id = ? AND status = 'awaiting_member'
                    `, [deposit.protectedAmount, deposit.distributableAmount,
                        JSON.stringify(deposit.allocations), deposit.pendingDepositId]);
                }
                await connection.commit();
            } catch (error) {
                await connection.rollback();
                throw error;
            } finally {
                connection.release();
            }

            return res.json({
                success: true,
                count: recalculated.length,
                message: recalculated.length
                    ? `${recalculated.length} scheduled deposit(s) recalculated. Only current-period development and feasibility levies are reserved.`
                    : "There are no scheduled deposits awaiting member authorization."
            });
        } catch (error) {
            console.error("Scheduled payment recalculation error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to recalculate scheduled payments." });
        }
    });

router.post("/pending-deposits/:pendingDepositId/recalculate", authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"), async (req, res) => {
        try {
            const pendingDepositId = Number(req.params.pendingDepositId);
            const [rows] = await pool.query(`
                SELECT pd.*, pm.code AS payment_method_code,
                       DATE_FORMAT(pd.payment_date, '%Y-%m-%d') AS normalized_payment_date
                FROM pending_member_deposits pd
                JOIN payment_methods pm ON pm.payment_method_id = pd.payment_method_id
                WHERE pd.pending_deposit_id = ?
                LIMIT 1
            `, [pendingDepositId]);
            const deposit = rows[0];
            if (!deposit) return res.status(404).json({ success: false, message: "Scheduled deposit not found." });
            if (!['awaiting_member', 'ready_to_post'].includes(deposit.status)) return res.status(409).json({ success: false, message: "Only unposted scheduled deposits can be recalculated." });

            await topups.assertIndependentRecalculation(pool,pendingDepositId);
            let previewStatus = 200;
            let previewBody;
            const previewResponse = {
                status(code) { previewStatus = code; return this; },
                json(body) { previewBody = body; return this; }
            };
            await postMemberPayment({ ...req, body: {
                memberId: deposit.member_id,
                paymentMethodId: deposit.payment_method_id,
                bankAccountId: deposit.bank_account_id,
                paymentDate: deposit.normalized_payment_date,
                totalAmount: Number(deposit.amount),
                externalReference: deposit.external_reference,
                instructions: {},
                disableStandingInstruction: true,
                scheduledAllocationOverride: true,
                previewOnly: true
            } }, previewResponse);
            if (previewStatus >= 400 || !previewBody?.success) {
                return res.status(previewStatus).json(previewBody || { success: false, message: "Unable to calculate the scheduled deduction." });
            }

            const preview = previewBody.preview;
            await pool.query(`
                UPDATE pending_member_deposits
                SET protected_amount = ?, distributable_amount = ?, compulsory_allocations = ?,
                    loan_payment = 0.00, ${await pendingLoanResetSql(pool)}business_payment = 0.00,
                    target_savings = 0.00, ordinary_savings = 0.00,
                    status = CASE WHEN ?=0 THEN 'ready_to_post' ELSE 'awaiting_member' END, member_authorized_at = NULL
                WHERE pending_deposit_id = ? AND status IN ('awaiting_member', 'ready_to_post')
            `, [preview.protectedAmount, preview.distributableAmount,
                JSON.stringify(preview.allocations), preview.distributableAmount, pendingDepositId]);
            return res.json({
                success: true,
                message: preview.distributableAmount === 0 ? "All funds cover compulsory obligations. Ready for staff posting; no member allocation is required." : "Deductions recalculated. Please have the member authorize the remaining balance.",
                protectedAmount: preview.protectedAmount,
                distributableAmount: preview.distributableAmount
            });
        } catch (error) {
            console.error("Scheduled deposit recalculation error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to recalculate this scheduled deposit." });
        }
    });

router.post("/scheduled-payments/restore-october-levies", authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"), async (req, res) => {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const [targets] = await connection.query(`
                SELECT period_id, status, DATE_FORMAT(NOW(),'%Y-%m-%d %H:%i:%s') AS posting_time
                FROM cooperative_periods
                WHERE period_year = 2026 AND period_month = 10
                FOR UPDATE
            `);
            if (!targets.length) {
                await connection.rollback();
                return res.status(404).json({ success: false, message: "The October 2026 cooperative period was not found." });
            }

            if (targets.length !== 1 || targets[0].status !== 'open') {
                await connection.rollback();
                return res.status(409).json({success:false, code:'LEVY_PERIOD_CLOSED',
                    message:'October levy restoration requires one open October 2026 period.'});
            }
            const postingDate = targets[0].posting_time.slice(0,10);
            await lockDepositPeriod(connection, postingDate);
            const [glRows] = await connection.query(`
                SELECT account_code, account_id
                FROM chart_of_accounts
                WHERE account_code IN ('1130', '2010') AND is_active = TRUE
            `);
            const gl = Object.fromEntries(glRows.map(row => [row.account_code, row.account_id]));
            if (!gl["1130"] || !gl["2010"]) throw new Error("Development Levy Receivable (1130) and Ordinary Savings (2010) accounts must be configured.");

            const [members] = await connection.query(`
                SELECT DISTINCT pd.member_id
                FROM pending_member_deposits pd
                JOIN payment_methods pm ON pm.payment_method_id = pd.payment_method_id
                JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date
                WHERE pm.code = 'BANK_SCHEDULE'
                  AND pd.status = 'awaiting_member'
                  AND cp.period_year = 2026 AND cp.period_month = 10
            `);

            let restoredMembers = 0;
            let totalReclassified = 0;
            for (const member of members) {
                const [levies] = await connection.query(`
                    SELECT levy_id, development_levy_due, development_levy_paid
                    FROM member_monthly_levies
                    WHERE member_id = ? AND period_year = 2026 AND period_month = 10
                    LIMIT 1 FOR UPDATE
                `, [member.member_id]);
                const levy = levies[0];
                const paid = Number(levy?.development_levy_paid || 0);
                if (!levy || paid <= 0) continue;

                const [accountRows] = await connection.query(`
                    SELECT ma.member_account_id
                    FROM member_accounts ma
                    JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
                    WHERE ma.member_id = ? AND mat.code = 'ORD_SAV' AND ma.status = 'active'
                    LIMIT 1
                `, [member.member_id]);
                if (!accountRows.length) throw new Error(`Ordinary Savings account is not configured for member #${member.member_id}.`);

                const reference = `OCT-LEVY-REALLOC-${member.member_id}-${levy.levy_id}`;
                const [journalResult] = await connection.query(`
                    INSERT INTO journal_entries
                        (entry_date, reference_no, source_type, source_id, description, status, created_by)
                    VALUES (?, ?, 'development_levy_reallocation', ?, ?, 'draft', ?)
                `, [postingDate, reference, levy.levy_id, `October 2026 Development Levy reclassified to member Ordinary Savings`, req.user.userId]);
                const journalId = journalResult.insertId;
                await connection.query(`
                    INSERT INTO journal_line_items
                        (journal_id, account_id, member_id, description, debit, credit)
                    VALUES (?, ?, ?, ?, ?, 0.00), (?, ?, ?, ?, 0.00, ?)
                `, [journalId, gl["1130"], member.member_id, `Restore October Development Levy receivable for member #${member.member_id}`, paid,
                    journalId, gl["2010"], member.member_id, `Reclass October Development Levy to Ordinary Savings for member #${member.member_id}`, paid]);
                await postLedgerEntries(connection, [{accountId: accountRows[0].member_account_id, transactionDate: targets[0].posting_time, valueDate: postingDate, direction: "credit", amount: paid, reference, sourceType: "development_levy_reallocation", sourceId: journalId, narration: "October 2026 Development Levy reclassified to Ordinary Savings"}]);
                await connection.query(`CALL sp_post_journal(?, ?)`, [journalId, req.user.userId]);
                await connection.query(`
                    UPDATE member_monthly_levies
                    SET development_levy_paid = 0.00, status = 'unpaid', paid_date = NULL
                    WHERE levy_id = ?
                `, [levy.levy_id]);
                restoredMembers += 1;
                totalReclassified += paid;
            }

            await connection.commit();
            return res.json({
                success: true,
                restoredMembers,
                totalReclassified: Number(totalReclassified.toFixed(2)),
                message: `${restoredMembers} October Development Levy record(s) restored. ₦${totalReclassified.toFixed(2)} was reclassified to member Ordinary Savings.`
            });
        } catch (error) {
            await connection.rollback();
            if (error.status) return res.status(error.status).json({ success: false, message: error.message, code: error.code });
            console.error("October scheduled levy restoration error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to restore October Development Levy records." });
        } finally {
            connection.release();
        }
    });

router.get(
    "/receipts",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"),
    async (req, res) => {
        try {
            const search = String(req.query.search || "").trim();
            const like = `%${search}%`;
            const [receipts] = await pool.query(`
                SELECT r.receipt_id, r.receipt_no, r.receipt_date, r.amount,
                       r.external_reference, r.status, r.reversal_reason, r.reversed_at,
                       EXISTS (SELECT 1 FROM pending_member_deposits pd WHERE pd.receipt_id = r.receipt_id) AS has_pending_deposit,
                       m.member_id, m.membership_no,
                       CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name,
                       pm.name AS payment_method
                FROM receipts r
                LEFT JOIN members m ON m.member_id = r.member_id
                JOIN payment_methods pm ON pm.payment_method_id = r.payment_method_id
                WHERE (? = '' OR r.receipt_no LIKE ? OR r.external_reference LIKE ?
                    OR m.membership_no LIKE ? OR m.first_name LIKE ? OR m.last_name LIKE ?)
                  AND r.purpose = 'Member payment - automatic allocation'
                ORDER BY r.receipt_id DESC
                LIMIT 100
            `, [search, like, like, like, like, like]);

            let allocations = [];
            if (receipts.length) {
                const ids = receipts.map((receipt) => receipt.receipt_id);
                [allocations] = await pool.query(`
                    SELECT receipt_id, allocation_type, amount
                    FROM receipt_allocations
                    WHERE receipt_id IN (?)
                    ORDER BY allocation_id
                `, [ids]);
            }
            const allocationsByReceipt = new Map();
            for (const allocation of allocations) {
                if (!allocationsByReceipt.has(allocation.receipt_id)) allocationsByReceipt.set(allocation.receipt_id, []);
                allocationsByReceipt.get(allocation.receipt_id).push({
                    allocationType: allocation.allocation_type,
                    amount: Number(allocation.amount)
                });
            }

            return res.json({
                success: true,
                receipts: receipts.map((receipt) => ({
                    receiptId: receipt.receipt_id,
                    receiptNo: receipt.receipt_no,
                    receiptDate: receipt.receipt_date,
                    amount: Number(receipt.amount),
                    externalReference: receipt.external_reference,
                    status: receipt.status,
                    hasPendingDeposit: Boolean(receipt.has_pending_deposit),
                    reversalReason: receipt.reversal_reason,
                    reversedAt: receipt.reversed_at,
                    memberId: receipt.member_id,
                    membershipNo: receipt.membership_no,
                    memberName: receipt.member_name,
                    paymentMethod: receipt.payment_method,
                    allocations: allocationsByReceipt.get(receipt.receipt_id) || []
                }))
            });
        } catch (error) {
            console.error("Receipt history error:", error);
            return res.status(500).json({ success: false, message: "Unable to load receipt history." });
        }
    }
);

const reverseReceipt = async (req, res, execution = {}) => {

        const connection =
            execution.connection || await pool.getConnection();

        try {
            if (!execution.connection) await connection.beginTransaction();

            const receiptId =
                Number(req.params.receiptId);

            const {
                reason
            } = req.body;

            if (
                !receiptId ||
                !reason ||
                !String(reason).trim()
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Receipt ID and reversal reason are required."
                });
            }


            /*
            |--------------------------------------------------------------------------
            | 1. LOCK ORIGINAL RECEIPT
            |--------------------------------------------------------------------------
            */

            const [receiptRows] =
                await connection.query(
                    `
                    SELECT
                        receipt_id,
                        receipt_no,
                        member_id,
                        receipt_date,
                        amount,
                        status,
                        journal_id,
                        reversal_journal_id

                    FROM receipts

                    WHERE receipt_id = ?

                    FOR UPDATE
                    `,
                    [receiptId]
                );


            if (
                receiptRows.length === 0
            ) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Receipt not found."
                });
            }


            const receipt =
                receiptRows[0];


            if (
                receipt.status ===
                "reversed"
            ) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        "This receipt has already been reversed."
                });
            }


            if (
                receipt.status !==
                "posted"
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Only posted receipts can be reversed. Current status is ${receipt.status}.`
                });
            }


            if (
                !receipt.journal_id
            ) {
                throw new Error(
                    "Original receipt has no journal linked to it."
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 2. LOAD ORIGINAL JOURNAL
            |--------------------------------------------------------------------------
            */

            const [journalRows] =
                await connection.query(
                    `
                    SELECT
                        journal_id,
                        entry_date,
                        reference_no,
                        description,
                        status

                    FROM journal_entries

                    WHERE journal_id = ?

                    FOR UPDATE
                    `,
                    [receipt.journal_id]
                );


            if (
                journalRows.length === 0
            ) {
                throw new Error(
                    "Original journal was not found."
                );
            }


            const originalJournal =
                journalRows[0];


            /*
            |--------------------------------------------------------------------------
            | 3. CREATE REVERSAL JOURNAL HEADER
            |--------------------------------------------------------------------------
            */

            // Use the same database date for the period lock and journal, even across midnight.
            const [[{ postingDate }]] = await connection.query(
                "SELECT DATE_FORMAT(CURDATE(), '%Y-%m-%d') AS postingDate"
            );
            const [postingPeriods] = await connection.query(
                "SELECT period_id, status FROM cooperative_periods WHERE ? BETWEEN start_date AND end_date FOR UPDATE",
                [postingDate]
            );
            if (postingPeriods.length !== 1 || postingPeriods[0].status !== 'open') {
                await connection.rollback();
                return res.status(409).json({
                    success: false, code: 'RECEIPT_REVERSAL_PERIOD_INVALID',
                    message: 'The reversal date must fall within exactly one open cooperative period.'
                });
            }

            const reversalReference =
                `REV-${receipt.receipt_no}-${Date.now()}`;


            const [reversalJournalResult] =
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
                        created_by,
                        reversal_of_journal_id
                    )
                    VALUES
                    (
                        ?,
                        ?,
                        'receipt_reversal',
                        ?,
                        ?,
                        'draft',
                        ?,
                        ?
                    )
                    `,
                    [
                        postingDate,
                        reversalReference,
                        receipt.receipt_id,
                        `Reversal of receipt ${receipt.receipt_no}: ${String(reason).trim()}`,
                        req.user.userId,
                        receipt.journal_id
                    ]
                );


            const reversalJournalId =
                reversalJournalResult.insertId;


            /*
            |--------------------------------------------------------------------------
            | 4. REVERSE ORIGINAL JOURNAL LINES
            |--------------------------------------------------------------------------
            */

            const [originalLines] =
                await connection.query(
                    `
                    SELECT
                        account_id,
                        member_id,
                        description,
                        debit,
                        credit

                    FROM journal_line_items

                    WHERE journal_id = ?

                    ORDER BY line_id
                    `,
                    [receipt.journal_id]
                );


            if (
                originalLines.length === 0
            ) {
                throw new Error(
                    "Original journal has no journal lines."
                );
            }


            for (
                const line of
                originalLines
            ) {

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
                        ?, ?
                    )
                    `,
                    [
                        reversalJournalId,
                        line.account_id,
                        line.member_id,

                        `Reversal: ${line.description || receipt.receipt_no}`,

                        Number(
                            line.credit || 0
                        ),

                        Number(
                            line.debit || 0
                        )
                    ]
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 5. LOAD RECEIPT ALLOCATIONS
            |--------------------------------------------------------------------------
            */

            const [allocationRows] =
                await connection.query(
                    `
                    SELECT
                        allocation_id,
                        allocation_type,
                        member_account_id,
                        financing_id,
                        levy_id,
                        business_id,
                        onboarding_charge_id,
                        amount

                    FROM receipt_allocations

                    WHERE receipt_id = ?

                    ORDER BY allocation_id DESC

                    FOR UPDATE
                    `,
                    [receiptId]
                );


            /*
            |--------------------------------------------------------------------------
            | 6. REVERSE MEMBER SAVINGS / SHARE LEDGER
            |--------------------------------------------------------------------------
            */

            for (
                const allocation of
                allocationRows
            ) {

                if (
                    [
                        "savings",
                        "target_savings",
                        "shares"
                    ].includes(
                        allocation.allocation_type
                    ) &&
                    allocation.member_account_id
                ) {

                    await postLedgerEntries(connection, [{accountId: allocation.member_account_id, direction: "debit", amount: allocation.amount, reference: reversalReference, sourceType: "receipt_reversal", sourceId: receiptId, narration: `Reversal of receipt ${receipt.receipt_no}`}]);
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 7. REVERSE LOAN INSTALLMENT PAYMENTS
            |--------------------------------------------------------------------------
            */

            const [loanPaymentRows] =
                await connection.query(
                    `
                    SELECT
                        ip.installment_payment_id,
                        ip.installment_id,
                        ip.amount,
                        ra.financing_id

                    FROM installment_payments ip

                    JOIN receipt_allocations ra
                        ON ra.allocation_id =
                           ip.receipt_allocation_id

                    WHERE ra.receipt_id = ?

                    ORDER BY
                        ip.installment_payment_id DESC

                    FOR UPDATE
                    `,
                    [receiptId]
                );


            const affectedFinancingIds =
                new Set();


            for (
                const payment of
                loanPaymentRows
            ) {

                const [installmentRows] =
                    await connection.query(
                        `
                        SELECT
                            installment_id,
                            financing_id,
                            total_due,
                            amount_paid

                        FROM financing_installments

                        WHERE installment_id = ?

                        FOR UPDATE
                        `,
                        [payment.installment_id]
                    );


                if (
                    installmentRows.length === 0
                ) {
                    throw new Error(
                        `Loan installment ${payment.installment_id} was not found.`
                    );
                }


                const installment =
                    installmentRows[0];


                const newAmountPaid =
                    Math.max(
                        0,
                        Number(
                            (
                                Number(
                                    installment.amount_paid
                                ) -
                                Number(
                                    payment.amount
                                )
                            ).toFixed(2)
                        )
                    );


                let newStatus;

                if (
                    newAmountPaid <= 0.009
                ) {
                    newStatus =
                        "pending";

                } else if (
                    newAmountPaid >=
                    Number(
                        installment.total_due
                    )
                ) {
                    newStatus =
                        "paid";

                } else {
                    newStatus =
                        "partially_paid";
                }


                await connection.query(
                    `
                    UPDATE financing_installments

                    SET
                        amount_paid = ?,
                        status = ?,

                        paid_date =
                            CASE
                                WHEN ? = 'paid'
                                THEN paid_date
                                ELSE NULL
                            END

                    WHERE installment_id = ?
                    `,
                    [
                        newAmountPaid,
                        newStatus,
                        newStatus,
                        payment.installment_id
                    ]
                );


                affectedFinancingIds.add(
                    installment.financing_id
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 8. REOPEN AFFECTED LOAN ACCOUNTS IF NECESSARY
            |--------------------------------------------------------------------------
            */

            for (
                const financingId of
                affectedFinancingIds
            ) {

                const [balanceRows] =
                    await connection.query(
                        `
                        SELECT
                            COALESCE(
                                SUM(
                                    total_due -
                                    amount_paid
                                ),
                                0
                            ) AS outstanding

                        FROM financing_installments

                        WHERE financing_id = ?
                        `,
                        [financingId]
                    );


                const outstanding =
                    Number(
                        balanceRows[0]
                            ?.outstanding || 0
                    );


                if (
                    outstanding > 0.009
                ) {

                    await connection.query(
                        `
                        UPDATE financing_accounts

                        SET status = 'active'

                        WHERE financing_id = ?
                        `,
                        [financingId]
                    );
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 9. REVERSE BUSINESS INSTALLMENT PAYMENTS
            |--------------------------------------------------------------------------
            */

            const [businessPaymentRows] =
                await connection.query(
                    `
                    SELECT
                        bip.business_installment_payment_id,
                        bip.business_installment_id,
                        bip.amount,
                        ra.business_id

                    FROM business_installment_payments bip

                    JOIN receipt_allocations ra
                        ON ra.allocation_id =
                           bip.receipt_allocation_id

                    WHERE ra.receipt_id = ?

                    ORDER BY
                        bip.business_installment_payment_id DESC

                    FOR UPDATE
                    `,
                    [receiptId]
                );


            const affectedBusinessIds =
                new Set();


            for (
                const payment of
                businessPaymentRows
            ) {

                const [installmentRows] =
                    await connection.query(
                        `
                        SELECT
                            business_installment_id,
                            business_id,
                            due_date,
                            amount_due,
                            amount_paid

                        FROM business_installments

                        WHERE business_installment_id = ?

                        FOR UPDATE
                        `,
                        [
                            payment
                                .business_installment_id
                        ]
                    );


                if (
                    installmentRows.length === 0
                ) {
                    throw new Error(
                        `Business installment ${payment.business_installment_id} was not found.`
                    );
                }


                const installment =
                    installmentRows[0];


                const newAmountPaid =
                    Math.max(
                        0,
                        Number(
                            (
                                Number(
                                    installment.amount_paid
                                ) -
                                Number(
                                    payment.amount
                                )
                            ).toFixed(2)
                        )
                    );


                let newStatus;

                if (
                    newAmountPaid <= 0.009
                ) {
                    newStatus =
                        "pending";

                } else if (
                    newAmountPaid >=
                    Number(
                        installment.amount_due
                    )
                ) {
                    newStatus =
                        "paid";

                } else {
                    newStatus =
                        new Date(installment.due_date) <
                        new Date()
                            ? "overdue"
                            : "partially_paid";
                }

                if (
                    newAmountPaid <= 0.009 &&
                    new Date(installment.due_date) <
                    new Date()
                ) {
                    newStatus = "overdue";
                }


                await connection.query(
                    `
                    UPDATE business_installments

                    SET
                        amount_paid = ?,
                        status = ?,

                        paid_date =
                            CASE
                                WHEN ? = 'paid'
                                THEN paid_date
                                ELSE NULL
                            END

                    WHERE business_installment_id = ?
                    `,
                    [
                        newAmountPaid,
                        newStatus,
                        newStatus,

                        payment
                            .business_installment_id
                    ]
                );


                affectedBusinessIds.add(
                    installment.business_id
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 10. RECOMPUTE BUSINESS TOTALS
            |--------------------------------------------------------------------------
            */

            for (
                const businessId of
                affectedBusinessIds
            ) {

                const [businessSummaryRows] =
                    await connection.query(
                        `
                        SELECT
                            MAX(bt.business_type) AS business_type,

                            COALESCE(
                                SUM(amount_paid),
                                0
                            ) AS total_paid,

                            COALESCE(
                                SUM(
                                    amount_due -
                                    amount_paid
                                ),
                                0
                            ) AS outstanding

                            ,

                            SUM(
                                CASE
                                    WHEN bi.due_date < CURDATE()
                                     AND bi.amount_paid < bi.amount_due
                                    THEN 1
                                    ELSE 0
                                END
                            ) AS overdue_count

                        FROM business_installments bi

                        JOIN business_transactions bt
                            ON bt.business_id = bi.business_id

                        WHERE bi.business_id = ?
                        `,
                        [businessId]
                    );


                const totalPaid =
                    Number(
                        businessSummaryRows[0]
                            ?.total_paid || 0
                    );

                const outstanding =
                    Number(
                        businessSummaryRows[0]
                            ?.outstanding || 0
                    );

                const isExternal =
                    businessSummaryRows[0]
                        ?.business_type ===
                    "external";

                const overdueCount =
                    Number(
                        businessSummaryRows[0]
                            ?.overdue_count || 0
                    );


                await connection.query(
                    `
                    UPDATE business_transactions

                    SET
                        total_paid = ?,
                        status = ?

                    WHERE business_id = ?
                    `,
                    [
                        totalPaid,

                        outstanding <= 0.009
                            ? "fully_paid"
                            : isExternal &&
                              overdueCount > 0
                                ? "defaulted"
                                : "active",

                        businessId
                    ]
                );
            }


            /*
            |--------------------------------------------------------------------------
            | 11. REVERSE DEVELOPMENT LEVY PAYMENTS
            |--------------------------------------------------------------------------
            */

            for (
                const allocation of
                allocationRows
            ) {

                if (
                    allocation.allocation_type ===
                        "development_levy" &&
                    allocation.levy_id
                ) {

                    const [levyRows] =
                        await connection.query(
                            `
                            SELECT
                                development_levy_due,
                                development_levy_paid

                            FROM member_monthly_levies

                            WHERE levy_id = ?

                            FOR UPDATE
                            `,
                            [allocation.levy_id]
                        );


                    if (
                        levyRows.length > 0
                    ) {

                        const levy =
                            levyRows[0];


                        const newPaid =
                            Math.max(
                                0,
                                Number(
                                    (
                                        Number(
                                            levy.development_levy_paid
                                        ) -
                                        Number(
                                            allocation.amount
                                        )
                                    ).toFixed(2)
                                )
                            );


                        let levyStatus;

                        if (
                            newPaid <= 0.009
                        ) {
                            levyStatus =
                                "unpaid";

                        } else if (
                            newPaid >=
                            Number(
                                levy.development_levy_due
                            )
                        ) {
                            levyStatus =
                                "paid";

                        } else {
                            levyStatus =
                                "partially_paid";
                        }


                        await connection.query(
                            `
                            UPDATE member_monthly_levies

                            SET
                                development_levy_paid = ?,
                                status = ?,

                                paid_date =
                                    CASE
                                        WHEN ? = 'paid'
                                        THEN paid_date
                                        ELSE NULL
                                    END

                            WHERE levy_id = ?
                            `,
                            [
                                newPaid,
                                levyStatus,
                                levyStatus,
                                allocation.levy_id
                            ]
                        );
                    }
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 12. REVERSE Fisebililah/Fine
            |--------------------------------------------------------------------------
            */

            const feasibilityAllocation =
                allocationRows.find(
                    allocation =>
                        allocation
                            .allocation_type ===
                        "feasibility_levy"
                );


            if (
                feasibilityAllocation
            ) {

                const [periodFeeRows] =
                    await connection.query(
                        `
                        SELECT
                            member_period_fee_id,
                            feasibility_fee_due,
                            feasibility_fee_paid

                        FROM member_period_fees

                        WHERE member_id = ?

                          AND first_payment_date =
                              DATE(?)

                        ORDER BY
                            member_period_fee_id DESC

                        LIMIT 1

                        FOR UPDATE
                        `,
                        [
                            receipt.member_id,
                            receipt.receipt_date
                        ]
                    );


                if (
                    periodFeeRows.length > 0
                ) {

                    const periodFee =
                        periodFeeRows[0];


                    const newPaid =
                        Math.max(
                            0,
                            Number(
                                (
                                    Number(
                                        periodFee
                                            .feasibility_fee_paid
                                    ) -
                                    Number(
                                        feasibilityAllocation
                                            .amount
                                    )
                                ).toFixed(2)
                            )
                        );


                    await connection.query(
                        `
                        UPDATE member_period_fees

                        SET
                            feasibility_fee_paid = ?,

                            status =
                                CASE
                                    WHEN ? <= 0
                                    THEN 'not_triggered'

                                    WHEN ? <
                                         feasibility_fee_due
                                    THEN 'partially_paid'

                                    ELSE 'paid'
                                END

                        WHERE member_period_fee_id = ?
                        `,
                        [
                            newPaid,
                            newPaid,
                            newPaid,

                            periodFee
                                .member_period_fee_id
                        ]
                    );
                }
            }


            /*
            |--------------------------------------------------------------------------
            | 13. REVERSE ONBOARDING CHARGES
            |--------------------------------------------------------------------------
            */

            for (
                const allocation of
                allocationRows
            ) {

                if (
                    allocation
                        .onboarding_charge_id
                ) {

                    const [chargeRows] =
                        await connection.query(
                            `
                            SELECT
                                amount_due,
                                amount_paid

                            FROM member_onboarding_charges

                            WHERE onboarding_charge_id = ?

                            FOR UPDATE
                            `,
                            [
                                allocation
                                    .onboarding_charge_id
                            ]
                        );


                    if (
                        chargeRows.length > 0
                    ) {

                        const charge =
                            chargeRows[0];


                        const newPaid =
                            Math.max(
                                0,
                                Number(
                                    (
                                        Number(
                                            charge.amount_paid
                                        ) -
                                        Number(
                                            allocation.amount
                                        )
                                    ).toFixed(2)
                                )
                            );


                        let chargeStatus;

                        if (
                            newPaid <= 0.009
                        ) {
                            chargeStatus =
                                "unpaid";

                        } else if (
                            newPaid >=
                            Number(
                                charge.amount_due
                            )
                        ) {
                            chargeStatus =
                                "paid";

                        } else {
                            chargeStatus =
                                "partially_paid";
                        }


                        await connection.query(
                            `
                            UPDATE member_onboarding_charges

                            SET
                                amount_paid = ?,
                                status = ?,

                                paid_date =
                                    CASE
                                        WHEN ? = 'paid'
                                        THEN paid_date
                                        ELSE NULL
                                    END

                            WHERE onboarding_charge_id = ?
                            `,
                            [
                                newPaid,
                                chargeStatus,
                                chargeStatus,

                                allocation
                                    .onboarding_charge_id
                            ]
                        );
                    }
                }
            }


            /*
            |--------------------------------------------------------------------------
            | Reverse any repayments made against uploaded opening liabilities.
            |--------------------------------------------------------------------------
            */

            await connection.query(`
                UPDATE member_opening_liability_repayments
                SET reversed_at = NOW(), reversed_by = ?
                WHERE receipt_id = ? AND reversed_at IS NULL
            `, [req.user.userId, receiptId]);


            /*
            |--------------------------------------------------------------------------
            | 14. POST REVERSAL JOURNAL
            |--------------------------------------------------------------------------
            */

            await connection.query(
                `CALL sp_post_journal(?, ?)`,
                [
                    reversalJournalId,
                    req.user.userId
                ]
            );


            /*
            |--------------------------------------------------------------------------
            | 15. MARK ORIGINAL JOURNAL REVERSED
            |--------------------------------------------------------------------------
            */

            // Both journal events stay posted: the linked reversal offsets the original.
            // Excluding the original from posted-only reports would count the reversal twice.


            /*
            |--------------------------------------------------------------------------
            | 16. MARK RECEIPT REVERSED
            |--------------------------------------------------------------------------
            */

            await connection.query(
                `
                UPDATE receipts

                SET
                    status = 'reversed',
                    reversed_at = NOW(),
                    reversed_by = ?,
                    reversal_reason = ?,
                    reversal_journal_id = ?

                WHERE receipt_id = ?
                `,
                [
                    req.user.userId,
                    String(reason).trim(),
                    reversalJournalId,
                    receiptId
                ]
            );

            // Return a reversed two-stage deposit to the member for a fresh allocation.
            await connection.query(`
                UPDATE pending_member_deposits pd JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date
                SET pd.status = 'awaiting_member',
                    loan_payment = 0.00, ${await pendingLoanResetSql(connection)}business_payment = 0.00,
                    target_savings = 0.00, ordinary_savings = 0.00,
                    member_authorized_at = NULL, posted_at = NULL, allocation_due_at = ${periodDeadlineSql('cp.end_date')}
                WHERE pd.receipt_id = ? AND pd.status = 'posted'
            `, [receiptId]);


            if (!execution.connection) await connection.commit();


            return res.json({
                success: true,

                message:
                    "Receipt reversed successfully.",

                reversal: {
                    receiptId:
                        receipt.receipt_id,

                    receiptNo:
                        receipt.receipt_no,

                    amount:
                        Number(
                            receipt.amount
                        ),

                    originalJournalId:
                        receipt.journal_id,

                    reversalJournalId,

                    reversalReference,

                    reason:
                        String(reason).trim(),

                    status:
                        "reversed"
                }
            });


        } catch (error) {

            await connection.rollback();
            if (error.status) return res.status(error.status).json({ success: false, message: error.message, code: error.code });

            console.error(
                "Receipt reversal error:",
                error
            );

            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to reverse receipt."
            });

        } finally {

            if (!execution.connection) connection.release();
        }
    };
router.post("/:receiptId/reverse", authenticateToken, requireRole("Super Administrator", "Financial Secretary"), reverseReceipt);
router.post("/receipts/:receiptId/reopen-allocation", authenticateToken,
    requireRole("Super Administrator", "Financial Secretary"), async (req, res) => {
        const connection = await pool.getConnection();
        try {
            await connection.beginTransaction();
            const receiptId = Number(req.params.receiptId);
            const [rows] = await connection.query(`
                SELECT r.status AS receipt_status, pd.pending_deposit_id, pd.status AS deposit_status, DATE_FORMAT(pd.payment_date,'%Y-%m-%d') AS payment_date
                FROM receipts r
                LEFT JOIN pending_member_deposits pd ON pd.receipt_id = r.receipt_id
                WHERE r.receipt_id = ?
                FOR UPDATE
            `, [receiptId]);
            const linkedDeposit = rows[0];
            if (!linkedDeposit) {
                await connection.rollback();
                return res.status(404).json({ success: false, message: "Receipt not found." });
            }
            if (linkedDeposit.receipt_status !== "reversed") {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "Only a reversed receipt can be returned for member reallocation." });
            }
            if (!linkedDeposit.pending_deposit_id) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "This receipt has no linked member deposit to reopen." });
            }
            if (linkedDeposit.deposit_status === "awaiting_member") {
                await connection.rollback();
                return res.json({ success: true, message: "This deposit is already available to the member for reallocation." });
            }
            if (linkedDeposit.deposit_status !== "posted") {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "The linked deposit is not in a state that can be reopened." });
            }
            const allocationPeriod = await lockDepositPeriod(connection,linkedDeposit.payment_date);
            await connection.query(`
                UPDATE pending_member_deposits
                SET status = 'awaiting_member', loan_payment = 0.00, ${await pendingLoanResetSql(connection)}business_payment = 0.00,
                    target_savings = 0.00, ordinary_savings = 0.00,
                    member_authorized_at = NULL, posted_at = NULL, allocation_due_at = ?
                WHERE pending_deposit_id = ?
            `, [allocationPeriod.allocation_deadline,linkedDeposit.pending_deposit_id]);
            await connection.commit();
            return res.json({ success: true, message: "The reversed deposit is now available to the member for reallocation." });
        } catch (error) {
            await connection.rollback();
            console.error("Reopen reversed member allocation error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to return this deposit for reallocation." });
        } finally {
            connection.release();
        }
    });

router.post('/pending-deposits/:id/top-ups',authenticateToken,requireRole('Super Administrator','Manager','Accountant','Cashier','Financial Secretary'),async(req,res)=>{
 const c=await pool.getConnection();try{
  const id=Number(req.params.id),amount=String(req.body.totalAmount||''),date=String(req.body.paymentDate||''),reference=String(req.body.externalReference||'').trim();
  if(!id||!/^\d{4}-\d{2}-\d{2}$/.test(date)||!reference||reference.length>150||!/^\d+(?:\.\d{1,2})?$/.test(amount)||Number(amount)<=0)return res.status(400).json({success:false,message:'Enter a positive top-up, actual payment date and payment reference.'});
  await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();
  const [[parent]]=await c.query("SELECT member_id,DATE_FORMAT(payment_date,'%Y-%m-%d') AS day FROM pending_member_deposits WHERE pending_deposit_id=?",[id]);if(!parent)throw new Error('Parent deposit not found.');await lockMembers(c,[parent.member_id]);
  const first=await lockDepositPeriod(c,parent.day),period=await lockDepositPeriod(c,date);if(first.period_id!==period.period_id||date<parent.day)throw Object.assign(new Error('Top-up must be in the same cooperative period and not predate the original payment.'),{status:409});
  const topology=await topups.links(c);if(topology.has(id))throw Object.assign(new Error('Add the top-up to original deposit '+topology.get(id)+', not to an existing top-up.'),{status:409});
  const data={totalAmount:Number(amount),paymentDate:date,externalReference:reference,paymentMethodId:Number(req.body.paymentMethodId),bankAccountId:req.body.bankAccountId?Number(req.body.bankAccountId):null};
  const [duplicates]=await c.query("SELECT pending_deposit_id FROM pending_member_deposits WHERE member_id=? AND payment_date=? AND amount=? AND external_reference=? AND status<>'cancelled' LIMIT 1",[parent.member_id,date,amount,reference]);if(duplicates.length)throw Object.assign(new Error('This top-up is already recorded. Refresh the payment list.'),{status:409});
  const {preview}=await topups.previewTopup(c,id,data,postMemberPayment,req.user.userId);
  const [inserted]=await c.query("INSERT INTO pending_member_deposits(member_id,payment_method_id,bank_account_id,payment_date,amount,protected_amount,distributable_amount,compulsory_allocations,external_reference,allocation_due_at,confirmed_by,status) VALUES(?,?,?,?,?,?,?,?,?,?,?,'awaiting_member')",[parent.member_id,data.paymentMethodId,data.bankAccountId,date,amount,preview.protectedAmount,preview.distributableAmount,JSON.stringify(preview.allocations),reference,period.allocation_deadline,req.user.userId]);
  await c.query('INSERT INTO pending_deposit_topups(pending_deposit_id,parent_deposit_id,linked_by) VALUES(?,?,?)',[inserted.insertId,id,req.user.userId]);
  await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,after_data) VALUES(?,'link_deposit_topup','pending_member_deposit',?,?)",[req.user.userId,inserted.insertId,JSON.stringify({parentDepositId:id,...data,preview})]);await c.commit();return res.status(201).json({success:true,message:'Top-up linked for combined member allocation. Each payment retains its date and reference.',pendingDepositId:inserted.insertId});
 }catch(e){await c.rollback();return res.status(e.code==='ER_NO_SUCH_TABLE'?503:e.status||500).json({success:false,message:e.code==='ER_NO_SUCH_TABLE'?'Install migration 040 before linking top-ups.':e.message});}finally{c.release();}
});

router.post("/pending-deposits", authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Cashier"), async (req, res) => {
    try {
        const memberId = Number(req.body.memberId);
        const paymentMethodId = Number(req.body.paymentMethodId);
        const bankAccountId = req.body.bankAccountId ? Number(req.body.bankAccountId) : null;
        const amount = Number(req.body.totalAmount);
        const paymentDate = String(req.body.paymentDate || "");
        if (!memberId || !paymentMethodId || !paymentDate || !Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ success: false, message: "Member, payment method, date and a positive amount are required." });
        }
        let previewStatus = 200;
        let previewBody;
        const previewResponse = { status(code) { previewStatus = code; return this; }, json(body) { previewBody = body; return this; } };
        await postMemberPayment({ ...req, body: {
            memberId, paymentMethodId, bankAccountId, paymentDate, totalAmount: amount,
            externalReference: String(req.body.externalReference || "").trim() || null,
            instructions: {}, disableStandingInstruction: true, previewOnly: true
        } }, previewResponse);
        if (previewStatus >= 400 || !previewBody?.success) {
            return res.status(previewStatus).json(previewBody || { success: false, message: "Unable to calculate compulsory deductions." });
        }
        const preview = previewBody.preview;
        const connection=await pool.getConnection();
        let result;
        try {
            await connection.beginTransaction();
            const allocationPeriod = await lockDepositPeriod(connection,paymentDate);
            const [inserted] = await connection.query(`INSERT INTO pending_member_deposits
            (member_id, payment_method_id, bank_account_id, payment_date, amount,
             protected_amount, distributable_amount, compulsory_allocations,
             external_reference, allocation_due_at, confirmed_by)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [memberId, paymentMethodId, bankAccountId, paymentDate, amount,
            preview.protectedAmount, preview.distributableAmount, JSON.stringify(preview.allocations),
            String(req.body.externalReference || "").trim() || null, allocationPeriod.allocation_deadline, req.user.userId]);
            result = inserted;
            await connection.query(`UPDATE pending_member_deposits SET status='ready_to_post',member_authorized_at=NULL
                WHERE pending_deposit_id=? AND distributable_amount=0`,[inserted.insertId]);
            await connection.commit();
        } catch(error) { await connection.rollback(); throw error; }
        finally { connection.release(); }
        return res.status(201).json({ success: true, message: preview.distributableAmount === 0 ? "All funds reserved for compulsory obligations. Ready for staff posting; no member allocation is required." : `Compulsory deductions of NGN ${preview.protectedAmount.toFixed(2)} reserved. NGN ${preview.distributableAmount.toFixed(2)} sent to the member for allocation.`, pendingDepositId: result.insertId, preview });
    } catch (error) {
        console.error("Pending deposit confirmation error:", error);
        return res.status(500).json({ success: false, message: error.message || "Unable to confirm the deposit." });
    }
});

router.get("/pending-deposits", authenticateToken,
    requireRole("Super Administrator", "Financial Secretary", "Manager", "Accountant", "Cashier"), async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT pd.*, UNIX_TIMESTAMP(DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR))*1000 AS automatic_at_ms,
            UNIX_TIMESTAMP(${periodDeadlineSql('cp.end_date')})*1000 AS period_deadline_ms,
            NOW()>=DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR) AS automatic_eligible,
            (SELECT MAX(a.created_at) FROM audit_logs a WHERE a.entity_type='pending_member_deposit' AND a.entity_id=pd.pending_deposit_id AND a.action='auto_allocate_failed') AS last_auto_failure,
            m.membership_no,
            CONCAT(m.first_name, ' ', m.last_name) AS member_name, pm.name AS payment_method,
            pm.code AS payment_method_code
            FROM pending_member_deposits pd LEFT JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date JOIN members m ON m.member_id = pd.member_id
            JOIN payment_methods pm ON pm.payment_method_id = pd.payment_method_id
            WHERE pd.status IN ('awaiting_member', 'ready_to_post', 'processing')
            ORDER BY pd.confirmed_at DESC`);
        const prepared=new Map();for(const row of rows)prepared.set(row.pending_deposit_id,await isAutomaticPrepared(pool,row));
        return res.json({ success: true, deposits: rows.map(row => ({
            automaticPrepared:prepared.get(row.pending_deposit_id),pendingDepositId: row.pending_deposit_id, memberId: row.member_id,
            membershipNo: row.membership_no, memberName: row.member_name,
            paymentMethodId: row.payment_method_id, paymentMethod: row.payment_method, paymentMethodCode: row.payment_method_code,
            bankAccountId: row.bank_account_id, paymentDate: row.payment_date,
            amount: Number(row.amount), protectedAmount: Number(row.protected_amount),
            distributableAmount: Number(row.distributable_amount), compulsoryAllocations: row.compulsory_allocations,
            externalReference: row.external_reference,
            loanPayment: Number(row.loan_payment), compassionLoanPayment: Number(row.compassion_loan_payment || 0), loanAllocationMode: row.loan_allocation_mode || "combined", externalBusinessPayment:Number(row.external_business_payment||0),businessPayment: Number(row.business_payment),
            targetSavings: Number(row.target_savings), ordinarySavings: Number(row.ordinary_savings),
            status: row.status, allocationDueAt: new Date(Number(row.period_deadline_ms)).toISOString(), automaticAllocationAt: new Date(Number(row.automatic_at_ms)).toISOString(), automaticEligible: Boolean(row.automatic_eligible), automaticReviewRequired: row.status==='awaiting_member' && Boolean(row.last_auto_failure)
        })) });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load pending deposits." });
    }
});

// Keep existing preview and posting access. Editing a system suggestion uses finance approval roles.
function authorizeStaffAllocation(req, res, next) {
    if (req.body?.staffAllocation === undefined) return next();
    if (!req.body.staffAllocation || typeof req.body.staffAllocation !== "object" || Array.isArray(req.body.staffAllocation)) {
        return res.status(400).json({ success: false, message: "Enter valid allocation amounts." });
    }
    return requireRole("Super Administrator", "Financial Secretary")(req, res, next);
}

router.post("/pending-deposits/:pendingDepositId/preview-allocation", authenticateToken,
    requireRole("Super Administrator", "Financial Secretary", "Manager", "Accountant", "Cashier"), authorizeStaffAllocation, async (req, res) => {
        try {
            const pendingDepositId = Number(req.params.pendingDepositId);
            const [rows] = await pool.query(`
                SELECT pd.*, m.membership_no,
                       DATE_FORMAT(pd.payment_date, '%Y-%m-%d') AS normalized_payment_date
                FROM pending_member_deposits pd
                JOIN members m ON m.member_id = pd.member_id
                WHERE pd.pending_deposit_id = ?
                LIMIT 1
            `, [pendingDepositId]);
            const deposit = rows[0];
            if (!deposit) return res.status(404).json({ success: false, message: "Pending deposit not found." });
            if (!["awaiting_member", "ready_to_post"].includes(deposit.status)) return res.status(409).json({ success: false, message: "This deposit cannot be previewed while it is being posted." });

            const compulsory = typeof deposit.compulsory_allocations === "string"
                ? JSON.parse(deposit.compulsory_allocations || "{}")
                : (deposit.compulsory_allocations || {});
            const automaticPrepared = await isAutomaticPrepared(pool, deposit);
            const edited = req.body?.staffAllocation !== undefined;
            if (edited && !automaticPrepared) {
                return res.status(409).json({ success: false, code: "AUTO_REVIEW_REQUIRED", message: "This deposit no longer has an editable system suggestion." });
            }
            const fullInstructions = edited
                ? staffAllocationInstructions(deposit, req.body.staffAllocation)
                : pendingDepositInstructions(deposit, compulsory);
            let previewStatus = 200;
            let previewBody;
            const previewResponse = {
                status(code) { previewStatus = code; return this; },
                json(body) { previewBody = body; return this; }
            };
            await postMemberPayment({ ...req, body: {
                memberId: deposit.member_id,
                paymentMethodId: deposit.payment_method_id,
                bankAccountId: deposit.bank_account_id,
                paymentDate: deposit.normalized_payment_date,
                totalAmount: Number(deposit.amount),
                externalReference: deposit.external_reference,
                instructions: fullInstructions,
                scheduledAllocationOverride: true,
                disableStandingInstruction: true,
                previewOnly: true
            } }, previewResponse,{automaticAllocation:automaticPrepared && !edited});
            if (previewStatus >= 400 || !previewBody?.success) return res.status(previewStatus).json(previewBody || { success: false, message: "Unable to preview this allocation." });

            const allocations = previewBody.preview.allocations || {};
            const requested = Object.fromEntries(["loanPayment","compassionLoanPayment","businessPayment","externalBusinessPayment","targetSavings","ordinarySavings"].map(key=>[key,fullInstructions[key]]));
            const applied = {
                loanPayment: fullInstructions.loanAllocationMode === "combined" ? Number((Number(allocations.normalLoan || 0) + Number(allocations.compassionLoan || 0)).toFixed(2)) : Number(allocations.normalLoan || 0),
                compassionLoanPayment: fullInstructions.loanAllocationMode === "combined" ? 0 : Number(allocations.compassionLoan || 0),
                externalBusinessPayment:Number(allocations.externalBusiness||0),businessPayment: Number(allocations.internalBusiness || 0),
                targetSavings: Number(allocations.targetSavings || 0),
                ordinarySavings: Number(allocations.ordinarySavings || 0)
            };
            const issues = [...loanAllocationIssues(fullInstructions, allocations),...(previewBody.preview.monthlyDebtIssues||[])];
            if(applied.externalBusinessPayment+0.009<requested.externalBusinessPayment)issues.push("External loan/business repayment cannot be fully applied.");

            if (applied.businessPayment + 0.009 < requested.businessPayment) issues.push(`Internal business repayment requested ${requested.businessPayment.toFixed(2)} but only ${applied.businessPayment.toFixed(2)} can be applied.`);
            if (applied.targetSavings + 0.009 < requested.targetSavings) issues.push(`Iléya or Ramadan savings requested ${requested.targetSavings.toFixed(2)} but only ${applied.targetSavings.toFixed(2)} can be applied.`);

            if (edited) issues.push(...staffAllocationIssues(fullInstructions, compulsory, allocations));
            return res.json({ success: true, valid: issues.length === 0, issues, requested, applied,
                ...(edited ? { staffAllocation: requested, reviewDigest: staffAllocationDigest(deposit, fullInstructions) } : {}), loanAllocationMode: fullInstructions.loanAllocationMode,
                compulsoryAmount: Number(deposit.protected_amount), distributableAmount: Number(deposit.distributable_amount),
                membershipNo: deposit.membership_no });
        } catch (error) {
            console.error("Pending deposit allocation preview error:", error);
            return res.status(error.status || 500).json({ success: false, code: error.code, message: error.message || "Unable to preview this allocation." });
        }
    });

router.post('/pending-deposits/:pendingDepositId/prepare-automatic-allocation',authenticateToken,
 requireRole('Super Administrator','Financial Secretary','Manager','Accountant','Cashier'),async(req,res)=>{
  try{const result=await prepareAutomaticAllocation({pool,id:Number(req.params.pendingDepositId),postPayment:postMemberPayment,actorId:req.user.userId});
   if(result.skipped)return res.status(409).json({success:false,message:'This deposit is not eligible for automatic preparation. Refresh its current status.'});
   return res.json(result);
  }catch(e){return res.status(e.status||422).json({success:false,code:e.code,message:e.message||'Unable to prepare automatic allocation.'});}
 });

router.post("/pending-deposits/:pendingDepositId/finalize", authenticateToken,
    requireRole("Super Administrator", "Financial Secretary", "Manager", "Accountant", "Cashier"), authorizeStaffAllocation, async (req, res) => {
        try {
            const result = await finalizePendingDeposit({ pool, id: Number(req.params.pendingDepositId), postPayment: postMemberPayment, actorId: req.user.userId, staffAllocation: req.body?.staffAllocation, reviewDigest: req.body?.reviewDigest });
            if (result.skipped) return res.status(409).json({success:false,message:"The deposit must be member-authorized and not already posted."});
            return res.status(201).json({success:true,message:"Reviewed allocation posted successfully.",receipt:result.receipt});
        } catch(error) {
            if (error.code === "ALLOCATION_MISMATCH") await pool.query("UPDATE pending_member_deposits SET status='awaiting_member',member_authorized_at=NULL WHERE pending_deposit_id=? AND status='ready_to_post'", [Number(req.params.pendingDepositId)]);
            return res.status(error.status || 500).json({success:false,code:error.code,message:error.message || "Unable to finalize the deposit."});
        }
    });

router.post("/automatic-allocation/run", automaticAllocatorAuth, async (req,res) => {
    try {
        const result=await runAutomaticBatch({pool,postPayment:postMemberPayment,dryRun:!req.user.automation && req.body?.dryRun===true});
        const summary={success:true,posted:result.posted,prepared:result.prepared,failed:result.failed,attempted:result.results.length,remaining:result.remaining,policy:result.policy};
        return res.json(req.user.automation?summary:{...summary,results:result.results});
    } catch { return res.status(500).json({success:false,message:"Automatic allocation could not complete. Deposits remain available for retry or review."}); }
});

/*
|--------------------------------------------------------------------------
| COLLECTION PAYMENT OPTIONS
|--------------------------------------------------------------------------
|
| GET /api/collections/payment-options
|
| Supplies frontend dropdowns for:
| - payment methods
| - cooperative bank accounts
|
*/

router.get(
    "/payment-options",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant",
        "Cashier",
        "Financial Secretary"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {

            const memberCollections = req.query.memberCollections === "1";
            await pool.query("INSERT IGNORE INTO payment_methods (code, name, is_active) VALUES ('BANK_SCHEDULE', 'Scheduled Bank Deduction', TRUE)");

            const [paymentMethods] =
                await connection.query(
                    `
                    SELECT
                        payment_method_id,
                        code,
                        name

                    FROM payment_methods

                    WHERE is_active = TRUE
                      AND ((? = 1 AND code IN ('BANK', 'BANK_SCHEDULE'))
                        OR (? = 0 AND code <> 'BANK_SCHEDULE'))

                    ORDER BY
                        payment_method_id
                    `,
                    [memberCollections ? 1 : 0, memberCollections ? 1 : 0]
                );


            const [bankAccounts] =
                await connection.query(
                    `
                    SELECT
                        bank_account_id,
                        bank_name,
                        account_name,
                        account_number

                    FROM bank_accounts

                    WHERE is_active = TRUE

                    ORDER BY
                        bank_name,
                        account_number
                    `
                );


            return res.json({
                success: true,

                paymentOptions: {

                    paymentMethods:
                        paymentMethods.map(
                            method => ({
                                paymentMethodId:
                                    method.payment_method_id,

                                code:
                                    method.code,

                                name:
                                    method.name
                            })
                        ),


                    bankAccounts:
                        bankAccounts.map(
                            bank => ({
                                bankAccountId:
                                    bank.bank_account_id,

                                bankName:
                                    bank.bank_name,

                                accountName:
                                    bank.account_name,

                                accountNumber:
                                    bank.account_number
                            })
                        )
                }
            });


        } catch (error) {

            console.error(
                "Payment options error:",
                error
            );


            return res.status(500).json({
                success: false,

                message:
                    error.message ||
                    "Unable to load payment options."
            });


        } finally {

            connection.release();
        }
    }
);
router.postMemberPayment = postMemberPayment;
router.reverseReceipt = reverseReceipt;
module.exports = router;
