const externalGuarantees=require('../services/externalBusinessGuarantees');
const topups=require('../services/depositTopups');
const {additionalContext,saveAdditional,additionalLinks}=require('../services/additionalLoan');
const {saveStatement,readStatement}=require('../services/statementStorage');
const {statementUpload}=require('../services/statementUpload');
const {assertAvailable}=require('../services/internalBusinessControls');
const {isAutomaticPrepared}=require("../services/automaticReview");
const {getMonthlyDebt,allocationIssues}=require("../services/monthlyDebt");
const {lockMembers,FinancialValidationError}=require("../services/shareCapital");
const {lockDepositPeriod}=require("../services/pendingDepositControls");
const {ALLOCATION_FIELDS,allocationValues,loanMode} = require("../services/loanAllocations");
const {periodDeadlineSql} = require("../services/pendingDepositControls");
const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const path = require("path");
const fs = require("fs");
const crypto = require("crypto");
const PDFDocument = require("pdfkit");

const pool = require("../db");
const { authenticateToken, requireRole } = require("../middleware/auth");
const { authenticateMember } = require("../middleware/memberAuth");
const { getMemberEligibility } = require("../services/eligibility");
const { PIN_PATTERN, setMemberPin, verifyMemberPin } = require("../services/memberPin");

const router = express.Router();

router.get("/security/pin-status", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT transaction_pin_hash IS NOT NULL AS pin_set,
            pin_locked_until FROM member_portal_accounts WHERE member_portal_account_id = ?`,
        [req.member.portalAccountId]);
        return res.json({ success: true, pinSet: Boolean(rows[0]?.pin_set), pinLockedUntil: rows[0]?.pin_locked_until || null });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load transaction PIN status." });
    }
});

router.post("/security/pin", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    const { currentPassword, pin, confirmPin } = req.body || {};
    if (String(pin || "") !== String(confirmPin || "") || !PIN_PATTERN.test(String(pin || ""))) {
        return res.status(400).json({ success: false, message: "Enter the same 4 to 6 digit PIN twice." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query("SELECT password_hash FROM member_portal_accounts WHERE member_portal_account_id = ? FOR UPDATE", [req.member.portalAccountId]);
        if (!rows.length || !(await bcrypt.compare(String(currentPassword || ""), rows[0].password_hash))) {
            await connection.rollback();
            return res.status(401).json({ success: false, message: "Your current login password is incorrect." });
        }
        await setMemberPin(connection, req.member.portalAccountId, String(pin));
        await connection.commit();
        return res.json({ success: true, message: "Transaction PIN saved securely." });
    } catch (error) {
        await connection.rollback();
        return res.status(error.status || 500).json({ success: false, message: error.message || "Unable to save transaction PIN." });
    } finally { connection.release(); }
});

router.get("/guarantees", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT guarantor_request.loan_application_guarantor_id AS request_id,
            guarantor_request.status, guarantor_request.requested_at, guarantor_request.responded_at, guarantor_request.liability_declaration,
            app.application_no, app.requested_amount, app.requested_tenure_months, app.purpose,
            fp.product_name, m.membership_no AS applicant_membership_no,
            CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS applicant_name
            FROM loan_application_guarantors guarantor_request
            JOIN financing_applications app ON app.application_id = guarantor_request.application_id
            JOIN financing_products fp ON fp.product_id = app.product_id
            JOIN members m ON m.member_id = app.member_id
            WHERE guarantor_request.guarantor_member_id = ? ORDER BY guarantor_request.requested_at DESC`, [req.member.memberId]);
        return res.json({ success: true, guarantees: [...rows.map(row => ({
            requestId: row.request_id, status: row.status, requestedAt: row.requested_at, respondedAt: row.responded_at,
            liabilityDeclaration: row.liability_declaration, applicationNo: row.application_no,
            requestedAmount: Number(row.requested_amount), requestedTenureMonths: Number(row.requested_tenure_months),
            purpose: row.purpose, productName: row.product_name, applicantMembershipNo: row.applicant_membership_no,
            applicantName: row.applicant_name
        })),...await externalGuarantees.list(pool,req.member.memberId)] });
    } catch (error) { return res.status(500).json({ success: false, message: "Unable to load guarantee requests." }); }
});

router.post('/external-guarantees/:businessId/respond',authenticateMember,async(req,res)=>{
 const c=await pool.getConnection();try{await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();await externalGuarantees.respond(c,Number(req.params.businessId),req.member,req.body||{},{ip:req.ip||null,userAgent:String(req.get('user-agent')||'').slice(0,255)});await c.commit();return res.json({success:true,message:req.body.decision==='accepted'?'Consent to this external business recorded.':'External business guarantee declined. Disbursement remains blocked.'});}catch(e){if([401,423].includes(e.status))await c.commit();else await c.rollback();return res.status(e.status||500).json({success:false,code:e.code,message:e.message});}finally{c.release();}
});

router.post("/guarantees/:requestId/respond", authenticateMember, async (req, res) => {
    const decision = String(req.body?.decision || "").toLowerCase();
    if (!['accepted', 'declined'].includes(decision)) return res.status(400).json({ success: false, message: "Choose accept or decline." });
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        await verifyMemberPin(connection, req.member.portalAccountId, req.body?.transactionPin);
        const [requests] = await connection.query(`SELECT loan_application_guarantor_id, application_id, status
            FROM loan_application_guarantors WHERE loan_application_guarantor_id = ? AND guarantor_member_id = ? FOR UPDATE`,
        [Number(req.params.requestId), req.member.memberId]);
        if (!requests.length) { await connection.rollback(); return res.status(404).json({ success: false, message: "Guarantee request not found." }); }
        if (requests[0].status !== 'pending') { await connection.rollback(); return res.status(409).json({ success: false, message: "This guarantee request has already been answered." }); }
        await connection.query(`UPDATE loan_application_guarantors SET status = ?, responded_at = NOW(), response_ip = ?, response_user_agent = ?
            WHERE loan_application_guarantor_id = ?`, [decision, req.ip, String(req.get('user-agent') || '').slice(0,255), requests[0].loan_application_guarantor_id]);
        if (decision === 'declined') {
            await connection.query("UPDATE financing_applications SET status = 'guarantor_declined' WHERE application_id = ? AND status = 'awaiting_guarantors'", [requests[0].application_id]);
        } else {
            const [counts] = await connection.query(`SELECT SUM(status='accepted') AS accepted_count, SUM(status='declined') AS declined_count
                FROM loan_application_guarantors WHERE application_id = ?`, [requests[0].application_id]);
            if (Number(counts[0].accepted_count) === 2 && Number(counts[0].declined_count) === 0) {
                await connection.query("UPDATE financing_applications SET status = 'submitted' WHERE application_id = ? AND status = 'awaiting_guarantors'", [requests[0].application_id]);
            }
        }
        await connection.commit();
        return res.json({ success: true, message: decision === 'accepted' ? "Guarantee accepted and recorded." : "Guarantee declined and the applicant will need to make a new request." });
    } catch (error) {
        if ([401, 423].includes(error.status)) await connection.commit(); else await connection.rollback();
        return res.status(error.status || 500).json({ success: false, code: error.code, message: error.message || "Unable to record your response." });
    } finally { connection.release(); }
});

const formatLocalDate = (date) => {
    const year = date.getFullYear();
    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
};

const memberStatementRoot = path.resolve(__dirname, "../../storage/private/loan-statements");

const memberStatementUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 10 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const allowed = ["application/pdf", "image/jpeg", "image/png"];
        const accepted=allowed.includes(file.mimetype)||((!file.mimetype||file.mimetype==="application/octet-stream")&&/\.(pdf|jpe?g|png)$/i.test(file.originalname||""));
        callback(accepted ? null : Object.assign(new Error("Only PDF, JPG and PNG statements are accepted."),{code:"STATEMENT_FILE_TYPE"}), accepted);
    }
});

const memberPhotoRoot = path.resolve(__dirname, "../../storage/private/member-profile-photos");
const memberPhotoUpload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 3 * 1024 * 1024 },
    fileFilter: (req, file, callback) => {
        const allowed = ["image/jpeg", "image/png"];
        callback(allowed.includes(file.mimetype) ? null : new Error("Only JPG and PNG profile photos are accepted."), allowed.includes(file.mimetype));
    }
});

const staffProvisioningRoles = [
    "Super Administrator",
    "super_admin",
    "manager",
    "Member Officer"
];

router.get(
    "/accounts",
    authenticateToken,
    requireRole(...staffProvisioningRoles),
    async (req, res) => {
        try {
            const [rows] = await pool.query(`
                SELECT m.member_id, m.membership_no, m.first_name,
                       m.middle_name, m.last_name, m.phone, m.status AS member_status,
                       mpa.member_portal_account_id, mpa.status AS portal_status,
                       mpa.must_change_password, mpa.last_login_at,
                       mpa.created_at AS portal_created_at
                FROM members m
                LEFT JOIN member_portal_accounts mpa ON mpa.member_id = m.member_id
                ORDER BY m.membership_no, m.last_name, m.first_name
            `);

            return res.json({
                success: true,
                members: rows.map(row => ({
                    memberId: row.member_id,
                    membershipNo: row.membership_no,
                    fullName: [row.first_name, row.middle_name, row.last_name].filter(Boolean).join(" "),
                    surname: row.last_name,
                    phone: row.phone,
                    memberStatus: row.member_status,
                    portalAccountId: row.member_portal_account_id,
                    portalStatus: row.portal_status || "not_activated",
                    mustChangePassword: row.member_portal_account_id
                        ? Boolean(row.must_change_password)
                        : null,
                    lastLoginAt: row.last_login_at,
                    activatedAt: row.portal_created_at
                }))
            });
        } catch (error) {
            console.error("Member portal account list error:", error);
            return res.status(500).json({ success: false, message: "Unable to load portal access status." });
        }
    }
);

router.post("/login", async (req, res) => {
    try {
        const username = String(req.body.username || "").trim();
        const password = String(req.body.password || "");

        if (!username || !password) {
            return res.status(400).json({
                success: false,
                message: "Membership number and password are required."
            });
        }

        const [rows] = await pool.query(
            `
            SELECT mpa.member_portal_account_id, mpa.member_id,
                   mpa.password_hash, mpa.must_change_password, mpa.status, mpa.session_version, mpa.failed_login_attempts,
                   mpa.locked_until, m.membership_no, m.first_name,
                   m.middle_name, m.last_name, m.status AS member_status
            FROM member_portal_accounts mpa
            JOIN members m ON m.member_id = mpa.member_id
            LEFT JOIN member_membership_aliases mma ON mma.member_id = m.member_id
            WHERE mpa.username = ? OR m.membership_no = ? OR mma.membership_no_alias = ?
            LIMIT 1
            `,
            [username, username, username]
        );

        const account = rows[0];
        const invalidMessage = "Invalid membership number or password.";

        if (!account) {
            return res.status(401).json({ success: false, message: invalidMessage });
        }

        if (account.status === "disabled" || account.member_status !== "active") {
            return res.status(403).json({
                success: false,
                message: "This member portal account is not active."
            });
        }

        if (account.locked_until && new Date(account.locked_until) > new Date()) {
            return res.status(423).json({
                success: false,
                message: "Account temporarily locked. Please try again later."
            });
        }

        const passwordCandidate = account.must_change_password
            ? password.trim().toLowerCase()
            : password;
        const validPassword = await bcrypt.compare(passwordCandidate, account.password_hash);

        if (!validPassword) {
            const attempts = Number(account.failed_login_attempts || 0) + 1;
            await pool.query(
                `
                UPDATE member_portal_accounts
                SET failed_login_attempts = ?,
                    locked_until = CASE WHEN ? >= 5 THEN DATE_ADD(NOW(), INTERVAL 15 MINUTE) ELSE NULL END,
                    status = CASE WHEN ? >= 5 THEN 'locked' ELSE status END
                WHERE member_portal_account_id = ?
                `,
                [attempts, attempts, attempts, account.member_portal_account_id]
            );
            return res.status(401).json({ success: false, message: invalidMessage });
        }

        await pool.query(
            `
            UPDATE member_portal_accounts
            SET failed_login_attempts = 0, locked_until = NULL,
                status = 'active', last_login_at = NOW()
            WHERE member_portal_account_id = ?
            `,
            [account.member_portal_account_id]
        );

        const fullName = [account.first_name, account.middle_name, account.last_name]
            .filter(Boolean).join(" ");
        const token = jwt.sign(
            {
                tokenType: "member",
                portalAccountId: account.member_portal_account_id,
                memberId: account.member_id,
                membershipNo: account.membership_no,
                mustChangePassword: Boolean(account.must_change_password),
                sessionVersion: account.session_version
            },
            process.env.JWT_SECRET,
            { expiresIn: process.env.JWT_EXPIRES_IN || "8h" }
        );

        return res.json({
            success: true,
            token,
            member: {
                memberId: account.member_id,
                membershipNo: account.membership_no,
                fullName,
                mustChangePassword: Boolean(account.must_change_password)
            }
        });
    } catch (error) {
        console.error("Member login error:", error);
        return res.status(500).json({ success: false, message: "Unable to sign in." });
    }
});

router.post(
    "/accounts",
    authenticateToken,
    requireRole(...staffProvisioningRoles),
    async (req, res) => {
        try {
            const memberId = Number(req.body.memberId);

            if (!Number.isInteger(memberId) || memberId <= 0) {
                return res.status(400).json({ success: false, message: "A valid member is required." });
            }
            const [members] = await pool.query(
                "SELECT member_id, membership_no, last_name, status FROM members WHERE member_id = ? LIMIT 1",
                [memberId]
            );
            if (!members.length || members[0].status !== "active") {
                return res.status(404).json({ success: false, message: "Active member not found." });
            }

            const initialPassword = String(members[0].last_name || "").trim();
            if (!initialPassword) {
                return res.status(400).json({ success: false, message: "The member surname is required before portal access can be created." });
            }
            const passwordHash = await bcrypt.hash(initialPassword.toLowerCase(), 12);
            await pool.query(
                `
                INSERT INTO member_portal_accounts
                    (member_id, username, password_hash, must_change_password, status)
                VALUES (?, ?, ?, 1, 'active')
                `,
                [memberId, members[0].membership_no, passwordHash]
            );

            return res.status(201).json({
                success: true,
                account: {
                    memberId,
                    username: members[0].membership_no,
                    initialPassword,
                    mustChangePassword: true
                }
            });
        } catch (error) {
            if (error.code === "ER_DUP_ENTRY") {
                return res.status(409).json({ success: false, message: "This member already has a portal account." });
            }
            console.error("Member portal provisioning error:", error);
            return res.status(500).json({ success: false, message: "Unable to create member portal account." });
        }
    }
);

router.post("/change-password", authenticateMember, async (req, res) => {
    try {
        const currentPassword = String(req.body.currentPassword || "");
        const newPassword = String(req.body.newPassword || "");
        if (!currentPassword || newPassword.length < 8) {
            return res.status(400).json({
                success: false,
                message: "Current password and a new password of at least 8 characters are required."
            });
        }

        const [rows] = await pool.query(
            `
            SELECT mpa.password_hash, mpa.must_change_password,
                   m.membership_no, m.last_name
            FROM member_portal_accounts mpa
            JOIN members m ON m.member_id = mpa.member_id
            WHERE mpa.member_portal_account_id = ?
            LIMIT 1
            `,
            [req.member.portalAccountId]
        );
        const account = rows[0];
        const currentCandidate = account.must_change_password
            ? currentPassword.trim().toLowerCase()
            : currentPassword;
        if (!await bcrypt.compare(currentCandidate, account.password_hash)) {
            return res.status(401).json({ success: false, message: "Current password is incorrect." });
        }

        const forbiddenValues = [
            String(account.last_name || "").trim().toLowerCase(),
            String(account.membership_no || "").trim().toLowerCase()
        ];
        if (forbiddenValues.includes(newPassword.trim().toLowerCase())) {
            return res.status(400).json({
                success: false,
                message: "Your new password cannot be your surname or membership number."
            });
        }

        const passwordHash = await bcrypt.hash(newPassword, 12);
        await pool.query(
            `
            UPDATE member_portal_accounts
            SET password_hash = ?, must_change_password = 0,
                password_changed_at = NOW(), failed_login_attempts = 0,
                locked_until = NULL, status = 'active'
            WHERE member_portal_account_id = ?
            `,
            [passwordHash, req.member.portalAccountId]
        );
        return res.json({ success: true, message: "Password changed successfully." });
    } catch (error) {
        console.error("Member password change error:", error);
        return res.status(500).json({ success: false, message: "Unable to change password." });
    }
});

router.get("/contribution-instruction", authenticateMember, async (req, res) => {
    try {
        const [rows,fields] = await pool.query(`
            SELECT *
            FROM member_contribution_instructions
            WHERE member_id = ?
            LIMIT 1
        `, [req.member.memberId]);

        const row = rows[0];
        return res.json({
            success: true,
            supportsExternalBusinessAllocation:fields.some(field=>field.name==="external_business_payment"),
            supportsSeparateLoanAllocation: fields.some(field=>field.name==="compassion_loan_payment") && fields.some(field=>field.name==="loan_allocation_mode"),
            instruction: row ? {
                loanPayment: Number(row.loan_payment),
                compassionLoanPayment: Number(row.compassion_loan_payment || 0),
                loanAllocationMode: row.loan_allocation_mode || "combined",
                externalBusinessPayment:Number(row.external_business_payment||0),businessPayment: Number(row.business_payment),
                targetSavings: Number(row.target_savings),
                ordinarySavings: Number(row.ordinary_savings),
                status: row.status,
                authorizedAt: row.authorized_at,
                updatedAt: row.updated_at
            } : null
        });
    } catch (error) {
        if (error.code === "ER_BAD_FIELD_ERROR") return res.status(503).json({success:false,message:"Apply migrations 035 and 038 before saving loan/business allocations.",migrationRequired:"038_external_opening_repayments.sql"});
        if (error.status) return res.status(error.status).json({success:false,message:error.message,code:error.code});
        console.error("Member contribution instruction load error:", error);
        return res.status(500).json({ success: false, message: "Unable to load your contribution instruction." });
    }
});

router.get("/pending-deposits", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT pd.*, DATE_FORMAT(pd.payment_date,'%Y-%m-%d') AS normalized_payment_date,
            UNIX_TIMESTAMP(DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR))*1000 AS automatic_at_ms,
            UNIX_TIMESTAMP(${periodDeadlineSql('cp.end_date')})*1000 AS period_deadline_ms,
            NOW()>=DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR) AS automatic_eligible
            FROM pending_member_deposits pd LEFT JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date WHERE pd.member_id = ?
              AND pd.status IN ('awaiting_member', 'ready_to_post') ORDER BY pd.confirmed_at DESC`,
        [req.member.memberId]);
        const topupLinks=await topups.links(pool);
        const preparedById=new Map();for(const row of rows)preparedById.set(row.pending_deposit_id,await isAutomaticPrepared(pool,row));
        const monthlyById=new Map();
        for(const row of rows){
            const date=row.normalized_payment_date;
            monthlyById.set(row.pending_deposit_id,await getMonthlyDebt(pool,req.member.memberId,date));
        }
        return res.json({ success: true, deposits: rows.map(row => ({
            automaticPrepared:preparedById.get(row.pending_deposit_id),monthlyDebt:monthlyById.get(row.pending_deposit_id), pendingDepositId: row.pending_deposit_id, topUpOf:topupLinks.get(Number(row.pending_deposit_id))||null, paymentDate: row.normalized_payment_date,
            amount: Number(row.amount), protectedAmount: Number(row.protected_amount),
            distributableAmount: Number(row.distributable_amount),
            compulsoryAllocations: row.compulsory_allocations,
            externalReference: row.external_reference,
            loanPayment: Number(row.loan_payment), compassionLoanPayment: Number(row.compassion_loan_payment || 0), loanAllocationMode: row.loan_allocation_mode || "combined", externalBusinessPayment:Number(row.external_business_payment||0),businessPayment: Number(row.business_payment),
            targetSavings: Number(row.target_savings), ordinarySavings: Number(row.ordinary_savings),
            status: row.status, allocationDueAt: new Date(Number(row.period_deadline_ms)).toISOString(),
            memberAuthorizedAt: row.member_authorized_at, automaticAllocationAt: new Date(Number(row.automatic_at_ms)).toISOString(), automaticEligible: Boolean(row.automatic_eligible)
        })) });
    } catch (error) {
        if (error.code === "ER_BAD_FIELD_ERROR") return res.status(503).json({success:false,message:"Apply migrations 035 and 038 before saving loan/business allocations.",migrationRequired:"038_external_opening_repayments.sql"});
        if (error.status) return res.status(error.status).json({success:false,message:error.message,code:error.code});
        return res.status(500).json({ success: false, message: "Unable to load deposits awaiting allocation." });
    }
});

router.put('/pending-deposit-groups/:id/allocation',authenticateMember,async(req,res)=>{const c=await pool.getConnection();try{const values=allocationValues(req.body);if(!Array.isArray(req.body.depositIds))throw Object.assign(new Error('Refresh linked deposits before authorizing.'),{status:400});await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();await topups.authorizeGroup(c,Number(req.params.id),req.member.memberId,values,req.body.depositIds);await c.commit();return res.json({success:true,message:'Combined allocation authorized. Staff will post the individual payments in date order.'});}catch(e){await c.rollback();return res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to authorize linked top-ups.'});}finally{c.release();}});

router.put("/pending-deposits/:pendingDepositId/allocation", authenticateMember, async (req, res) => {
    const c=await pool.getConnection();
    try {
        const id=Number(req.params.pendingDepositId),values=allocationValues(req.body),mode=loanMode(req.body);
        if(!Number.isSafeInteger(id)||id<=0)return res.status(400).json({success:false,message:'Choose a valid deposit.'});
        await c.beginTransaction();await lockMembers(c,[req.member.memberId]);
        const [[deposit]]=await c.query("SELECT *,DATE_FORMAT(payment_date,'%Y-%m-%d') AS normalized_date FROM pending_member_deposits WHERE pending_deposit_id=? AND member_id=? FOR UPDATE",[id,req.member.memberId]);
        if(!deposit){await c.rollback();return res.status(404).json({success:false,message:'Deposit not found.'});}
        if(deposit.status!=='awaiting_member')throw new FinancialValidationError('This deposit is no longer awaiting your allocation.','ALLOCATION_CHANGED');
        await lockDepositPeriod(c,deposit.normalized_date);
        const total=ALLOCATION_FIELDS.reduce((s,key)=>s+values[key],0);
        if(total<=0||total>Number(deposit.distributable_amount)+0.009)throw new FinancialValidationError('Allocate a positive amount within the available balance.','INVALID_ALLOCATION_TOTAL');
        const requirements=await getMonthlyDebt(c,req.member.memberId,deposit.normalized_date);
        const compulsory=typeof deposit.compulsory_allocations==='string'?JSON.parse(deposit.compulsory_allocations):deposit.compulsory_allocations||{};
        const allocations={normalLoan:values.loanPayment+Number(compulsory.normalLoan||0),compassionLoan:values.compassionLoanPayment+Number(compulsory.compassionLoan||0),internalBusiness:values.businessPayment+Number(compulsory.internalBusiness||0),externalBusiness:values.externalBusinessPayment+Number(compulsory.externalBusiness||0),targetSavings:values.targetSavings,ordinarySavings:values.ordinarySavings+Math.max(0,Number(deposit.distributable_amount)-total)};
        const issues=allocationIssues(requirements,allocations,deposit.distributable_amount,compulsory);
        if(issues.length){await c.rollback();return res.status(422).json({success:false,code:'MONTHLY_DEBT_MINIMUM',message:issues.join(' '),requirements});}
        const [authorized]=await c.query(`UPDATE pending_member_deposits pd JOIN cooperative_periods cp ON pd.payment_date BETWEEN cp.start_date AND cp.end_date SET pd.loan_payment=?,pd.compassion_loan_payment=?,pd.loan_allocation_mode=?,pd.business_payment=?,pd.external_business_payment=?,pd.target_savings=?,pd.ordinary_savings=?,pd.status='ready_to_post',pd.member_authorized_at=NOW() WHERE pd.pending_deposit_id=? AND pd.member_id=? AND pd.status='awaiting_member' AND (pd.receipt_id IS NULL OR EXISTS(SELECT 1 FROM receipts r WHERE r.receipt_id=pd.receipt_id AND r.status='reversed')) AND NOW()<DATE_SUB(${periodDeadlineSql('cp.end_date')},INTERVAL 24 HOUR)`,[values.loanPayment,values.compassionLoanPayment,mode,values.businessPayment,values.externalBusinessPayment,values.targetSavings,values.ordinarySavings,id,req.member.memberId]);
        if(!authorized.affectedRows)throw new FinancialValidationError('The cutoff has passed or this deposit changed. Refresh your deposits.','ALLOCATION_CHANGED');
        await c.commit();return res.json({success:true,message:'Allocation authorized. Required debt repayments are included.'});
    } catch(error){await c.rollback();
        if(error.code==='ER_BAD_FIELD_ERROR' && /external_business_payment/.test(error.message||''))return res.status(503).json({success:false,code:'EXTERNAL_ALLOCATION_MIGRATION_REQUIRED',message:'Install migration 038 before saving external-debt allocations.'});
        return res.status(error.status||500).json({success:false,message:error.status?error.message:'Unable to authorize allocation.',code:error.code});}
    finally{c.release();}
});


router.put("/contribution-instruction", authenticateMember, async (req, res) => {
    const c=await pool.getConnection();
    try {
        const fields = ALLOCATION_FIELDS;
        const values = allocationValues(req.body);
        const mode = loanMode(req.body);
        if (fields.some((field) => !Number.isFinite(values[field]) || values[field] < 0)) {
            return res.status(400).json({ success: false, message: "Every allocation must be a valid amount of zero or more." });
        }
        const total = Number(fields.reduce((sum, field) => sum + values[field], 0).toFixed(2));
        if (total <= 0) {
            return res.status(400).json({ success: false, message: "Enter at least one contribution allocation." });
        }

        await c.beginTransaction();await lockMembers(c,[req.member.memberId]);
        await c.query(`
            INSERT INTO member_contribution_instructions
                (member_id, loan_payment, compassion_loan_payment, loan_allocation_mode, business_payment, external_business_payment, target_savings, ordinary_savings, status, authorized_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', NOW())
            ON DUPLICATE KEY UPDATE
                loan_payment = VALUES(loan_payment),
                compassion_loan_payment = VALUES(compassion_loan_payment),
                loan_allocation_mode = VALUES(loan_allocation_mode),
                business_payment = VALUES(business_payment),
                external_business_payment=VALUES(external_business_payment),
                target_savings = VALUES(target_savings),
                ordinary_savings = VALUES(ordinary_savings),
                status = 'active', authorized_at = NOW()
        `, [req.member.memberId, values.loanPayment, values.compassionLoanPayment, mode, values.businessPayment, values.externalBusinessPayment, values.targetSavings, values.ordinarySavings]);

        await c.commit();
        return res.json({
            success: true,
            message: "Your monthly contribution instruction has been authorized.",
            instruction: { ...values, loanAllocationMode: mode, total, status: "active" }
        });
    } catch (error) {
        await c.rollback();
        if (error.code === "ER_BAD_FIELD_ERROR") return res.status(503).json({success:false,message:"Apply migrations 035 and 038 before saving loan/business allocations.",migrationRequired:"038_external_opening_repayments.sql"});
        if (error.status) return res.status(error.status).json({success:false,message:error.message,code:error.code});
        console.error("Member contribution instruction save error:", error);
        return res.status(500).json({ success: false, message: "Unable to save your contribution instruction." });
    } finally {c.release();}
});

router.get("/loans/options", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    const connection = await pool.getConnection();
    try {
        const [products] = await connection.query(`
            SELECT product_code, product_name, min_amount, max_amount,
                   min_tenure_months, max_tenure_months
            FROM financing_products
            WHERE product_code IN ('QH-001', 'CL-001') AND is_active = TRUE
            ORDER BY product_id
        `);
        const eligibility = await getMemberEligibility(connection, req.member.memberId);
        return res.json({
            success: true,
            products: [...products.map(product => ({
                productCode: product.product_code,
                productName: product.product_name,
                minAmount: product.min_amount === null ? null : Number(product.min_amount),
                maxAmount: product.product_code === "CL-001"
                    ? 100000
                    : Number(eligibility.maximumAdditionalNormalLoan),
                minTenureMonths: Math.max(1, Number(product.min_tenure_months || 1)),
                maxTenureMonths: product.product_code === "CL-001" ? 5 : 18
            })),{productCode:"QH-ADD",productName:"Additional normal loan",minAmount:1,maxAmount:Number(eligibility.maximumAdditionalNormalLoan),minTenureMonths:eligibility.additionalLoan?.remainingPayments||1,maxTenureMonths:eligibility.additionalLoan?.remainingPayments||1,available:Boolean(eligibility.additionalLoan?.available),...eligibility.additionalLoan}],
            eligibility
        });
    } catch (error) {
        return res.status(400).json({ success: false, message: error.message || "Unable to calculate loan eligibility." });
    } finally {
        connection.release();
    }
});

router.get("/loans/applications", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    try {
        const [rows] = await pool.query(`
            SELECT app.application_id, app.application_no, app.application_date,
                   app.requested_amount, app.requested_tenure_months, app.purpose,
                   app.status, app.approved_amount, app.approved_tenure_months,
                   app.decision_date, fp.product_code, fp.product_name,
                   fa.financing_id, fa.financing_no, fa.status AS financing_status,
                   (
                       SELECT COALESCE(SUM(d.coverage_months), 0)
                       FROM documents d
                       WHERE d.entity_type = 'financing_application'
                         AND d.entity_id = app.application_id
                         AND d.document_type LIKE 'salary_account_statement_%'
                   ) AS statement_months
            FROM financing_applications app
            JOIN financing_products fp ON fp.product_id = app.product_id
            LEFT JOIN financing_accounts fa ON fa.application_id = app.application_id
            WHERE app.member_id = ?
              AND app.status <> 'cancelled'
            ORDER BY app.application_date DESC, app.application_id DESC
        `, [req.member.memberId]);
        const applicationIds = rows.map(row => row.application_id);
        const extensions=await additionalLinks(pool,applicationIds);
        let guarantorsByApplication = {};
        if (applicationIds.length) {
            const [guarantorRows] = await pool.query(`SELECT guarantor_request.application_id, guarantor_request.status,
                m.membership_no, CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS full_name
                FROM loan_application_guarantors guarantor_request JOIN members m ON m.member_id = guarantor_request.guarantor_member_id
                WHERE guarantor_request.application_id IN (?) ORDER BY guarantor_request.guarantor_position`, [applicationIds]);
            guarantorsByApplication = guarantorRows.reduce((grouped, item) => {
                (grouped[item.application_id] ||= []).push({ membershipNo: item.membership_no, fullName: item.full_name, status: item.status });
                return grouped;
            }, {});
        }
        return res.json({
            success: true,
            applications: rows.map(row => ({
                applicationId: row.application_id,
                applicationNo: row.application_no,
                applicationDate: row.application_date,
                productCode: row.product_code,
                productName:extensions.has(Number(row.application_id))?"Additional normal loan":row.product_name,
                additionalLoan:extensions.get(Number(row.application_id))||null,
                requestedAmount: Number(row.requested_amount),
                requestedTenureMonths: Number(row.requested_tenure_months),
                purpose: row.purpose,
                status: row.status,
                approvedAmount: row.approved_amount === null ? null : Number(row.approved_amount),
                approvedTenureMonths: row.approved_tenure_months === null ? null : Number(row.approved_tenure_months),
                decisionDate: row.decision_date,
                financingId: row.financing_id,
                financingNo: row.financing_no,
                financingStatus: row.financing_status,
                statementMonths: Number(row.statement_months || 0),
                requiredStatementMonths: row.product_code === "QH-001" ? 3 : 0
                ,guarantors: guarantorsByApplication[row.application_id] || []
            }))
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load your loan applications." });
    }
});

router.post("/loans/applications/:applicationId/cancel", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const applicationId = Number(req.params.applicationId);
        const [applications] = await connection.query(`
            SELECT application_id, status
            FROM financing_applications
            WHERE application_id = ? AND member_id = ?
            FOR UPDATE
        `, [applicationId, req.member.memberId]);
        if (!applications.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Loan application not found." });
        }
        if (applications[0].status !== "draft") {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Only an incomplete draft can be cleared." });
        }
        await connection.query(
            "UPDATE financing_applications SET status = 'cancelled', decision_date = CURDATE() WHERE application_id = ?",
            [applicationId]
        );
        await connection.commit();
        return res.json({ success: true, message: "The incomplete draft has been cleared." });
    } catch (error) {
        await connection.rollback();
        return res.status(500).json({ success: false, message: error.message || "Unable to clear this draft." });
    } finally {
        connection.release();
    }
});

router.post("/loans/applications", authenticateMember, statementUpload(memberStatementUpload), async (req, res) => {
    let connection;
    let committed = false;
    const removeUploadedFile = () => {
        if (req.file?.path) {
            try { fs.unlinkSync(req.file.path); } catch { /* file may already be absent */ }
        }
    };
    try {
        if (req.member.mustChangePassword) {
            removeUploadedFile();
            return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
        }
        connection = await pool.getConnection();
        await connection.beginTransaction();
        const memberId = req.member.memberId;
        const requestBody = req.body || {};
        const requestedProduct=String(requestBody.productCode||"").trim();
        const isAdditional=requestedProduct==="QH-ADD";
        const productCode=isAdditional?"QH-001":requestedProduct;
        const requestedAmount = Number(requestBody.amount);
        const requestedTenure = Number(requestBody.tenureMonths);
        const purpose = String(requestBody.purpose || "").trim();
        const guarantorNumbers = [requestBody.guarantorOne, requestBody.guarantorTwo].map(value => String(value || "").trim());

        if (!productCode || !Number.isFinite(requestedAmount) || requestedAmount <= 0 ||
            !Number.isInteger(requestedTenure) || !purpose) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({ success: false, message: "Product, amount, tenure and purpose are required." });
        }
        if (purpose.length > 255) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({ success: false, message: "Purpose cannot exceed 255 characters." });
        }
        const requiresGuarantors = productCode !== "CL-001" && !isAdditional;
        if (requiresGuarantors && (!guarantorNumbers[0] || !guarantorNumbers[1] || guarantorNumbers[0].toLowerCase() === guarantorNumbers[1].toLowerCase())) {
            await connection.rollback(); removeUploadedFile();
            return res.status(400).json({ success: false, message: "Enter two different cooperative membership numbers as guarantors." });
        }

        await lockMembers(connection,[memberId]);
        const additional=isAdditional?await additionalContext(connection,memberId):null;
        if(isAdditional&&(!additional.available||requestedTenure!==additional.remainingPayments))throw new FinancialValidationError(additional.message||"Use the remaining term of the original loan.","ADDITIONAL_LOAN_TERM_REQUIRED");
        await verifyMemberPin(connection, req.member.portalAccountId, requestBody.transactionPin);
        const [guarantors] = requiresGuarantors ? await connection.query(`SELECT DISTINCT m.member_id, m.membership_no,
            mpa.transaction_pin_hash, mpa.status AS portal_status
            FROM members m
            LEFT JOIN member_membership_aliases mma ON mma.member_id = m.member_id
            JOIN member_portal_accounts mpa ON mpa.member_id = m.member_id
            WHERE (LOWER(m.membership_no) IN (?, ?) OR LOWER(mma.membership_no_alias) IN (?, ?))
              AND m.status = 'active'`, [...guarantorNumbers.map(v => v.toLowerCase()), ...guarantorNumbers.map(v => v.toLowerCase())]) : [[]];
        const uniqueGuarantors = [...new Map(guarantors.map(item => [Number(item.member_id), item])).values()];
        if (requiresGuarantors && (uniqueGuarantors.length !== 2 || uniqueGuarantors.some(item => Number(item.member_id) === Number(memberId)))) {
            await connection.rollback(); removeUploadedFile();
            return res.status(400).json({ success: false, message: "Both guarantors must be two other active cooperative members with portal access." });
        }
        if (requiresGuarantors && uniqueGuarantors.some(item => item.portal_status !== 'active' || !item.transaction_pin_hash)) {
            await connection.rollback(); removeUploadedFile();
            return res.status(409).json({ success: false, message: "Each guarantor must activate the member portal and set a transaction PIN before being selected." });
        }

        const [products] = await connection.query(`
            SELECT product_id, product_code, product_name
            FROM financing_products
            WHERE product_code = ? AND product_code IN ('QH-001', 'CL-001')
              AND is_active = TRUE
            LIMIT 1
        `, [productCode]);
        if (!products.length) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({ success: false, message: "Selected loan product is invalid or inactive." });
        }
        const product = products[0];
        const maximumTenure = product.product_code === "CL-001" ? 5 : 18;
        if (requestedTenure < 1 || requestedTenure > maximumTenure) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({ success: false, message: `${product.product_name} tenure must be between 1 and ${maximumTenure} months.` });
        }

        const eligibility = await getMemberEligibility(connection, memberId);
        if (!eligibility.retirementEligibility.canApplyForLoans) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(403).json({ success: false, message: eligibility.retirementEligibility.message || "New loans are unavailable within 18 months of your mandatory retirement date.", retirementEligibility: eligibility.retirementEligibility });
        }
        if(isAdditional&&!eligibility.additionalLoan?.available)throw new FinancialValidationError(eligibility.additionalLoan?.message||'Original loan terms require review.','ADDITIONAL_LOAN_TERM_REQUIRED');
        const proposedMonthlyInstallment = Number((requestedAmount / requestedTenure).toFixed(2));
        if (product.product_code === "QH-001" && requestedAmount > eligibility.maximumAdditionalNormalLoan) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({
                success: false,
                message: `Amount exceeds your available 2x ordinary-savings limit of NGN ${eligibility.maximumAdditionalNormalLoan.toFixed(2)}.`
            });
        }
        if (product.product_code === "CL-001" && requestedAmount > 100000) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({ success: false, message: "Compassion Loan cannot exceed NGN 100,000." });
        }
        if (proposedMonthlyInstallment > eligibility.availableMonthlyCapacity) {
            await connection.rollback();
            removeUploadedFile();
            return res.status(400).json({
                success: false,
                message: `Estimated monthly installment exceeds your available monthly capacity of NGN ${eligibility.availableMonthlyCapacity.toFixed(2)}.`
            });
        }

        if (product.product_code === "QH-001" && !req.file) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Upload one combined salary-account statement file covering at least three months." });
        }
        if (product.product_code === "CL-001" && req.file) removeUploadedFile();

        const prefix = product.product_code === "CL-001" ? "COMP" : "LOAN";
        const applicationNo = `${prefix}-${Date.now()}-${memberId}`;
        const initialStatus = requiresGuarantors ? "awaiting_guarantors" : "submitted";
        const [result] = await connection.query(`
            INSERT INTO financing_applications
                (member_id, product_id, application_no, requested_amount,
                 requested_tenure_months, purpose, application_date, status, requires_guarantors)
            VALUES (?, ?, ?, ?, ?, ?, CURDATE(), ?, ?)
        `, [memberId, product.product_id, applicationNo, requestedAmount, requestedTenure, purpose, initialStatus, requiresGuarantors ? 1 : 0]);
        if(isAdditional)await saveAdditional(connection,result.insertId,additional);
        const declaration = "I voluntarily guarantee this loan and accept liability under the cooperative rules if the applicant defaults.";
        for (let index = 0; requiresGuarantors && index < uniqueGuarantors.length; index += 1) {
            await connection.query(`INSERT INTO loan_application_guarantors
                (application_id, guarantor_member_id, guarantor_position, liability_declaration)
                VALUES (?, ?, ?, ?)`, [result.insertId, uniqueGuarantors[index].member_id, index + 1, declaration]);
        }
        if (product.product_code === "QH-001") {
            const [document]=await connection.query(`
                INSERT INTO documents
                    (entity_type, entity_id, document_type, coverage_months, file_name, storage_key,
                     mime_type, file_size_bytes, uploaded_by, uploaded_by_member_id)
                VALUES ('financing_application', ?, 'salary_account_statement_combined', 3, ?, ?, ?, ?, NULL, ?)
            `, [result.insertId, req.file.originalname, req.file.filename, req.file.mimetype,
                req.file.size, memberId]);
            await saveStatement(connection,document.insertId,req.file);
        }
        await connection.commit();
        committed = true;
        return res.status(201).json({
            success: true,
            message: requiresGuarantors
                ? "Application saved and sent to both guarantors. It will reach cooperative officials after both guarantors accept."
                : isAdditional?"Additional loan submitted for review with the original maturity date. No new guarantors are required.":"Compassion Loan application submitted successfully. No guarantors are required.",
            application: {
                applicationId: result.insertId,
                applicationNo,
                productCode: product.product_code,
                productName: product.product_name,
                requestedAmount,
                requestedTenureMonths: requestedTenure,
                status: initialStatus,
                requiresStatements: product.product_code === "QH-001",
                requiredStatementMonths: product.product_code === "QH-001" ? 3 : 0
            }
        });
    } catch (error) {
        if (connection) await connection.rollback();
        if (!committed) removeUploadedFile();
        console.error("Member loan application error:", error);
        return res.status(error.status||500).json({ success: false, code:error.code, message: error.message || "Unable to submit loan application." });
    } finally {
        if (connection) connection.release();
    }
});

router.get("/loans/applications/:applicationId/statements", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    try {
        const applicationId = Number(req.params.applicationId);
        const [applications] = await pool.query(
            "SELECT application_id FROM financing_applications WHERE application_id = ? AND member_id = ? LIMIT 1",
            [applicationId, req.member.memberId]
        );
        if (!applications.length) return res.status(404).json({ success: false, message: "Loan application not found." });
        const [documents] = await pool.query(`
            SELECT document_id, document_type, coverage_months, file_name, mime_type,
                   file_size_bytes, uploaded_at
            FROM documents
            WHERE entity_type = 'financing_application' AND entity_id = ?
              AND document_type LIKE 'salary_account_statement_%'
            ORDER BY document_type DESC, document_id DESC
        `, [applicationId]);
        return res.json({
            success: true,
            requiredMonths: 3,
            uploadedMonths: documents.reduce((total, document) => total + Number(document.coverage_months || 1), 0),
            documents: documents.map(document => ({
                documentId: document.document_id,
                statementMonth: document.document_type === "salary_account_statement_combined"
                    ? "Combined (3+ months)"
                    : document.document_type.replace("salary_account_statement_", "").replace("_", "-"),
                fileName: document.file_name,
                mimeType: document.mime_type,
                fileSizeBytes: Number(document.file_size_bytes || 0),
                uploadedAt: document.uploaded_at
            }))
        });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load salary statements." });
    }
});

router.post(
    "/loans/applications/:applicationId/statements",
    authenticateMember,
    statementUpload(memberStatementUpload),
    async (req, res) => {
        let connection;
        let committed = false;
        const removeUploadedFile = () => {
            if (req.file?.path) {
                try { fs.unlinkSync(req.file.path); } catch { /* file may already be absent */ }
            }
        };
        try {
            if (req.member.mustChangePassword) {
                removeUploadedFile();
                return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
            }
            const applicationId = Number(req.params.applicationId);
            const statementMonth = String(req.body.statementMonth || "");
            if (!applicationId || !req.file || !/^\d{4}-(0[1-9]|1[0-2])$/.test(statementMonth)) {
                removeUploadedFile();
                return res.status(400).json({ success: false, message: "Statement file and statement month are required." });
            }
            const currentMonth = new Date().toISOString().slice(0, 7);
            if (statementMonth > currentMonth) {
                removeUploadedFile();
                return res.status(400).json({ success: false, message: "A future statement month cannot be uploaded." });
            }
            connection = await pool.getConnection();
            await connection.beginTransaction();
            const [applications] = await connection.query(`
                SELECT app.application_id, app.status, fp.product_code
                FROM financing_applications app
                JOIN financing_products fp ON fp.product_id = app.product_id
                WHERE app.application_id = ? AND app.member_id = ?
                FOR UPDATE
            `, [applicationId, req.member.memberId]);
            if (!applications.length || applications[0].product_code !== "QH-001") {
                await connection.rollback(); removeUploadedFile();
                return res.status(404).json({ success: false, message: "Normal-loan draft not found." });
            }
            if (applications[0].status !== "draft") {
                await connection.rollback(); removeUploadedFile();
                return res.status(409).json({ success: false, message: "Statements can only be uploaded before the application is submitted." });
            }
            const documentType = `salary_account_statement_${statementMonth.replace("-", "_")}`;
            const [existing] = await connection.query(`
                SELECT document_id FROM documents
                WHERE entity_type = 'financing_application' AND entity_id = ? AND document_type = ? LIMIT 1
            `, [applicationId, documentType]);
            if (existing.length) {
                await connection.rollback(); removeUploadedFile();
                return res.status(409).json({ success: false, message: "A statement is already uploaded for that month." });
            }
            const [result] = await connection.query(`
                INSERT INTO documents
                    (entity_type, entity_id, document_type, file_name, storage_key,
                     mime_type, file_size_bytes, uploaded_by, uploaded_by_member_id)
                VALUES ('financing_application', ?, ?, ?, ?, ?, ?, NULL, ?)
            `, [applicationId, documentType, req.file.originalname, req.file.filename,
                req.file.mimetype, req.file.size, req.member.memberId]);
            await saveStatement(connection,result.insertId,req.file);
            await connection.commit();
            committed = true;
            return res.status(201).json({ success: true, document: {
                documentId: result.insertId, statementMonth, fileName: req.file.originalname
            } });
        } catch (error) {
            if (connection) await connection.rollback();
            if (!committed) removeUploadedFile();
            return res.status(error.status||500).json({ success: false, code:error.code, message: error.message || "Unable to upload salary statement." });
        } finally {
            if (connection) connection.release();
        }
    }
);

router.post("/loans/applications/:applicationId/submit", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const applicationId = Number(req.params.applicationId);
        const [rows] = await connection.query(`
            SELECT app.application_id, app.member_id, app.requested_amount,
                   app.requested_tenure_months, app.status, fp.product_code
            FROM financing_applications app
            JOIN financing_products fp ON fp.product_id = app.product_id
            WHERE app.application_id = ? AND app.member_id = ?
            FOR UPDATE
        `, [applicationId, req.member.memberId]);
        if (!rows.length || rows[0].product_code !== "QH-001") {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Normal-loan draft not found." });
        }
        const application = rows[0];
        if (application.status !== "draft") {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "This application has already been submitted." });
        }
        const [documentRows] = await connection.query(`
            SELECT COALESCE(SUM(coverage_months), 0) AS month_count
            FROM documents
            WHERE entity_type = 'financing_application' AND entity_id = ?
              AND document_type LIKE 'salary_account_statement_%'
        `, [applicationId]);
        if (Number(documentRows[0].month_count) < 3) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Upload a combined salary-account statement file covering at least three months before submitting." });
        }
        const eligibility = await getMemberEligibility(connection, req.member.memberId);
        if (!eligibility.retirementEligibility.canApplyForLoans) {
            await connection.rollback();
            return res.status(403).json({ success: false, message: eligibility.retirementEligibility.message || "New loans are unavailable within 18 months of your mandatory retirement date.", retirementEligibility: eligibility.retirementEligibility });
        }
        const amount = Number(application.requested_amount);
        const installment = Number((amount / Number(application.requested_tenure_months)).toFixed(2));
        if (amount > eligibility.maximumAdditionalNormalLoan || installment > eligibility.availableMonthlyCapacity) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Your eligibility changed while the request was a draft. Review the amount and create a new request." });
        }
        await connection.query(
            "UPDATE financing_applications SET status = 'submitted', application_date = CURDATE() WHERE application_id = ?",
            [applicationId]
        );
        await connection.commit();
        return res.json({ success: true, message: "Normal-loan application submitted for cooperative review." });
    } catch (error) {
        await connection.rollback();
        return res.status(error.status||500).json({ success: false, code:error.code, message: error.message || "Unable to submit normal-loan application." });
    } finally {
        connection.release();
    }
});

router.get("/business/options", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    const connection = await pool.getConnection();
    try {
        const [settingsRows] = await connection.query(`
            SELECT setting_key, setting_value FROM system_settings
            WHERE setting_key IN ('internal_business_max_months', 'internal_business_profit_percent')
        `);
        const settings = Object.fromEntries(settingsRows.map((row) => [row.setting_key, Number(row.setting_value)]));
        const eligibility = await getMemberEligibility(connection, req.member.memberId);
        return res.json({ success: true, products: [
            { productCode: "STANDARD_INTERNAL", productName: "Standard Internal Business", profitPercent: settings.internal_business_profit_percent || 10, minTenureMonths: 1, maxTenureMonths: settings.internal_business_max_months || 10 },
            { productCode: "RAMADAN_FOODSTUFF", productName: "Ramadan Foodstuff", profitPercent: 5, minTenureMonths: 3, maxTenureMonths: 3 },
            { productCode: "ILEYA_RAM", productName: "Ileya Ram", profitPercent: 5, minTenureMonths: 4, maxTenureMonths: 4 }
        ], eligibility });
    } catch (error) {
        return res.status(error.status||500).json({ success: false, code:error.code, message: error.message || "Unable to load business options." });
    } finally {
        connection.release();
    }
});

router.get("/business/applications", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    try {
        const [rows] = await pool.query(`
            SELECT business_id, business_no, item_description, cost_price, profit_percent,
                   profit_amount, selling_price, tenure_months, installment_amount,
                   transaction_date, first_due_date, maturity_date, total_paid, status
            FROM business_transactions
            WHERE business_type = 'internal' AND member_id = ? AND status <> 'cancelled'
            ORDER BY transaction_date DESC, business_id DESC
        `, [req.member.memberId]);
        return res.json({ success: true, applications: rows.map((row) => ({
            businessId: row.business_id,
            businessNo: row.business_no,
            productCode: Number(row.profit_percent) === 5 && Number(row.tenure_months) === 3 ? "RAMADAN_FOODSTUFF" : Number(row.profit_percent) === 5 && Number(row.tenure_months) === 4 ? "ILEYA_RAM" : "STANDARD_INTERNAL",
            itemDescription: row.item_description,
            costPrice: Number(row.cost_price), profitPercent: Number(row.profit_percent),
            profitAmount: Number(row.profit_amount), sellingPrice: Number(row.selling_price),
            tenureMonths: Number(row.tenure_months), installmentAmount: Number(row.installment_amount),
            transactionDate: row.transaction_date, firstDueDate: row.first_due_date,
            maturityDate: row.maturity_date, totalPaid: Number(row.total_paid || 0), status: row.status
        })) });
    } catch (error) {
        return res.status(error.status||500).json({ success: false, code:error.code, message: error.message || "Unable to load your business requests." });
    }
});

router.post("/business/applications", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const productCode = String(req.body.productCode || "").trim().toUpperCase();
        const itemDescription = String(req.body.itemDescription || "").trim();
        const cost = Number(req.body.costPrice);
        const tenure = Number(req.body.tenureMonths);
        const firstDueDate = String(req.body.firstDueDate || "");
        if (!["STANDARD_INTERNAL", "RAMADAN_FOODSTUFF", "ILEYA_RAM"].includes(productCode) ||
            !itemDescription || itemDescription.length > 255 || !Number.isFinite(cost) || cost <= 0 ||
            !Number.isInteger(tenure) || !/^\d{4}-\d{2}-\d{2}$/.test(firstDueDate)) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Product, item description, valid cost, tenure and first deduction date are required." });
        }
        if (firstDueDate < formatLocalDate(new Date())) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "First deduction date cannot be in the past." });
        }
        await lockMembers(connection,[req.member.memberId]);
        await assertAvailable(connection,req.member.memberId,productCode);
        const [settingsRows] = await connection.query(`SELECT setting_key, setting_value FROM system_settings WHERE setting_key IN ('internal_business_max_months','internal_business_profit_percent')`);
        const settings = Object.fromEntries(settingsRows.map((row) => [row.setting_key, Number(row.setting_value)]));
        const profitPercent = productCode === "STANDARD_INTERNAL" ? settings.internal_business_profit_percent || 10 : 5;
        const maximumTenure = productCode === "RAMADAN_FOODSTUFF" ? 3 : productCode === "ILEYA_RAM" ? 4 : settings.internal_business_max_months || 10;
        if ((productCode !== "STANDARD_INTERNAL" && tenure !== maximumTenure) || tenure < 1 || tenure > maximumTenure) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `${productCode === "RAMADAN_FOODSTUFF" ? "Ramadan Foodstuff" : productCode === "ILEYA_RAM" ? "Ileya Ram" : "Internal Business"} tenure must be ${productCode === "STANDARD_INTERNAL" ? `between 1 and ${maximumTenure}` : `exactly ${maximumTenure}`} months.` });
        }
        const costCents = Math.round(cost * 100);
        const profitCents = Math.round(costCents * profitPercent / 100);
        const sellingPriceCents = costCents + profitCents;
        const installmentCents = Math.floor(sellingPriceCents / tenure);
        const eligibility = await getMemberEligibility(connection, req.member.memberId);
        if (!eligibility.retirementEligibility.canApplyForInternalBusiness) {
            await connection.rollback();
            return res.status(403).json({ success: false, message: eligibility.retirementEligibility.message || "Internal business requests are unavailable within 10 months of your mandatory retirement date.", retirementEligibility: eligibility.retirementEligibility });
        }
        if (installmentCents / 100 > eligibility.availableMonthlyCapacity) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `Estimated installment exceeds your available monthly capacity of NGN ${eligibility.availableMonthlyCapacity.toFixed(2)}.` });
        }
        const firstDue = new Date(`${firstDueDate}T00:00:00`);
        const maturity = new Date(firstDue);
        maturity.setMonth(maturity.getMonth() + tenure - 1);
        const businessNo = `INT-${Date.now()}-${req.member.memberId}`;
        const [result] = await connection.query(`
            INSERT INTO business_transactions
                (business_no, business_type, member_id, external_customer_id, item_description,
                 cost_price, profit_percent, profit_amount, selling_price, tenure_months,
                 installment_amount, transaction_date, first_due_date, maturity_date,
                 total_paid, status, created_by, created_by_member_id)
            VALUES (?, 'internal', ?, NULL, ?, ?, ?, ?, ?, ?, ?, CURDATE(), ?, ?, 0, 'pending', NULL, ?)
        `, [businessNo, req.member.memberId, itemDescription, cost, profitPercent,
            profitCents / 100, sellingPriceCents / 100, tenure, installmentCents / 100,
            firstDueDate, formatLocalDate(maturity), req.member.memberId]);
        let allocatedCents = 0;
        for (let installmentNo = 1; installmentNo <= tenure; installmentNo += 1) {
            const due = new Date(firstDue);
            due.setMonth(due.getMonth() + installmentNo - 1);
            const amountDueCents = installmentNo === tenure ? sellingPriceCents - allocatedCents : installmentCents;
            if (installmentNo !== tenure) allocatedCents += installmentCents;
            await connection.query(`INSERT INTO business_installments
                (business_id, installment_no, due_date, amount_due, amount_paid, status)
                VALUES (?, ?, ?, ?, 0, 'pending')`, [result.insertId, installmentNo, formatLocalDate(due), amountDueCents / 100]);
        }
        await connection.commit();
        return res.status(201).json({ success: true, message: "Internal Business request submitted for cooperative review.", application: {
            businessId: result.insertId, businessNo, status: "pending", sellingPrice: sellingPriceCents / 100,
            installmentAmount: installmentCents / 100
        } });
    } catch (error) {
        await connection.rollback();
        return res.status(error.status||500).json({ success: false, message: error.message || "Unable to submit your business request." });
    } finally {
        connection.release();
    }
});

router.get("/profile/photo", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT profile_photo_file_name, profile_photo_storage_key,
            profile_photo_mime_type, profile_photo_data FROM members WHERE member_id = ? LIMIT 1`, [req.member.memberId]);
        if (!rows.length || (!rows[0].profile_photo_data && !rows[0].profile_photo_storage_key)) {
            return res.status(404).json({ success: false, message: "Profile photo not found." });
        }
        if (rows[0].profile_photo_data) {
            res.type(rows[0].profile_photo_mime_type || "image/jpeg");
            return res.send(rows[0].profile_photo_data);
        }
        const filePath = path.resolve(memberPhotoRoot, rows[0].profile_photo_storage_key);
        if (!filePath.startsWith(`${memberPhotoRoot}${path.sep}`) || !fs.existsSync(filePath)) {
            return res.status(404).json({ success: false, message: "Stored profile photo is unavailable." });
        }
        res.type(rows[0].profile_photo_mime_type || "image/jpeg");
        res.setHeader("Content-Disposition", `inline; filename="${path.basename(rows[0].profile_photo_file_name || "profile-photo").replaceAll('"', "")}"`);
        return res.sendFile(filePath);
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load profile photo." });
    }
});

router.post("/profile/photo", authenticateMember, memberPhotoUpload.single("photo"), async (req, res) => {
    if (!req.file) return res.status(400).json({ success: false, message: "Select a JPG or PNG profile photo." });
    if (req.member.mustChangePassword) {
        return res.status(403).json({ success: false, code: "PASSWORD_CHANGE_REQUIRED", message: "Change your initial password first." });
    }
    const connection = await pool.getConnection();
    let committed = false;
    try {
        await connection.beginTransaction();
        const [rows] = await connection.query("SELECT profile_photo_storage_key FROM members WHERE member_id = ? FOR UPDATE", [req.member.memberId]);
        if (!rows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Member not found." });
        }
        const photoKey = `db-${req.member.memberId}-${Date.now()}-${crypto.randomBytes(10).toString("hex")}${path.extname(req.file.originalname).toLowerCase()}`;
        await connection.query(`UPDATE members SET profile_photo_file_name = ?, profile_photo_storage_key = ?,
            profile_photo_mime_type = ?, profile_photo_data = ?, profile_photo_updated_at = NOW() WHERE member_id = ?`,
        [req.file.originalname, photoKey, req.file.mimetype, req.file.buffer, req.member.memberId]);
        await connection.commit(); committed = true;
        return res.json({ success: true, message: "Profile photo updated successfully." });
    } catch (error) {
        if (!committed) await connection.rollback();
        return res.status(500).json({ success: false, message: error.message || "Unable to update profile photo." });
    } finally { connection.release(); }
});

const allocationLabels = {
    registration_fee: "Registration Fee", bylaw_fee: "Bylaw Fee", passbook_fee: "Passbook Fee",
    development_levy: "Development Levy", feasibility_levy: "Fisebililah/Fine",
    shares: "Share Capital", financing_repayment: "Loan Repayment",
    internal_business_repayment: "Internal Business Repayment",
    external_business_repayment: "External Business Repayment",
    target_savings: "Iléya or Ramadan Savings", savings: "Ordinary Savings", admin_fee: "Administrative Fee"
};

async function loadMemberReceipt(receiptId, memberId) {
    const [receipts] = await pool.query(`SELECT r.receipt_id, r.receipt_no,
        DATE_FORMAT(r.receipt_date, '%Y-%m-%d') AS receipt_date, r.amount, r.purpose,
        r.external_reference, r.status, pm.name AS payment_method_name,
        m.membership_no, CONCAT(m.first_name, ' ', m.last_name) AS member_name
        FROM receipts r JOIN payment_methods pm ON pm.payment_method_id = r.payment_method_id
        JOIN members m ON m.member_id = r.member_id
        WHERE r.receipt_id = ? AND (r.member_id = ? OR EXISTS (
            SELECT 1 FROM member_profile_transfers pft
            WHERE pft.retired_member_id = ? AND pft.former_member_id = r.member_id
        )) LIMIT 1`, [receiptId, memberId, memberId]);
    if (!receipts.length) return null;
    const [rows] = await pool.query(`SELECT allocation_type, SUM(amount) AS amount
        FROM receipt_allocations WHERE receipt_id = ? GROUP BY allocation_type ORDER BY MIN(allocation_id)`, [receiptId]);
    return { ...receipts[0], amount: Number(receipts[0].amount), allocations: rows.map(row => ({
        type: row.allocation_type, label: allocationLabels[row.allocation_type] || row.allocation_type.replaceAll("_", " "), amount: Number(row.amount)
    })) };
}

router.get("/transactions", authenticateMember, async (req, res) => {
    try {
        const [rows] = await pool.query(`SELECT receipt_id, receipt_no,
            DATE_FORMAT(receipt_date, '%Y-%m-%d') AS receipt_date, amount, purpose,
            external_reference, status FROM receipts r WHERE r.member_id = ? OR r.member_id IN (
                SELECT former_member_id FROM member_profile_transfers WHERE retired_member_id = ?
            )
            ORDER BY receipt_date DESC, receipt_id DESC`, [req.member.memberId, req.member.memberId]);
        return res.json({ success: true, transactions: rows.map(row => ({
            receiptId: row.receipt_id, receiptNo: row.receipt_no, receiptDate: row.receipt_date,
            amount: Number(row.amount), purpose: row.purpose, externalReference: row.external_reference, status: row.status
        })) });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load your transactions." });
    }
});

router.get("/transactions/:receiptId", authenticateMember, async (req, res) => {
    try {
        const receipt = await loadMemberReceipt(Number(req.params.receiptId), req.member.memberId);
        if (!receipt) return res.status(404).json({ success: false, message: "Receipt not found." });
        return res.json({ success: true, receipt: {
            receiptId: receipt.receipt_id, receiptNo: receipt.receipt_no, receiptDate: receipt.receipt_date,
            amount: receipt.amount, purpose: receipt.purpose, externalReference: receipt.external_reference,
            status: receipt.status, paymentMethod: receipt.payment_method_name, allocations: receipt.allocations
        } });
    } catch (error) {
        return res.status(500).json({ success: false, message: "Unable to load this receipt." });
    }
});

router.get("/transactions/:receiptId/receipt.pdf", authenticateMember, async (req, res) => {
    try {
        const receipt = await loadMemberReceipt(Number(req.params.receiptId), req.member.memberId);
        if (!receipt) return res.status(404).json({ success: false, message: "Receipt not found." });
        const money = value => `NGN ${Number(value || 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
        res.setHeader("Content-Type", "application/pdf");
        res.setHeader("Content-Disposition", `attachment; filename="${receipt.receipt_no}.pdf"`);
        const doc = new PDFDocument({ size: "A4", margin: 48, info: { Title: `Receipt ${receipt.receipt_no}` } });
        doc.pipe(res);
        doc.font("Helvetica-Bold").fontSize(16).text("NIS AL-AMEEN INTEREST-FREE", { align: "center" });
        doc.fontSize(12).text("MULTIPURPOSE COOPERATIVE SOCIETY", { align: "center" });
        doc.moveDown().fontSize(15).text("MEMBER PAYMENT RECEIPT", { align: "center" });
        doc.moveDown().font("Helvetica").fontSize(10);
        [["Receipt", receipt.receipt_no], ["Date", receipt.receipt_date], ["Member", receipt.member_name],
            ["Membership No.", receipt.membership_no], ["Payment method", receipt.payment_method_name],
            ["Reference", receipt.external_reference || "—"], ["Status", String(receipt.status).toUpperCase()]]
            .forEach(([label, value]) => doc.font("Helvetica-Bold").text(`${label}: `, { continued: true }).font("Helvetica").text(String(value)));
        doc.moveDown().font("Helvetica-Bold").fontSize(12).text("Allocation breakdown");
        doc.moveDown(0.5).fontSize(10);
        receipt.allocations.forEach(item => doc.font("Helvetica").text(item.label, { continued: true }).font("Helvetica-Bold").text(money(item.amount), { align: "right" }));
        doc.moveDown().moveTo(48, doc.y).lineTo(547, doc.y).stroke();
        doc.moveDown(0.5).font("Helvetica-Bold").fontSize(12).text("Total received", { continued: true }).text(money(receipt.amount), { align: "right" });
        doc.moveDown(2).font("Helvetica").fontSize(9).fillColor("#555555").text("Generated securely from the member portal. This receipt reflects the cooperative ledger record.", { align: "center" });
        doc.end();
    } catch (error) {
        if (!res.headersSent) return res.status(500).json({ success: false, message: "Unable to generate this receipt." });
        res.end();
    }
});

router.get("/me", authenticateMember, async (req, res) => {
    if (req.member.mustChangePassword) {
        return res.status(403).json({
            success: false,
            code: "PASSWORD_CHANGE_REQUIRED",
            message: "Change your initial password before viewing your account."
        });
    }
    const memberId = req.member.memberId;
    try {
        const [members] = await pool.query(
            `
            SELECT m.member_id, m.membership_no, m.first_name, m.middle_name,
                   m.last_name, m.phone, m.email, m.gender, m.date_of_birth,
                   m.address, m.occupation, m.joined_date, m.status,
                   m.profile_photo_storage_key, m.profile_photo_updated_at,
                   nr.rank_name
            FROM members m
            LEFT JOIN nis_ranks nr ON nr.rank_id = m.rank_id
            WHERE m.member_id = ?
            LIMIT 1
            `,
            [memberId]
        );

        const [accountRows] = await pool.query(
            `
            SELECT mat.category, mat.name, ma.account_no,
                   COALESCE(SUM(CASE WHEN mle.direction = 'credit' THEN mle.amount ELSE -mle.amount END), 0) AS balance
            FROM member_accounts ma
            JOIN member_account_types mat ON mat.account_type_id = ma.account_type_id
            LEFT JOIN member_ledger_entries mle ON mle.member_account_id = ma.member_account_id
            LEFT JOIN receipts original_receipt
              ON mle.source_type = 'receipt' AND original_receipt.receipt_id = mle.source_id
            WHERE ma.member_id = ?
              AND (mle.source_type IS NULL OR mle.source_type <> 'receipt' OR original_receipt.status IS NULL OR original_receipt.status <> 'reversed')
              AND (mle.source_type IS NULL OR mle.source_type <> 'receipt_reversal')
            GROUP BY ma.member_account_id, mat.category, mat.name, ma.account_no
            ORDER BY mat.category, ma.account_no
            `,
            [memberId]
        );

        const [financingRows] = await pool.query(
            `
            SELECT COUNT(*) AS account_count,
                   COALESCE(SUM(fa.total_repayable - COALESCE(p.paid, 0)), 0) AS outstanding
            FROM financing_accounts fa
            LEFT JOIN (
                SELECT financing_id, SUM(amount_paid) AS paid
                FROM financing_installments
                GROUP BY financing_id
            ) p ON p.financing_id = fa.financing_id
            WHERE fa.member_id = ?
              AND fa.status IN ('approved', 'active', 'restructured', 'defaulted')
            `,
            [memberId]
        );

        const [businessRows] = await pool.query(
            `
            SELECT COUNT(*) AS account_count,
                   COALESCE(SUM(selling_price - total_paid), 0) AS outstanding
            FROM business_transactions
            WHERE member_id = ? AND business_type = 'internal'
              AND status IN ('pending', 'approved', 'active', 'defaulted')
            `,
            [memberId]
        );

        const [openingRows] = await pool.query(`
            SELECT ordinary_savings, target_savings, share_capital,
                   normal_loan_outstanding, compassion_loan_outstanding,
                   internal_business_outstanding, external_business_outstanding,
                   other_member_asset, development_levy_arrears,
                   other_member_liability, effective_date
            FROM member_opening_balances
            WHERE member_id = ? AND status IN ('draft', 'posted')
            LIMIT 1
        `, [memberId]);

        const opening = { ...(openingRows[0] || {}) };
        const [openingRepaymentRows] = await pool.query(`
            SELECT liability_type, COALESCE(SUM(amount), 0) AS amount_paid
            FROM member_opening_liability_repayments
            WHERE member_id = ? AND reversed_at IS NULL AND payment_date <= CURRENT_DATE
            GROUP BY liability_type
        `, [memberId]);
        const openingRepayments = Object.fromEntries(openingRepaymentRows.map((row) => [row.liability_type, Number(row.amount_paid || 0)]));
        for (const [column, type] of [
            ["normal_loan_outstanding", "normal_loan"],
            ["compassion_loan_outstanding", "compassion_loan"],
            ["internal_business_outstanding", "internal_business"],["external_business_outstanding","external_business"]
        ]) {
            opening[column] = Math.max(0, Number(opening[column] || 0) - Number(openingRepayments[type] || 0));
        }
        opening.development_levy_arrears = Math.max(
            0,
            Number(opening.development_levy_arrears || 0) - Number(openingRepayments.development_levy_arrears || 0)
        );

        const [receiptRows] = await pool.query(
            `
            SELECT receipt_id, receipt_no, DATE_FORMAT(receipt_date, '%Y-%m-%d') AS receipt_date,
                   amount, purpose, status
            FROM receipts
            WHERE member_id = ? OR member_id IN (
                SELECT former_member_id FROM member_profile_transfers WHERE retired_member_id = ?
            )
            ORDER BY receipt_date DESC, receipt_id DESC
            LIMIT 6
            `,
            [memberId, memberId]
        );

        const member = members[0];
        return res.json({
            success: true,
            portal: {
                profile: {
                    memberId: member.member_id,
                    membershipNo: member.membership_no,
                    fullName: [member.first_name, member.middle_name, member.last_name].filter(Boolean).join(" "),
                    phone: member.phone,
                    email: member.email,
                    gender: member.gender,
                    dateOfBirth: member.date_of_birth,
                    address: member.address,
                    occupation: member.occupation,
                    hasProfilePhoto: Boolean(member.profile_photo_storage_key),
                    profilePhotoUpdatedAt: member.profile_photo_updated_at,
                    joinedDate: member.joined_date,
                    status: member.status,
                    rank: member.rank_name
                },
                accounts: accountRows.map(row => ({
                    category: row.category,
                    name: row.name,
                    accountNo: row.account_no,
                    balance: Number(row.balance || 0)
                })),
                financing: {
                    count: Number(financingRows[0].account_count || 0),
                    outstanding: Number(financingRows[0].outstanding || 0),
                    openingNormalLoan: Number(opening.normal_loan_outstanding || 0),
                    openingCompassionLoan: Number(opening.compassion_loan_outstanding || 0)
                },
                internalBusiness: {
                    count: Number(businessRows[0].account_count || 0),
                    outstanding: Number(businessRows[0].outstanding || 0),
                    openingOutstanding: Number(opening.internal_business_outstanding || 0)
                },
                openingBalances: {
                    effectiveDate: opening.effective_date || null,
                    status: opening.status || null,
                    ordinarySavings: Number(opening.ordinary_savings || 0),
                    targetSavings: Number(opening.target_savings || 0),
                    shareCapital: Number(opening.share_capital || 0),
                    normalLoanOutstanding: Number(opening.normal_loan_outstanding || 0),
                    compassionLoanOutstanding: Number(opening.compassion_loan_outstanding || 0),
                    internalBusinessOutstanding: Number(opening.internal_business_outstanding || 0),
                    externalBusinessOutstanding: Number(opening.external_business_outstanding || 0),
                    otherMemberAsset: Number(opening.other_member_asset || 0),
                    developmentLevyArrears: Number(opening.development_levy_arrears || 0),
                    otherMemberLiability: Number(opening.other_member_liability || 0)
                },
                recentReceipts: receiptRows.map(row => ({
                    receiptId: row.receipt_id,
                    receiptNo: row.receipt_no,
                    receiptDate: row.receipt_date,
                    amount: Number(row.amount),
                    purpose: row.purpose,
                    status: row.status
                }))
            }
        });
    } catch (error) {
        console.error("Member portal summary error:", error);
        return res.status(500).json({ success: false, message: "Unable to load member dashboard." });
    }
});

module.exports = router;
