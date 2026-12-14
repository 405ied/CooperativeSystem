
const express = require("express");
const pool = require("../db");

const {
    authenticateToken,
    requireRole
} = require("../middleware/auth");

const {
    createTreasuryTransaction
} = require("../services/treasuryAccounting");

const {
    getCashBalance,
    fromKobo
} = require("../services/cashCustody");

const {
    getTreasuryCashBook
} = require("../services/treasuryReporting");

const {
    reviewTransaction,
    submitReconciliation,
    verifyReconciliation
} = require("../services/treasuryReview");

const {
    generateTreasuryCashBookPdf
} = require("../services/treasuryPdf");

const {
    generateTreasuryExcel
} = require("../services/treasuryExcel");

const {
    analyseTreasuryCashBook
} = require("../services/treasuryAnalysis");

const {
    requestTreasuryReversal
} = require("../services/treasuryReversal");

const {
    getTreasuryReversalRequests,
    getTreasuryReversalDetails
} = require("../services/treasuryReversalQueries");

const {
    approveTreasuryReversal,
    rejectTreasuryReversal
} = require("../services/treasuryReversalDecision");

const {
    getEligibleReversalTransactions
} = require("../services/treasuryReversalEligibility");

const {
    analyseTreasuryReversals
} = require("../services/treasuryReversalAnalysis");

const router = express.Router();

const VIEW_ROLES = [
    "Super Administrator",
    "Treasurer",
    "Financial Secretary",
    "President"
];

router.use(authenticateToken);

// Verify current database roles, not just JWT claims.
router.use(async (req, res, next) => {
    try {
        const [rows] = await pool.query(`
            SELECT r.role_name
            FROM user_roles ur
            JOIN roles r ON r.role_id = ur.role_id
            JOIN users u ON u.user_id = ur.user_id
            WHERE ur.user_id = ?
              AND u.status = 'active'
        `, [req.user.userId]);

        req.user.roles = rows.map(row => row.role_name);
        next();
    } catch (error) {
        next(error);
    }
});

router.use(requireRole(...VIEW_ROLES));

// Treasury dashboard
router.get("/dashboard", async (req, res, next) => {
    try {
        const [[custody]] = await pool.query(`
            SELECT custody_id, custody_name,
                   coa_account_id
            FROM cash_custody_accounts
            WHERE custody_code = 'TREASURY'
              AND is_active = 1
        `);

        if (!custody) {
            return res.status(409).json({
                success: false,
                message: "Treasury account is not configured."
            });
        }

        const balance = await getCashBalance(
            pool, custody.coa_account_id
        );

        const [[summary]] = await pool.query(`
            SELECT
                COALESCE(SUM(CASE
                    WHEN transaction_type = 'bank_withdrawal'
                    THEN amount ELSE 0 END), 0)
                    AS total_withdrawals,

                COALESCE(SUM(CASE
                    WHEN transaction_type = 'expense'
                    THEN amount ELSE 0 END), 0)
                    AS total_expenses,

                COALESCE(SUM(CASE
                    WHEN transaction_type = 'bank_return'
                    THEN amount ELSE 0 END), 0)
                    AS total_bank_returns,

                COUNT(*) AS transaction_count,

                COUNT(CASE
                    WHEN review_status = 'pending'
                    THEN 1 END) AS pending_reviews

            FROM treasury_transactions
            WHERE custody_id = ?
        `, [custody.custody_id]);

        // Reversal-aware Treasury overview
        const [[dateRange]] = await pool.query(`
            SELECT DATE_FORMAT(
                MIN(j.entry_date), '%Y-%m-%d'
            ) AS first_date,
            DATE_FORMAT(
                MAX(j.entry_date), '%Y-%m-%d'
            ) AS last_date
            FROM journal_line_items l
            JOIN journal_entries j
                ON j.journal_id = l.journal_id
            WHERE l.account_id = ?
              AND (
                  j.status = 'posted'
                  OR (
                      j.status = 'reversed'
                      AND EXISTS (
                          SELECT 1
                          FROM journal_entries r
                          WHERE r.reversal_of_journal_id =
                                j.journal_id
                            AND r.status = 'posted'
                      )
                  )
              )
        `, [custody.coa_account_id]);

        const today = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Africa/Lagos",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).format(new Date());

        const report = await getTreasuryCashBook(pool, {
            startDate: dateRange.first_date || today,
            endDate: dateRange.last_date > today
                ? dateRange.last_date
                : today
        });

        const reversalAnalysis =
            analyseTreasuryReversals(report);

        const reviewAnalysis =
            analyseTreasuryCashBook(report);

        res.set("Cache-Control", "private, no-store");

        res.json({
            success: true,
            data: {
                custodyName: custody.custody_name,
                cashBalance: fromKobo(balance),
                ...summary,
                reversalSummary: reversalAnalysis.summary,
                reviewCounts: reviewAnalysis.reviewCounts,
                reportStartDate: report.startDate,
                reportEndDate: report.endDate,
                reportReconciled: reversalAnalysis.reconciled
            }
        });

    } catch (error) {
        next(error);
    }
});

// Treasury transaction history
router.get("/transactions", async (req, res, next) => {
    try {
        const [rows] = await pool.query(`
            SELECT
                t.transaction_id,
                t.transaction_reference,
                DATE_FORMAT(
                    t.transaction_date, '%Y-%m-%d'
                ) AS transaction_date,
                t.transaction_type,
                t.direction,
                t.amount,
                t.description,
                t.counterparty,
                t.external_reference,
		t.evidence_reference,
		t.review_status,
                t.journal_id,
                c.category_name,
                b.account_name AS bank_account,
                u.full_name AS recorded_by,
                p.period_name

            FROM treasury_transactions t

            JOIN cash_custody_accounts cc
                ON cc.custody_id = t.custody_id

            JOIN cooperative_periods p
                ON p.period_id = t.period_id

            JOIN users u
                ON u.user_id = t.created_by

            LEFT JOIN treasury_expense_categories c
                ON c.category_id = t.category_id

            LEFT JOIN bank_accounts b
                ON b.bank_account_id = t.bank_account_id

            WHERE cc.custody_code = 'TREASURY'

            ORDER BY
                t.transaction_date DESC,
                t.transaction_id DESC

            LIMIT 500
        `);

        res.json({
            success: true,
            data: rows
        });

    } catch (error) {
        next(error);
    }
});

// Expenditure categories
router.get("/categories", async (req, res, next) => {
    try {
        const [rows] = await pool.query(`
            SELECT c.category_id,
                   c.category_code,
                   c.category_name
            FROM treasury_expense_categories c
            JOIN chart_of_accounts a
                ON a.account_id = c.coa_account_id
            WHERE c.is_active = 1
              AND a.is_active = 1
              AND a.allow_posting = 1
              AND a.account_type = 'expense'
            ORDER BY c.category_name
        `);

        res.json({
            success: true,
            data: rows
        });

    } catch (error) {
        next(error);
    }
});

// Available bank accounts
router.get("/bank-accounts", async (req, res, next) => {
    try {
        const [rows] = await pool.query(`
            SELECT b.bank_account_id,
                   b.account_name,
                   b.bank_name
            FROM bank_accounts b
            JOIN chart_of_accounts a
                ON a.account_id = b.coa_account_id
            WHERE b.is_active = 1
              AND a.is_active = 1
              AND a.allow_posting = 1
              AND a.account_type = 'asset'
            ORDER BY b.bank_name
        `);

        res.json({
            success: true,
            data: rows
        });

    } catch (error) {
        next(error);
    }
});

// Shared transaction handler
function postTransaction(transactionType) {
    return async (req, res, next) => {
        try {
            const body = req.body || {};

            if (
                typeof body.transactionReference !== "string" ||
                !body.transactionReference.trim()
            ) {
                return res.status(400).json({
                    success: false,
                    message: "Transaction reference is required."
                });
            }

            const result = await createTreasuryTransaction(
                pool,
                {
                    ...body,
                    transactionType
                },
                req.user.userId
            );

            res.status(201).json(result);

        } catch (error) {
            next(error);
        }
    };
}

// Only the Treasurer may record transactions.
router.post(
    "/withdrawals",
    requireRole("Treasurer"),
    postTransaction("bank_withdrawal")
);

router.post(
    "/expenses",
    requireRole("Treasurer"),
    postTransaction("expense")
);

router.post(
    "/bank-returns",
    requireRole("Treasurer"),
    postTransaction("bank_return")
);


router.post(
    "/transactions/:id/review",
    requireRole("Financial Secretary", "President"),
    async (req, res, next) => {
        try {
            const result = await reviewTransaction(
                pool,
                req.params.id,
                req.body || {},
                req.user.userId
            );

            res.json(result);
        } catch (error) {
            next(error);
        }
    }
);

router.get("/transactions/:id/reviews", async (req, res, next) => {
    try {
        const [rows] = await pool.query(`
            SELECT r.review_id,
                   r.decision,
                   r.remarks,
                   r.reviewed_at,
                   u.full_name AS reviewed_by
            FROM treasury_transaction_reviews r
            JOIN treasury_transactions t
                ON t.transaction_id = r.transaction_id
            JOIN cash_custody_accounts c
                ON c.custody_id = t.custody_id
            JOIN users u
                ON u.user_id = r.reviewed_by
            WHERE r.transaction_id = ?
              AND c.custody_code = 'TREASURY'
            ORDER BY r.review_id DESC
        `, [req.params.id]);

        res.json({ success: true, data: rows });
    } catch (error) {
        next(error);
    }
});

router.post(
    "/reconciliations",
    requireRole("Treasurer"),
    async (req, res, next) => {
        try {
            const result = await submitReconciliation(
                pool,
                req.body || {},
                req.user.userId
            );

            res.status(201).json(result);
        } catch (error) {
            next(error);
        }
    }
);

router.get("/reconciliations", async (req, res, next) => {
    try {
        const [rows] = await pool.query(`
            SELECT
                r.reconciliation_id,
                DATE_FORMAT(
                    r.reconciliation_date, '%Y-%m-%d'
                ) AS reconciliation_date,
                r.book_balance,
                r.physical_balance,
                r.variance,
                r.status,
                r.remarks,
                r.verification_remarks,
                r.submitted_at,
                r.verified_at,
                p.period_name,
                u.full_name AS submitted_by,
                v.full_name AS verified_by
            FROM cash_reconciliations r
            JOIN cash_custody_accounts c
                ON c.custody_id = r.custody_id
            JOIN cooperative_periods p
                ON p.period_id = r.period_id
            JOIN users u
                ON u.user_id = r.submitted_by
            LEFT JOIN users v
                ON v.user_id = r.verified_by
            WHERE c.custody_code = 'TREASURY'
            ORDER BY r.reconciliation_date DESC,
                     r.reconciliation_id DESC
            LIMIT 500
        `);

        res.json({ success: true, data: rows });
    } catch (error) {
        next(error);
    }
});

router.post(
    "/reconciliations/:id/verify",
    requireRole("Financial Secretary"),
    async (req, res, next) => {
        try {
            const result = await verifyReconciliation(
                pool,
                req.params.id,
                req.body || {},
                req.user.userId
            );

            res.json(result);
        } catch (error) {
            next(error);
        }
    }
);

router.get("/cash-book", async (req, res, next) => {
    try {
        const report = await getTreasuryCashBook(
            pool,
            {
                startDate: req.query.startDate,
                endDate: req.query.endDate
            }
        );

        res.json({
            success: true,
            data: report
        });

    } catch (error) {
        next(error);
    }
});

router.get("/cash-book/pdf", async (req, res, next) => {
    try {
        const report = await getTreasuryCashBook(pool, {
            startDate: req.query.startDate,
            endDate: req.query.endDate
        });

        const pdf = await generateTreasuryCashBookPdf(report);

        const filename =
            `Treasury-Cash-Book-${report.startDate}-to-${report.endDate}.pdf`;

        res.set({
            "Content-Type": "application/pdf",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Content-Length": String(pdf.length),
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff"
        });

        return res.send(pdf);

    } catch (error) {
        next(error);
    }
});

router.get("/cash-book/excel", async (req, res, next) => {
    try {
        const report = await getTreasuryCashBook(pool, {
            startDate: req.query.startDate,
            endDate: req.query.endDate
        });

        const workbook = await generateTreasuryExcel(report);

        const filename =
            `Treasury-Cash-Book-${report.startDate}-to-${report.endDate}.xlsx`;

        res.set({
            "Content-Type":
                "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",

            "Content-Disposition":
                `attachment; filename="${filename}"`,

            "Content-Length":
                String(workbook.length),

            "Cache-Control":
                "private, no-store",

            "X-Content-Type-Options":
                "nosniff"
        });

        return res.send(workbook);

    } catch (error) {
        next(error);
    }
});

router.get("/financial-analysis", async (req, res, next) => {
    try {
        const report = await getTreasuryCashBook(pool, {
            startDate: req.query.startDate,
            endDate: req.query.endDate
        });

        const analysis = analyseTreasuryCashBook(report);
        const reversalAnalysis = analyseTreasuryReversals(report);

        const dailyBalances = new Map();

        for (const transaction of report.transactions) {
            dailyBalances.set(
                transaction.transaction_date,
                {
                    date: transaction.transaction_date,
                    balance: transaction.running_balance
                }
            );
        }

        const cashBalanceTrend = [
            {
                date: report.startDate,
                balance: report.openingBalance,
                type: "opening"
            },

            ...Array.from(dailyBalances.values()).map(item => ({
                ...item,
                type: "daily_closing"
            }))
        ];

        const lastPoint =
            cashBalanceTrend[cashBalanceTrend.length - 1];

        if (lastPoint.date !== report.endDate) {
            cashBalanceTrend.push({
                date: report.endDate,
                balance: report.closingBalance,
                type: "closing"
            });
        }

        const totalTransactions =
            analysis.summary.transactionCount;

        const reviewCompletionRate =
            totalTransactions > 0
                ? Number(
                    (
                        analysis.reviewCounts.reviewed /
                        totalTransactions * 100
                    ).toFixed(2)
                )
                : null;

        res.set("Cache-Control", "private, no-store");

        return res.json({
            success: true,
            data: {
                ...analysis,
                reversalAnalysis,
                cashBalanceTrend,
                reviewCompletionRate
            }
        });

    } catch (error) {
        next(error);
    }
});

router.get("/reporting-periods", async (req, res, next) => {
    try {
        const today = new Intl.DateTimeFormat("en-CA", {
            timeZone: "Africa/Lagos",
            year: "numeric",
            month: "2-digit",
            day: "2-digit"
        }).format(new Date());

        const [rows] = await pool.query(`
            SELECT
                period_id,
                period_year,
                period_month,
                period_name,
                DATE_FORMAT(start_date, '%Y-%m-%d') AS start_date,
                DATE_FORMAT(end_date, '%Y-%m-%d') AS end_date,
                status
            FROM cooperative_periods
            ORDER BY start_date DESC, period_id DESC
        `);

        const periods = rows.map(row => {
            const isCurrent =
                row.start_date <= today &&
                row.end_date >= today;

            const isFuture =
                row.start_date > today;

            return {
                periodId: row.period_id,
                periodYear: Number(row.period_year),
                periodMonth: Number(row.period_month),
                periodName: row.period_name,
                startDate: row.start_date,
                endDate: row.end_date,
                status: row.status,
                isCurrent,
                isFuture,
                reportEndDate: isFuture
                    ? null
                    : row.end_date > today
                        ? today
                        : row.end_date
            };
        });

        res.set("Cache-Control", "private, no-store");

        return res.json({
            success: true,
            data: {
                today,
                periods
            }
        });

    } catch (error) {
        next(error);
    }
});

// Treasury reversal API endpoints

// View reversal register.
router.get("/reversals", async (req, res, next) => {
    try {
        const data = await getTreasuryReversalRequests(
            pool,
            {
                status: req.query.status,
                limit: req.query.limit,
                offset: req.query.offset
            },
            req.user.userId
        );

        res.set("Cache-Control", "private, no-store");

        return res.json({
            success: true,
            data
        });
    } catch (error) {
        next(error);
    }
});

// View reversal request, approval history and journals.
// Treasurer transaction eligibility and posting controls.
router.get(
    "/reversals/eligible-transactions",
    requireRole("Treasurer"),
    async (req, res, next) => {
        try {
            const data = await getEligibleReversalTransactions(
                pool,
                {
                    search: req.query.search,
                    limit: req.query.limit,
                    offset: req.query.offset
                },
                req.user.userId
            );

            res.set(
                "Cache-Control",
                "private, no-store"
            );

            return res.json({
                success: true,
                data
            });

        } catch (error) {
            next(error);
        }
    }
);

router.get("/reversals/:id", async (req, res, next) => {
    try {
        const data = await getTreasuryReversalDetails(
            pool,
            req.params.id,
            req.user.userId
        );

        res.set("Cache-Control", "private, no-store");

        return res.json({
            success: true,
            data
        });
    } catch (error) {
        next(error);
    }
});

// Treasurer submits a reversal request.
router.post(
    "/reversals",
    requireRole("Treasurer"),
    async (req, res, next) => {
        try {
            const body = req.body || {};

            const result = await requestTreasuryReversal(
                pool,
                {
                    originalTransactionId:
                        body.originalTransactionId,
                    postingDate: body.postingDate,
                    reason: body.reason,
                    evidenceReference:
                        body.evidenceReference
                },
                req.user.userId
            );

            res.set("Cache-Control", "private, no-store");

            return res.status(201).json(result);
        } catch (error) {
            next(error);
        }
    }
);

// Financial Secretary approves and posts a reversal.
router.post(
    "/reversals/:id/approve",
    requireRole("Financial Secretary"),
    async (req, res, next) => {
        try {
            const body = req.body || {};

            const result = await approveTreasuryReversal(
                pool,
                req.params.id,
                {
                    financialConfirmation:
                        body.financialConfirmation,
                    remarks: body.remarks
                },
                req.user.userId
            );

            res.set("Cache-Control", "private, no-store");

            return res.json(result);
        } catch (error) {
            next(error);
        }
    }
);

// Financial Secretary rejects a reversal request.
router.post(
    "/reversals/:id/reject",
    requireRole("Financial Secretary"),
    async (req, res, next) => {
        try {
            const body = req.body || {};

            const result = await rejectTreasuryReversal(
                pool,
                req.params.id,
                {
                    remarks: body.remarks
                },
                req.user.userId
            );

            res.set("Cache-Control", "private, no-store");

            return res.json(result);
        } catch (error) {
            next(error);
        }
    }
);

// Treasury-specific error handling
router.use((error, req, res, next) => {
    if (res.headersSent) return next(error);

    if (error.code === "ER_DUP_ENTRY") {
        return res.status(409).json({
            success: false,
            code: "DUPLICATE_TRANSACTION",
            message: "Transaction reference already exists."
        });
    }

    if (
        Number.isInteger(error.status) &&
        error.status >= 400 &&
        error.status < 500
    ) {
        return res.status(error.status).json({
            success: false,
            code: error.code || "TREASURY_ERROR",
            message: error.message
        });
    }

    console.error("Treasury API error:", error.code);

    res.status(500).json({
        success: false,
        message: "Treasury operation could not be completed."
    });
});

module.exports = router;
