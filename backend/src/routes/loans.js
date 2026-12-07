const {STAFF_ROLES}=require('../services/staffAccess');
const {checkAdditionalApproval,addMonths,additionalLinks}=require('../services/additionalLoan');
const {statementUpload:withStatementUpload}=require('../services/statementUpload');
const {saveStatement,readStatement}=require('../services/statementStorage');
const {getMonthlyDebt,allocationIssues}=require("../services/monthlyDebt");
const {lockMembers}=require("../services/shareCapital");
const {
    getMemberEligibility
} = require("../services/eligibility");
const express = require("express");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const pool = require("../db");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const router = express.Router();

const statementRoot = path.resolve(__dirname, "../../storage/private/loan-statements");

const statementUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const allowed = ["application/pdf", "image/jpeg", "image/png"];
        const accepted=allowed.includes(file.mimetype)||((!file.mimetype||file.mimetype==="application/octet-stream")&&/\.(pdf|jpe?g|png)$/i.test(file.originalname||""));
        callback(accepted?null:Object.assign(new Error("Only PDF, JPG and PNG statements are accepted."),{code:"STATEMENT_FILE_TYPE"}),accepted);
    }
});

router.get(
    "/applications",
    authenticateToken,
    async (req, res) => {
        try {
            const [rows] = await pool.query(
                `
                SELECT
                    app.application_id,
                    app.application_no,
                    app.application_date,
                    app.requested_amount,
                    app.requested_tenure_months,
                    app.purpose,
                    app.status AS application_status,
                    app.approved_amount,
                    app.approved_tenure_months,
                    app.decision_date,
                    m.member_id,
                    m.membership_no,
                    CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name,
                    fp.product_code,
                    fp.product_name,
                    fa.financing_id,
                    fa.financing_no,
                    fa.status AS financing_status,
                    (
                        SELECT COALESCE(SUM(d.coverage_months), 0)
                        FROM documents d
                        WHERE d.entity_type = 'financing_application'
                          AND d.entity_id = app.application_id
                          AND d.document_type LIKE 'salary_account_statement_%'
                    ) AS salary_statement_months,
                    (
                        SELECT al.after_data
                        FROM audit_logs al
                        WHERE al.entity_type = 'financing_application'
                          AND al.entity_id = app.application_id
                          AND al.action = 'salary_statement_compliance_review'
                        ORDER BY al.audit_id DESC LIMIT 1
                    ) AS compliance_review,
                    (
                        SELECT MAX(d.document_id)
                        FROM documents d
                        WHERE d.entity_type = 'financing_application'
                          AND d.entity_id = app.application_id
                          AND d.document_type LIKE 'salary_account_statement_%'
                    ) AS latest_statement_id
                FROM financing_applications app
                JOIN members m
                    ON m.member_id = app.member_id
                JOIN financing_products fp
                    ON fp.product_id = app.product_id
                LEFT JOIN financing_accounts fa
                    ON fa.application_id = app.application_id
                WHERE fp.product_code IN ('QH-001', 'CL-001')
                  AND app.status NOT IN ('draft', 'awaiting_guarantors', 'guarantor_declined')
                ORDER BY app.application_date DESC, app.application_id DESC
                `
            );

            const extensions=await additionalLinks(pool,rows.map(row=>row.application_id));
            const applications = rows.map((row) => {
                    let complianceReview = row.compliance_review;
                    if (typeof complianceReview === "string") {
                        try { complianceReview = JSON.parse(complianceReview); } catch { complianceReview = null; }
                    }
                    const statementMonths = Number(row.salary_statement_months || 0);
                    const reviewCurrent = Boolean(complianceReview) &&
                        Number(complianceReview.reviewedThroughDocumentId || 0) === Number(row.latest_statement_id || 0);
                    let complianceStatus = "not_required";
                    if (row.product_code === "QH-001") {
                        if (statementMonths < 3) complianceStatus = "missing_statements";
                        else if (!complianceReview) complianceStatus = "awaiting_review";
                        else if (!reviewCurrent) complianceStatus = "review_outdated";
                        else if (complianceReview.salaryVerified &&
                            !complianceReview.interestBasedBorrowingDetected &&
                            complianceReview.recommendation === "proceed") complianceStatus = "cleared";
                        else complianceStatus = "blocked";
                    }
                    return ({
                    applicationId: row.application_id,
                    applicationNo: row.application_no,
                    applicationDate: row.application_date,
                    requestedAmount: Number(row.requested_amount),
                    requestedTenureMonths: Number(row.requested_tenure_months),
                    purpose: row.purpose,
                    status: row.application_status,
                    approvedAmount: row.approved_amount === null ? null : Number(row.approved_amount),
                    approvedTenureMonths: row.approved_tenure_months === null ? null : Number(row.approved_tenure_months),
                    decisionDate: row.decision_date,
                    memberId: row.member_id,
                    membershipNo: row.membership_no,
                    memberName: row.member_name,
                    productCode: row.product_code,
                    productName: extensions.has(Number(row.application_id))?`Additional normal loan (first ${extensions.get(Number(row.application_id)).firstDueDate}; ends ${extensions.get(Number(row.application_id)).maturityDate})`:row.product_name,
                    additionalLoan:extensions.get(Number(row.application_id))||null,
                    financingId: row.financing_id,
                    financingNo: row.financing_no,
                    financingStatus: row.financing_status,
                    compliance: {
                        status: complianceStatus,
                        statementMonths,
                        reviewCurrent,
                        recommendation: complianceReview?.recommendation || null
                    }
                });
            });
            const complianceSummary = applications
                .filter((application) => application.productCode === "QH-001")
                .reduce((summary, application) => {
                    summary.total += 1;
                    summary[application.compliance.status] += 1;
                    return summary;
                }, {
                    total: 0,
                    missing_statements: 0,
                    awaiting_review: 0,
                    review_outdated: 0,
                    cleared: 0,
                    blocked: 0
                });

            return res.json({
                success: true,
                complianceSummary,
                applications
            });
        } catch (error) {
            console.error("Loan application list error:", error);
            return res.status(500).json({
                success: false,
                message: error.message || "Unable to load loan applications."
            });
        }
    }
);

router.get(
    "/reports/portfolio",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Accountant", "Financing Officer", "Cashier"),
    async (req, res) => {
        try {
            const asOf = String(req.query.asOf || new Date().toISOString().slice(0, 10));
            if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
                return res.status(400).json({ success: false, message: "Report date must use YYYY-MM-DD." });
            }
            const [rows] = await pool.query(`
                SELECT fa.financing_id AS financingId, fa.financing_no AS financingNo,
                       fa.principal_amount AS principalAmount, fa.total_repayable AS totalRepayable,
                       fa.installment_amount AS installmentAmount, fa.tenure_months AS tenureMonths,
                       fa.disbursement_date AS disbursementDate, fa.first_due_date AS firstDueDate,
                       fa.maturity_date AS maturityDate, fa.status,
                       fp.product_code AS productCode, fp.product_name AS productName,
                       m.member_id AS memberId, m.membership_no AS membershipNo,
                       CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS memberName,
                       CASE WHEN m.is_special_member = TRUE THEN dsi.eligibility_salary ELSE COALESCE(m.actual_monthly_salary, nr.eligibility_salary, 0) END AS applicableSalary,
                       COALESCE(fi.totalPaid, 0) AS totalPaid,
                       COALESCE(fi.outstandingBalance, fa.total_repayable) AS outstandingBalance,
                       COALESCE(fi.overdueInstallmentCount, 0) AS overdueInstallmentCount,
                       COALESCE(fi.overdueAmount, 0) AS overdueAmount,
                       COALESCE(ib.internalBusinessInstallment, 0) AS internalBusinessInstallment
                FROM financing_accounts fa
                JOIN financing_products fp ON fp.product_id = fa.product_id
                JOIN members m ON m.member_id = fa.member_id
                LEFT JOIN nis_ranks nr ON nr.rank_id = m.rank_id
                LEFT JOIN nis_ranks dsi ON dsi.rank_code = 'DSI'
                LEFT JOIN (
                    SELECT financing_id,
                           SUM(amount_paid) AS totalPaid,
                           SUM(GREATEST(total_due - amount_paid, 0)) AS outstandingBalance,
                           SUM(CASE WHEN due_date < ? AND amount_paid < total_due THEN 1 ELSE 0 END) AS overdueInstallmentCount,
                           SUM(CASE WHEN due_date < ? AND amount_paid < total_due THEN total_due - amount_paid ELSE 0 END) AS overdueAmount
                    FROM financing_installments
                    GROUP BY financing_id
                ) fi ON fi.financing_id = fa.financing_id
                LEFT JOIN (
                    SELECT member_id, SUM(installment_amount) AS internalBusinessInstallment
                    FROM business_transactions
                    WHERE business_type = 'internal' AND status IN ('active', 'defaulted')
                    GROUP BY member_id
                ) ib ON ib.member_id = fa.member_id
                WHERE fp.product_code IN ('QH-001', 'CL-001')
                ORDER BY overdueAmount DESC, fa.maturity_date, fa.financing_id
            `, [asOf, asOf]);
            const loans = rows.map((row) => {
                const applicableSalary = Number(row.applicableSalary || 0);
                const installmentAmount = Number(row.installmentAmount || 0);
                const internalBusinessInstallment = Number(row.internalBusinessInstallment || 0);
                const combinedMonthlyCommitment = installmentAmount + internalBusinessInstallment;
                return {
                    ...row,
                    principalAmount: Number(row.principalAmount || 0),
                    totalRepayable: Number(row.totalRepayable || 0),
                    installmentAmount,
                    totalPaid: Number(row.totalPaid || 0),
                    outstandingBalance: Number(row.outstandingBalance || 0),
                    overdueInstallmentCount: Number(row.overdueInstallmentCount || 0),
                    overdueAmount: Number(row.overdueAmount || 0),
                    applicableSalary,
                    salaryDeductionCeiling: Number((applicableSalary * 0.8).toFixed(2)),
                    internalBusinessInstallment,
                    combinedMonthlyCommitment: Number(combinedMonthlyCommitment.toFixed(2)),
                    salaryCommitmentPercent: applicableSalary > 0 ? Number((combinedMonthlyCommitment / applicableSalary * 100).toFixed(2)) : null
                };
            });
            const summary = loans.reduce((total, loan) => ({
                accountCount: total.accountCount + 1,
                openAccountCount: total.openAccountCount + (["approved", "active", "restructured", "defaulted"].includes(loan.status) ? 1 : 0),
                principalAmount: total.principalAmount + loan.principalAmount,
                totalPaid: total.totalPaid + loan.totalPaid,
                outstandingBalance: total.outstandingBalance + loan.outstandingBalance,
                overdueAmount: total.overdueAmount + loan.overdueAmount,
                accountsInArrears: total.accountsInArrears + (loan.overdueAmount > 0 ? 1 : 0)
            }), { accountCount: 0, openAccountCount: 0, principalAmount: 0, totalPaid: 0, outstandingBalance: 0, overdueAmount: 0, accountsInArrears: 0 });
            for (const key of ["principalAmount", "totalPaid", "outstandingBalance", "overdueAmount"]) {
                summary[key] = Number(summary[key].toFixed(2));
            }
            return res.json({
                success: true,
                report: "member_loan_portfolio",
                asOf,
                summary,
                loans,
                arrears: loans.filter((loan) => loan.overdueAmount > 0)
            });
        } catch (error) {
            return res.status(500).json({ success: false, message: error.message || "Unable to generate the member-loan portfolio." });
        }
    }
);

router.get(
    "/:financingId",
    authenticateToken,
    async (req, res) => {
        const connection = await pool.getConnection();

        try {
            const financingId = Number(req.params.financingId);

            if (!Number.isInteger(financingId) || financingId <= 0) {
                return res.status(400).json({
                    success: false,
                    message: "A valid financing ID is required."
                });
            }

            const [loanRows] = await connection.query(
                `
                SELECT
                    fa.financing_id,
                    fa.financing_no,
                    fa.principal_amount,
                    fa.total_repayable,
                    fa.tenure_months,
                    fa.installment_amount,
                    fa.first_due_date,
                    fa.maturity_date,
                    fa.disbursement_date,
                    fa.status,
                    app.application_id,
                    app.application_no,
                    app.application_date,
                    app.purpose,
                    m.member_id,
                    m.membership_no,
                    CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS member_name,
                    fp.product_code,
                    fp.product_name
                FROM financing_accounts fa
                JOIN financing_applications app
                    ON app.application_id = fa.application_id
                JOIN members m
                    ON m.member_id = fa.member_id
                JOIN financing_products fp
                    ON fp.product_id = fa.product_id
                WHERE fa.financing_id = ?
                  AND fp.product_code IN ('QH-001', 'CL-001')
                LIMIT 1
                `,
                [financingId]
            );

            if (loanRows.length === 0) {
                return res.status(404).json({
                    success: false,
                    message: "Interest-free loan account not found."
                });
            }

            const [installmentRows] = await connection.query(
                `
                SELECT
                    installment_id,
                    installment_no,
                    due_date,
                    principal_due,
                    profit_due,
                    fee_due,
                    total_due,
                    amount_paid,
                    status
                FROM financing_installments
                WHERE financing_id = ?
                ORDER BY installment_no
                `,
                [financingId]
            );

            const row = loanRows[0];
            const installments = installmentRows.map((installment) => ({
                installmentId: installment.installment_id,
                installmentNo: Number(installment.installment_no),
                dueDate: installment.due_date,
                principalDue: Number(installment.principal_due),
                profitDue: Number(installment.profit_due || 0),
                feeDue: Number(installment.fee_due || 0),
                totalDue: Number(installment.total_due),
                amountPaid: Number(installment.amount_paid || 0),
                outstanding: Number((Number(installment.total_due) - Number(installment.amount_paid || 0)).toFixed(2)),
                status: installment.status
            }));

            return res.json({
                success: true,
                loan: {
                    financingId: row.financing_id,
                    financingNo: row.financing_no,
                    applicationId: row.application_id,
                    applicationNo: row.application_no,
                    applicationDate: row.application_date,
                    purpose: row.purpose,
                    memberId: row.member_id,
                    membershipNo: row.membership_no,
                    memberName: row.member_name,
                    productCode: row.product_code,
                    productName: row.product_name,
                    principalAmount: Number(row.principal_amount),
                    interest: 0,
                    profit: 0,
                    totalRepayable: Number(row.total_repayable),
                    tenureMonths: Number(row.tenure_months),
                    installmentAmount: Number(row.installment_amount),
                    firstDueDate: row.first_due_date,
                    maturityDate: row.maturity_date,
                    disbursementDate: row.disbursement_date,
                    status: row.status,
                    totalPaid: Number(installments.reduce((sum, installment) => sum + installment.amountPaid, 0).toFixed(2)),
                    outstandingBalance: Number(installments.reduce((sum, installment) => sum + installment.outstanding, 0).toFixed(2)),
                    installments
                }
            });
        } catch (error) {
            console.error("Loan details error:", error);
            return res.status(500).json({
                success: false,
                message: error.message || "Unable to load loan details."
            });
        } finally {
            connection.release();
        }
    }
);

router.post(
    "/applications",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Financing Officer",
        "Manager"
    ),
    async (req, res) => {

        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            const {
                memberId,
                productCode,
                amount,
                tenureMonths,
                purpose
            } = req.body;

            const requestedAmount = Number(amount);
            const requestedTenure = Number(tenureMonths);

            if (
                !memberId ||
                !productCode ||
                !requestedAmount ||
                !requestedTenure ||
                !purpose
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Member, product code, amount, tenure and purpose are required."
                });
            }

            if (requestedAmount <= 0) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Requested amount must be greater than zero."
                });
            }

            // -----------------------------------------
            // 1. Confirm active member
            // -----------------------------------------

            const [members] = await connection.query(
                `
                SELECT
                    member_id,
                    membership_no,
                    status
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
                    message: "Member not found."
                });
            }

            if (members[0].status !== "active") {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Only active members may apply for loans."
                });
            }

            // -----------------------------------------
            // 2. Get selected loan product
            // -----------------------------------------

            const [products] = await connection.query(
                `
                SELECT
                    product_id,
                    product_code,
                    product_name,
                    product_type,
                    min_amount,
                    max_amount,
                    min_tenure_months,
                    max_tenure_months,
                    is_active
                FROM financing_products
                WHERE product_code = ?
                  AND is_active = TRUE
                LIMIT 1
                `,
                [productCode]
            );

            if (products.length === 0) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Selected loan product is invalid or inactive."
                });
            }

            const product = products[0];

            if (
                !["QH-001", "CL-001"].includes(product.product_code)
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Only normal interest-free loans and Compassion Loans are supported."
                });
            }

            // -----------------------------------------
            // 3. Apply confirmed cooperative limits
            // -----------------------------------------

            const maximumTenure =
                product.product_code === "CL-001"
                    ? 5
                    : 18;

            if (
                !Number.isInteger(requestedTenure) ||
                requestedTenure < 1 ||
                requestedTenure > maximumTenure
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `${product.product_name} tenure must be between 1 and ${maximumTenure} months.`
                });
            }

            const eligibility =
                await getMemberEligibility(
                    connection,
                    memberId
                );

            if (!eligibility.retirementEligibility.canApplyForLoans) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: eligibility.retirementEligibility.message || "New loans are unavailable within 18 months of the member's mandatory retirement date.", retirementEligibility: eligibility.retirementEligibility });
            }

            const proposedMonthlyInstallment =
                Number(
                    (
                        requestedAmount /
                        requestedTenure
                    ).toFixed(2)
                );

            if (
                product.product_code === "QH-001" &&
                requestedAmount >
                    eligibility.maximumAdditionalNormalLoan
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Additional interest-free loan amount exceeds the available 2x ordinary-savings limit of NGN ${eligibility.maximumAdditionalNormalLoan.toFixed(2)} after existing outstanding normal-loan principal of NGN ${eligibility.existingNormalLoanOutstanding.toFixed(2)}.`
                });
            }

            if (
                proposedMonthlyInstallment >
                    eligibility.availableMonthlyCapacity
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Proposed monthly installment of NGN ${proposedMonthlyInstallment.toFixed(2)} exceeds the member's available monthly repayment capacity of NGN ${eligibility.availableMonthlyCapacity.toFixed(2)} under the 80% salary-deduction rule.`
                });
            }

            // Compassion Loan has its own emergency principal cap.
            if (
                product.product_code === "CL-001"
            ) {

                if (requestedAmount > 100000) {
                    await connection.rollback();

                    return res.status(400).json({
                        success: false,
                        message:
                            "Compassion Loan cannot exceed NGN 100,000."
                    });
                }

            }

            // -----------------------------------------
            // 4. Generate application number
            // -----------------------------------------

            const prefix =
                product.product_code === "CL-001"
                    ? "COMP"
                    : "LOAN";

            const applicationNo =
                `${prefix}-${Date.now()}-${memberId}`;

            const [result] = await connection.query(
                `
                INSERT INTO financing_applications
                (
                    member_id,
                    product_id,
                    application_no,
                    requested_amount,
                    requested_tenure_months,
                    purpose,
                    application_date,
                    status
                )
                VALUES
                (
                    ?, ?, ?, ?, ?, ?,
                    CURDATE(),
                    'submitted'
                )
                `,
                [
                    memberId,
                    product.product_id,
                    applicationNo,
                    requestedAmount,
                    requestedTenure,
                    purpose
                ]
            );

            await connection.commit();

            return res.status(201).json({
                success: true,
                message:
                    product.product_code === "CL-001"
                        ? "Compassion Loan application submitted successfully. Target processing time is within 24 hours."
                        : "Normal interest-free loan application submitted successfully.",

                application: {
                    applicationId:
                        result.insertId,

                    applicationNo,

                    productCode:
                        product.product_code,

                    productName:
                        product.product_name,

                    memberId,

                    requestedAmount,

                    requestedTenureMonths:
                        requestedTenure,

                    processingType:
                        product.product_code === "CL-001"
                            ? "emergency"
                            : "monthly_cycle",

                    targetSlaHours:
                        product.product_code === "CL-001"
                            ? 24
                            : null
                }
            });

        } catch (error) {
            await connection.rollback();

            console.error(
                "Loan application error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to submit loan application."
            });

        } finally {
            connection.release();
        }
    }
);
// Staff comments are separate from salary compliance clearance and approval.
router.get('/applications/:applicationId/staff-reviews',authenticateToken,requireRole(...STAFF_ROLES),async(req,res)=>{
 try{
  const [applications]=await pool.query('SELECT application_id FROM financing_applications WHERE application_id=?',[Number(req.params.applicationId)]);
  if(!applications.length)return res.status(404).json({success:false,message:'Loan application not found.'});
  const [reviews]=await pool.query("SELECT al.audit_id AS reviewId,al.user_id AS reviewerId,u.full_name AS reviewerName,al.created_at AS reviewedAt,al.after_data AS details FROM audit_logs al LEFT JOIN users u ON u.user_id=al.user_id WHERE al.entity_type='financing_application' AND al.entity_id=? AND al.action='staff_loan_review' ORDER BY al.audit_id DESC",[Number(req.params.applicationId)]);
  return res.json({success:true,reviews});
 }catch(e){return res.status(500).json({success:false,message:'Unable to load staff reviews.'});}
});
router.post('/applications/:applicationId/staff-reviews',authenticateToken,requireRole(...STAFF_ROLES),async(req,res)=>{
 const findings=String(req.body.findings||'').trim(),recommendation=String(req.body.recommendation||'');
 if(!findings||findings.length>5000||!['support','concerns','further_review'].includes(recommendation))return res.status(400).json({success:false,message:'Enter review findings (up to 5,000 characters) and a recommendation.'});
 const c=await pool.getConnection();try{
  await c.beginTransaction();const [[application]]=await c.query('SELECT application_id,status FROM financing_applications WHERE application_id=? FOR UPDATE',[Number(req.params.applicationId)]);
  if(!application){await c.rollback();return res.status(404).json({success:false,message:'Loan application not found.'});}
  if(!['submitted','under_review'].includes(application.status)){await c.rollback();return res.status(409).json({success:false,message:'This application is no longer awaiting review.'});}
  await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,after_data,ip_address,user_agent) VALUES(?,'staff_loan_review','financing_application',?,?,?,?)",[req.user.userId,application.application_id,JSON.stringify({findings,recommendation}),req.ip||null,req.get('user-agent')||null]);
  await c.commit();return res.status(201).json({success:true,message:'Staff review recorded.'});
 }catch(e){await c.rollback();return res.status(500).json({success:false,message:'Unable to save staff review.'});}finally{c.release();}
});
router.get(
    "/applications/:applicationId/compliance",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Financing Officer"),
    async (req, res) => {
        try {
            const applicationId = Number(req.params.applicationId);
            const [documents] = await pool.query(`
                SELECT document_id AS documentId, document_type AS documentType,
                       coverage_months AS coverageMonths,
                       file_name AS fileName, mime_type AS mimeType,
                       file_size_bytes AS fileSizeBytes, uploaded_at AS uploadedAt
                FROM documents
                WHERE entity_type = 'financing_application'
                  AND entity_id = ?
                  AND document_type LIKE 'salary_account_statement_%'
                ORDER BY document_type DESC, document_id DESC
            `, [applicationId]);
            const [reviews] = await pool.query(`
                SELECT al.after_data AS review, al.created_at AS reviewedAt,
                       COALESCE(CAST(JSON_UNQUOTE(JSON_EXTRACT(al.after_data, '$.reviewedThroughDocumentId')) AS UNSIGNED), 0) =
                       COALESCE((
                           SELECT MAX(d.document_id)
                           FROM documents d
                           WHERE d.entity_type = 'financing_application'
                             AND d.entity_id = ?
                             AND d.document_type LIKE 'salary_account_statement_%'
                       ), 0) AS reviewCurrent
                FROM audit_logs
                al
                WHERE entity_type = 'financing_application'
                  AND entity_id = ?
                  AND action = 'salary_statement_compliance_review'
                ORDER BY audit_id DESC LIMIT 1
            `, [applicationId, applicationId]);
            res.json({
                success: true,
                compliance: {
                    requiredMonths: 3,
                    uploadedMonths: documents.reduce((total, item) => total + Number(item.coverageMonths || 1), 0),
                    documents,
                    latestReview: reviews[0] || null
                }
            });
        } catch (error) {
            res.status(500).json({ success: false, message: error.message });
        }
    }
);

router.post(
    "/applications/:applicationId/statements",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Financing Officer"),
    withStatementUpload(statementUpload),
    async (req, res) => {
        let connection;
        let committed = false;
        const removeUploadedFile = () => {
            if (req.file?.path) {
                try { fs.unlinkSync(req.file.path); } catch { /* file may already be absent */ }
            }
        };
        try {
            const applicationId = Number(req.params.applicationId);
            if (!applicationId || !req.file) {
                removeUploadedFile();
                return res.status(400).json({ success: false, message: "Application and one combined salary-account statement file are required." });
            }
            connection = await pool.getConnection();
            await connection.beginTransaction();
            const [applications] = await connection.query(`
                SELECT fa.application_id, fa.status, fp.product_code
                FROM financing_applications fa
                JOIN financing_products fp ON fp.product_id = fa.product_id
                WHERE fa.application_id = ?
                FOR UPDATE
            `, [applicationId]);
            if (!applications.length || applications[0].product_code !== "QH-001") {
                await connection.rollback();
                removeUploadedFile();
                return res.status(400).json({ success: false, message: "Salary statements are required for normal interest-free member-loan applications." });
            }
            if (!["submitted", "under_review"].includes(applications[0].status)) {
                await connection.rollback();
                removeUploadedFile();
                return res.status(409).json({ success: false, message: "Statements can only be uploaded while the loan application is awaiting a decision." });
            }
            const documentType = "salary_account_statement_combined";
            const [existing] = await connection.query(`
                SELECT document_id FROM documents
                WHERE entity_type = 'financing_application' AND entity_id = ? AND document_type = ?
                LIMIT 1
            `, [applicationId, documentType]);
            if (existing.length) {
                await connection.rollback();
                removeUploadedFile();
                return res.status(409).json({ success: false, message: "A combined salary-account statement is already recorded for this application." });
            }
            const [result] = await connection.query(`
                INSERT INTO documents
                    (entity_type, entity_id, document_type, coverage_months, file_name, storage_key,
                     mime_type, file_size_bytes, uploaded_by)
                VALUES ('financing_application', ?, ?, 3, ?, ?, ?, ?, ?)
            `, [
                applicationId, documentType, req.file.originalname, req.file.filename,
                req.file.mimetype, req.file.size, req.user.userId
            ]);
            await saveStatement(connection,result.insertId,req.file);
            await connection.commit();
            committed = true;
            res.status(201).json({ success: true, document: {
                documentId: result.insertId, coverageMonths: 3, fileName: req.file.originalname
            } });
        } catch (error) {
            if (connection) await connection.rollback();
            if (!committed) removeUploadedFile();
            res.status(error.status||500).json({ success: false, code:error.code, message: error.message });
        } finally {
            if (connection) connection.release();
        }
    }
);

router.get(
    "/applications/:applicationId/statements/:documentId",
    authenticateToken,
    requireRole("Super Administrator", "Manager", "Financing Officer"),
    async (req, res) => {
        try {
            const [rows] = await pool.query(`
                SELECT file_name, storage_key, mime_type
                FROM documents
                WHERE document_id = ? AND entity_id = ?
                  AND entity_type = 'financing_application'
                  AND document_type LIKE 'salary_account_statement_%'
                LIMIT 1
            `, [Number(req.params.documentId), Number(req.params.applicationId)]);
            if (!rows.length) return res.status(404).json({ success: false, message: "Salary statement not found." });
            const stored=await readStatement(pool,Number(req.params.documentId));
            if(stored){res.type(rows[0].mime_type||'application/octet-stream');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Cache-Control','private, no-store');res.setHeader('Content-Disposition',`inline; filename="${path.basename(rows[0].file_name).replace(/[\r\n"]/g,'')}"`);return res.send(stored);}
            const filePath = path.resolve(statementRoot, rows[0].storage_key);
            if (!filePath.startsWith(`${statementRoot}${path.sep}`) || !fs.existsSync(filePath)) {
                return res.status(404).json({ success: false, message: "Stored salary statement file is unavailable." });
            }
            res.type(rows[0].mime_type || "application/octet-stream");
            res.setHeader("Content-Disposition", `inline; filename="${path.basename(rows[0].file_name).replaceAll('"', "")}"`);
            res.sendFile(filePath);
        } catch (error) {
            res.status(500).json({ success: false, message: error.message });
        }
    }
);

router.post(
    "/applications/:applicationId/compliance-review",
    authenticateToken,
    requireRole("Super Administrator", "Manager"),
    async (req, res) => {
        let connection;
        try {
            const applicationId = Number(req.params.applicationId);
            const {
                salaryVerified, interestBasedBorrowingDetected,
                findings, recommendation
            } = req.body;
            if (typeof salaryVerified !== "boolean" || typeof interestBasedBorrowingDetected !== "boolean" ||
                !["proceed", "deny", "disciplinary_review"].includes(recommendation) ||
                !String(findings || "").trim()) {
                return res.status(400).json({ success: false, message: "Verification findings and a valid committee recommendation are required." });
            }
            connection = await pool.getConnection();
            await connection.beginTransaction();
            const [applications] = await connection.query(`
                SELECT fa.application_id, fa.status, fp.product_code
                FROM financing_applications fa
                JOIN financing_products fp ON fp.product_id = fa.product_id
                WHERE fa.application_id = ?
                FOR UPDATE
            `, [applicationId]);
            if (!applications.length || applications[0].product_code !== "QH-001") {
                await connection.rollback();
                return res.status(404).json({ success: false, message: "Normal interest-free loan application not found." });
            }
            if (!["submitted", "under_review"].includes(applications[0].status)) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "Compliance review can only be recorded while the application is awaiting a decision." });
            }
            const [documentRows] = await connection.query(`
                SELECT COALESCE(SUM(coverage_months), 0) AS month_count,
                       MAX(document_id) AS latest_document_id
                FROM documents
                WHERE entity_type = 'financing_application' AND entity_id = ?
                  AND document_type LIKE 'salary_account_statement_%'
            `, [applicationId]);
            if (Number(documentRows[0].month_count) < 3) {
                await connection.rollback();
                return res.status(409).json({ success: false, message: "A salary-account statement file covering at least three months is required before compliance review." });
            }
            const review = {
                salaryVerified,
                interestBasedBorrowingDetected,
                findings: String(findings).trim(),
                recommendation,
                reviewedThroughDocumentId: Number(documentRows[0].latest_document_id),
                reviewedBy: req.user.userId
            };
            await connection.query(`
                INSERT INTO audit_logs
                    (user_id, action, entity_type, entity_id, before_data, after_data, ip_address, user_agent)
                VALUES (?, 'salary_statement_compliance_review', 'financing_application', ?, NULL, ?, ?, ?)
            `, [
                req.user.userId, applicationId, JSON.stringify(review),
                req.ip || null, req.get("user-agent") || null
            ]);
            await connection.commit();
            res.json({ success: true, message: "Salary-account compliance review recorded.", review });
        } catch (error) {
            if (connection) await connection.rollback();
            res.status(500).json({ success: false, message: error.message });
        } finally {
            if (connection) connection.release();
        }
    }
);

router.post(
    "/applications/:applicationId/approve",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager"
    ),
    async (req, res) => {

        const connection = await pool.getConnection();

        try {
            await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            await connection.beginTransaction();

            const applicationId = Number(
                req.params.applicationId
            );

            const {
                approvedAmount,
                approvedTenureMonths,
                firstDueDate
            } = req.body;

            const amount =
                Number(approvedAmount);

            const tenure =
                Number(approvedTenureMonths);

            if (
                !applicationId ||
                !amount ||
                !tenure ||
                !firstDueDate
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Application ID, approved amount, tenure and first due date are required."
                });
            }

            if (amount <= 0) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Approved amount must be greater than zero."
                });
            }

            const [applications] =
                await connection.query(
                    `
                    SELECT
                        fa.application_id,
                        fa.application_no,
                        fa.member_id,
                        fa.product_id,
                        fa.requested_amount,
                        fa.requested_tenure_months,
                        fa.status,
                        fa.requires_guarantors,
                        fp.product_code,
                        fp.product_name,
                        fp.product_type,
                        fp.is_active
                    FROM financing_applications fa
                    JOIN financing_products fp
                        ON fp.product_id = fa.product_id
                    WHERE fa.application_id = ?
                    FOR UPDATE
                    `,
                    [applicationId]
                );

            if (applications.length === 0) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Loan application not found."
                });
            }

            const application =
                applications[0];
            await lockMembers(connection,[application.member_id]);

            if (application.requires_guarantors) {
                const [guarantorStatus] = await connection.query(`SELECT
                    SUM(status = 'accepted') AS accepted_count,
                    SUM(status = 'declined') AS declined_count,
                    COUNT(*) AS guarantor_count
                    FROM loan_application_guarantors WHERE application_id = ?`, [applicationId]);
                if (Number(guarantorStatus[0].guarantor_count) !== 2 ||
                    Number(guarantorStatus[0].accepted_count) !== 2 || Number(guarantorStatus[0].declined_count) !== 0) {
                    await connection.rollback();
                    return res.status(409).json({ success: false, message: "Both selected guarantors must accept before this application can be approved." });
                }
            }

            if (
                !["QH-001", "CL-001"].includes(
                    application.product_code
                ) ||
                application.product_type !==
                    "qard_hasan" ||
                !application.is_active
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "This is not an active supported interest-free loan product."
                });
            }
            // -----------------------------------------
            // Eligibility checks
            // -----------------------------------------

            const eligibility =
                await getMemberEligibility(
                    connection,
                    application.member_id
                );

            if (!eligibility.retirementEligibility.canApplyForLoans) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: eligibility.retirementEligibility.message || "This member is within 18 months of mandatory retirement and cannot receive a new loan.", retirementEligibility: eligibility.retirementEligibility });
            }

            const proposedMonthlyInstallment =
                Number(
                    (
                        amount / tenure
                    ).toFixed(2)
                );

            // -----------------------------------------
            // Normal Loan: maximum 2x ordinary savings
            // -----------------------------------------

            if (
                application.product_code === "QH-001" &&
                amount >
                    eligibility.maximumAdditionalNormalLoan
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Normal loan amount exceeds the member's remaining 2x savings limit. Maximum additional principal allowed is NGN ${eligibility.maximumAdditionalNormalLoan.toFixed(2)} after existing outstanding normal-loan principal of NGN ${eligibility.existingNormalLoanOutstanding.toFixed(2)}.`
                });
            }

            // -----------------------------------------
            // Salary affordability rule
            // -----------------------------------------

            if (
                proposedMonthlyInstallment >
                eligibility.availableMonthlyCapacity
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Proposed monthly installment of NGN ${proposedMonthlyInstallment.toFixed(2)} exceeds the member's available monthly repayment capacity of NGN ${eligibility.availableMonthlyCapacity.toFixed(2)}.`
                });
            }

            let maximumTenure;

            if (
                application.product_code ===
                "CL-001"
            ) {
                maximumTenure = 5;

                if (amount > 100000) {
                    await connection.rollback();

                    return res.status(400).json({
                        success: false,
                        message:
                            "Compassion Loan approval cannot exceed NGN 100,000."
                    });
                }

            } else {
                maximumTenure = 18;
            }

            if (
                tenure < 1 ||
                tenure > maximumTenure
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Approved tenure cannot exceed ${maximumTenure} months for this loan product.`
                });
            }

            if (
                ![
                    "submitted",
                    "under_review"
                ].includes(
                    application.status
                )
            ) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        `Application cannot be approved because its current status is ${application.status}.`
                });
            }

            if (
                amount >
                Number(
                    application.requested_amount
                )
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Approved amount cannot exceed the requested amount."
                });
            }

            const [existingFinancing] =
                await connection.query(
                    `
                    SELECT financing_id
                    FROM financing_accounts
                    WHERE application_id = ?
                    LIMIT 1
                    `,
                    [applicationId]
                );

            if (
                existingFinancing.length > 0
            ) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        "A loan account already exists for this application."
                });
            }

            const totalRepayable =
                amount;

            const regularInstallment =
                Math.floor(
                    (amount / tenure) *
                    100
                ) / 100;

            const financingPrefix =
                application.product_code ===
                "CL-001"
                    ? "COMP"
                    : "IFL";

            const financingNo =
                `${financingPrefix}-${Date.now()}`;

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
                        "Invalid first due date."
                });
            }

            const additionalApproval=await checkAdditionalApproval(connection,applicationId,application.member_id,firstDueDate,tenure);
            let maturityDate =
                new Date(firstDue);

            maturityDate.setMonth(
                maturityDate.getMonth() +
                tenure -
                1
            );

            if(additionalApproval)maturityDate=new Date(additionalApproval.maturity+'T00:00:00');
            if (
                application.product_code === "QH-001" &&
                eligibility.initialNormalLoan?.maturityDate
            ) {
                const initialMaturityDate =
                    new Date(
                        eligibility.initialNormalLoan.maturityDate
                    );

                if (
                    Number.isNaN(
                        initialMaturityDate.getTime()
                    ) ||
                    maturityDate > initialMaturityDate
                ) {
                    await connection.rollback();

                    return res.status(400).json({
                        success: false,
                        message:
                            `Additional loan must be fully payable by the initial loan maturity date (${eligibility.initialNormalLoan.maturityDate}).`
                    });
                }
            }

            const formatDate = (date) => {
                const year =
                    date.getFullYear();

                const month =
                    String(
                        date.getMonth() + 1
                    ).padStart(2, "0");

                const day =
                    String(
                        date.getDate()
                    ).padStart(2, "0");

                return `${year}-${month}-${day}`;
            };

            await connection.query(
                `
                UPDATE financing_applications
                SET
                    status = 'approved',
                    approved_amount = ?,
                    approved_tenure_months = ?,
                    decision_date = CURDATE()
                WHERE application_id = ?
                `,
                [
                    amount,
                    tenure,
                    applicationId
                ]
            );

            const [loanResult] =
                await connection.query(
                    `
                    INSERT INTO financing_accounts
                    (
                        application_id,
                        financing_no,
                        member_id,
                        product_id,
                        principal_amount,
                        markup_profit,
                        admin_fee,
                        total_repayable,
                        tenure_months,
                        installment_frequency,
                        installment_amount,
                        first_due_date,
                        maturity_date,
                        status
                    )
                    VALUES
                    (
                        ?, ?, ?, ?, ?,
                        0.00,
                        0.00,
                        ?,
                        ?,
                        'monthly',
                        ?,
                        ?,
                        ?,
                        'approved'
                    )
                    `,
                    [
                        applicationId,
                        financingNo,
                        application.member_id,
                        application.product_id,
                        amount,
                        totalRepayable,
                        tenure,
                        regularInstallment,
                        firstDueDate,
                        formatDate(
                            maturityDate
                        )
                    ]
                );

            const financingId =
                loanResult.insertId;

            let allocatedPrincipal = 0;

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

                if(additionalApproval){const anchored=new Date(addMonths(additionalApproval.maturity,installmentNo-tenure)+'T00:00:00');dueDate.setTime(anchored.getTime());}

                let principalDue;

                if (
                    installmentNo ===
                    tenure
                ) {
                    principalDue =
                        Number(
                            (
                                amount -
                                allocatedPrincipal
                            ).toFixed(2)
                        );
                } else {
                    principalDue =
                        regularInstallment;

                    allocatedPrincipal =
                        Number(
                            (
                                allocatedPrincipal +
                                regularInstallment
                            ).toFixed(2)
                        );
                }

                await connection.query(
                    `
                    INSERT INTO financing_installments
                    (
                        financing_id,
                        installment_no,
                        due_date,
                        principal_due,
                        profit_due,
                        fee_due,
                        amount_paid,
                        status
                    )
                    VALUES
                    (
                        ?, ?, ?, ?,
                        0.00,
                        0.00,
                        0.00,
                        'pending'
                    )
                    `,
                    [
                        financingId,
                        installmentNo,
                        formatDate(
                            dueDate
                        ),
                        principalDue
                    ]
                );
            }

            await connection.commit();

            return res.status(201).json({
                success: true,
                message:
                    application.product_code ===
                    "CL-001"
                        ? "Compassion Loan approved and repayment schedule generated successfully."
                        : "Interest-free loan approved and repayment schedule generated successfully.",

                loan: {
                    financingId,
                    financingNo,
                    applicationId,
                    memberId:
                        application.member_id,
                    productCode:
                        application.product_code,
                    productName:
                        application.product_name,
                    principalAmount:
                        amount,
                    interest:
                        0,
                    profit:
                        0,
                    totalRepayable:
                        totalRepayable,
                    tenureMonths:
                        tenure,
                    installmentAmount:
                        regularInstallment,
                    firstDueDate,
                    maturityDate:
                        formatDate(
                            maturityDate
                        ),
                    status:
                        "approved"
                }
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Loan approval error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to approve loan."
            });

        } finally {
            connection.release();
        }
    }
);
router.post(
    "/:financingId/disburse",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant"
    ),
    async (req, res) => {

        const connection = await pool.getConnection();

        try {
            await connection.beginTransaction();

            const financingId = Number(req.params.financingId);

            const {
                paymentMethodId,
                bankAccountId,
                disbursementDate,
                paymentReference
            } = req.body;

            if (
                !financingId ||
                !paymentMethodId ||
                !disbursementDate
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Financing ID, payment method and disbursement date are required."
                });
            }

            // -----------------------------------------
            // 1. Lock and retrieve approved loan
            // -----------------------------------------

            const [loans] = await connection.query(
                `
                SELECT
                    fa.financing_id,
                    fa.financing_no,
                    fa.application_id,
                    fa.member_id,
                    fa.principal_amount,
                    fa.total_repayable,
                    fa.status,
                    fp.product_code,
                    fp.product_type
                FROM financing_accounts fa
                JOIN financing_products fp
                    ON fp.product_id = fa.product_id
                WHERE fa.financing_id = ?
                FOR UPDATE
                `,
                [financingId]
            );

            if (loans.length === 0) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message: "Loan account not found."
                });
            }

            const loan = loans[0];

            // -----------------------------------------
            // Recheck affordability before disbursement
            // -----------------------------------------

            const eligibility =
                await getMemberEligibility(
                    connection,
                    loan.member_id
                );

            if (!eligibility.retirementEligibility.canApplyForLoans) {
                await connection.rollback();
                return res.status(403).json({ success: false, message: eligibility.retirementEligibility.message || "This member is within 18 months of mandatory retirement and cannot receive a new loan.", retirementEligibility: eligibility.retirementEligibility });
            }

            const [installmentRows] =
                await connection.query(
                    `
                    SELECT installment_amount
                    FROM financing_accounts
                    WHERE financing_id = ?
                    LIMIT 1
                    `,
                    [financingId]
                );

            if (
                installmentRows.length === 0
            ) {
                throw new Error(
                    "Loan installment information was not found."
                );
            }

            const proposedMonthlyInstallment =
                Number(
                    installmentRows[0]
                        .installment_amount
                );

            /*
             * getMemberEligibility() currently includes approved
             * loans in existing obligations.
             *
             * Since this very loan is already approved, subtract
             * its installment before testing it again, otherwise
             * we would count it twice.
             */

            const availableCapacityBeforeThisLoan =
                Number(
                    (
                        eligibility.availableMonthlyCapacity +
                        proposedMonthlyInstallment
                    ).toFixed(2)
                );

            if (
                proposedMonthlyInstallment >
                availableCapacityBeforeThisLoan
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Loan cannot be disbursed because the member's current salary-backed obligations now exceed the allowed 80% repayment ceiling. Available capacity for this loan is NGN ${availableCapacityBeforeThisLoan.toFixed(2)}, while the approved monthly installment is NGN ${proposedMonthlyInstallment.toFixed(2)}.`
                });
            }

            // -----------------------------------------
            // 2. Confirm interest-free loan
            // -----------------------------------------

            if (
                !["QH-001", "CL-001"].includes(
                    loan.product_code
                ) ||
                loan.product_type !== "qard_hasan"
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Only an approved interest-free member or Compassion Loan can be disbursed through this endpoint."
                });
            }

            if (loan.status !== "approved") {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        `Loan cannot be disbursed because its current status is ${loan.status}.`
                });
            }

            // -----------------------------------------
            // 3. Validate payment method
            // -----------------------------------------

            const [paymentMethods] =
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

            if (paymentMethods.length === 0) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Selected payment method is invalid or inactive."
                });
            }

            const paymentMethod =
                paymentMethods[0];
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
                        "Cheque number is required for cheque disbursement."
                });
            }

            if (loan.product_code === "QH-001") {
                const [statementRows] = await connection.query(`
                    SELECT COALESCE(SUM(coverage_months), 0) AS month_count
                    FROM documents
                    WHERE entity_type = 'financing_application'
                      AND entity_id = ?
                      AND document_type LIKE 'salary_account_statement_%'
                `, [loan.application_id]);
                if (Number(statementRows[0].month_count) < 3) {
                    await connection.rollback();
                    return res.status(409).json({
                        success: false,
                        message: "Normal loan approval requires a salary-account statement file covering at least three months."
                    });
                }
                const [reviewRows] = await connection.query(`
                    SELECT al.after_data,
                           COALESCE((
                               SELECT MAX(d.document_id)
                               FROM documents d
                               WHERE d.entity_type = 'financing_application'
                                 AND d.entity_id = ?
                                 AND d.document_type LIKE 'salary_account_statement_%'
                           ), 0) AS latest_document_id
                    FROM audit_logs al
                    WHERE al.entity_type = 'financing_application'
                      AND al.entity_id = ?
                      AND al.action = 'salary_statement_compliance_review'
                    ORDER BY al.audit_id DESC LIMIT 1
                `, [loan.application_id, loan.application_id]);
                let complianceReview = reviewRows[0]?.after_data || null;
                if (typeof complianceReview === "string") {
                    try { complianceReview = JSON.parse(complianceReview); } catch { complianceReview = null; }
                }
                if (Number(complianceReview?.reviewedThroughDocumentId || 0) !== Number(reviewRows[0]?.latest_document_id || 0) ||
                    !complianceReview?.salaryVerified ||
                    complianceReview?.interestBasedBorrowingDetected ||
                    complianceReview?.recommendation !== "proceed") {
                    await connection.rollback();
                    return res.status(409).json({
                        success: false,
                        message: "Normal loan approval requires a current compliance review of all uploaded statements, confirming salary and recommending that the application proceed."
                    });
                }
            }
            // -----------------------------------------
            // 4. Get Loan Receivable account
            // -----------------------------------------

            const [receivableRows] =
                await connection.query(
                    `
                    SELECT account_id
                    FROM chart_of_accounts
                    WHERE account_code = '1100'
                      AND is_active = TRUE
                    LIMIT 1
                    `
                );

            if (receivableRows.length === 0) {
                throw new Error(
                    "Account 1100 - Member Interest-Free Loan Receivable is not configured."
                );
            }

            const loanReceivableAccountId =
                receivableRows[0].account_id;

            // -----------------------------------------
            // 5. Determine cash / bank GL account
            // -----------------------------------------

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
                            "Selected cooperative bank account is invalid or inactive."
                    });
                }

                cashOrBankAccountId =
                    bankRows[0].coa_account_id;
            }
            // -----------------------------------------
            // 6. Generate transaction references
            // -----------------------------------------

            const uniquePart =
                `${Date.now()}-${financingId}`;

            const disbursementNo =
                `DISB-${uniquePart}`;

            const journalReference =
                `JNL-${uniquePart}`;

            // -----------------------------------------
            // 7. Create journal header
            // -----------------------------------------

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
                        'loan_disbursement',
                        ?,
                        ?,
                        'draft',
                        ?
                    )
                    `,
                    [
                        disbursementDate,
                        journalReference,
                        financingId,
                        `Interest-free loan disbursement ${loan.financing_no}`,
                        req.user.userId
                    ]
                );

            const journalId =
                journalResult.insertId;

            // -----------------------------------------
            // 8. Debit member loan receivable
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
                    ?, ?, ?, ?, ?, 0.00
                )
                `,
                [
                    journalId,
                    loanReceivableAccountId,
                    loan.member_id,
                    `Interest-free loan receivable ${loan.financing_no}`,
                    loan.principal_amount
                ]
            );

            // -----------------------------------------
            // 9. Credit cash / bank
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
                    ?, ?, ?, ?, 0.00, ?
                )
                `,
                [
                    journalId,
                    cashOrBankAccountId,
                    loan.member_id,
                    `Interest-free loan disbursement ${loan.financing_no}`,
                    loan.principal_amount
                ]
            );

            // -----------------------------------------
            // 10. Create disbursement record
            // -----------------------------------------

            const [disbursementResult] =
                await connection.query(
                    `
                    INSERT INTO disbursements
                    (
                        disbursement_no,
                        financing_id,
                        member_id,
                        disbursement_date,
                        payment_method_id,
                        bank_account_id,
                        amount,
                        purpose,
                        status,
                        journal_id,
                        created_by
                    )
                    VALUES
                    (
                        ?, ?, ?, ?, ?, ?, ?,
                        'Interest-free member loan disbursement',
                        'posted',
                        ?,
                        ?
                    )
                    `,
                    [
                        disbursementNo,
                        financingId,
                        loan.member_id,
                        disbursementDate,
                        paymentMethodId,
                        bankAccountId || null,
                        loan.principal_amount,
                        journalId,
                        req.user.userId
                    ]
                );

            // -----------------------------------------
            // 11. Use controlled journal posting
            // -----------------------------------------

            await connection.query(
                `
                CALL sp_post_journal(?, ?)
                `,
                [
                    journalId,
                    req.user.userId
                ]
            );

            // -----------------------------------------
            // 12. Activate loan
            // -----------------------------------------

            await connection.query(
                `
                UPDATE financing_accounts
                SET
                    disbursement_date = ?,
                    status = 'active'
                WHERE financing_id = ?
                `,
                [
                    disbursementDate,
                    financingId
                ]
            );

            await connection.commit();

            return res.status(201).json({
                success: true,
                message:
                    "Interest-free loan disbursed and posted successfully.",
                disbursement: {
                    disbursementId:
                        disbursementResult.insertId,

                    disbursementNo,

                    financingId,

                    financingNo:
                        loan.financing_no,

                    paymentMethod:
                        paymentMethod.name,

                    amount:
                        Number(
                            loan.principal_amount
                        ),

                    journalId,

                    loanStatus:
                        "active"
                }
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Loan disbursement error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to disburse loan."
            });

        } finally {
            connection.release();
        }
    }
);
router.post(
    "/:financingId/repay",
    authenticateToken,
    requireRole(
        "Super Administrator",
        "Manager",
        "Accountant",
        "Cashier"
    ),
    async (req, res) => {

        const connection = await pool.getConnection();

        try {
            await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
            await connection.beginTransaction();

            const financingId =
                Number(req.params.financingId);

            const {
                amount,
                paymentMethodId,
                bankAccountId,
                paymentDate,
                externalReference
            } = req.body;

            const paymentAmount =
                Number(amount);

            if (
                !financingId ||
                !paymentAmount ||
                paymentAmount <= 0 ||
                !paymentMethodId ||
                !paymentDate
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Financing ID, positive repayment amount, payment method and payment date are required."
                });
            }

            // -----------------------------------------
            // 1. Lock active loan
            // -----------------------------------------

            const [[owner]]=await connection.query('SELECT member_id FROM financing_accounts WHERE financing_id=?',[financingId]);
            if(!owner){await connection.rollback();return res.status(404).json({success:false,message:'Loan account not found.'});}
            await lockMembers(connection,[owner.member_id]);

            const [loans] =
                await connection.query(
                    `
                    SELECT
                        fa.financing_id,
                        fa.financing_no,
                        fa.member_id,
                        fa.principal_amount,
                        fa.total_repayable,
                        fa.status,
                        fp.product_code,
                        fp.product_type
                    FROM financing_accounts fa
                    JOIN financing_products fp
                        ON fp.product_id = fa.product_id
                    WHERE fa.financing_id = ?
                    FOR UPDATE
                    `,
                    [financingId]
                );

            if (loans.length === 0) {
                await connection.rollback();

                return res.status(404).json({
                    success: false,
                    message:
                        "Loan account not found."
                });
            }

            const loan = loans[0];
            if(Number(loan.member_id)!==Number(owner.member_id)){await connection.rollback();return res.status(409).json({success:false,code:'LOAN_PROFILE_CHANGED',message:'The loan profile changed while this payment was being prepared. Refresh before trying again.'});}


            if (
                loan.product_code !== "QH-001" ||
                loan.product_type !== "qard_hasan"
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "This repayment endpoint is only for interest-free member loans."
                });
            }

            if (loan.status !== "active") {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        `Loan repayment cannot be posted because the loan status is ${loan.status}.`
                });
            }

            const requirements=await getMonthlyDebt(connection,loan.member_id,paymentDate);
            const priorityIssues=allocationIssues(requirements,{normalLoan:paymentAmount},paymentAmount);
            if(priorityIssues.length){await connection.rollback();return res.status(422).json({success:false,code:'DEBT_PRIORITY_REQUIRED',message:'Use Collections to cover business first, then compassion, before normal loan. '+priorityIssues.join(' ')});}

            // -----------------------------------------
            // 2. Validate payment method
            // -----------------------------------------

            const [paymentMethods] =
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

            if (paymentMethods.length === 0) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        "Payment method is invalid or inactive."
                });
            }

            const paymentMethod =
                paymentMethods[0];

            // -----------------------------------------
            // 3. Lock repayment schedule
            // -----------------------------------------

            const [installments] =
                await connection.query(
                    `
                    SELECT
                        installment_id,
                        installment_no,
                        due_date,
                        principal_due,
                        amount_paid,
                        status
                    FROM financing_installments
                    WHERE financing_id = ?
                    ORDER BY installment_no
                    FOR UPDATE
                    `,
                    [financingId]
                );

            if (installments.length === 0) {
                throw new Error(
                    "Loan repayment schedule was not found."
                );
            }

            // Calculate outstanding principal in cents
            let outstandingCents = 0;

            for (const installment of installments) {

                const dueCents =
                    Math.round(
                        Number(
                            installment.principal_due
                        ) * 100
                    );

                const paidCents =
                    Math.round(
                        Number(
                            installment.amount_paid
                        ) * 100
                    );

                outstandingCents +=
                    dueCents - paidCents;
            }

            const paymentCents =
                Math.round(
                    paymentAmount * 100
                );

            if (outstandingCents <= 0) {
                await connection.rollback();

                return res.status(409).json({
                    success: false,
                    message:
                        "This loan has no outstanding balance."
                });
            }

            if (
                paymentCents >
                outstandingCents
            ) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message:
                        `Repayment exceeds the outstanding balance of NGN ${(outstandingCents / 100).toFixed(2)}.`
                });
            }

            // -----------------------------------------
            // 4. Determine cash / bank GL account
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

                if (bankRows.length === 0) {
                    await connection.rollback();

                    return res.status(400).json({
                        success: false,
                        message:
                            "Selected bank account is invalid or inactive."
                    });
                }

                cashOrBankAccountId =
                    bankRows[0].coa_account_id;

            } else {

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

                if (cashRows.length === 0) {
                    throw new Error(
                        "Cash on Hand account 1010 is not configured."
                    );
                }

                cashOrBankAccountId =
                    cashRows[0].account_id;
            }

            // -----------------------------------------
            // 5. Get loan receivable GL account
            // -----------------------------------------

            const [receivableRows] =
                await connection.query(
                    `
                    SELECT account_id
                    FROM chart_of_accounts
                    WHERE account_code = '1100'
                      AND is_active = TRUE
                    LIMIT 1
                    `
                );

            if (
                receivableRows.length === 0
            ) {
                throw new Error(
                    "Member Interest-Free Loan Receivable account 1100 is not configured."
                );
            }

            const loanReceivableAccountId =
                receivableRows[0].account_id;

            // -----------------------------------------
            // 6. Generate references
            // -----------------------------------------

            const uniquePart =
                `${Date.now()}-${financingId}`;

            const receiptNo =
                `RCP-${uniquePart}`;

            const journalReference =
                `JNL-RPY-${uniquePart}`;

            // -----------------------------------------
            // 7. Create journal header
            // -----------------------------------------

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
                        'loan_repayment',
                        ?,
                        ?,
                        'draft',
                        ?
                    )
                    `,
                    [
                        paymentDate,
                        journalReference,
                        financingId,
                        `Interest-free loan repayment ${loan.financing_no}`,
                        req.user.userId
                    ]
                );

            const journalId =
                journalResult.insertId;

            // -----------------------------------------
            // 8. Create receipt
            // -----------------------------------------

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
                        'Interest-free loan repayment',
                        'pending',
                        ?,
                        ?
                    )
                    `,
                    [
                        receiptNo,
                        loan.member_id,
                        paymentDate,
                        paymentMethodId,
                        bankAccountId || null,
                        paymentAmount,
                        externalReference || null,
                        journalId,
                        req.user.userId
                    ]
                );

            const receiptId =
                receiptResult.insertId;

            // -----------------------------------------
            // 9. Allocate receipt to loan
            // -----------------------------------------

            const [allocationResult] =
                await connection.query(
                    `
                    INSERT INTO receipt_allocations
                    (
                        receipt_id,
                        allocation_type,
                        financing_id,
                        amount
                    )
                    VALUES
                    (
                        ?,
                        'financing_repayment',
                        ?,
                        ?
                    )
                    `,
                    [
                        receiptId,
                        financingId,
                        paymentAmount
                    ]
                );

            const allocationId =
                allocationResult.insertId;

            // -----------------------------------------
            // 10. Allocate money oldest installment first
            // -----------------------------------------

            let remainingCents =
                paymentCents;

            const allocations = [];

            for (
                const installment of installments
            ) {

                if (remainingCents <= 0) {
                    break;
                }

                const principalDueCents =
                    Math.round(
                        Number(
                            installment.principal_due
                        ) * 100
                    );

                const alreadyPaidCents =
                    Math.round(
                        Number(
                            installment.amount_paid
                        ) * 100
                    );

                const installmentOutstanding =
                    principalDueCents -
                    alreadyPaidCents;

                if (
                    installmentOutstanding <= 0
                ) {
                    continue;
                }

                const allocatedCents =
                    Math.min(
                        remainingCents,
                        installmentOutstanding
                    );

                const allocatedAmount =
                    allocatedCents / 100;

                const newPaidCents =
                    alreadyPaidCents +
                    allocatedCents;

                let newStatus;

                if (
                    newPaidCents >=
                    principalDueCents
                ) {
                    newStatus = "paid";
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
                                THEN ?
                                ELSE NULL
                            END
                    WHERE installment_id = ?
                    `,
                    [
                        newPaidCents / 100,
                        newStatus,
                        newStatus,
                        paymentDate,
                        installment.installment_id
                    ]
                );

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
                        allocatedAmount,
                        paymentDate
                    ]
                );

                allocations.push({
                    installmentNo:
                        installment.installment_no,

                    amount:
                        allocatedAmount
                });

                remainingCents -=
                    allocatedCents;
            }

            if (remainingCents !== 0) {
                throw new Error(
                    "Repayment allocation could not be completed."
                );
            }

            // -----------------------------------------
            // 11. Journal:
            //
            // Dr Cash / Bank
            // Cr Loan Receivable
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
                    ?, ?, ?, ?, ?, 0.00
                )
                `,
                [
                    journalId,
                    cashOrBankAccountId,
                    loan.member_id,
                    `Loan repayment received ${loan.financing_no}`,
                    paymentAmount
                ]
            );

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
                    ?, ?, ?, ?, 0.00, ?
                )
                `,
                [
                    journalId,
                    loanReceivableAccountId,
                    loan.member_id,
                    `Loan receivable reduction ${loan.financing_no}`,
                    paymentAmount
                ]
            );

            // -----------------------------------------
            // 12. Controlled journal posting
            // -----------------------------------------

            await connection.query(
                `
                CALL sp_post_journal(?, ?)
                `,
                [
                    journalId,
                    req.user.userId
                ]
            );

            // -----------------------------------------
            // 13. Mark receipt posted
            // -----------------------------------------

            await connection.query(
                `
                UPDATE receipts
                SET status = 'posted'
                WHERE receipt_id = ?
                `,
                [receiptId]
            );

            // -----------------------------------------
            // 14. Calculate new outstanding balance
            // -----------------------------------------

            const newOutstandingCents =
                outstandingCents -
                paymentCents;

            let loanStatus =
                "active";

            if (
                newOutstandingCents === 0
            ) {

                await connection.query(
                    `
                    UPDATE financing_accounts
                    SET status = 'fully_paid'
                    WHERE financing_id = ?
                    `,
                    [financingId]
                );

                loanStatus =
                    "fully_paid";
            }

            await connection.commit();

            return res.status(201).json({
                success: true,

                message:
                    loanStatus === "fully_paid"
                        ? "Final repayment posted. Loan is now fully paid."
                        : "Loan repayment posted successfully.",

                repayment: {
                    receiptId,
                    receiptNo,

                    financingId,

                    financingNo:
                        loan.financing_no,

                    paymentMethod:
                        paymentMethod.name,

                    amount:
                        paymentAmount,

                    outstandingBalance:
                        newOutstandingCents /
                        100,

                    loanStatus,

                    journalId,

                    installments:
                        allocations
                }
            });

        } catch (error) {

            await connection.rollback();

            console.error(
                "Loan repayment error:",
                error
            );

            return res.status(500).json({
                success: false,
                message:
                    error.message ||
                    "Unable to post loan repayment."
            });

        } finally {
            connection.release();
        }
    }
);
module.exports = router;
