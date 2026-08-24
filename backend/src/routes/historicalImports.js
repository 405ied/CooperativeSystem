const express = require("express");
const multer = require("multer");
const XLSX = require("xlsx");
const crypto = require("crypto");
const pool = require("../db");
const { authenticateToken, requireRole } = require("../middleware/auth");

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024 } });
const allowedRoles = requireRole("Super Administrator", "Manager", "Accountant");
const CBN_CHARGE_POLICY = {
    scope: "historical_reconciliation_only",
    thresholdRule: "Legacy receiver-side NGN 50 charge on transfers above NGN 10,000",
    amountPerQualifyingTransfer: 50,
    expenseAccountCode: "5060",
    memberChargeTreatment: "Historical MAB CBN charge allocations are tracked as recoveries against account 5060, subject to reconciliation approval",
    actualBankChargeTreatment: "Debit 5060 Historical CBN and Bank Transfer Charges; credit the affected cooperative bank account",
    currentReceiptTreatment: "Do not deduct or allocate this charge on current cooperative receipts; the current charge is borne by the sender"
};

const FIELD_MAP = [
    { key: "membershipNo", label: "Membership number", aliases: ["ADM NO", "MEMBERSHIP NO", "MEMBER NO"] },
    { key: "memberName", label: "Member name", aliases: ["NAMES", "NAME", "MEMBER NAME"] },
    { key: "bankCharges", label: "Historical CBN/bank transfer charges", aliases: ["CBN CHARGE", "CBN CHARGES", "BANK CHARGE", "BANK CHARGES"], classification: "cooperative_expense", accountCode: "5060", historicalOnly: true },
    { key: "normalLoan", label: "Normal/real loan repayment", aliases: ["REAL LOAN"] },
    { key: "compassionLoan", label: "Compassion loan repayment", aliases: ["COMP. LOAN", "COMP LOAN", "COMPASSION LOAN"] },
    { key: "loanControl", label: "Loan control/aggregate (not posted)", aliases: ["LOAN"], importable: false },
    { key: "ordinarySavings", label: "Ordinary savings", aliases: ["SAVINGS"] },
    { key: "targetSavings", label: "Target/Ramadan/Ileya savings", aliases: ["RAMADAN & ILEYA SAVINGS", "ILEYA & RAMADAN SAVINGS", "TARGET SAVINGS"] },
    { key: "shareCapital", label: "Shares and capital", aliases: ["SHARES & CAPITAL", "SHARES AND CAPITAL", "SHARES"] },
    { key: "developmentLevy", label: "Development levy", aliases: ["DEVELOPMENT LEAVY", "DEVELOPMENT LEVY"] },
    { key: "feasibilityLevy", label: "Feasibility/FIHE/FIS levy", aliases: ["FIHE/FIS", "FIHE", "FIS", "FEASIBILITY"] },
    { key: "commodity", label: "Commodity/internal business", aliases: ["COMMODITY", "FOOD STUFF", "ILEYA RAM", "BUSINESS", "BUS"] },
    { key: "registrationFee", label: "Registration fee", aliases: ["REG", "REGISTRATION"] },
    { key: "bylawFee", label: "Bylaw fee", aliases: ["BYE LAW", "BYLAW"] },
    { key: "socialLevy", label: "Social levy", aliases: ["SOCIAL LEVY"] },
    { key: "passbookFee", label: "Passbook fee", aliases: ["PASS BOOK", "PASSBOOK"] },
    { key: "other", label: "Other/sundry (requires reconciliation classification)", aliases: ["OTHERS", "OTHER", "SUNDARY", "SUNDRY"] },
    { key: "sourceTotal", label: "Workbook row total", aliases: ["TOTAL"] }
];

const normalize = (value) => String(value ?? "").trim().replace(/\s+/g, " ").toUpperCase();
const amount = (value) => {
    if (value === null || value === undefined || value === "") return 0;
    const parsed = Number(String(value).replace(/[^\d.-]/g, ""));
    return Number.isFinite(parsed) ? parsed : 0;
};

function periodFromSheet(name) {
    const upper = normalize(name);
    const months = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
    const monthKey = Object.keys(months).find((key) => upper.startsWith(key));
    if (!monthKey) return null;
    const yearMatch = upper.match(/20\d{2}|(?<!\d)\d{2}(?!\d)/);
    const yearText = yearMatch?.[0];
    const year = yearText ? (yearText.length === 2 ? 2000 + Number(yearText) : Number(yearText)) : 2024;
    return { year, month: months[monthKey] };
}

function sheetKind(name) {
    const upper = normalize(name);
    if (/\b(CASHBOOK|CB)\b/.test(upper)) return "cashbook";
    if (/\bMAB\b/.test(upper) || /^JAN 25$/.test(upper)) return "member_account_book";
    if (/\b(TB|TRIAL BAL)\b/.test(upper)) return "trial_balance";
    if (/\b(BS|BALANCE SHEET)\b/.test(upper)) return "balance_sheet";
    if (/\b(GL|GENERAL LEDGER)\b/.test(upper)) return "general_ledger";
    return "supporting_schedule";
}

function parseMab(sheet, name) {
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
    const headerIndex = matrix.findIndex((row) => row.some((cell) => normalize(cell) === "ADM NO") && row.some((cell) => normalize(cell) === "NAMES"));
    if (headerIndex < 0) return { rows: [], warning: "MAB headers were not found." };
    const headers = matrix[headerIndex].map(normalize);
    const indexes = {};
    FIELD_MAP.forEach((field) => {
        indexes[field.key] = headers.map((header, index) => field.aliases.includes(header) ? index : -1).filter((index) => index >= 0);
    });
    const valueFields = FIELD_MAP
        .filter((field) => field.importable !== false)
        .map((field) => field.key)
        .filter((key) => !["membershipNo", "memberName", "sourceTotal"].includes(key));
    const rows = matrix.slice(headerIndex + 1).map((source, offset) => {
        const membershipNo = indexes.membershipNo.length ? String(source[indexes.membershipNo[0]] ?? "").trim() : "";
        const memberName = indexes.memberName.length ? String(source[indexes.memberName[0]] ?? "").trim() : "";
        if (!membershipNo && !memberName) return null;
        if ([membershipNo, memberName].some((value) => normalize(value) === "TOTAL")) return null;
        const allocations = Object.fromEntries(valueFields.map((key) => [key, indexes[key].reduce((sum, index) => sum + amount(source[index]), 0)]));
        const calculatedTotal = valueFields.reduce((sum, key) => sum + allocations[key], 0);
        const sourceTotal = indexes.sourceTotal.length ? amount(source[indexes.sourceTotal[0]]) : calculatedTotal;
        return { sourceRow: headerIndex + offset + 2, membershipNo, memberName, allocations, sourceTotal, calculatedTotal, difference: Number((sourceTotal - calculatedTotal).toFixed(2)) };
    }).filter(Boolean);
    return { rows, headers, warning: null };
}

const CASHBOOK_CONTROL_MAP = [
    { key: "bankCharges", aliases: ["CBN CHARGE", "CBN CHARGES", "BANK CHARGE", "BANK CHARGES"] },
    { key: "loanRepayment", aliases: ["LOAN REPAYMENT"] },
    { key: "ordinarySavings", aliases: ["MEMBERS SAVINGS"] },
    { key: "targetSavings", aliases: ["ILEYA & RAMADAN SAVINGS"] },
    { key: "developmentLevy", aliases: ["DEVELOPMENT LEVY"] },
    { key: "feasibilityLevy", aliases: ["FINE & FISHBILILLAH"] },
    { key: "commodity", aliases: ["BUSINESS"] },
    { key: "shareCapital", aliases: ["SHARES & CAPITAL", "SHARES AND CAPITAL"] },
    { key: "registrationFee", aliases: ["REG"] },
    { key: "bylawFee", aliases: ["BYE LAW", "BYLAW"] },
    { key: "passbookFee", aliases: ["PASS BOOK", "PASSBOOK"] }
];

function parseCashbookControls(sheet) {
    const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: null, raw: true });
    const controls = {};
    let actualBankCharges = 0;

    for (const row of matrix) {
        const debitLabels = row.slice(0, 6).map(normalize);
        const labelIndex = debitLabels.findIndex((label) => CASHBOOK_CONTROL_MAP.some((item) => item.aliases.includes(label)));
        const label = labelIndex >= 0 ? debitLabels[labelIndex] : "";
        const mapping = CASHBOOK_CONTROL_MAP.find((item) => item.aliases.includes(label));
        if (mapping && controls[mapping.key] === undefined) {
            controls[mapping.key] = Number(row.slice(labelIndex + 1, 6).reduce((sum, value) => sum + amount(value), 0).toFixed(2));
        }
        const creditLabelIndex = row.slice(6, 12).map(normalize).findIndex((value) => ["BANK CHARGE", "BANK CHARGES"].includes(value));
        if (creditLabelIndex >= 0) {
            const absoluteIndex = creditLabelIndex + 6;
            actualBankCharges += row.slice(absoluteIndex + 1, 12).reduce((sum, value) => sum + amount(value), 0);
        }
    }

    return { controls, actualBankCharges: Number(actualBankCharges.toFixed(2)) };
}

function allocationTotals(rows) {
    return rows.reduce((totals, row) => {
        for (const [key, value] of Object.entries(row.allocations)) {
            totals[key] = (totals[key] || 0) + amount(value);
        }
        return totals;
    }, {});
}

function reconcileCashbook(mabTotals, controls) {
    const comparisons = CASHBOOK_CONTROL_MAP.map(({ key }) => {
        const mabAmount = key === "loanRepayment"
            ? amount(mabTotals.normalLoan) + amount(mabTotals.compassionLoan)
            : amount(mabTotals[key]);
        const cashbookAmount = controls[key];
        if (cashbookAmount === undefined) return null;
        return { key, mabAmount, cashbookAmount, difference: Number((mabAmount - cashbookAmount).toFixed(2)) };
    }).filter(Boolean);
    const difference = Number(comparisons.reduce((sum, item) => sum + Math.abs(item.difference), 0).toFixed(2));
    return { comparisons, difference, status: difference < 0.01 ? "balanced" : "review_required" };
}

router.get("/mapping", authenticateToken, allowedRoles, (req, res) => {
    res.json({ success: true, mapping: FIELD_MAP, cbnChargePolicy: CBN_CHARGE_POLICY, workflow: ["Upload and preview", "Resolve unmatched members and unmapped columns", "Reconcile MAB totals to cashbook and control accounts", "Post an approved, idempotent historical batch"] });
});

router.post("/preview", authenticateToken, allowedRoles, upload.single("workbook"), (req, res) => {
    try {
        if (!req.file) return res.status(400).json({ success: false, message: "An .xlsx workbook is required." });
        const workbook = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true });
        const sheets = workbook.SheetNames.map((name) => ({ name, kind: sheetKind(name), period: periodFromSheet(name) }));
        const cashbooksByPeriod = new Map(
            sheets.filter((item) => item.kind === "cashbook" && item.period)
                .map((item) => [`${item.period.year}-${item.period.month}`, {
                    name: item.name,
                    ...parseCashbookControls(workbook.Sheets[item.name])
                }])
        );
        const mabSheets = sheets.filter((item) => item.kind === "member_account_book").map((item) => {
            const parsed = parseMab(workbook.Sheets[item.name], item.name);
            const totalSource = parsed.rows.reduce((sum, row) => sum + row.sourceTotal, 0);
            const totalCalculated = parsed.rows.reduce((sum, row) => sum + row.calculatedTotal, 0);
            const mappedTotals = allocationTotals(parsed.rows);
            const pairedCashbook = item.period ? cashbooksByPeriod.get(`${item.period.year}-${item.period.month}`) : null;
            const cashbookReconciliation = pairedCashbook
                ? { sheetName: pairedCashbook.name, actualBankCharges: pairedCashbook.actualBankCharges, ...reconcileCashbook(mappedTotals, pairedCashbook.controls) }
                : { sheetName: null, actualBankCharges: null, comparisons: [], difference: null, status: "missing_cashbook" };
            return { ...item, rowCount: parsed.rows.length, totalSource, totalCalculated, difference: Number((totalSource - totalCalculated).toFixed(2)), exceptionCount: parsed.rows.filter((row) => Math.abs(row.difference) > 0.009).length, warning: parsed.warning, mappedTotals, cashbookReconciliation, rows: parsed.rows };
        });
        const totals = mabSheets.reduce((acc, sheet) => ({ records: acc.records + sheet.rowCount, source: acc.source + sheet.totalSource, calculated: acc.calculated + sheet.totalCalculated, exceptions: acc.exceptions + sheet.exceptionCount }), { records: 0, source: 0, calculated: 0, exceptions: 0 });
        const cashbookExceptions = mabSheets.filter((sheet) => sheet.cashbookReconciliation.status !== "balanced").length;
        const historicalCbnMemberCharges = Number(mabSheets.reduce((sum, sheet) => sum + amount(sheet.mappedTotals.bankCharges), 0).toFixed(2));
        const historicalActualBankCharges = Number(mabSheets.reduce((sum, sheet) => sum + amount(sheet.cashbookReconciliation.actualBankCharges), 0).toFixed(2));
        res.json({ success: true, fileName: req.file.originalname, sheetCount: sheets.length, sheets, mabSheets, cbnChargePolicy: CBN_CHARGE_POLICY, reconciliation: { ...totals, historicalCbnMemberCharges, historicalActualBankCharges, netHistoricalBankChargeExpense: Number((historicalActualBankCharges - historicalCbnMemberCharges).toFixed(2)), difference: Number((totals.source - totals.calculated).toFixed(2)), cashbookExceptions, status: Math.abs(totals.source - totals.calculated) < 0.01 && totals.exceptions === 0 && cashbookExceptions === 0 ? "balanced" : "review_required" }, importState: "preview_only" });
    } catch (error) {
        res.status(422).json({ success: false, message: `Unable to read workbook: ${error.message}` });
    }
});

router.get("/batches", authenticateToken, allowedRoles, async (req, res) => {
    try {
        const [rows] = await pool.query(`
            SELECT batch_id AS batchId, file_name AS fileName, file_hash AS fileHash,
                   status, sheet_count AS sheetCount, record_count AS recordCount,
                   matched_count AS matchedCount, unmatched_count AS unmatchedCount,
                   exception_count AS exceptionCount, source_total AS sourceTotal,
                   mapped_total AS mappedTotal, reconciliation_difference AS reconciliationDifference,
                   created_at AS createdAt, approved_at AS approvedAt
            FROM historical_import_batches ORDER BY batch_id DESC LIMIT 50
        `);
        res.json({ success: true, batches: rows });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.post("/stage", authenticateToken, allowedRoles, upload.single("workbook"), async (req, res) => {
    const connection = await pool.getConnection();
    try {
        if (!req.file) return res.status(400).json({ success: false, message: "An .xlsx workbook is required." });
        const hash = crypto.createHash("sha256").update(req.file.buffer).digest("hex");
        const [existing] = await connection.query("SELECT batch_id AS batchId, status FROM historical_import_batches WHERE file_hash = ? LIMIT 1", [hash]);
        if (existing.length) return res.status(409).json({ success: false, message: "This exact workbook has already been staged.", batch: existing[0] });

        const workbook = XLSX.read(req.file.buffer, { type: "buffer", cellDates: true });
        const sheetInventory = workbook.SheetNames.map((name) => ({ name, kind: sheetKind(name), period: periodFromSheet(name) }));
        const cashbooksByPeriod = new Map(
            sheetInventory.filter((item) => item.kind === "cashbook" && item.period)
                .map((item) => [`${item.period.year}-${item.period.month}`, {
                    name: item.name,
                    ...parseCashbookControls(workbook.Sheets[item.name])
                }])
        );
        const parsedSheets = sheetInventory
            .filter((item) => item.kind === "member_account_book")
            .map((item) => {
                const parsed = parseMab(workbook.Sheets[item.name], item.name);
                const mappedTotals = allocationTotals(parsed.rows);
                const pairedCashbook = item.period ? cashbooksByPeriod.get(`${item.period.year}-${item.period.month}`) : null;
                const cashbookReconciliation = pairedCashbook
                    ? { sheetName: pairedCashbook.name, ...reconcileCashbook(mappedTotals, pairedCashbook.controls) }
                    : { sheetName: null, comparisons: [], difference: null, status: "missing_cashbook" };
                return { ...item, ...parsed, mappedTotals, cashbookReconciliation };
            });
        const stagedRows = parsedSheets.flatMap((sheet) => sheet.rows.map((row) => ({ ...row, sheetName: sheet.name, period: sheet.period })));
        const controlExceptions = parsedSheets.flatMap((sheet) => {
            if (sheet.cashbookReconciliation.status === "missing_cashbook") {
                return [{
                    sheetName: sheet.name,
                    period: sheet.period,
                    sourceName: "Cashbook control: matching cashbook missing",
                    details: { controlType: "missing_cashbook", mabSheet: sheet.name },
                    difference: 0
                }];
            }
            return sheet.cashbookReconciliation.comparisons
                .filter((comparison) => Math.abs(comparison.difference) > 0.009)
                .map((comparison) => ({
                    sheetName: sheet.cashbookReconciliation.sheetName,
                    period: sheet.period,
                    sourceName: `Cashbook control: ${comparison.key}`,
                    details: { controlType: comparison.key, mabAmount: comparison.mabAmount, cashbookAmount: comparison.cashbookAmount },
                    difference: comparison.difference
                }));
        });
        const membershipNumbers = [...new Set(stagedRows.map((row) => row.membershipNo).filter(Boolean))];
        const memberMap = new Map();
        if (membershipNumbers.length) {
            const [members] = await connection.query("SELECT member_id, membership_no FROM members WHERE membership_no IN (?)", [membershipNumbers]);
            members.forEach((member) => memberMap.set(normalize(member.membership_no), member.member_id));
        }
        stagedRows.forEach((row) => { row.memberId = memberMap.get(normalize(row.membershipNo)) || null; });
        const summary = stagedRows.reduce((acc, row) => ({
            source: acc.source + row.sourceTotal,
            mapped: acc.mapped + row.calculatedTotal,
            matched: acc.matched + (row.memberId ? 1 : 0),
            unmatched: acc.unmatched + (row.memberId ? 0 : 1),
            rowExceptions: acc.rowExceptions + (Math.abs(row.difference) > 0.009 ? 1 : 0)
        }), { source: 0, mapped: 0, matched: 0, unmatched: 0, rowExceptions: 0 });
        summary.cashbookExceptions = controlExceptions.length;
        summary.exceptions = summary.rowExceptions + summary.cashbookExceptions;

        await connection.beginTransaction();
        const [batchResult] = await connection.query(`
            INSERT INTO historical_import_batches
                (file_name, file_hash, status, sheet_count, record_count, matched_count,
                 unmatched_count, exception_count, source_total, mapped_total,
                 reconciliation_difference, created_by)
            VALUES (?, ?, 'staged', ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `, [req.file.originalname, hash, workbook.SheetNames.length, stagedRows.length, summary.matched,
            summary.unmatched, summary.exceptions, summary.source, summary.mapped,
            Number((summary.source - summary.mapped).toFixed(2)), req.user.userId]);
        const batchId = batchResult.insertId;
        for (const row of stagedRows) {
            await connection.query(`
                INSERT INTO historical_import_rows
                    (batch_id, sheet_name, source_row, period_year, period_month, membership_no,
                     source_member_name, matched_member_id, allocations_json, source_total,
                     mapped_total, reconciliation_difference, validation_status)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `, [batchId, row.sheetName, row.sourceRow, row.period?.year || null, row.period?.month || null,
                row.membershipNo || null, row.memberName || null, row.memberId, JSON.stringify(row.allocations),
                row.sourceTotal, row.calculatedTotal, row.difference,
                !row.memberId ? "unmatched_member" : Math.abs(row.difference) > 0.009 ? "amount_exception" : "valid"]);
        }
        for (const [index, control] of controlExceptions.entries()) {
            await connection.query(`
                INSERT INTO historical_import_rows
                    (batch_id, sheet_name, source_row, period_year, period_month, membership_no,
                     source_member_name, matched_member_id, allocations_json, source_total,
                     mapped_total, reconciliation_difference, validation_status)
                VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, 0, 0, ?, 'amount_exception')
            `, [batchId, control.sheetName, -(index + 1), control.period?.year || null,
                control.period?.month || null, control.sourceName, JSON.stringify(control.details), control.difference]);
        }
        await connection.query(`
            INSERT INTO historical_import_rows
                (batch_id, sheet_name, source_row, membership_no, source_member_name,
                 matched_member_id, allocations_json, source_total, mapped_total,
                 reconciliation_difference, validation_status)
            VALUES (?, '__BATCH_CONTROL__', -1, NULL, 'Cashbook control: validation complete',
                    NULL, ?, 0, 0, 0, 'excluded')
        `, [batchId, JSON.stringify({ validationVersion: 2, cashbookExceptionCount: controlExceptions.length })]);
        await connection.commit();
        res.status(201).json({ success: true, batch: { batchId, status: "staged", recordCount: stagedRows.length, ...summary, difference: Number((summary.source - summary.mapped).toFixed(2)), approvalReady: summary.unmatched === 0 && summary.exceptions === 0 && Math.abs(summary.source - summary.mapped) < 0.01 } });
    } catch (error) {
        await connection.rollback();
        res.status(422).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
});

router.get("/batches/:batchId", authenticateToken, allowedRoles, async (req, res) => {
    try {
        const [batches] = await pool.query("SELECT * FROM historical_import_batches WHERE batch_id = ?", [req.params.batchId]);
        if (!batches.length) return res.status(404).json({ success: false, message: "Historical import batch not found." });
        const [rows] = await pool.query(`
            SELECT import_row_id AS importRowId, sheet_name AS sheetName, source_row AS sourceRow,
                   period_year AS periodYear, period_month AS periodMonth, membership_no AS membershipNo,
                   source_member_name AS sourceMemberName, matched_member_id AS matchedMemberId,
                   allocations_json AS allocations, source_total AS sourceTotal, mapped_total AS mappedTotal,
                   reconciliation_difference AS difference, validation_status AS validationStatus
            FROM historical_import_rows WHERE batch_id = ?
            ORDER BY period_year, period_month, sheet_name, source_row
        `, [req.params.batchId]);
        res.json({ success: true, batch: batches[0], rows });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

router.patch("/batches/:batchId/rows/:rowId", authenticateToken, allowedRoles, async (req, res) => {
    const connection = await pool.getConnection();
    try {
        const memberId = req.body.memberId ? Number(req.body.memberId) : null;
        const excluded = req.body.excluded === true;
        await connection.beginTransaction();
        const [rows] = await connection.query(`
            SELECT hir.reconciliation_difference AS difference,
                   hir.membership_no AS membershipNo,
                   hir.source_member_name AS sourceMemberName
            FROM historical_import_rows hir
            JOIN historical_import_batches hib ON hib.batch_id = hir.batch_id
            WHERE hir.import_row_id = ? AND hir.batch_id = ? AND hib.status = 'staged'
            FOR UPDATE
        `, [req.params.rowId, req.params.batchId]);
        if (!rows.length) {
            await connection.rollback();
            return res.status(404).json({ success: false, message: "Editable staged row not found." });
        }
        if (!rows[0].membershipNo && String(rows[0].sourceMemberName || "").startsWith("Cashbook control:")) {
            await connection.rollback();
            return res.status(409).json({ success: false, message: "Cashbook-control exceptions cannot be assigned to a member or excluded. Correct the workbook control and stage a new batch." });
        }
        if (memberId) {
            const [members] = await connection.query("SELECT member_id FROM members WHERE member_id = ? LIMIT 1", [memberId]);
            if (!members.length) {
                await connection.rollback();
                return res.status(400).json({ success: false, message: "Selected member does not exist." });
            }
        }
        const validationStatus = excluded ? "excluded" : !memberId ? "unmatched_member" : Math.abs(Number(rows[0].difference)) > 0.009 ? "amount_exception" : "valid";
        await connection.query("UPDATE historical_import_rows SET matched_member_id = ?, validation_status = ? WHERE import_row_id = ?", [memberId, validationStatus, req.params.rowId]);
        await connection.query(`
            UPDATE historical_import_batches hib SET
                matched_count = (SELECT COUNT(*) FROM historical_import_rows WHERE batch_id = hib.batch_id AND matched_member_id IS NOT NULL AND validation_status <> 'excluded'),
                unmatched_count = (SELECT COUNT(*) FROM historical_import_rows WHERE batch_id = hib.batch_id AND validation_status = 'unmatched_member'),
                exception_count = (SELECT COUNT(*) FROM historical_import_rows WHERE batch_id = hib.batch_id AND validation_status = 'amount_exception'),
                source_total = (SELECT COALESCE(SUM(source_total),0) FROM historical_import_rows WHERE batch_id = hib.batch_id AND validation_status <> 'excluded'),
                mapped_total = (SELECT COALESCE(SUM(mapped_total),0) FROM historical_import_rows WHERE batch_id = hib.batch_id AND validation_status <> 'excluded'),
                reconciliation_difference = (SELECT COALESCE(SUM(reconciliation_difference),0) FROM historical_import_rows WHERE batch_id = hib.batch_id AND validation_status <> 'excluded')
            WHERE hib.batch_id = ?
        `, [req.params.batchId]);
        await connection.commit();
        res.json({ success: true, validationStatus });
    } catch (error) {
        await connection.rollback();
        res.status(500).json({ success: false, message: error.message });
    } finally {
        connection.release();
    }
});

router.post("/batches/:batchId/approve", authenticateToken, requireRole("Super Administrator", "Manager"), async (req, res) => {
    try {
        const [result] = await pool.query(`
            UPDATE historical_import_batches
            SET status = 'approved', approved_by = ?, approved_at = NOW()
            WHERE batch_id = ? AND status = 'staged' AND unmatched_count = 0
              AND exception_count = 0 AND ABS(reconciliation_difference) < 0.01
              AND EXISTS (
                  SELECT 1 FROM historical_import_rows hir
                  WHERE hir.batch_id = historical_import_batches.batch_id
                    AND hir.sheet_name = '__BATCH_CONTROL__'
                    AND hir.source_member_name = 'Cashbook control: validation complete'
              )
        `, [req.user.userId, req.params.batchId]);
        if (!result.affectedRows) return res.status(409).json({ success: false, message: "Batch must use the current cashbook-validation workflow, remain staged, be fully matched, and have no row or cashbook reconciliation exceptions. Restage older batches with the source workbook." });
        res.json({ success: true, message: "Historical import batch approved. Financial posting remains a separate controlled action." });
    } catch (error) {
        res.status(500).json({ success: false, message: error.message });
    }
});

module.exports = router;
