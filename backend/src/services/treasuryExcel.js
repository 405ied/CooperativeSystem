const writeExcelFile = require("write-excel-file/node");
const { randomUUID } = require("node:crypto");

const { toKobo, fromKobo } = require("./cashCustody");
const {
    analyseTreasuryCashBook
} = require("./treasuryAnalysis");

const {
    analyseTreasuryReversals
} = require("./treasuryReversalAnalysis");

const SOCIETY =
    "NIS Al-Ameen Interest-Free Multipurpose Cooperative Society";

const GREEN = "#14532D";
const LIGHT_GREEN = "#DCFCE7";
const LIGHT_GREY = "#F3F4F6";
const WHITE = "#FFFFFF";
const RED = "#991B1B";

const MONEY_FORMAT =
    '#,##0.00;[Red](#,##0.00);0.00';

function text(value, style = {}) {
    return {
        value: String(value ?? ""),
        type: String,
        ...style
    };
}

function money(value, style = {}) {
    const kobo = toKobo(value);

    if (
        kobo > 999999999999999n ||
        kobo < -999999999999999n
    ) {
        throw new Error(
            "Financial amount exceeds safe Excel precision."
        );
    }

    return {
        value: Number(kobo) / 100,
        type: Number,
        format: MONEY_FORMAT,
        align: "right",
        ...style
    };
}

function number(value, style = {}) {
    if (!Number.isSafeInteger(value)) {
        throw new Error("Invalid integer for Excel export.");
    }

    return {
        value,
        type: Number,
        format: "0",
        ...style
    };
}

function percentage(value) {
    return {
        value: Number(value) / 100,
        type: Number,
        format: "0.00%",
        align: "right"
    };
}

function header(values) {
    return values.map(value =>
        text(value, {
            fontWeight: "bold",
            backgroundColor: GREEN,
            color: WHITE,
            wrap: true
        })
    );
}

function merged(value, width, style = {}) {
    return [
        text(value, {
            columnSpan: width,
            ...style
        }),
        ...Array(width - 1).fill(null)
    ];
}

function totalStyle() {
    return {
        backgroundColor: LIGHT_GREEN,
        fontWeight: "bold"
    };
}

function reviewCell(status) {
    const value = status || "unclassified";

    const styles = {
        reviewed: {
            backgroundColor: LIGHT_GREEN,
            color: GREEN
        },
        pending: {
            backgroundColor: "#FEF3C7",
            color: "#92400E"
        },
        queried: {
            backgroundColor: "#FEE2E2",
            color: RED
        }
    };

    return text(
        value.toUpperCase(),
        styles[value] || {
            backgroundColor: LIGHT_GREY
        }
    );
}

function transactionLabel(value) {
    const labels = {
        bank_withdrawal: "Bank Withdrawal",
        expense: "Expenditure",
        bank_return: "Cash Returned to Bank",
        cash_receipt: "Cash Receipt",
        opening_balance: "Opening Balance",
        reversal: "Reversal"
    };

    return labels[value] || value || "Other Ledger Movement";
}

async function generateTreasuryExcel(report) {
    const analysis = analyseTreasuryCashBook(report);
    const reversalAnalysis = analyseTreasuryReversals(report);
    const summary = reversalAnalysis.summary;

    const reportReference =
        "TCX-" + randomUUID().toUpperCase();

    const generatedAt =
        new Intl.DateTimeFormat("en-GB", {
            timeZone: "Africa/Lagos",
            dateStyle: "medium",
            timeStyle: "medium"
        }).format(new Date()) + " WAT";

    const development =
        process.env.COOPERATIVE_ENV === "development";

    function heading(title, width) {
        return [
            merged(SOCIETY, width, {
                fontWeight: "bold",
                fontSize: 14,
                backgroundColor: GREEN,
                color: WHITE
            }),

            merged(title, width, {
                fontWeight: "bold",
                fontSize: 12
            }),

            merged(
                `Reporting period: ${report.startDate} to ${report.endDate}`,
                width
            ),

            merged(
                `Report reference: ${reportReference}`,
                width
            ),

            merged(
                `Generated: ${generatedAt}`,
                width
            ),

            merged(
                development
                    ? "DEVELOPMENT DATA - NOT FOR OFFICIAL USE"
                    : "Financial report - subject to executive review",
                width,
                {
                    fontWeight: "bold",
                    color: development ? RED : GREEN
                }
            ),

            Array(width).fill(null)
        ];
    }

    function sheet(name, data, widths, frozenRows = 8) {
        return {
            sheet: name,
            data,
            columns: widths.map(width => ({ width })),
            stickyRowsCount: frozenRows,
            showGridLines: false,
            orientation: "landscape"
        };
    }

    const summaryRows = [
        ...heading("TREASURY FINANCIAL SUMMARY", 3),

        header(["Particulars", "Amount (NGN)", "Explanation"]),

        ...[
            ["Opening cash balance", summary.openingBalance, "Cash brought forward"],
            ["Gross bank withdrawals", summary.grossWithdrawals, "Original withdrawal postings"],
            ["Withdrawal reversals", summary.withdrawalReversals, "Posted withdrawal corrections"],
            ["Net bank withdrawals", summary.netWithdrawals, "Gross withdrawals less reversals"],
            ["Gross bank returns", summary.grossReturns, "Original cash returns"],
            ["Bank return reversals", summary.returnReversals, "Posted return corrections"],
            ["Net bank returns", summary.netReturns, "Gross returns less reversals"],
            ["Gross net bank funding", summary.grossNetBankFunding, "Gross withdrawals less gross returns"],
            ["Accounting reversal adjustment", summary.bankFundingAdjustment, "Signed effect of bank reversals"],
            ["Adjusted net bank funding", summary.adjustedNetBankFunding, "Net withdrawals less net returns"],
            ["Gross expenditure", summary.grossExpenditure, "Original expenditure postings"],
            ["Expenditure reversals", summary.expenditureReversals, "Posted expenditure corrections"],
            ["Net expenditure", summary.netExpenditure, "Gross expenditure less reversals"],
            ["Reversal cash inflows", summary.reversalCashIn, "Reversal-related ledger debits"],
            ["Reversal cash outflows", summary.reversalCashOut, "Reversal-related ledger credits"],
            ["Net reversal cash movement", summary.netReversalCashMovement, "Signed net reversal movement"],
            ["Other cash inflows", summary.otherCashIn, "Non-reversal other inflows"],
            ["Other cash outflows", summary.otherCashOut, "Non-reversal other outflows"],
            ["Total cash inflows", summary.totalCashIn, "All recorded ledger inflows"],
            ["Total cash outflows", summary.totalCashOut, "All recorded ledger outflows"]
        ].map(([label, amount, explanation]) => [
            text(label),
            money(amount),
            text(explanation, { wrap: true })
        ]),

        [
            text("CLOSING CASH BALANCE", totalStyle()),
            money(summary.closingBalance, totalStyle()),
            text("Opening balance plus inflows less outflows")
        ],

        [null, null, null],

        [
            text("Non-reversal ledger movements"),
            number(summary.transactionCount - summary.reversalCount),
            text("Ledger movements excluding reversals")
        ],
        [
            text("Posted reversals"),
            number(summary.reversalCount),
            text("Reversals posted within reporting period")
        ],
        [
            text("Total ledger movements", totalStyle()),
            number(summary.transactionCount, totalStyle()),
            text("All ledger movements")
        ],
        [
            text("Ledger reconciliation"),
            text(
                analysis.reconciled && reversalAnalysis.reconciled
                    ? "PASSED"
                    : "FAILED"
            ),
            text("Arithmetic agreement with Cash Book")
        ],

        [null, null, null],

        merged(
            "Reversals are recognised on their accounting posting dates.",
            3,
            { wrap: true }
        ),
        merged(
            "Bank withdrawals and returns are internal transfers, not income or expenditure.",
            3,
            { wrap: true }
        ),
        merged(
            "Ledger reconciliation does not certify physical cash or executive approval.",
            3,
            { wrap: true }
        )
    ];

        // Excel accounting traceability
    const accountingStatusLabels = {
        original: "Original Entry",
        reversed: "Reversed",
        reversal_entry: "Reversal Entry",
        unverified_link: "Unverified Link",
        other_entry: "Other Ledger Entry"
    };

    const traceabilityHeaders = [
        "Accounting Status",
        "Accounting Status As Of",
        "Linked Reversal Reference",
        "Linked Reversal Date",
        "Reversal After Reporting Period",
        "Transaction ID",
        "Journal ID",
        "Original Transaction ID",
        "Original Journal ID",
        "Linked Reversal Transaction ID",
        "Linked Reversal Journal ID"
    ];

    function traceabilityCells(record) {
        return [
            text(
                accountingStatusLabels[
                    record.accounting_status
                ] || "Status Unavailable"
            ),
            text(record.accounting_status_as_of ?? ""),
            text(record.linked_reversal_reference ?? ""),
            text(record.linked_reversal_date ?? ""),
            text(
                record.reversal_posted_after_period === true
                    ? "Yes"
                    : record.reversal_posted_after_period === false
                        ? "No"
                        : "Unavailable"
            ),
            text(String(record.transaction_id ?? "")),
            text(String(record.journal_id ?? "")),
            text(String(record.reversal_of_transaction_id ?? "")),
            text(String(record.original_journal_id ?? "")),
            text(String(record.linked_reversal_transaction_id ?? "")),
            text(String(record.linked_reversal_journal_id ?? ""))
        ];
    }

    const originalCashBookRows = [
        ...heading("TREASURY CASH BOOK", 12),

        header([
            "Date",
            "Reference",
            "Transaction Type",
            "Particulars",
            "Category / Bank",
            "Cash In (NGN)",
            "Cash Out (NGN)",
            "Balance (NGN)",
            "Review Status",
            "Original Reference",
            "Original Date",
            "Original Transaction Type"
        ]),

        [
            text(report.startDate),
            text(""),
            text("Opening Balance"),
            text("Balance brought forward"),
            text(""),
            null,
            null,
            money(report.openingBalance, totalStyle()),
            null,
            null,
            null,
            null
        ],

        ...report.transactions.map(record => [
            text(record.transaction_date),
            text(record.reference_no),
            text(transactionLabel(record.transaction_type)),
            text(record.description, { wrap: true }),
            text(
                record.original_category_name ||
                record.original_bank_account ||
                record.category_name ||
                record.bank_account ||
                ""
            ),
            money(record.cash_in),
            money(record.cash_out),
            money(record.running_balance),
            reviewCell(record.review_status),
            text(record.original_transaction_reference || ""),
            text(record.original_transaction_date || ""),
            text(
                record.original_transaction_type
                    ? transactionLabel(record.original_transaction_type)
                    : ""
            )
        ]),

        [
            ...merged("TOTAL / CLOSING BALANCE", 5, totalStyle()),
            money(report.totalCashIn, totalStyle()),
            money(report.totalCashOut, totalStyle()),
            money(report.closingBalance, totalStyle()),
            null,
            null,
            null,
            null
        ],

        Array(12).fill(null),

        merged(
            "Reversal entries are recognised on their posting dates. Original transaction references are retained for accounting traceability.",
            12,
            { wrap: true }
        ),

        merged(
            "Executive review status reflects the latest recorded status at report generation.",
            12,
            { wrap: true }
        )
    ];

        const cashBookHeaderIndex =
        originalCashBookRows.findIndex(row =>
            Array.isArray(row) &&
            row.length === 12 &&
            row[0]?.value === "Date" &&
            row[1]?.value === "Reference"
        );

    if (cashBookHeaderIndex < 0) {
        throw new Error(
            "Cash Book header could not be identified."
        );
    }

    const recordsByReference = new Map();

    for (const record of report.transactions) {
        const reference = String(record.reference_no);

        if (recordsByReference.has(reference)) {
            throw new Error(
                "Duplicate Cash Book journal reference."
            );
        }

        recordsByReference.set(reference, record);
    }

    const exportedReferences = new Set();

    const traceableCashBookRows =
        originalCashBookRows.map((row, index) => {
            if (!Array.isArray(row)) {
                throw new Error(
                    "Unexpected Cash Book row structure."
                );
            }

            if (index < cashBookHeaderIndex) {
                return row.map(cell =>
                    cell && cell.columnSpan === 12
                        ? { ...cell, columnSpan: 23 }
                        : cell
                );
            }

            if (index === cashBookHeaderIndex) {
                return header([
                    ...row.map(cell => cell.value),
                    ...traceabilityHeaders
                ]);
            }

            const reference = String(row[1]?.value ?? "");
            const record = recordsByReference.get(reference);

            if (record) {
                if (exportedReferences.has(reference)) {
                    throw new Error(
                        "Duplicate Cash Book export row."
                    );
                }

                if (row.length !== 12) {
                    throw new Error(
                        "Unexpected Cash Book transaction width."
                    );
                }

                exportedReferences.add(reference);

                return [
                    ...row,
                    ...traceabilityCells(record)
                ];
            }

            return row;
        });

    if (
        exportedReferences.size !==
        report.transactions.length
    ) {
        throw new Error(
            "Not all Cash Book movements received traceability fields."
        );
    }

    traceableCashBookRows.push(
        Array(23).fill(null),

        merged(
            `Accounting status as of: ${report.endDate}.`,
            23,
            { wrap: true }
        ),

        merged(
            "Subsequent reversals are outside the selected reporting period and do not affect its financial totals.",
            23,
            { wrap: true }
        ),

        merged(
            "Executive review status is independent of accounting status and reflects the current record.",
            23,
            { wrap: true }
        )
    );

    const expenditureRows = [
        ...heading("REVERSAL-AWARE EXPENDITURE ANALYSIS", 7),

        header([
            "Expenditure Category",
            "Gross Amount (NGN)",
            "Reversals (NGN)",
            "Net Amount (NGN)",
            "Share of Gross Expenditure",
            "Original Postings",
            "Reversals"
        ]),

        ...reversalAnalysis.expenditureBreakdown.map(record => [
            text(record.category),
            money(record.grossAmount),
            money(record.reversalAmount),
            money(record.netAmount),
            percentage(record.grossPercentage),
            number(record.transactionCount),
            number(record.reversalCount)
        ]),

        [
            text("TOTAL", totalStyle()),
            money(summary.grossExpenditure, totalStyle()),
            money(summary.expenditureReversals, totalStyle()),
            money(summary.netExpenditure, totalStyle()),
            percentage(
                toKobo(summary.grossExpenditure) === 0n
                    ? "0.00"
                    : "100.00"
            ),
            number(
                reversalAnalysis.expenditureBreakdown.reduce(
                    (total, item) => total + item.transactionCount, 0
                ),
                totalStyle()
            ),
            number(
                reversalAnalysis.expenditureBreakdown.reduce(
                    (total, item) => total + item.reversalCount, 0
                ),
                totalStyle()
            )
        ],

        Array(7).fill(null),

        merged(
            "Percentages describe gross expenditure only. Net expenditure may be negative when earlier postings are reversed within the selected period.",
            7,
            { wrap: true }
        )
    ];

    const bankRows = [
        ...heading("REVERSAL-AWARE BANK MOVEMENTS", 10),

        header([
            "Bank Account",
            "Gross Withdrawals",
            "Withdrawal Reversals",
            "Net Withdrawals",
            "Gross Returns",
            "Return Reversals",
            "Net Returns",
            "Adjusted Net Funding",
            "Original Postings",
            "Reversals"
        ]),

        ...reversalAnalysis.bankBreakdown.map(record => [
            text(record.bank),
            money(record.grossWithdrawals),
            money(record.withdrawalReversals),
            money(record.netWithdrawals),
            money(record.grossReturns),
            money(record.returnReversals),
            money(record.netReturns),
            money(record.adjustedNetFunding),
            number(record.transactionCount),
            number(record.reversalCount)
        ]),

        [
            text("TOTAL", totalStyle()),
            money(summary.grossWithdrawals, totalStyle()),
            money(summary.withdrawalReversals, totalStyle()),
            money(summary.netWithdrawals, totalStyle()),
            money(summary.grossReturns, totalStyle()),
            money(summary.returnReversals, totalStyle()),
            money(summary.netReturns, totalStyle()),
            money(summary.adjustedNetBankFunding, totalStyle()),
            number(
                reversalAnalysis.bankBreakdown.reduce(
                    (total, item) => total + item.transactionCount, 0
                ),
                totalStyle()
            ),
            number(
                reversalAnalysis.bankBreakdown.reduce(
                    (total, item) => total + item.reversalCount, 0
                ),
                totalStyle()
            )
        ],

        Array(10).fill(null),

        merged(
            "All monetary amounts are in NGN. Accounting reversals do not independently establish that physical cash or bank funds have moved.",
            10,
            { wrap: true }
        )
    ];

    const reviewRows = [
        ...heading("EXECUTIVE TRANSACTION REVIEW", 7),

        header([
            "Date",
            "Reference",
            "Transaction Type",
            "Particulars",
            "Cash In (NGN)",
            "Cash Out (NGN)",
            "Review Status"
        ]),

        ...report.transactions.map(record => [
            text(record.transaction_date),
            text(record.reference_no),
            text(transactionLabel(record.transaction_type)),
            text(record.description, { wrap: true }),
            money(record.cash_in),
            money(record.cash_out),
            reviewCell(record.review_status)
        ]),

        Array(7).fill(null),

        [
            text("REVIEW SUMMARY", totalStyle()),
            text("COUNT", totalStyle())
        ],

        [
            reviewCell("reviewed"),
            number(analysis.reviewCounts.reviewed)
        ],
        [
            reviewCell("pending"),
            number(analysis.reviewCounts.pending)
        ],
        [
            reviewCell("queried"),
            number(analysis.reviewCounts.queried)
        ],
        [
            reviewCell("unclassified"),
            number(analysis.reviewCounts.unclassified)
        ],
        [
            text("TOTAL", totalStyle()),
            number(summary.transactionCount, totalStyle())
        ],

        Array(7).fill(null),

        merged(
            "Review status reflects the latest recorded status at report generation, not necessarily the status at the reporting period end.",
            7,
            { wrap: true }
        )
    ];

    const postedReversals = report.transactions.filter(
        record => record.transaction_type === "reversal"
    );

    if (postedReversals.length !== summary.reversalCount) {
        throw new Error("Reversal Register count mismatch.");
    }

    const reversalRows = [
        ...heading("ACCOUNTING REVERSAL REGISTER", 12),

        header([
            "Reversal Posting Date",
            "Reversal Reference",
            "Original Reference",
            "Original Date",
            "Original Transaction Type",
            "Category / Bank",
            "Original Amount (NGN)",
            "Cash In (NGN)",
            "Cash Out (NGN)",
            "Net Adjustment (NGN)",
            "Original Journal ID",
            "Reversal Journal ID"
        ]),

        ...postedReversals.map(record => [
            text(record.transaction_date),
            text(record.reference_no),
            text(record.original_transaction_reference),
            text(record.original_transaction_date),
            text(transactionLabel(record.original_transaction_type)),
            text(
                record.original_category_name ||
                record.original_bank_account ||
                ""
            ),
            money(record.original_transaction_amount),
            money(record.cash_in),
            money(record.cash_out),
            money(
                fromKobo(
                    toKobo(record.cash_in) -
                    toKobo(record.cash_out)
                )
            ),
            text(record.original_journal_id),
            text(record.journal_id)
        ]),

        ...(
            postedReversals.length === 0
                ? [
                    merged(
                        "No posted reversals recorded within this reporting period.",
                        12
                    )
                ]
                : []
        ),

        [
            ...merged("TOTAL REVERSAL MOVEMENTS", 6, totalStyle()),
            null,
            money(summary.reversalCashIn, totalStyle()),
            money(summary.reversalCashOut, totalStyle()),
            money(summary.netReversalCashMovement, totalStyle()),
            null,
            null
        ],

        Array(12).fill(null),

        [
            text("Posted reversal count", totalStyle()),
            number(summary.reversalCount, totalStyle())
        ],

        Array(12).fill(null),

        merged(
            "This register contains posted accounting reversals only. Pending and rejected requests are excluded.",
            12,
            { wrap: true }
        ),

        merged(
            "Original accounting entries remain preserved. Reversals do not independently establish that physical cash or bank funds have moved.",
            12,
            { wrap: true }
        )
    ];

    const sheets = [
        sheet(
            "01 Report Summary",
            summaryRows,
            [36, 23, 65]
        ),
        sheet(
            "02 Cash Book",
            traceableCashBookRows,
            [
                15, 43, 28, 50, 38,
                20, 20, 20, 20, 43, 18, 30,
                25, 26, 45, 22, 32,
                23, 23, 25, 25, 32, 30
            ]
        ),
        sheet(
            "03 Expenditure Analysis",
            expenditureRows,
            [45, 23, 23, 23, 24, 18, 18]
        ),
        sheet(
            "04 Bank Movements",
            bankRows,
            [40, 23, 23, 23, 23, 23, 23, 25, 18, 18]
        ),
        sheet(
            "05 Executive Review",
            reviewRows,
            [15, 25, 28, 50, 20, 20, 22]
        ),
        sheet(
            "06 Reversal Register",
            reversalRows,
            [20, 43, 43, 18, 30, 38, 23, 20, 20, 23, 22, 22]
        )
    ];

    const buffer = await writeExcelFile(
        sheets,
        {
            fontFamily: "Calibri",
            fontSize: 11
        }
    ).toBuffer();

    return Buffer.from(buffer);
}

module.exports = {
    generateTreasuryExcel
};
