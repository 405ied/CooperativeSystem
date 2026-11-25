const {lockMembers}=require('../services/shareCapital');
const {assertAvailable,productOf,cancelUnused}=require('../services/internalBusinessControls');
const {
    getMemberEligibility
} = require("../services/eligibility");
const { evaluateRetirementEligibility } = require("../services/retirementEligibility");
const express = require("express");
const pool = require("../db");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();

function productCodeFromValues(profitPercent, tenureMonths) {
    const profit = Number(profitPercent);
    const tenure = Number(tenureMonths);
    if (profit === 5 && tenure === 3) return "RAMADAN_FOODSTUFF";
    if (profit === 5 && tenure === 4) return "ILEYA_RAM";
    return "STANDARD_INTERNAL";
}

router.get(
    "/internal",
    authenticateToken,
    async (req, res) => {
        try {
            const [rows] = await pool.query(
                `
                SELECT
                    bt.business_id,
                    bt.business_no,
                    bt.member_id,
                    bt.item_description,
                    bt.cost_price,
                    bt.profit_percent,
                    bt.profit_amount,
                    bt.selling_price,
                    bt.tenure_months,
                    bt.installment_amount,
                    bt.transaction_date,
                    bt.first_due_date,
                    bt.maturity_date,
                    bt.total_paid,
                    bt.status,
                    m.membership_no,
                    CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name
                FROM business_transactions bt
                JOIN members m
                    ON m.member_id = bt.member_id
                WHERE bt.business_type = 'internal' AND bt.status <> 'cancelled'
                ORDER BY bt.transaction_date DESC, bt.business_id DESC
                `
            );

            return res.json({
                success: true,
                businesses: rows.map((row) => ({
                    businessId: row.business_id,
                    businessNo: row.business_no,
                    productCode: productCodeFromValues(row.profit_percent, row.tenure_months),
                    memberId: row.member_id,
                    membershipNo: row.membership_no,
                    memberName: row.member_name,
                    itemDescription: row.item_description,
                    costPrice: Number(row.cost_price),
                    profitPercent: Number(row.profit_percent),
                    profitAmount: Number(row.profit_amount),
                    sellingPrice: Number(row.selling_price),
                    tenureMonths: Number(row.tenure_months),
                    installmentAmount: Number(row.installment_amount),
                    transactionDate: row.transaction_date,
                    firstDueDate: row.first_due_date,
                    maturityDate: row.maturity_date,
                    totalPaid: Number(row.total_paid || 0),
                    status: row.status
                }))
            });
        } catch (error) {
            console.error("Internal business list error:", error);
            return res.status(500).json({
                success: false,
                message: error.message || "Unable to load internal business transactions."
            });
        }
    }
);

router.get(
    "/internal/reports/portfolio",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Financing Officer", "Cashier"),
    async (req, res) => {
        try {
            const asOf = String(req.query.asOf || new Date().toISOString().slice(0, 10));
            if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
                return res.status(400).json({ success: false, message: "Report date must use YYYY-MM-DD." });
            }
            const [rows] = await pool.query(`
                SELECT bt.business_id AS businessId, bt.business_no AS businessNo,
                       bt.item_description AS itemDescription, bt.cost_price AS costPrice,
                       bt.profit_percent AS profitPercent, bt.profit_amount AS profitAmount,
                       bt.selling_price AS sellingPrice, bt.installment_amount AS installmentAmount,
                       bt.tenure_months AS tenureMonths, bt.transaction_date AS transactionDate,
                       bt.first_due_date AS firstDueDate, bt.maturity_date AS maturityDate,
                       bt.total_paid AS totalPaid, bt.status,
                       m.member_id AS memberId, m.membership_no AS membershipNo,
                       CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS memberName,
                       CASE WHEN m.is_special_member = TRUE THEN dsi.eligibility_salary ELSE COALESCE(m.actual_monthly_salary, nr.eligibility_salary, 0) END AS applicableSalary,
                       COALESCE(bi.overdueInstallmentCount, 0) AS overdueInstallmentCount,
                       COALESCE(bi.overdueAmount, 0) AS overdueAmount,
                       COALESCE(fl.loanInstallment, 0) AS loanInstallment,
                       COALESCE(ibc.totalInternalBusinessInstallment, 0) AS totalInternalBusinessInstallment
                FROM business_transactions bt
                JOIN members m ON m.member_id = bt.member_id
                LEFT JOIN nis_ranks nr ON nr.rank_id = m.rank_id
                LEFT JOIN nis_ranks dsi ON dsi.rank_code = 'DSI'
                LEFT JOIN (
                    SELECT business_id,
                           SUM(CASE WHEN due_date < ? AND amount_paid < amount_due THEN 1 ELSE 0 END) AS overdueInstallmentCount,
                           SUM(CASE WHEN due_date < ? AND amount_paid < amount_due THEN amount_due - amount_paid ELSE 0 END) AS overdueAmount
                    FROM business_installments
                    GROUP BY business_id
                ) bi ON bi.business_id = bt.business_id
                LEFT JOIN (
                    SELECT member_id, SUM(installment_amount) AS loanInstallment
                    FROM financing_accounts
                    WHERE status IN ('active', 'restructured', 'defaulted')
                    GROUP BY member_id
                ) fl ON fl.member_id = bt.member_id
                LEFT JOIN (
                    SELECT member_id, SUM(installment_amount) AS totalInternalBusinessInstallment
                    FROM business_transactions
                    WHERE business_type = 'internal' AND status IN ('active', 'defaulted')
                    GROUP BY member_id
                ) ibc ON ibc.member_id = bt.member_id
                WHERE bt.business_type = 'internal' AND bt.status <> 'cancelled'
                ORDER BY overdueAmount DESC, bt.maturity_date, bt.business_id
            `, [asOf, asOf]);
            const businesses = rows.map((row) => {
                const costPrice = Number(row.costPrice || 0);
                const profitAmount = Number(row.profitAmount || 0);
                const sellingPrice = Number(row.sellingPrice || 0);
                const totalPaid = Number(row.totalPaid || 0);
                const installmentAmount = Number(row.installmentAmount || 0);
                const loanInstallment = Number(row.loanInstallment || 0);
                const totalInternalBusinessInstallment = Number(row.totalInternalBusinessInstallment || 0);
                const applicableSalary = Number(row.applicableSalary || 0);
                const combinedMonthlyCommitment = totalInternalBusinessInstallment + loanInstallment;
                const productCode = productCodeFromValues(row.profitPercent, row.tenureMonths);
                return {
                    ...row,
                    productCode,
                    productName: productCode === "RAMADAN_FOODSTUFF" ? "Ramadan Foodstuff" : productCode === "ILEYA_RAM" ? "Ileya Ram" : "Standard Internal Business",
                    costPrice,
                    profitPercent: Number(row.profitPercent || 0),
                    profitAmount,
                    sellingPrice,
                    installmentAmount,
                    totalPaid,
                    outstandingBalance: Number(Math.max(sellingPrice - totalPaid, 0).toFixed(2)),
                    overdueInstallmentCount: Number(row.overdueInstallmentCount || 0),
                    overdueAmount: Number(row.overdueAmount || 0),
                    loanInstallment,
                    totalInternalBusinessInstallment,
                    applicableSalary,
                    salaryDeductionCeiling: Number((applicableSalary * 0.8).toFixed(2)),
                    combinedMonthlyCommitment: Number(combinedMonthlyCommitment.toFixed(2)),
                    salaryCommitmentPercent: applicableSalary > 0 ? Number((combinedMonthlyCommitment / applicableSalary * 100).toFixed(2)) : null,
                    recoveryPriority: 1
                };
            });
            const summary = businesses.reduce((total, business) => ({
                transactionCount: total.transactionCount + 1,
                openTransactionCount: total.openTransactionCount + (["approved", "active", "defaulted"].includes(business.status) ? 1 : 0),
                standardCount: total.standardCount + (business.productCode === "STANDARD_INTERNAL" ? 1 : 0),
                ramadanCount: total.ramadanCount + (business.productCode === "RAMADAN_FOODSTUFF" ? 1 : 0),
                ileyaCount: total.ileyaCount + (business.productCode === "ILEYA_RAM" ? 1 : 0),
                costPrice: total.costPrice + business.costPrice,
                profitAmount: total.profitAmount + business.profitAmount,
                sellingPrice: total.sellingPrice + business.sellingPrice,
                totalPaid: total.totalPaid + business.totalPaid,
                outstandingBalance: total.outstandingBalance + business.outstandingBalance,
                overdueAmount: total.overdueAmount + business.overdueAmount,
                accountsInArrears: total.accountsInArrears + (business.overdueAmount > 0 ? 1 : 0)
            }), { transactionCount: 0, openTransactionCount: 0, standardCount: 0, ramadanCount: 0, ileyaCount: 0, costPrice: 0, profitAmount: 0, sellingPrice: 0, totalPaid: 0, outstandingBalance: 0, overdueAmount: 0, accountsInArrears: 0 });
            for (const key of ["costPrice", "profitAmount", "sellingPrice", "totalPaid", "outstandingBalance", "overdueAmount"]) {
                summary[key] = Number(summary[key].toFixed(2));
            }
            return res.json({
                success: true,
                report: "internal_business_portfolio",
                asOf,
                recoveryOrder: "Internal Business is recovered before member loans.",
                summary,
                businesses,
                arrears: businesses.filter((business) => business.overdueAmount > 0)
            });
        } catch (error) {
            return res.status(500).json({ success: false, message: error.message || "Unable to generate the Internal Business portfolio." });
        }
    }
);

router.get(
    "/internal/:businessId",
    authenticateToken,
    async (req, res) => {
        try {
            const businessId = Number(req.params.businessId);

            if (!Number.isInteger(businessId) || businessId <= 0) {
                return res.status(400).json({ success: false, message: "A valid business ID is required." });
            }

            const [businessRows] = await pool.query(
                `
                SELECT
                    bt.*,
                    m.membership_no,
                    CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name
                FROM business_transactions bt
                JOIN members m ON m.member_id = bt.member_id
                WHERE bt.business_id = ?
                  AND bt.business_type = 'internal'
                LIMIT 1
                `,
                [businessId]
            );

            if (businessRows.length === 0) {
                return res.status(404).json({ success: false, message: "Internal business transaction not found." });
            }

            const [installmentRows] = await pool.query(
                `
                SELECT
                    business_installment_id,
                    installment_no,
                    due_date,
                    amount_due,
                    amount_paid,
                    status
                FROM business_installments
                WHERE business_id = ?
                ORDER BY installment_no
                `,
                [businessId]
            );

            const row = businessRows[0];
            return res.json({
                success: true,
                business: {
                    businessId: row.business_id,
                    businessNo: row.business_no,
                    productCode: productCodeFromValues(row.profit_percent, row.tenure_months),
                    memberId: row.member_id,
                    membershipNo: row.membership_no,
                    memberName: row.member_name,
                    itemDescription: row.item_description,
                    costPrice: Number(row.cost_price),
                    profitPercent: Number(row.profit_percent),
                    profitAmount: Number(row.profit_amount),
                    sellingPrice: Number(row.selling_price),
                    tenureMonths: Number(row.tenure_months),
                    installmentAmount: Number(row.installment_amount),
                    transactionDate: row.transaction_date,
                    firstDueDate: row.first_due_date,
                    maturityDate: row.maturity_date,
                    totalPaid: Number(row.total_paid || 0),
                    outstandingBalance: Number((Number(row.selling_price) - Number(row.total_paid || 0)).toFixed(2)),
                    status: row.status,
                    installments: installmentRows.map((installment) => ({
                        installmentId: installment.business_installment_id,
                        installmentNo: Number(installment.installment_no),
                        dueDate: installment.due_date,
                        amountDue: Number(installment.amount_due),
                        amountPaid: Number(installment.amount_paid || 0),
                        outstanding: Number((Number(installment.amount_due) - Number(installment.amount_paid || 0)).toFixed(2)),
                        status: installment.status
                    }))
                }
            });
        } catch (error) {
            console.error("Internal business details error:", error);
            return res.status(500).json({ success: false, message: error.message || "Unable to load internal business details." });
        }
    }
);

function formatDate(date) {
    const year = date.getFullYear();

    const month = String(
        date.getMonth() + 1
    ).padStart(2, "0");

    const day = String(
        date.getDate()
    ).padStart(2, "0");

    return `${year}-${month}-${day}`;
}

/*
|--------------------------------------------------------------------------
| CREATE INTERNAL BUSINESS
|--------------------------------------------------------------------------
*/

router.post(
    "/internal",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Financing Officer"
    ),
    async (req, res) => {

        const connection =
            await pool.getConnection();

        try {
            await connection.beginTransaction();

            const {
                memberId,
                productCode = "STANDARD_INTERNAL",
                itemDescription,
                costPrice,
                tenureMonths,
                transactionDate,
                firstDueDate
            } = req.body;

            if (
                !memberId ||
                !itemDescription ||
                !costPrice ||
                !tenureMonths ||
                !transactionDate ||
                !firstDueDate
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Member, item description, cost price, tenure, transaction date and first due date are required."
                });
            }

            const cost =
                Number(costPrice);

            const tenure =
                Number(tenureMonths);

            const normalizedProductCode =
                String(productCode).trim().toUpperCase();

            if (!["STANDARD_INTERNAL", "RAMADAN_FOODSTUFF", "ILEYA_RAM"].includes(normalizedProductCode)) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    message: "Select a valid internal business product."
                });
            }

            if (
                !Number.isFinite(cost) ||
                cost <= 0
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Cost price must be greater than zero."
                });
            }

            /*
            |--------------------------------------------------------------------------
            | Read cooperative rules
            |--------------------------------------------------------------------------
            */

            const [settingRows] =
                await connection.query(
                    `
                    SELECT
                        setting_key,
                        setting_value
                    FROM system_settings
                    WHERE setting_key IN (
                        'internal_business_max_months',
                        'internal_business_profit_percent'
                    )
                    `
                );

            const settings = {};

            for (const row of settingRows) {
                settings[row.setting_key] =
                    Number(row.setting_value);
            }

            const maxMonths =
                settings.internal_business_max_months
                || 10;

            const isRamadanFoodstuff =
                normalizedProductCode === "RAMADAN_FOODSTUFF";

            const isIleyaRam =
                normalizedProductCode === "ILEYA_RAM";

            const profitPercent = isRamadanFoodstuff || isIleyaRam
                ? 5
                : settings.internal_business_profit_percent || 10;

            const allowedTenure = isRamadanFoodstuff
                ? 3
                : isIleyaRam
                    ? 4
                    : maxMonths;

            if (isRamadanFoodstuff && tenure !== allowedTenure) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    message: "Ramadan Foodstuff must be repaid in exactly 3 monthly installments."
                });
            }

            if (isIleyaRam && tenure !== allowedTenure) {
                await connection.rollback();
                return res.status(400).json({
                    success: false,
                    message: "Ileya Ram must be repaid in exactly 4 monthly installments."
                });
            }

            if (
                tenure < 1 ||
                tenure > allowedTenure
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Internal business repayment tenure must be between 1 and ${allowedTenure} months.`
                });
            }

            /*
            |--------------------------------------------------------------------------
            | Confirm member
            |--------------------------------------------------------------------------
            */

            const [members] =
                await connection.query(
                    `
                    SELECT
                        member_id,
                        membership_no,
                        first_name,
                        last_name,
                        status,
                        date_of_birth,
                        first_appointment_date,
                        is_special_member
                    FROM members
                    WHERE member_id = ?
                    LIMIT 1
                    `,
                    [memberId]
                );

            if (members.length === 0) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Member not found."
                });
            }

            const member =
                members[0];

            if (member.status !== "active") {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Only active cooperative members can use internal business financing."
                });
            }

            const retirementEligibility = evaluateRetirementEligibility({
                dateOfBirth: member.date_of_birth,
                firstAppointmentDate: member.first_appointment_date,
                isSpecialMember: Boolean(member.is_special_member)
            });
            if (!retirementEligibility.canApplyForInternalBusiness) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: retirementEligibility.message || "Internal business requests are unavailable within 10 months of the member's mandatory retirement date.", retirementEligibility });
            }

            /*
            |--------------------------------------------------------------------------
            | Calculate price
            |--------------------------------------------------------------------------
            */

            const costCents =
                Math.round(cost * 100);

            const profitCents =
                Math.round(
                    costCents *
                    (profitPercent / 100)
                );

            const sellingPriceCents =
                costCents +
                profitCents;

            const regularInstallmentCents =
                Math.floor(
                    sellingPriceCents /
                    tenure
                );

            const profitAmount =
                profitCents / 100;

            const sellingPrice =
                sellingPriceCents / 100;

            const installmentAmount =
                regularInstallmentCents / 100;

            /*
            |--------------------------------------------------------------------------
            | Dates
            |--------------------------------------------------------------------------
            */

            const firstDue =
                new Date(
                    `${firstDueDate}T00:00:00`
                );

            if (
                Number.isNaN(
                    firstDue.getTime()
                )
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "First due date is invalid."
                });
            }

            const maturityDate =
                new Date(firstDue);

            maturityDate.setMonth(
                maturityDate.getMonth() +
                tenure -
                1
            );

            /*
            |--------------------------------------------------------------------------
            | Create business
            |--------------------------------------------------------------------------
            */

            await lockMembers(connection,[Number(memberId)]);
            await assertAvailable(connection,Number(memberId),productCode);
            const businessNo =
                `INT-${Date.now()}-${memberId}`;

            const [businessResult] =
                await connection.query(
                    `
                    INSERT INTO business_transactions
                    (
                        business_no,
                        business_type,
                        member_id,
                        external_customer_id,
                        item_description,
                        cost_price,
                        profit_percent,
                        profit_amount,
                        selling_price,
                        tenure_months,
                        installment_amount,
                        transaction_date,
                        first_due_date,
                        maturity_date,
                        total_paid,
                        status,
                        created_by
                    )
                    VALUES
                    (
                        ?,
                        'internal',
                        ?,
                        NULL,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        ?,
                        0.00,
                        'pending',
                        ?
                    )
                    `,
                    [
                        businessNo,
                        memberId,
                        itemDescription,
                        cost,
                        profitPercent,
                        profitAmount,
                        sellingPrice,
                        tenure,
                        installmentAmount,
                        transactionDate,
                        firstDueDate,
                        formatDate(maturityDate),
                        req.user.userId
                    ]
                );

            const businessId =
                businessResult.insertId;

            /*
            |--------------------------------------------------------------------------
            | Generate repayment schedule
            |--------------------------------------------------------------------------
            */

            let allocatedCents = 0;

            for (
                let installmentNo = 1;
                installmentNo <= tenure;
                installmentNo++
            ) {

                const dueDate =
                    new Date(firstDue);

                dueDate.setMonth(
                    dueDate.getMonth() +
                    installmentNo -
                    1
                );

                let amountDueCents;

                if (
                    installmentNo === tenure
                ) {
                    amountDueCents =
                        sellingPriceCents -
                        allocatedCents;
                } else {
                    amountDueCents =
                        regularInstallmentCents;

                    allocatedCents +=
                        regularInstallmentCents;
                }

                await connection.query(
                    `
                    INSERT INTO business_installments
                    (
                        business_id,
                        installment_no,
                        due_date,
                        amount_due,
                        amount_paid,
                        status
                    )
                    VALUES
                    (
                        ?, ?, ?, ?,
                        0.00,
                        'pending'
                    )
                    `,
                    [
                        businessId,
                        installmentNo,
                        formatDate(dueDate),
                        amountDueCents / 100
                    ]
                );
            }

            await connection.commit();

            return res.status(201).json({
                success: true,

                message:
                    "Internal business transaction created successfully and repayment schedule generated.",

                business: {
                    businessId,
                    businessNo,
                    productCode: normalizedProductCode,

                    member: {
                        memberId:
                            member.member_id,

                        membershipNo:
                            member.membership_no,

                        name:
                            `${member.first_name} ${member.last_name}`
                    },

                    itemDescription,

                    costPrice:
                        cost,

                    profitPercent,

                    profitAmount,

                    sellingPrice,

                    tenureMonths:
                        tenure,

                    installmentAmount,

                    firstDueDate,

                    maturityDate:
                        formatDate(
                            maturityDate
                        ),

                    status:
                        "pending"
                }
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Internal business error:",
                error
            );

            return res.status(error.status || 500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to create internal business transaction."
            });

        } finally {
            connection.release();
        }
    }
);
router.post(
    "/internal/:businessId/approve",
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

            const businessId =
                Number(req.params.businessId);

            if (!businessId) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "A valid internal business ID is required."
                });
            }

            // -----------------------------------------
            // 1. Lock business transaction
            // -----------------------------------------

            const [[owner]]=await connection.query('SELECT member_id FROM business_transactions WHERE business_id=?',[businessId]);
            if(owner)await lockMembers(connection,[owner.member_id]);
            const [businessRows] =
                await connection.query(
                    `
                    SELECT
                        business_id,
                        business_no,
                        business_type,
                        member_id,
                        item_description,
                        cost_price,
                        profit_percent,
                        profit_amount,
                        selling_price,
                        tenure_months,
                        installment_amount,
                        status
                    FROM business_transactions
                    WHERE business_id = ?
                    FOR UPDATE
                    `,
                    [businessId]
                );

            if (
                businessRows.length === 0
            ) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Internal business transaction not found."
                });
            }

            const business =
                businessRows[0];
            await assertAvailable(connection,business.member_id,productOf(business),businessId);

            if (
                business.business_type !==
                "internal"
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "This endpoint is only for internal member business."
                });
            }

            if (
                business.status !==
                "pending"
            ) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        `Business cannot be approved because its current status is ${business.status}.`
                });
            }

            // -----------------------------------------
            // 2. Load member eligibility
            // -----------------------------------------

            const eligibility =
                await getMemberEligibility(
                    connection,
                    business.member_id
                );

            if (!eligibility.retirementEligibility.canApplyForInternalBusiness) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: "Internal business cannot be approved within 10 months of the member's mandatory retirement date.", retirementEligibility: eligibility.retirementEligibility });
            }

            const proposedMonthlyInstallment =
                Number(
                    business.installment_amount
                );

            // -----------------------------------------
            // 3. Enforce 80% salary ceiling
            // -----------------------------------------

            if (
                proposedMonthlyInstallment >
                eligibility.availableMonthlyCapacity
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Internal business cannot be approved. Proposed monthly installment of NGN ${proposedMonthlyInstallment.toFixed(2)} exceeds the member's available monthly repayment capacity of NGN ${eligibility.availableMonthlyCapacity.toFixed(2)}.`,

                    affordability: {
                        salaryUsed:
                            eligibility.salary
                                .salaryUsedForEligibility,

                        salaryCapPercent:
                            eligibility
                                .salaryCapPercent,

                        monthlyRepaymentCap:
                            eligibility
                                .monthlyRepaymentCap,

                        currentMonthlyObligation:
                            eligibility
                                .obligations
                                .totalMonthly,

                        availableMonthlyCapacity:
                            eligibility
                                .availableMonthlyCapacity,

                        proposedMonthlyInstallment
                    }
                });
            }

            // -----------------------------------------
            // 4. Approve transaction
            // -----------------------------------------

            await connection.query(
                `
                UPDATE business_transactions
                SET
                    status = 'approved',
                    approved_by = ?,
                    approved_at = NOW()
                WHERE business_id = ?
                `,
                [
                    req.user.userId,
                    businessId
                ]
            );

            await connection.commit();

            return res.json({
                success: true,

                message:
                    "Internal business approved successfully.",

                business: {
                    businessId:
                        business.business_id,

                    businessNo:
                        business.business_no,

                    memberId:
                        business.member_id,

                    itemDescription:
                        business.item_description,

                    costPrice:
                        Number(
                            business.cost_price
                        ),

                    profitPercent:
                        Number(
                            business.profit_percent
                        ),

                    profitAmount:
                        Number(
                            business.profit_amount
                        ),

                    sellingPrice:
                        Number(
                            business.selling_price
                        ),

                    tenureMonths:
                        Number(
                            business.tenure_months
                        ),

                    installmentAmount:
                        proposedMonthlyInstallment,

                    status:
                        "approved"
                },

                affordability: {
                    salaryUsed:
                        eligibility.salary
                            .salaryUsedForEligibility,

                    salaryCapPercent:
                        eligibility
                            .salaryCapPercent,

                    monthlyRepaymentCap:
                        eligibility
                            .monthlyRepaymentCap,

                    previousMonthlyObligation:
                        eligibility
                            .obligations
                            .totalMonthly,

                    proposedMonthlyInstallment,

                    monthlyObligationAfterApproval:
                        Number(
                            (
                                eligibility
                                    .obligations
                                    .totalMonthly +
                                proposedMonthlyInstallment
                            ).toFixed(2)
                        )
                }
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Internal business approval error:",
                error
            );

            return res.status(error.status || 500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to approve internal business."
            });

        } finally {
            connection.release();
        }
    }
);
router.post(
    "/internal/:businessId/activate",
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

            const businessId =
                Number(req.params.businessId);

            const {
                paymentMethodId,
                bankAccountId,
                activationDate,
                paymentReference
            } = req.body;

            if (
                !businessId ||
                !paymentMethodId ||
                !activationDate
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Business ID, payment method and activation date are required."
                });
            }

            // -----------------------------------------
            // 1. Lock approved internal business
            // -----------------------------------------

            const [[owner]]=await connection.query('SELECT member_id FROM business_transactions WHERE business_id=?',[businessId]);
            if(owner)await lockMembers(connection,[owner.member_id]);
            const [businessRows] =
                await connection.query(
                    `
                    SELECT
                        business_id,
                        business_no,
                        business_type,
                        member_id,
                        item_description,
                        cost_price,
                        profit_percent,
                        profit_amount,
                        selling_price,
                        tenure_months,
                        installment_amount,
                        status
                    FROM business_transactions
                    WHERE business_id = ?
                    FOR UPDATE
                    `,
                    [businessId]
                );

            if (
                businessRows.length === 0
            ) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Business transaction not found."
                });
            }

            const business =
                businessRows[0];
            await assertAvailable(connection,business.member_id,productOf(business),businessId);

            if (
                business.business_type !==
                "internal"
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "This endpoint is only for internal member business."
                });
            }

            if (
                business.status !==
                "approved"
            ) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        `Internal business cannot be activated because its current status is ${business.status}.`
                });
            }

            // -----------------------------------------
            // 2. Recheck salary affordability
            // -----------------------------------------

            const eligibility =
                await getMemberEligibility(
                    connection,
                    business.member_id
                );

            if (!eligibility.retirementEligibility.canApplyForInternalBusiness) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: "Internal business cannot be activated within 10 months of the member's mandatory retirement date.", retirementEligibility: eligibility.retirementEligibility });
            }

            const installmentAmount =
                Number(
                    business.installment_amount
                );

            /*
             * Eligibility already counts this approved
             * business transaction.
             *
             * Add its installment back so that we don't
             * double-count the facility being activated.
             */

            const capacityForThisBusiness =
                Number(
                    (
                        eligibility.availableMonthlyCapacity +
                        installmentAmount
                    ).toFixed(2)
                );

            if (
                installmentAmount >
                capacityForThisBusiness
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,

                    message:
                        `Internal business can no longer be activated. Approved monthly installment is NGN ${installmentAmount.toFixed(2)}, but current available capacity for this facility is NGN ${capacityForThisBusiness.toFixed(2)}.`,

                    affordability: {
                        salaryUsed:
                            eligibility.salary
                                .salaryUsedForEligibility,

                        monthlyRepaymentCap:
                            eligibility
                                .monthlyRepaymentCap,

                        installmentAmount,

                        capacityForThisBusiness
                    }
                });
            }

            // -----------------------------------------
            // 3. Validate payment method
            // -----------------------------------------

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

                            if (
                paymentMethod.code !== "CASH" &&
                !bankAccountId
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `${paymentMethod.name} requires a cooperative bank account.`
                });
            }

            if (
                paymentMethod.code === "CHEQUE" &&
                !paymentReference
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Cheque number/reference is required."
                });
            }
            
            // -----------------------------------------
            // 4. Determine Cash / Bank GL account
            // -----------------------------------------

            let cashOrBankAccountId;

            if (bankAccountId) {

                const [bankRows] =
                    await connection.query(
                        `
                        SELECT
                            bank_account_id,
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
                            "Invalid or inactive cooperative bank account."
                    });
                }

                cashOrBankAccountId =
                    bankRows[0]
                        .coa_account_id;

            } else {

                const glCode =
                    paymentMethod.code ===
                    "CASH"
                        ? "1010"
                        : "1020";

                const [cashRows] =
                    await connection.query(
                        `
                        SELECT account_id
                        FROM chart_of_accounts
                        WHERE account_code = ?
                          AND is_active = TRUE
                        LIMIT 1
                        `,
                        [glCode]
                    );

                if (
                    cashRows.length === 0
                ) {
                    throw new Error(
                        `GL account ${glCode} is not configured.`
                    );
                }

                cashOrBankAccountId =
                    cashRows[0]
                        .account_id;
            }

            // -----------------------------------------
            // 5. Get Internal Business GL accounts
            // -----------------------------------------

            const [businessGlRows] =
                await connection.query(
                    `
                    SELECT
                        account_code,
                        account_id
                    FROM chart_of_accounts
                    WHERE account_code IN (
                        '1110',
                        '4010'
                    )
                      AND is_active = TRUE
                    `
                );

            const businessGl = {};

            for (
                const account of
                businessGlRows
            ) {
                businessGl[
                    account.account_code
                ] =
                    account.account_id;
            }

            if (
                !businessGl["1110"] ||
                !businessGl["4010"]
            ) {
                throw new Error(
                    "Internal Business Receivable account 1110 and Internal Business Profit account 4010 must be configured."
                );
            }

            // -----------------------------------------
            // 6. Create journal header
            // -----------------------------------------

            const referenceNo =
                `INT-ACT-${Date.now()}-${businessId}`;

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
                        'internal_business_activation',
                        ?,
                        ?,
                        'draft',
                        ?
                    )
                    `,
                    [
                        activationDate,
                        referenceNo,
                        businessId,
                        `Internal business activation ${business.business_no}`,
                        req.user.userId
                    ]
                );

            const journalId =
                journalResult.insertId;

            // -----------------------------------------
            // 7. Dr Internal Business Receivable
            // -----------------------------------------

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
                    businessGl["1110"],
                    business.member_id,

                    `Internal Business Receivable ${business.business_no}`,

                    business.selling_price
                ]
            );

            // -----------------------------------------
            // 8. Cr Cash / Bank for cooperative cost
            // -----------------------------------------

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
                    cashOrBankAccountId,
                    business.member_id,

                    `Cost of item for ${business.business_no}`,

                    business.cost_price
                ]
            );

            // -----------------------------------------
            // 9. Cr Internal Business Profit
            // -----------------------------------------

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
                    businessGl["4010"],
                    business.member_id,

                    `${Number(business.profit_percent)}% Internal Business Profit ${business.business_no}`,

                    business.profit_amount
                ]
            );

            // -----------------------------------------
            // 10. Post balanced journal
            // -----------------------------------------

            await connection.query(
                `CALL sp_post_journal(?, ?)`,
                [
                    journalId,
                    req.user.userId
                ]
            );

            // -----------------------------------------
            // 11. Activate business
            // -----------------------------------------

            await connection.query(
                `
                UPDATE business_transactions
                SET
                    status = 'active'
                WHERE business_id = ?
                `,
                [businessId]
            );

            await connection.commit();

            return res.json({
                success: true,

                message:
                    "Internal business activated and accounting entries posted successfully.",

                business: {
                    businessId:
                        business.business_id,

                    businessNo:
                        business.business_no,

                    memberId:
                        business.member_id,

                    itemDescription:
                        business.item_description,

                    costPrice:
                        Number(
                            business.cost_price
                        ),

                    profitPercent:
                        Number(
                            business.profit_percent
                        ),

                    profitAmount:
                        Number(
                            business.profit_amount
                        ),

                    sellingPrice:
                        Number(
                            business.selling_price
                        ),

                    tenureMonths:
                        Number(
                            business.tenure_months
                        ),

                    installmentAmount,

                    status:
                        "active"
                },

                journal: {
                    journalId,
                    referenceNo,

                    debitReceivable:
                        Number(
                            business.selling_price
                        ),

                    creditCost:
                        Number(
                            business.cost_price
                        ),

                    creditProfit:
                        Number(
                            business.profit_amount
                        )
                }
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Internal business activation error:",
                error
            );

            return res.status(error.status || 500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to activate internal business."
            });

        } finally {
            connection.release();
        }
    }
);

router.post('/internal/:businessId/cancel',authenticateToken,requireRole('Super Administrator','Manager','Accountant'),async(req,res)=>{
 const c=await pool.getConnection();try{await c.beginTransaction();const business=await cancelUnused(c,Number(req.params.businessId),req.user.userId,req.body.reason);await c.commit();return res.json({success:true,message:'Unused application cancelled with an audit record. No financial postings were changed.',business});}catch(e){await c.rollback();return res.status(e.status||500).json({success:false,code:e.code,message:e.status?e.message:'Unable to cancel business application.'});}finally{c.release();}
});

module.exports = router;
