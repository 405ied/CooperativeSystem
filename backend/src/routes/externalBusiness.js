const guarantees=require('../services/externalBusinessGuarantees');
const express = require("express");
const pool = require("../db");
const { authenticateToken, requireRole } = require("../middleware/auth");

const router = express.Router();
const manageRoles = requireRole("Super Administrator", "Manager", "Financing Officer");

async function contactRefereeSchemaReady(connection = pool) {
    const [rows] = await connection.query(`
        SELECT COUNT(*) AS column_count
        FROM information_schema.columns
        WHERE table_schema = DATABASE()
          AND table_name = 'external_customers'
          AND column_name IN (
              'contact_person_name',
              'contact_person_phone',
              'contact_person_email',
              'referee_member_id'
          )
    `);
    return Number(rows[0].column_count) === 4;
}

async function getCustomerRiskProfile(connection, customerId, excludeBusinessId = null, asOfDate = null) {
    const params = [customerId];
    let exclusion = "";
    if (excludeBusinessId) {
        exclusion = "AND bt.business_id <> ?";
        params.push(excludeBusinessId);
    }
    const [businessRows] = await connection.query(`
        SELECT COUNT(*) AS total_engagements,
               SUM(bt.status = 'fully_paid') AS completed_engagements,
               SUM(bt.status = 'defaulted') AS currently_defaulted,
               COALESCE(SUM(GREATEST(bt.selling_price - bt.total_paid, 0)), 0) AS outstanding_exposure
        FROM business_transactions bt
        WHERE bt.business_type = 'external'
          AND bt.external_customer_id = ?
          ${exclusion}
    `, params);
    const riskAsOf = asOfDate || new Date().toISOString().slice(0, 10);
    const installmentParams = [riskAsOf, riskAsOf, customerId];
    if (excludeBusinessId) installmentParams.push(excludeBusinessId);
    const [installmentRows] = await connection.query(`
        SELECT COUNT(*) AS total_installments,
               SUM(bi.status = 'paid') AS paid_installments,
               SUM(bi.status = 'paid' AND bi.paid_date <= bi.due_date) AS on_time_installments,
               SUM(bi.status = 'paid' AND bi.paid_date > bi.due_date) AS late_paid_installments,
               SUM(bi.due_date < ? AND bi.amount_paid < bi.amount_due) AS currently_overdue_installments,
               COALESCE(SUM(CASE WHEN bi.due_date < ? AND bi.amount_paid < bi.amount_due
                   THEN bi.amount_due - bi.amount_paid ELSE 0 END), 0) AS currently_overdue_amount
        FROM business_installments bi
        JOIN business_transactions bt ON bt.business_id = bi.business_id
        WHERE bt.business_type = 'external'
          AND bt.external_customer_id = ?
          ${exclusion}
    `, installmentParams);
    const business = businessRows[0];
    const installments = installmentRows[0];
    const totalEngagements = Number(business.total_engagements || 0);
    const paidInstallments = Number(installments.paid_installments || 0);
    const onTimeInstallments = Number(installments.on_time_installments || 0);
    const overdueAmount = Number(installments.currently_overdue_amount || 0);
    const latePaid = Number(installments.late_paid_installments || 0);
    let reviewLevel = "new_customer";
    let recommendation = "Committee should complete normal first-time customer review.";
    if (totalEngagements > 0 && overdueAmount <= 0 && latePaid === 0) {
        reviewLevel = "satisfactory_returning_customer";
        recommendation = "Previous payment conduct is satisfactory; committee may proceed with standard review.";
    } else if (overdueAmount > 0 || Number(business.currently_defaulted || 0) > 0) {
        reviewLevel = "high_risk_review";
        recommendation = "Current arrears/default detected; do not proceed without an explicit committee exception and documented reasons.";
    } else if (latePaid > 0) {
        reviewLevel = "enhanced_review";
        recommendation = "Previous late or irregular payment detected; committee should apply enhanced review before deciding.";
    }
    return {
        totalEngagements,
        completedEngagements: Number(business.completed_engagements || 0),
        outstandingExposure: Number(business.outstanding_exposure || 0),
        totalInstallments: Number(installments.total_installments || 0),
        paidInstallments,
        onTimeInstallments,
        latePaidInstallments: latePaid,
        currentlyOverdueInstallments: Number(installments.currently_overdue_installments || 0),
        currentlyOverdueAmount: overdueAmount,
        onTimePaymentRate: paidInstallments ? Number(((onTimeInstallments / paidInstallments) * 100).toFixed(1)) : null,
        reviewLevel,
        recommendation
    };
}

const formatDate = (date) => [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0")
].join("-");

router.get("/customers", authenticateToken, async (req, res) => {
    try {
        const schemaReady = await contactRefereeSchemaReady();
        const [rows] = await pool.query(schemaReady ? `
            SELECT ec.external_customer_id AS customerId, ec.customer_no AS customerNo,
                   ec.full_name AS fullName, ec.phone, ec.email, ec.address, ec.occupation,
                   ec.identification_type AS identificationType,
                   ec.identification_no AS identificationNo,
                   ec.contact_person_name AS contactPersonName,
                   ec.contact_person_phone AS contactPersonPhone,
                   ec.contact_person_email AS contactPersonEmail,
                   ec.referee_member_id AS refereeMemberId,
                   CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS refereeName,
                   m.phone AS refereePhone, ec.status
            FROM external_customers ec
            LEFT JOIN members m ON m.member_id = ec.referee_member_id
            ORDER BY ec.full_name, ec.external_customer_id
        ` : `
            SELECT external_customer_id AS customerId, customer_no AS customerNo,
                   full_name AS fullName, phone, email, address, occupation,
                   identification_type AS identificationType,
                   identification_no AS identificationNo, status
            FROM external_customers
            ORDER BY full_name, external_customer_id
        `);
        res.json({ success: true, customers: rows, contactRefereeSchemaReady: schemaReady });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get("/customers/:customerId/risk-profile", authenticateToken, async (req, res) => {
    try {
        const customerId = Number(req.params.customerId);
        if (!Number.isInteger(customerId) || customerId <= 0) {
            return res.status(400).json({ success: false, message: "A valid external customer ID is required." });
        }
        const [customers] = await pool.query(
            "SELECT external_customer_id, customer_no, full_name FROM external_customers WHERE external_customer_id = ? LIMIT 1",
            [customerId]
        );
        if (!customers.length) return res.status(404).json({ success: false, message: "External customer not found." });
        const riskProfile = await getCustomerRiskProfile(pool, customerId);
        res.json({ success: true, customer: {
            customerId, customerNo: customers[0].customer_no, fullName: customers[0].full_name
        }, riskProfile, decisionAuthority: "committee" });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.post("/customers", authenticateToken, manageRoles, async (req, res) => {
    try {
        const {
            fullName, phone, email, address, occupation, identificationType, identificationNo,
            contactPersonName, contactPersonPhone, contactPersonEmail, refereeMemberId
        } = req.body;
        if (!String(fullName || "").trim() || !String(phone || "").trim()) {
            return res.status(400).json({ success: false, message: "Customer name and phone number are required." });
        }
        if (!String(identificationNo || "").trim()) {
            return res.status(400).json({ success: false, message: "NIN (National Identification Number) is required." });
        }
        if (!String(contactPersonName || "").trim() ||
            (!String(contactPersonPhone || "").trim() && !String(contactPersonEmail || "").trim())) {
            return res.status(400).json({ success: false, message: "Contact-person name and either phone number or email address are required." });
        }
        if (!Number.isInteger(Number(refereeMemberId)) || Number(refereeMemberId) <= 0) {
            return res.status(400).json({ success: false, message: "A cooperative-member referee is required." });
        }
        if (!(await contactRefereeSchemaReady())) {
            return res.status(503).json({
                success: false,
                message: "External-customer contact/referee migration 003 must be applied by the database administrator."
            });
        }
        const [referees] = await pool.query(
            "SELECT member_id FROM members WHERE member_id = ? LIMIT 1",
            [Number(refereeMemberId)]
        );
        if (!referees.length) {
            return res.status(400).json({ success: false, message: "The selected referee is not a cooperative member." });
        }
        const customerNo = `EXT-${Date.now()}`;
        const [result] = await pool.query(`
            INSERT INTO external_customers
                (customer_no, full_name, phone, email, address, occupation,
                 identification_type, identification_no, contact_person_name,
                 contact_person_phone, contact_person_email, referee_member_id, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active')
        `, [
            customerNo, String(fullName).trim(), String(phone).trim(),
            String(email || "").trim() || null, String(address || "").trim() || null,
            String(occupation || "").trim() || null,
            "NIN",
            String(identificationNo || "").trim() || null,
            String(contactPersonName).trim(), String(contactPersonPhone || "").trim() || null,
            String(contactPersonEmail || "").trim() || null, Number(refereeMemberId)
        ]);
        res.status(201).json({ success: true, customer: { customerId: result.insertId, customerNo, fullName: String(fullName).trim(), status: "active" } });
    } catch (error) {
        res.status(error.code === "ER_DUP_ENTRY" ? 409 : 500).json({ success: false, message: error.code === "ER_DUP_ENTRY" ? "An external customer already uses that unique value." : error.message });
    }
});

router.get("/", authenticateToken, async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT bt.business_id AS businessId, bt.business_no AS businessNo,
                   bt.external_customer_id AS customerId,
                   bt.external_customer_id AS customerId, ec.customer_no AS customerNo,
                   ec.full_name AS customerName, bt.item_description AS itemDescription,
                   bt.cost_price AS costPrice, bt.profit_percent AS profitPercent,
                   bt.profit_amount AS profitAmount, bt.selling_price AS sellingPrice,
                   bt.tenure_months AS tenureMonths, bt.installment_amount AS installmentAmount,
                   bt.transaction_date AS transactionDate, bt.first_due_date AS firstDueDate,
                   bt.maturity_date AS maturityDate, bt.total_paid AS totalPaid, bt.status,
                   (SELECT COUNT(*) FROM business_installments bi
                    WHERE bi.business_id = bt.business_id
                      AND bi.due_date < CURDATE()
                      AND bi.amount_paid < bi.amount_due) AS overdueInstallmentCount,
                   (SELECT COALESCE(SUM(bi.amount_due - bi.amount_paid), 0)
                    FROM business_installments bi
                    WHERE bi.business_id = bt.business_id
                      AND bi.due_date < CURDATE()
                      AND bi.amount_paid < bi.amount_due) AS overdueAmount
            FROM business_transactions bt
            JOIN external_customers ec ON ec.external_customer_id = bt.external_customer_id
            WHERE bt.business_type = 'external'
            ORDER BY bt.transaction_date DESC, bt.business_id DESC
        `);
        res.json({ success: true, businesses: rows.map((row) => ({
            ...row,
            costPrice: Number(row.costPrice), profitPercent: Number(row.profitPercent),
            profitAmount: Number(row.profitAmount), sellingPrice: Number(row.sellingPrice),
            tenureMonths: Number(row.tenureMonths), installmentAmount: Number(row.installmentAmount),
            totalPaid: Number(row.totalPaid || 0),
            overdueInstallmentCount: Number(row.overdueInstallmentCount || 0),
            overdueAmount: Number(row.overdueAmount || 0)
        })) });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.post("/refresh-overdue", authenticateToken, requireRole("Super Administrator", "Manager", "Accountant"), async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const [installmentResult] = await connection.query(`
            UPDATE business_installments bi
            JOIN business_transactions bt ON bt.business_id = bi.business_id
            SET bi.status = 'overdue'
            WHERE bt.business_type = 'external'
              AND bt.status IN ('active', 'defaulted')
              AND bi.due_date < CURDATE()
              AND bi.amount_paid < bi.amount_due
        `);
        const [defaultResult] = await connection.query(`
            UPDATE business_transactions bt
            SET bt.status = 'defaulted'
            WHERE bt.business_type = 'external'
              AND bt.status = 'active'
              AND EXISTS (
                  SELECT 1 FROM business_installments bi
                  WHERE bi.business_id = bt.business_id
                    AND bi.due_date < CURDATE()
                    AND bi.amount_paid < bi.amount_due
              )
        `);
        const [restoreResult] = await connection.query(`
            UPDATE business_transactions bt
            SET bt.status = 'active'
            WHERE bt.business_type = 'external'
              AND bt.status = 'defaulted'
              AND bt.total_paid < bt.selling_price
              AND NOT EXISTS (
                  SELECT 1 FROM business_installments bi
                  WHERE bi.business_id = bt.business_id
                    AND bi.due_date < CURDATE()
                    AND bi.amount_paid < bi.amount_due
              )
        `);
        await connection.commit();
        res.json({
            success: true,
            message: "External-business arrears statuses refreshed.",
            updated: {
                overdueInstallments: installmentResult.affectedRows,
                defaultedBusinesses: defaultResult.affectedRows,
                restoredBusinesses: restoreResult.affectedRows
            }
        });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
});

router.post("/", authenticateToken, manageRoles, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await connection.beginTransaction();
        const { customerId, itemDescription, costPrice, tenureMonths, transactionDate, firstDueDate } = req.body;
        const cost = Number(costPrice);
        const tenure = Number(tenureMonths);
        if (!Number.isInteger(Number(customerId)) || !String(itemDescription || "").trim() ||
            !Number.isFinite(cost) || cost <= 0 || !Number.isInteger(tenure) ||
            tenure < 1 || tenure > 5 || !transactionDate || !firstDueDate) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Active customer, item, positive cost, tenure from 1 to 5 months, transaction date and first due date are required." });
        }

        const [customers] = await connection.query(
            "SELECT external_customer_id, customer_no, full_name, status FROM external_customers WHERE external_customer_id = ? LIMIT 1",
            [Number(customerId)]
        );
        if (!customers.length || customers[0].status !== "active") {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Only an active external customer can use external business financing." });
        }

        const firstDue = new Date(`${firstDueDate}T00:00:00`);
        if (Number.isNaN(firstDue.getTime())) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "First due date is invalid." });
        }

        const costCents = Math.round(cost * 100);
        const profitCents = Math.round(costCents * 0.10);
        const sellingPriceCents = costCents + profitCents;
        const regularInstallmentCents = Math.floor(sellingPriceCents / tenure);
        const maturity = new Date(firstDue);
        maturity.setMonth(maturity.getMonth() + tenure - 1);
        const businessNo = `EXT-BIZ-${Date.now()}-${customerId}`;

        const [result] = await connection.query(`
            INSERT INTO business_transactions
                (business_no, business_type, member_id, external_customer_id,
                 item_description, cost_price, profit_percent, profit_amount,
                 selling_price, tenure_months, installment_amount, transaction_date,
                 first_due_date, maturity_date, total_paid, status, created_by)
            VALUES (?, 'external', NULL, ?, ?, ?, 10.00, ?, ?, ?, ?, ?, ?, ?, 0.00, 'pending', ?)
        `, [
            businessNo, Number(customerId), String(itemDescription).trim(), costCents / 100,
            profitCents / 100, sellingPriceCents / 100, tenure,
            regularInstallmentCents / 100, transactionDate, firstDueDate,
            formatDate(maturity), req.user.userId
        ]);

        await guarantees.request(connection,result.insertId,Number(req.body.guarantorMemberId),req.user.userId);

        const approvalReference = `EXT-APR-${Date.now()}-${result.insertId}`;
        const [approval] = await connection.query(`
            INSERT INTO approval_requests
                (entity_type, entity_id, request_reference, requested_by, current_status, current_step)
            VALUES ('external_business', ?, ?, ?, 'pending', 1)
        `, [result.insertId, approvalReference, req.user.userId]);
        await connection.query(`
            INSERT INTO approval_actions
                (approval_request_id, step_no, action, acted_by, comments)
            VALUES (?, 1, 'submitted', ?, 'Submitted for external-business committee review')
        `, [approval.insertId, req.user.userId]);

        let allocatedCents = 0;
        for (let installmentNo = 1; installmentNo <= tenure; installmentNo += 1) {
            const dueDate = new Date(firstDue);
            dueDate.setMonth(dueDate.getMonth() + installmentNo - 1);
            const dueCents = installmentNo === tenure
                ? sellingPriceCents - allocatedCents
                : regularInstallmentCents;
            if (installmentNo !== tenure) allocatedCents += regularInstallmentCents;
            await connection.query(`
                INSERT INTO business_installments
                    (business_id, installment_no, due_date, amount_due, amount_paid, status)
                VALUES (?, ?, ?, ?, 0.00, 'pending')
            `, [result.insertId, installmentNo, formatDate(dueDate), dueCents / 100]);
        }

        const riskProfile = await getCustomerRiskProfile(connection, Number(customerId), result.insertId);
        const [reviewers] = await connection.query(`
            SELECT DISTINCT u.username
            FROM users u
            JOIN user_roles ur ON ur.user_id = u.user_id
            JOIN roles r ON r.role_id = ur.role_id
            WHERE u.status = 'active'
              AND r.role_name IN ('Super Administrator', 'Manager')
        `);
        const riskLabel = riskProfile.reviewLevel.replaceAll("_", " ");
        for (const reviewer of reviewers) {
            await connection.query(`
                INSERT INTO notification_queue
                    (member_id, channel, recipient, subject, message, status, scheduled_at)
                VALUES (NULL, 'in_app', ?, ?, ?, 'queued', NOW())
            `, [
                reviewer.username,
                `External business review: ${businessNo}`,
                `${customers[0].full_name} requires committee review. Conduct level: ${riskLabel}. ${riskProfile.recommendation}`
            ]);
        }
        await connection.query(`
            INSERT INTO audit_logs
                (user_id, action, entity_type, entity_id, before_data, after_data, ip_address, user_agent)
            VALUES (?, 'submitted_for_review', 'external_business', ?, NULL, ?, ?, ?)
        `, [
            req.user.userId, result.insertId,
            JSON.stringify({ businessNo, customerId: Number(customerId), riskProfile }),
            req.ip || null, req.get("user-agent") || null
        ]);

        await connection.commit();
        res.status(201).json({
            success: true,
            business: {
                businessId: result.insertId, businessNo, customerId: Number(customerId),
                customerNo: customers[0].customer_no, customerName: customers[0].full_name,
                profitPercent: 10, profitAmount: profitCents / 100,
                sellingPrice: sellingPriceCents / 100, tenureMonths: tenure,
                installmentAmount: regularInstallmentCents / 100, status: "pending"
            }
        });
    } catch (error) {
        await connection.rollback();
        res.status(error.status||500).json({ success: false, code:error.code, message: error.message });
    } finally {
        connection.release();
    }
});

router.get("/reviews/pending", authenticateToken, requireRole("Super Administrator", "Manager"), async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT bt.business_id AS businessId, bt.business_no AS businessNo,
                   bt.external_customer_id AS customerId, ec.customer_no AS customerNo,
                   ec.full_name AS customerName, bt.item_description AS itemDescription,
                   bt.selling_price AS sellingPrice, bt.tenure_months AS tenureMonths,
                   bt.created_at AS submittedAt
            FROM business_transactions bt
            JOIN external_customers ec ON ec.external_customer_id = bt.external_customer_id
            WHERE bt.business_type = 'external' AND bt.status = 'pending'
            ORDER BY bt.created_at, bt.business_id
        `);
        const reviews = [];
        for (const row of rows) {
            reviews.push({
                ...row,
                sellingPrice: Number(row.sellingPrice),
                tenureMonths: Number(row.tenureMonths),
                riskProfile: await getCustomerRiskProfile(pool, row.customerId, row.businessId)
            });
        }
        res.json({
            success: true,
            reviews,
            summary: {
                pending: reviews.length,
                highRisk: reviews.filter((item) => item.riskProfile.reviewLevel === "high_risk_review").length,
                enhancedReview: reviews.filter((item) => item.riskProfile.reviewLevel === "enhanced_review").length
            }
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get("/reports/portfolio", authenticateToken, requireRole("Super Administrator", "Manager", "Accountant", "Cashier"), async (req, res) => {
    try {
        const asOf = String(req.query.asOf || new Date().toISOString().slice(0, 10));
        if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) {
            return res.status(400).json({ success: false, message: "Report date must use YYYY-MM-DD." });
        }
        const [rows] = await pool.query(`
            SELECT bt.business_id AS businessId, bt.business_no AS businessNo,
                   ec.customer_no AS customerNo, ec.full_name AS customerName, ec.phone,
                   bt.item_description AS itemDescription, bt.transaction_date AS transactionDate,
                   bt.maturity_date AS maturityDate, bt.selling_price AS sellingPrice,
                   bt.total_paid AS totalPaid, bt.selling_price - bt.total_paid AS outstandingBalance,
                   bt.status,
                   SUM(CASE WHEN bi.due_date < ? AND bi.amount_paid < bi.amount_due
                       THEN 1 ELSE 0 END) AS overdueInstallmentCount,
                   COALESCE(SUM(CASE WHEN bi.due_date < ? AND bi.amount_paid < bi.amount_due
                       THEN bi.amount_due - bi.amount_paid ELSE 0 END), 0) AS overdueAmount
            FROM business_transactions bt
            JOIN external_customers ec ON ec.external_customer_id = bt.external_customer_id
            LEFT JOIN business_installments bi ON bi.business_id = bt.business_id
            WHERE bt.business_type = 'external'
            GROUP BY bt.business_id, bt.business_no, ec.customer_no, ec.full_name, ec.phone,
                     bt.item_description, bt.transaction_date, bt.maturity_date,
                     bt.selling_price, bt.total_paid, bt.status
            ORDER BY overdueAmount DESC, bt.maturity_date, bt.business_id
        `, [asOf, asOf]);
        const schemaReady = await contactRefereeSchemaReady();
        const contacts = new Map();
        if (schemaReady) {
            const [contactRows] = await pool.query(`
                SELECT ec.external_customer_id AS customerId,
                       ec.contact_person_name AS contactPersonName,
                       ec.contact_person_phone AS contactPersonPhone,
                       ec.contact_person_email AS contactPersonEmail,
                       ec.referee_member_id AS refereeMemberId,
                       CONCAT_WS(' ', m.first_name, m.middle_name, m.last_name) AS refereeName,
                       m.phone AS refereePhone
                FROM external_customers ec
                LEFT JOIN members m ON m.member_id = ec.referee_member_id
            `);
            contactRows.forEach((row) => contacts.set(Number(row.customerId), row));
        }
        const businesses = await Promise.all(rows.map(async (row) => ({
            ...row,
            ...(contacts.get(Number(row.customerId)) || {}),
            sellingPrice: Number(row.sellingPrice), totalPaid: Number(row.totalPaid || 0),
            outstandingBalance: Number(row.outstandingBalance || 0),
            overdueInstallmentCount: Number(row.overdueInstallmentCount || 0),
            overdueAmount: Number(row.overdueAmount || 0),
            riskProfile: await getCustomerRiskProfile(pool, Number(row.customerId), null, asOf)
        })));
        const summary = businesses.reduce((total, item) => ({
            transactionCount: total.transactionCount + 1,
            sellingPrice: total.sellingPrice + item.sellingPrice,
            totalPaid: total.totalPaid + item.totalPaid,
            outstandingBalance: total.outstandingBalance + item.outstandingBalance,
            overdueAmount: total.overdueAmount + item.overdueAmount,
            customersInArrears: total.customersInArrears + (item.overdueAmount > 0 ? 1 : 0),
            highRisk: total.highRisk + (item.riskProfile.reviewLevel === "high_risk_review" ? 1 : 0),
            enhancedReview: total.enhancedReview + (item.riskProfile.reviewLevel === "enhanced_review" ? 1 : 0)
        }), { transactionCount: 0, sellingPrice: 0, totalPaid: 0, outstandingBalance: 0, overdueAmount: 0, customersInArrears: 0, highRisk: 0, enhancedReview: 0 });
        res.json({
            success: true, report: "external_business_portfolio", asOf,
            contactRefereeSchemaReady: schemaReady,
            summary: Object.fromEntries(Object.entries(summary).map(([key, value]) => [key, typeof value === "number" ? Number(value.toFixed(2)) : value])),
            businesses,
            arrears: businesses.filter((item) => item.overdueAmount > 0)
        });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.get("/:businessId", authenticateToken, async (req, res) => {
    try {
        const businessId = Number(req.params.businessId);
        if (!Number.isInteger(businessId) || businessId <= 0) {
            return res.status(400).json({ success: false, message: "A valid external business ID is required." });
        }
        const [rows] = await pool.query(`
            SELECT bt.*, ec.customer_no, ec.full_name AS customer_name, ec.phone AS customer_phone
            FROM business_transactions bt
            JOIN external_customers ec ON ec.external_customer_id = bt.external_customer_id
            WHERE bt.business_id = ? AND bt.business_type = 'external'
            LIMIT 1
        `, [businessId]);
        if (!rows.length) return res.status(404).json({ success: false, message: "External business transaction not found." });
        const [installments] = await pool.query(`
            SELECT business_installment_id AS installmentId, installment_no AS installmentNo,
                   due_date AS dueDate, amount_due AS amountDue, amount_paid AS amountPaid, status
            FROM business_installments WHERE business_id = ? ORDER BY installment_no
        `, [businessId]);
        const [repayments] = await pool.query(`
            SELECT r.receipt_id AS receiptId, r.receipt_no AS receiptNo,
                   r.receipt_date AS receiptDate, r.amount, r.status,
                   r.external_reference AS externalReference
            FROM receipts r
            JOIN receipt_allocations ra ON ra.receipt_id = r.receipt_id
            WHERE ra.business_id = ?
              AND ra.allocation_type = 'external_business_repayment'
            GROUP BY r.receipt_id, r.receipt_no, r.receipt_date, r.amount,
                     r.status, r.external_reference
            ORDER BY r.receipt_date DESC, r.receipt_id DESC
        `, [businessId]);
        const row = rows[0];
        const riskProfile = await getCustomerRiskProfile(pool, row.external_customer_id, businessId);
        const [reviewHistory] = await pool.query(`
            SELECT aa.action, aa.comments, aa.acted_at AS actedAt,
                   u.full_name AS actedBy
            FROM approval_requests ar
            JOIN approval_actions aa ON aa.approval_request_id = ar.approval_request_id
            LEFT JOIN users u ON u.user_id = aa.acted_by
            WHERE ar.entity_type = 'external_business' AND ar.entity_id = ?
            ORDER BY aa.acted_at, aa.approval_action_id
        `, [businessId]);
        res.json({ success: true, business: {
            businessId: row.business_id, businessNo: row.business_no,
            customerId: row.external_customer_id, customerNo: row.customer_no,
            customerName: row.customer_name, customerPhone: row.customer_phone,
            itemDescription: row.item_description, costPrice: Number(row.cost_price),
            profitPercent: Number(row.profit_percent), profitAmount: Number(row.profit_amount),
            sellingPrice: Number(row.selling_price), tenureMonths: Number(row.tenure_months),
            installmentAmount: Number(row.installment_amount), transactionDate: row.transaction_date,
            firstDueDate: row.first_due_date, maturityDate: row.maturity_date,
            totalPaid: Number(row.total_paid || 0),
            outstandingBalance: Number((Number(row.selling_price) - Number(row.total_paid || 0)).toFixed(2)),
            status: row.status,
            riskProfile, reviewHistory, guarantee:await guarantees.info(pool,businessId),
            repayments: repayments.map((item) => ({ ...item, amount: Number(item.amount) })),
            installments: installments.map((item) => ({
                ...item, installmentNo: Number(item.installmentNo),
                amountDue: Number(item.amountDue), amountPaid: Number(item.amountPaid || 0),
                outstanding: Number((Number(item.amountDue) - Number(item.amountPaid || 0)).toFixed(2))
            }))
        } });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.post('/:businessId/guarantee',authenticateToken,manageRoles,async(req,res)=>{
 const c=await pool.getConnection();try{await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();const result=await guarantees.request(c,Number(req.params.businessId),Number(req.body.guarantorMemberId),req.user.userId);await c.commit();return res.status(201).json({success:true,guarantee:result,message:'The guarantor can review this business in their member portal under Guarantee requests.'});}catch(e){await c.rollback();return res.status(e.status||500).json({success:false,code:e.code,message:e.message});}finally{c.release();}
});

router.post("/:businessId/approve", authenticateToken, requireRole("Super Administrator", "Manager"), async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const businessId = Number(req.params.businessId);
        const recommendation = String(req.body.recommendation || "").trim().toLowerCase();
        const comments = String(req.body.comments || "").trim();
        if (!["proceed", "defer", "reject"].includes(recommendation) || !comments) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Committee recommendation and review comments are required." });
        }
        const [businesses] = await connection.query(`
            SELECT business_id, external_customer_id, status
            FROM business_transactions
            WHERE business_id = ? AND business_type = 'external'
            FOR UPDATE
        `, [businessId]);
        if (!businesses.length || businesses[0].status !== "pending") {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "A pending external business transaction was not found." });
        }
        const riskProfile = await getCustomerRiskProfile(connection, businesses[0].external_customer_id, businessId);
        const [requests] = await connection.query(`
            SELECT approval_request_id FROM approval_requests
            WHERE entity_type = 'external_business' AND entity_id = ?
            ORDER BY approval_request_id DESC LIMIT 1
        `, [businessId]);
        let approvalRequestId = requests[0]?.approval_request_id;
        if (!approvalRequestId) {
            const [created] = await connection.query(`
                INSERT INTO approval_requests
                    (entity_type, entity_id, request_reference, requested_by, current_status, current_step)
                VALUES ('external_business', ?, ?, ?, 'pending', 1)
            `, [businessId, `EXT-APR-${Date.now()}-${businessId}`, req.user.userId]);
            approvalRequestId = created.insertId;
        }
        const action = recommendation === "proceed" ? "approved" : recommendation === "reject" ? "rejected" : "returned";
        const approvalStatus = recommendation === "proceed" ? "approved" : recommendation === "reject" ? "rejected" : "pending";
        const businessStatus = recommendation === "proceed" ? "approved" : recommendation === "reject" ? "cancelled" : "pending";
        await connection.query(`
            INSERT INTO approval_actions
                (approval_request_id, step_no, action, acted_by, comments)
            VALUES (?, 1, ?, ?, ?)
        `, [approvalRequestId, action, req.user.userId, comments]);
        await connection.query(
            "UPDATE approval_requests SET current_status = ? WHERE approval_request_id = ?",
            [approvalStatus, approvalRequestId]
        );
        await connection.query(`
            UPDATE business_transactions
            SET status = ?, approved_by = CASE WHEN ? = 'approved' THEN ? ELSE approved_by END,
                approved_at = CASE WHEN ? = 'approved' THEN NOW() ELSE approved_at END
            WHERE business_id = ?
        `, [businessStatus, businessStatus, req.user.userId, businessStatus, businessId]);
        await connection.query(`
            INSERT INTO audit_logs
                (user_id, action, entity_type, entity_id, before_data, after_data, ip_address, user_agent)
            VALUES (?, 'committee_review', 'external_business', ?, ?, ?, ?, ?)
        `, [
            req.user.userId, businessId,
            JSON.stringify({ status: "pending", riskProfile }),
            JSON.stringify({ recommendation, comments, status: businessStatus }),
            req.ip || null, req.get("user-agent") || null
        ]);
        await connection.commit();
        res.json({
            success: true,
            message: recommendation === "proceed" ? "Committee review recorded and external business approved."
                : recommendation === "reject" ? "Committee rejection recorded and transaction cancelled."
                    : "Committee review deferred; transaction remains pending.",
            recommendation, businessStatus, riskProfile
        });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
});

router.post("/:businessId/activate", authenticateToken, requireRole("Super Administrator", "Manager", "Accountant"), async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
        await connection.beginTransaction();
        const businessId = Number(req.params.businessId);
        const { paymentMethodId, bankAccountId, activationDate, paymentReference } = req.body;
        if (!businessId || !paymentMethodId || !activationDate) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Business, payment method and activation date are required." });
        }

        const [businessRows] = await connection.query(`
            SELECT business_id, business_no, external_customer_id, cost_price,
                   profit_percent, profit_amount, selling_price, status
            FROM business_transactions
            WHERE business_id = ? AND business_type = 'external'
            FOR UPDATE
        `, [businessId]);
        if (!businessRows.length || businessRows[0].status !== "approved") {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Only an approved external business can be activated." });
        }
        const business = businessRows[0];
        await guarantees.assertAccepted(connection,businessId);

        const [methods] = await connection.query(
            "SELECT payment_method_id, code, name FROM payment_methods WHERE payment_method_id = ? AND is_active = TRUE LIMIT 1",
            [Number(paymentMethodId)]
        );
        if (!methods.length) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Invalid or inactive payment method." });
        }
        const method = methods[0];
        if (method.code !== "CASH" && !bankAccountId) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `${method.name} requires a cooperative bank account.` });
        }
        if (method.code === "CHEQUE" && !String(paymentReference || "").trim()) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Cheque number/reference is required." });
        }

        let cashOrBankAccountId;
        if (bankAccountId) {
            const [banks] = await connection.query(
                "SELECT coa_account_id FROM bank_accounts WHERE bank_account_id = ? AND is_active = TRUE LIMIT 1",
                [Number(bankAccountId)]
            );
            if (!banks.length) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: "Invalid or inactive cooperative bank account." });
            }
            cashOrBankAccountId = banks[0].coa_account_id;
        } else {
            const [cash] = await connection.query(
                "SELECT account_id FROM chart_of_accounts WHERE account_code = '1010' AND is_active = TRUE LIMIT 1"
            );
            if (!cash.length) throw new Error("Cash account 1010 is not configured.");
            cashOrBankAccountId = cash[0].account_id;
        }

        const [accounts] = await connection.query(`
            SELECT account_code, account_id FROM chart_of_accounts
            WHERE account_code IN ('1120', '4020') AND is_active = TRUE
        `);
        const gl = Object.fromEntries(accounts.map((item) => [item.account_code, item.account_id]));
        if (!gl["1120"] || !gl["4020"]) throw new Error("External Business Receivable 1120 and External Business Profit 4020 must be configured.");

        const referenceNo = `EXT-ACT-${Date.now()}-${businessId}`;
        const [journal] = await connection.query(`
            INSERT INTO journal_entries
                (entry_date, reference_no, source_type, source_id, description, status, created_by)
            VALUES (?, ?, 'external_business_activation', ?, ?, 'draft', ?)
        `, [activationDate, referenceNo, businessId, `External business activation ${business.business_no}`, req.user.userId]);

        await connection.query(`
            INSERT INTO journal_line_items (journal_id, account_id, member_id, description, debit, credit)
            VALUES (?, ?, NULL, ?, ?, 0.00), (?, ?, NULL, ?, 0.00, ?), (?, ?, NULL, ?, 0.00, ?)
        `, [
            journal.insertId, gl["1120"], `External Business Receivable ${business.business_no}`, business.selling_price,
            journal.insertId, cashOrBankAccountId, `Cost of goods for ${business.business_no}`, business.cost_price,
            journal.insertId, gl["4020"], `${Number(business.profit_percent)}% External Business Profit ${business.business_no}`, business.profit_amount
        ]);
        await connection.query("CALL sp_post_journal(?, ?)", [journal.insertId, req.user.userId]);
        await connection.query("UPDATE business_transactions SET status = 'active' WHERE business_id = ?", [businessId]);
        await connection.commit();
        res.json({ success: true, message: "External business activated and accounting entries posted.", journal: { journalId: journal.insertId, referenceNo } });
    } catch (error) {
        await connection.rollback();
        res.status(error.status||500).json({ success: false, code:error.code, message: error.message });
    } finally {
        connection.release();
    }
});

router.post("/:businessId/repay", authenticateToken, requireRole("Super Administrator", "Manager", "Accountant", "Cashier"), async (req, res) => {
    const connection = await pool.getConnection();
    try {
        await connection.beginTransaction();
        const businessId = Number(req.params.businessId);
        const { amount: suppliedAmount, paymentDate, paymentMethodId, bankAccountId, externalReference } = req.body;
        const receivedAmount = Number(suppliedAmount);
        if (!businessId || !Number.isFinite(receivedAmount) || receivedAmount <= 0 ||
            !paymentDate || !paymentMethodId) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Business, positive amount, payment date and payment method are required." });
        }

        const [businessRows] = await connection.query(`
            SELECT bt.business_id, bt.business_no, bt.external_customer_id,
                   bt.selling_price, bt.total_paid, bt.status,
                   ec.customer_no, ec.full_name
            FROM business_transactions bt
            JOIN external_customers ec ON ec.external_customer_id = bt.external_customer_id
            WHERE bt.business_id = ? AND bt.business_type = 'external'
            FOR UPDATE
        `, [businessId]);
        if (!businessRows.length || !["active", "defaulted"].includes(businessRows[0].status)) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Only an active or defaulted external business can receive repayment." });
        }
        const business = businessRows[0];
        const outstanding = Number((Number(business.selling_price) - Number(business.total_paid || 0)).toFixed(2));
        if (receivedAmount - outstanding > 0.009) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `Payment cannot exceed the outstanding balance of NGN ${outstanding.toFixed(2)}.` });
        }

        const [methods] = await connection.query(
            "SELECT code, name FROM payment_methods WHERE payment_method_id = ? AND is_active = TRUE LIMIT 1",
            [Number(paymentMethodId)]
        );
        if (!methods.length) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Invalid or inactive payment method." });
        }
        const method = methods[0];
        if (method.code !== "CASH" && !bankAccountId) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: `${method.name} requires a cooperative bank account.` });
        }
        if (method.code === "CHEQUE" && !String(externalReference || "").trim()) {
            await connection.rollback();
            return res.status(400).json({ success: false, message: "Cheque number/reference is required." });
        }

        let cashOrBankAccountId;
        if (bankAccountId) {
            const [banks] = await connection.query(
                "SELECT coa_account_id FROM bank_accounts WHERE bank_account_id = ? AND is_active = TRUE LIMIT 1",
                [Number(bankAccountId)]
            );
            if (!banks.length) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: "Invalid or inactive cooperative bank account." });
            }
            cashOrBankAccountId = banks[0].coa_account_id;
        } else {
            const [cash] = await connection.query(
                "SELECT account_id FROM chart_of_accounts WHERE account_code = '1010' AND is_active = TRUE LIMIT 1"
            );
            if (!cash.length) throw new Error("Cash account 1010 is not configured.");
            cashOrBankAccountId = cash[0].account_id;
        }
        const [receivableRows] = await connection.query(
            "SELECT account_id FROM chart_of_accounts WHERE account_code = '1120' AND is_active = TRUE LIMIT 1"
        );
        if (!receivableRows.length) throw new Error("External Business Receivable account 1120 is not configured.");

        const uniquePart = `${Date.now()}-${businessId}`;
        const receiptNo = `EXT-RCP-${uniquePart}`;
        const journalReference = `JNL-EXT-RCP-${uniquePart}`;
        const [journal] = await connection.query(`
            INSERT INTO journal_entries
                (entry_date, reference_no, source_type, source_id, description, status, created_by)
            VALUES (?, ?, 'external_business_payment', NULL, ?, 'draft', ?)
        `, [paymentDate, journalReference, `External business payment ${business.business_no}`, req.user.userId]);
        const [receipt] = await connection.query(`
            INSERT INTO receipts
                (receipt_no, member_id, receipt_date, payment_method_id, bank_account_id,
                 amount, external_reference, purpose, status, journal_id, created_by)
            VALUES (?, NULL, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `, [
            receiptNo, paymentDate, Number(paymentMethodId), bankAccountId || null,
            receivedAmount, String(externalReference || "").trim() || null,
            `External business repayment - ${business.business_no} - ${business.full_name}`,
            journal.insertId, req.user.userId
        ]);

        const [installments] = await connection.query(`
            SELECT business_installment_id, due_date, amount_due, amount_paid
            FROM business_installments
            WHERE business_id = ? AND status <> 'paid'
            ORDER BY due_date, installment_no
            FOR UPDATE
        `, [businessId]);
        let remaining = receivedAmount;
        for (const installment of installments) {
            if (remaining < 0.005) break;
            const installmentOutstanding = Number((Number(installment.amount_due) - Number(installment.amount_paid || 0)).toFixed(2));
            if (installmentOutstanding <= 0) continue;
            const paidNow = Number(Math.min(remaining, installmentOutstanding).toFixed(2));
            const newPaid = Number((Number(installment.amount_paid || 0) + paidNow).toFixed(2));
            const newStatus = newPaid + 0.009 >= Number(installment.amount_due)
                ? "paid"
                : new Date(installment.due_date) < new Date(`${paymentDate}T00:00:00`)
                    ? "overdue"
                    : "partially_paid";
            await connection.query(`
                UPDATE business_installments
                SET amount_paid = ?, status = ?, paid_date = CASE WHEN ? = 'paid' THEN ? ELSE NULL END
                WHERE business_installment_id = ?
            `, [newPaid, newStatus, newStatus, paymentDate, installment.business_installment_id]);
            const [allocation] = await connection.query(`
                INSERT INTO receipt_allocations
                    (receipt_id, allocation_type, member_account_id, financing_id,
                     levy_id, business_id, onboarding_charge_id, amount)
                VALUES (?, 'external_business_repayment', NULL, NULL, NULL, ?, NULL, ?)
            `, [receipt.insertId, businessId, paidNow]);
            await connection.query(`
                INSERT INTO business_installment_payments
                    (business_installment_id, receipt_allocation_id, amount, payment_date)
                VALUES (?, ?, ?, ?)
            `, [installment.business_installment_id, allocation.insertId, paidNow, paymentDate]);
            remaining = Number((remaining - paidNow).toFixed(2));
        }
        if (remaining > 0.009) throw new Error("Payment could not be fully allocated to the external business schedule.");

        await connection.query(`
            INSERT INTO journal_line_items (journal_id, account_id, member_id, description, debit, credit)
            VALUES (?, ?, NULL, ?, ?, 0.00), (?, ?, NULL, ?, 0.00, ?)
        `, [
            journal.insertId, cashOrBankAccountId, `Payment from ${business.customer_no}`, receivedAmount,
            journal.insertId, receivableRows[0].account_id, `External Business Receivable payment ${business.business_no}`, receivedAmount
        ]);
        const newTotalPaid = Number((Number(business.total_paid || 0) + receivedAmount).toFixed(2));
        const [overdueRows] = await connection.query(`
            SELECT COUNT(*) AS overdue_count
            FROM business_installments
            WHERE business_id = ?
              AND due_date < ?
              AND amount_paid < amount_due
        `, [businessId, paymentDate]);
        const businessStatus = newTotalPaid + 0.009 >= Number(business.selling_price)
            ? "fully_paid"
            : Number(overdueRows[0].overdue_count) > 0
                ? "defaulted"
                : "active";
        await connection.query(
            "UPDATE business_transactions SET total_paid = ?, status = ? WHERE business_id = ?",
            [newTotalPaid, businessStatus, businessId]
        );
        await connection.query("UPDATE journal_entries SET source_id = ? WHERE journal_id = ?", [receipt.insertId, journal.insertId]);
        await connection.query("CALL sp_post_journal(?, ?)", [journal.insertId, req.user.userId]);
        await connection.query("UPDATE receipts SET status = 'posted' WHERE receipt_id = ?", [receipt.insertId]);
        await connection.commit();
        res.status(201).json({
            success: true,
            message: "External business repayment posted successfully.",
            receipt: { receiptId: receipt.insertId, receiptNo, amount: receivedAmount, status: "posted" },
            business: { businessId, totalPaid: newTotalPaid, outstandingBalance: Number((Number(business.selling_price) - newTotalPaid).toFixed(2)), status: businessStatus }
        });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
});

module.exports = router;
