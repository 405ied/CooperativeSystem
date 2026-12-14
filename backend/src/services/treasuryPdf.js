const PDFDocument = require("pdfkit");
const { randomUUID } = require("node:crypto");

const {
    analyseTreasuryReversals
} = require("./treasuryReversalAnalysis");

const { toKobo, fromKobo } = require("./cashCustody");

// Compact Treasury PDF layout
const GREEN = "#294B35";
const LIGHT_GREEN = "#E8EFE9";
const BORDER = "#C8D2CA";
const DARK = "#202820";

const labels = {
    bank_withdrawal: "Bank Withdrawal",
    expense: "Expenditure",
    bank_return: "Bank Return",
    cash_receipt: "Cash Receipt",
    opening_balance: "Opening Balance",
    reversal: "Reversal"
};

function money(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(
        String(value ?? "")
    );

    if (!match) {
        throw new Error("Invalid monetary value in report.");
    }

    const [, sign, whole, fraction = ""] = match;

    return `${sign}NGN ${BigInt(whole).toLocaleString("en-NG")}.${fraction.padEnd(2, "0")}`;
}

function formatDate(value) {
    const date = new Date(`${value}T12:00:00Z`);

    if (Number.isNaN(date.getTime())) {
        return String(value ?? "");
    }

    return new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Africa/Lagos"
    }).format(date);
}

function generateTreasuryCashBookPdf(report) {
    if (!report || !Array.isArray(report.transactions)) {
        throw new Error("Invalid Cash Book report.");
    }

    const reversalAnalysis = analyseTreasuryReversals(report);

    if (!reversalAnalysis.reconciled) {
        throw new Error("Treasury financial analysis does not reconcile.");
    }

    const financialSummary = reversalAnalysis.summary;

    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({
            size: "A4",
            layout: "landscape",
            margin: 30,
            bufferPages: true,
            autoFirstPage: true,
            info: {
                Title: "Treasurer Cash Book",
                Author: "NIS Al-Ameen Cooperative Society",
                Subject: "Treasury Financial Report"
            }
        });

        const chunks = [];

        doc.on("data", chunk => chunks.push(chunk));
        doc.on("end", () => resolve(Buffer.concat(chunks)));
        doc.on("error", reject);

        try {
            const generatedAt = new Intl.DateTimeFormat("en-GB", {
                dateStyle: "medium",
                timeStyle: "medium",
                timeZone: "Africa/Lagos"
            }).format(new Date());

            const reference = `TCB-${randomUUID()}`;

            const left = 30;
            const width = doc.page.width - 60;
            const bottom = doc.page.height - 48;

            const columns = [
                { title: "Date", weight: 9 },
                { title: "Reference", weight: 15 },
                { title: "Particulars", weight: 19 },
                { title: "Category / Bank", weight: 15 },
                { title: "Cash In", weight: 11, align: "right" },
                { title: "Cash Out", weight: 11, align: "right" },
                { title: "Balance", weight: 12, align: "right" },
                { title: "Review", weight: 8 }
            ];

            columns.forEach(column => {
                column.width = width * column.weight / 100;
            });

            let y = 30;

            function heading(continued = false) {
                doc.font("Helvetica-Bold")
                    .fontSize(16)
                    .fillColor(GREEN)
                    .text(
                        "NIS Al-Ameen Interest-Free Multipurpose Cooperative Society",
                        left, y,
                        { width, align: "center" }
                    );

                y += 24;

                doc.fontSize(13)
                    .fillColor(DARK)
                    .text(
                        continued
                            ? "TREASURER'S CASH BOOK (CONTINUED)"
                            : "TREASURER'S CASH BOOK",
                        left, y,
                        { width, align: "center" }
                    );

                y += 20;

                doc.font("Helvetica")
                    .fontSize(9)
                    .text(
                        `${formatDate(report.startDate)} to ${formatDate(report.endDate)}`,
                        left, y,
                        { width, align: "center" }
                    );

                y += 17;

                doc.moveTo(left, y)
                    .lineTo(left + width, y)
                    .lineWidth(1)
                    .strokeColor(GREEN)
                    .stroke();

                y += 12;
            }

            function summary() {
                const metrics = [
                    ["Opening Balance", report.openingBalance],
                    ["Total Cash In", report.totalCashIn],
                    ["Total Cash Out", report.totalCashOut],
                    ["Closing Balance", report.closingBalance]
                ];

                const gap = 8;
                const boxWidth = (width - gap * 3) / 4;

                metrics.forEach(([label, amount], index) => {
                    const x = left + index * (boxWidth + gap);

                    doc.roundedRect(x, y, boxWidth, 43, 4)
                        .fillAndStroke(LIGHT_GREEN, BORDER);

                    doc.font("Helvetica")
                        .fontSize(8)
                        .fillColor(DARK)
                        .text(label, x + 8, y + 7, {
                            width: boxWidth - 16
                        });

                    doc.font("Helvetica-Bold")
                        .fontSize(11)
                        .fillColor(GREEN)
                        .text(money(amount), x + 8, y + 20, {
                            width: boxWidth - 16
                        });
                });

                y += 54;
            }

            function tableHeader() {
                let x = left;

                columns.forEach(column => {
                    doc.rect(x, y, column.width, 22)
                        .fillAndStroke(GREEN, GREEN);

                    doc.font("Helvetica-Bold")
                        .fontSize(8)
                        .fillColor("#FFFFFF")
                        .text(column.title, x + 4, y + 7, {
                            width: column.width - 8,
                            align: column.align || "left"
                        });

                    x += column.width;
                });

                y += 22;
            }

            function newPage(withTable = true) {
                doc.addPage();
                y = 30;
                heading(true);

                if (withTable) tableHeader();
            }

            function row(values, options = {}) {
                const font = options.bold
                    ? "Helvetica-Bold"
                    : "Helvetica";

                doc.font(font).fontSize(8);

                const height = Math.max(
                    17,
                    ...values.map((value, index) =>
                        doc.heightOfString(String(value ?? ""), {
                            width: columns[index].width - 8,
                            lineGap: 1
                        }) + 6
                    )
                );

                if (y + height > bottom) {
                    newPage(true);
                }

                if (y + height > bottom) {
                    throw new Error(
                        "A report row exceeds the printable page height."
                    );
                }

                let x = left;

                values.forEach((value, index) => {
                    const column = columns[index];

                    doc.rect(x, y, column.width, height)
                        .fillAndStroke(
                            options.shaded ? LIGHT_GREEN : "#FFFFFF",
                            BORDER
                        );

                    doc.font(font)
                        .fontSize(8)
                        .fillColor(DARK)
                        .text(String(value ?? ""), x + 4, y + 3, {
                            width: column.width - 8,
                            align: column.align || "left",
                            lineGap: 1
                        });

                    x += column.width;
                });

                y += height;
            }

            function analyticalTable(title, definitions, records) {
                const totalWeight = definitions.reduce(
                    (sum, column) => sum + column.weight, 0
                );

                const tableColumns = definitions.map(column => ({
                    ...column,
                    width: width * column.weight / totalWeight
                }));

                function measure(values, bold = false) {
                    doc.font(
                        bold ? "Helvetica-Bold" : "Helvetica"
                    ).fontSize(8);

                    return Math.max(
                        17,
                        ...values.map((value, index) =>
                            doc.heightOfString(
                                String(value ?? ""),
                                {
                                    width: tableColumns[index].width - 8,
                                    lineGap: 1
                                }
                            ) + 6
                        )
                    );
                }

                function render(values, options = {}) {
                    const height = measure(
                        values,
                        options.bold || options.header
                    );

                    let x = left;

                    values.forEach((value, index) => {
                        const column = tableColumns[index];

                        doc.rect(x, y, column.width, height)
                            .fillAndStroke(
                                options.header
                                    ? GREEN
                                    : options.total
                                        ? LIGHT_GREEN
                                        : "#FFFFFF",
                                BORDER
                            );

                        doc.font(
                            options.bold || options.header
                                ? "Helvetica-Bold"
                                : "Helvetica"
                        )
                            .fontSize(8)
                            .fillColor(
                                options.header
                                    ? "#FFFFFF"
                                    : DARK
                            )
                            .text(
                                String(value ?? ""),
                                x + 4,
                                y + 3,
                                {
                                    width: column.width - 8,
                                    align: column.align || "left",
                                    lineGap: 1
                                }
                            );

                        x += column.width;
                    });

                    y += height;
                }

                const headers = tableColumns.map(
                    column => column.title
                );

                function sectionHeader(continued = false) {
                    doc.font("Helvetica-Bold")
                        .fontSize(12)
                        .fillColor(GREEN)
                        .text(
                            continued
                                ? `${title} (CONTINUED)`
                                : title,
                            left,
                            y,
                            { width }
                        );

                    y += 18;

                    render(headers, {
                        header: true,
                        bold: true
                    });
                }

                const firstRowHeight = records.length
                    ? measure(
                        records[0].values,
                        records[0].total
                    )
                    : 17;

                if (
                    y + 18 +
                    measure(headers, true) +
                    firstRowHeight > bottom
                ) {
                    newPage(false);
                }

                sectionHeader();

                for (const record of records) {
                    const height = measure(
                        record.values,
                        record.total
                    );

                    if (y + height > bottom) {
                        newPage(false);
                        sectionHeader(true);
                    }

                    if (y + height > bottom) {
                        throw new Error(
                            "Analytical report row exceeds printable page height."
                        );
                    }

                    render(record.values, {
                        bold: record.total,
                        total: record.total
                    });
                }

                y += 8;
            }

            function analyticalNote(message) {
                doc.font("Helvetica")
                    .fontSize(8)
                    .fillColor(DARK);

                const height = doc.heightOfString(
                    message,
                    { width, lineGap: 2 }
                );

                if (y + height + 6 > bottom) {
                    newPage(false);
                }

                doc.font("Helvetica")
                    .fontSize(8)
                    .fillColor(DARK)
                    .text(message, left, y, {
                        width,
                        lineGap: 2
                    });

                y += height + 6;
            }

            function renderFinancialAnalysis() {
                const s = financialSummary;

                const summaryColumns = [
                    {
                        title: "Financial Indicator",
                        weight: 42
                    },
                    {
                        title: "Amount (NGN)",
                        weight: 22,
                        align: "right"
                    },
                    {
                        title: "Accounting Explanation",
                        weight: 36
                    }
                ];

                const summaryRecords = [
                    ["Opening cash balance", s.openingBalance, "Cash brought forward"],
                    ["Gross bank withdrawals", s.grossWithdrawals, "Original withdrawal postings"],
                    ["Withdrawal reversals", s.withdrawalReversals, "Posted withdrawal corrections"],
                    ["Net bank withdrawals", s.netWithdrawals, "Gross withdrawals less reversals"],
                    ["Gross bank returns", s.grossReturns, "Original cash returns"],
                    ["Bank return reversals", s.returnReversals, "Posted return corrections"],
                    ["Net bank returns", s.netReturns, "Gross returns less reversals"],
                    ["Gross net bank funding", s.grossNetBankFunding, "Before reversal adjustments"],
                    ["Accounting reversal adjustment", s.bankFundingAdjustment, "Signed bank reversal effect"],
                    ["Adjusted net bank funding", s.adjustedNetBankFunding, "Net withdrawals less net returns", true],
                    ["Gross expenditure", s.grossExpenditure, "Original expenditure postings"],
                    ["Expenditure reversals", s.expenditureReversals, "Posted expenditure corrections"],
                    ["Net expenditure", s.netExpenditure, "Gross expenditure less reversals", true],
                    ["Reversal cash inflows", s.reversalCashIn, "Reversal-related ledger debits"],
                    ["Reversal cash outflows", s.reversalCashOut, "Reversal-related ledger credits"],
                    ["Net reversal cash movement", s.netReversalCashMovement, "Signed reversal movement"],
                    ["Other cash inflows", s.otherCashIn, "Non-reversal other inflows"],
                    ["Other cash outflows", s.otherCashOut, "Non-reversal other outflows"],
                    ["Total cash inflows", s.totalCashIn, "All ledger inflows"],
                    ["Total cash outflows", s.totalCashOut, "All ledger outflows"],
                    ["Closing cash balance", s.closingBalance, "Opening balance plus inflows less outflows", true]
                ].map(([label, amount, explanation, total]) => ({
                    values: [
                        label,
                        money(amount),
                        explanation
                    ],
                    total: Boolean(total)
                }));

                y += 8;

                analyticalTable(
                    "FINANCIAL SUMMARY",
                    summaryColumns,
                    summaryRecords
                );

                analyticalNote(
                    `Ledger reconciliation: PASSED. Total ledger movements: ${s.transactionCount}. Posted reversals: ${s.reversalCount}.`
                );

                analyticalNote(
                    "Reversals are recognised on their accounting posting dates. Bank withdrawals and returns are internal transfers, not income or expenditure."
                );

                const expenditureColumns = [
                    { title: "Expenditure Category", weight: 34 },
                    { title: "Gross Amount", weight: 16, align: "right" },
                    { title: "Reversals", weight: 16, align: "right" },
                    { title: "Net Amount", weight: 16, align: "right" },
                    { title: "Original Postings", weight: 9, align: "right" },
                    { title: "Reversal Count", weight: 9, align: "right" }
                ];

                const expenditureRecords =
                    reversalAnalysis.expenditureBreakdown.map(
                        record => ({
                            values: [
                                record.category,
                                money(record.grossAmount),
                                money(record.reversalAmount),
                                money(record.netAmount),
                                record.transactionCount,
                                record.reversalCount
                            ]
                        })
                    );

                expenditureRecords.push({
                    values: [
                        "TOTAL",
                        money(s.grossExpenditure),
                        money(s.expenditureReversals),
                        money(s.netExpenditure),
                        reversalAnalysis.expenditureBreakdown.reduce(
                            (sum, item) => sum + item.transactionCount, 0
                        ),
                        reversalAnalysis.expenditureBreakdown.reduce(
                            (sum, item) => sum + item.reversalCount, 0
                        )
                    ],
                    total: true
                });

                analyticalTable(
                    "EXPENDITURE ANALYSIS",
                    expenditureColumns,
                    expenditureRecords
                );

                if (!reversalAnalysis.expenditureBreakdown.length) {
                    analyticalNote(
                        "No expenditure movements recorded within this reporting period."
                    );
                }

                analyticalNote(
                    "Net expenditure may be negative when earlier expenditure postings are reversed within the selected reporting period."
                );

                const bankColumns = [
                    { title: "Bank Account", weight: 23 },
                    { title: "Gross Withdrawals", weight: 11, align: "right" },
                    { title: "Withdrawal Reversals", weight: 11, align: "right" },
                    { title: "Net Withdrawals", weight: 11, align: "right" },
                    { title: "Gross Returns", weight: 11, align: "right" },
                    { title: "Return Reversals", weight: 11, align: "right" },
                    { title: "Net Returns", weight: 11, align: "right" },
                    { title: "Adjusted Net Funding", weight: 11, align: "right" }
                ];

                const bankRecords =
                    reversalAnalysis.bankBreakdown.map(
                        record => ({
                            values: [
                                record.bank,
                                money(record.grossWithdrawals),
                                money(record.withdrawalReversals),
                                money(record.netWithdrawals),
                                money(record.grossReturns),
                                money(record.returnReversals),
                                money(record.netReturns),
                                money(record.adjustedNetFunding)
                            ]
                        })
                    );

                bankRecords.push({
                    values: [
                        "TOTAL",
                        money(s.grossWithdrawals),
                        money(s.withdrawalReversals),
                        money(s.netWithdrawals),
                        money(s.grossReturns),
                        money(s.returnReversals),
                        money(s.netReturns),
                        money(s.adjustedNetBankFunding)
                    ],
                    total: true
                });

                analyticalTable(
                    "BANK MOVEMENT ANALYSIS",
                    bankColumns,
                    bankRecords
                );

                if (!reversalAnalysis.bankBreakdown.length) {
                    analyticalNote(
                        "No bank movements recorded within this reporting period."
                    );
                }

                analyticalNote(
                    "Accounting reversals do not independently establish that physical cash or bank funds have moved."
                );
            }

            function renderReversalRegister() {
                const reversals = report.transactions.filter(
                    record => record.transaction_type === "reversal"
                );

                if (
                    reversals.length !==
                    financialSummary.reversalCount
                ) {
                    throw new Error(
                        "PDF Reversal Register count mismatch."
                    );
                }

                const registerColumns = [
                    {
                        title: "Posting Date",
                        weight: 9
                    },
                    {
                        title: "Reversal Reference / Journal",
                        weight: 18
                    },
                    {
                        title: "Original Transaction / Journal",
                        weight: 21
                    },
                    {
                        title: "Category / Bank",
                        weight: 12
                    },
                    {
                        title: "Original Amount",
                        weight: 10,
                        align: "right"
                    },
                    {
                        title: "Cash In",
                        weight: 10,
                        align: "right"
                    },
                    {
                        title: "Cash Out",
                        weight: 10,
                        align: "right"
                    },
                    {
                        title: "Net Adjustment",
                        weight: 10,
                        align: "right"
                    }
                ];

                const registerRecords = reversals.map(record => ({
                    values: [
                        formatDate(record.transaction_date),

                        [
                            record.reference_no,
                            `Journal: ${record.journal_id}`
                        ].join("\n"),

                        [
                            record.original_transaction_reference,
                            formatDate(
                                record.original_transaction_date
                            ),
                            labels[
                                record.original_transaction_type
                            ] || record.original_transaction_type,
                            `Journal: ${record.original_journal_id}`
                        ].join("\n"),

                        record.original_category_name ||
                            record.original_bank_account ||
                            "-",

                        money(record.original_transaction_amount),

                        money(record.cash_in),

                        money(record.cash_out),

                        money(
                            fromKobo(
                                toKobo(record.cash_in) -
                                toKobo(record.cash_out)
                            )
                        )
                    ]
                }));

                const originalAmountTotal = reversals.reduce(
                    (total, record) =>
                        total +
                        toKobo(record.original_transaction_amount),
                    0n
                );

                registerRecords.push({
                    values: [
                        "TOTAL",
                        `${reversals.length} posted reversals`,
                        "-",
                        "-",
                        money(fromKobo(originalAmountTotal)),
                        money(financialSummary.reversalCashIn),
                        money(financialSummary.reversalCashOut),
                        money(
                            financialSummary.netReversalCashMovement
                        )
                    ],
                    total: true
                });

                y += 8;

                analyticalTable(
                    "ACCOUNTING REVERSAL REGISTER",
                    registerColumns,
                    registerRecords
                );

                if (reversals.length === 0) {
                    analyticalNote(
                        "No posted reversals recorded within this reporting period."
                    );
                }

                analyticalNote(
                    "This register includes posted accounting reversals only. Pending and rejected reversal requests are excluded."
                );

                analyticalNote(
                    "Original accounting entries remain preserved. Reversals are recognised on their accounting posting dates."
                );
            }

            function renderExecutiveReview() {
                const counts = {
                    reviewed: 0,
                    pending: 0,
                    queried: 0,
                    unclassified: 0
                };

                for (const record of report.transactions) {
                    const status = String(
                        record.review_status || ""
                    ).toLowerCase();

                    if (
                        status === "reviewed" ||
                        status === "pending" ||
                        status === "queried"
                    ) {
                        counts[status]++;
                    } else {
                        counts.unclassified++;
                    }
                }

                const total = Object.values(counts).reduce(
                    (sum, count) => sum + count,
                    0
                );

                if (total !== financialSummary.transactionCount) {
                    throw new Error(
                        "Executive review count mismatch."
                    );
                }

                function percentage(count) {
                    if (total === 0) {
                        return "N/A";
                    }

                    return (
                        (count / total) * 100
                    ).toFixed(2) + "%";
                }

                const reviewColumns = [
                    {
                        title: "Review Status",
                        weight: 25
                    },
                    {
                        title: "Ledger Movements",
                        weight: 15,
                        align: "right"
                    },
                    {
                        title: "Percentage",
                        weight: 15,
                        align: "right"
                    },
                    {
                        title: "Interpretation",
                        weight: 45
                    }
                ];

                const reviewRecords = [
                    {
                        values: [
                            "Reviewed",
                            counts.reviewed,
                            percentage(counts.reviewed),
                            "Entries marked as reviewed"
                        ]
                    },
                    {
                        values: [
                            "Pending",
                            counts.pending,
                            percentage(counts.pending),
                            "Entries awaiting executive review"
                        ]
                    },
                    {
                        values: [
                            "Queried",
                            counts.queried,
                            percentage(counts.queried),
                            "Entries requiring clarification"
                        ]
                    },
                    {
                        values: [
                            "Unclassified",
                            counts.unclassified,
                            percentage(counts.unclassified),
                            "Entries without a recognised review status"
                        ]
                    },
                    {
                        values: [
                            "TOTAL",
                            total,
                            total === 0 ? "N/A" : "100.00%",
                            "All ledger movements in reporting period"
                        ],
                        total: true
                    }
                ];

                analyticalTable(
                    "EXECUTIVE REVIEW SUMMARY",
                    reviewColumns,
                    reviewRecords
                );

                analyticalNote(
                    `Review completion rate: ${percentage(counts.reviewed)}.`
                );

                analyticalNote(
                    "Review statuses reflect the latest recorded status at report retrieval. They do not establish historical review status as of the reporting end date."
                );

                analyticalNote(
                    "Executive review is distinct from reversal authorization and physical cash reconciliation."
                );
            }

            heading();
            summary();
            tableHeader();

            row([
                formatDate(report.startDate),
                "-",
                "Opening Balance",
                "-",
                "-",
                "-",
                money(report.openingBalance),
                "-"
            ], { bold: true, shaded: true });

            for (const record of report.transactions) {
                const isReversal =
                    record.transaction_type === "reversal";

                    // PDF accounting traceability
                const accountingLabels = {
                    original: "Original Entry",
                    reversed: "Reversed",
                    reversal_entry: "Reversal Entry",
                    unverified_link: "Unverified Link",
                    other_entry: "Other Ledger Entry"
                };

                const accountingDetails = [
                    `Accounting status: ${
                        accountingLabels[record.accounting_status] ||
                        "Unavailable"
                    }`,
                    `Status as of: ${
                        formatDate(
                            record.accounting_status_as_of ||
                            report.endDate
                        )
                    }`,
                    record.linked_reversal_reference
                        ? `Linked reversal: ${record.linked_reversal_reference}`
                        : null,
                    record.linked_reversal_date
                        ? `Reversal posting date: ${formatDate(record.linked_reversal_date)}`
                        : null,
                    record.reversal_posted_after_period
                        ? "Reversal posted after reporting period"
                        : null,
                    record.accounting_status === "unverified_link"
                        ? "Accounting linkage requires verification"
                        : null
                ].filter(Boolean);

                const particulars = [
                    ...accountingDetails,
                    labels[record.transaction_type] ||
                        record.source_type,
                    record.description,
                    record.counterparty,

                    isReversal
                        ? `Original reference: ${record.original_transaction_reference}`
                        : null,

                    isReversal
                        ? `Original date: ${formatDate(record.original_transaction_date)}`
                        : null,

                    isReversal
                        ? `Original type: ${labels[record.original_transaction_type] || record.original_transaction_type}`
                        : null

                ].filter(Boolean).join("\n");

                const status = String(
                    record.review_status || "-"
                );

                row([
                    formatDate(record.transaction_date),
                    record.reference_no,
                    particulars,
                    record.original_category_name ||
                        record.original_bank_account ||
                        record.category_name ||
                        record.bank_account || "-",
                    money(record.cash_in),
                    money(record.cash_out),
                    money(record.running_balance),
                    status.charAt(0).toUpperCase() +
                        status.slice(1)
                ]);
            }

            row([
                "-",
                "-",
                "TOTALS / CLOSING BALANCE",
                "-",
                money(report.totalCashIn),
                money(report.totalCashOut),
                money(report.closingBalance),
                "-"
            ], { bold: true, shaded: true });

            renderFinancialAnalysis();
            renderReversalRegister();
            renderExecutiveReview();

            const certificationNotes = [
                `Accounting entries: ${financialSummary.transactionCount} | Posted reversals: ${financialSummary.reversalCount}`,

                "Bank withdrawals and returns are transfers, not income or expenditure.",

                "Accounting status is determined as of the reporting end date. Reversals are recognised on their posting dates. Later reversals do not alter historical balances. Executive review status reflects the latest recorded status. Signature fields do not imply automatic approval."
            ];

            doc.font("Helvetica").fontSize(8);

            const certificationHeight =
                certificationNotes.reduce(
                    (total, message) =>
                        total + doc.heightOfString(
                            message,
                            { width, lineGap: 1 }
                        ) + 4,
                    0
                ) + 80;

            if (y + certificationHeight > bottom) {
                newPage(false);
            }

            if (y + certificationHeight > bottom) {
                throw new Error(
                    "Certification block exceeds printable page height."
                );
            }

            y += 8;

            for (const message of certificationNotes) {
                doc.font("Helvetica")
                    .fontSize(8)
                    .fillColor(DARK);

                const noteHeight = doc.heightOfString(
                    message,
                    { width, lineGap: 1 }
                );

                doc.text(message, left, y, {
                    width,
                    lineGap: 1
                });

                y += noteHeight + 4;
            }

            y += 26;

            const roles = [
                ["Treasurer", "Prepared by"],
                ["Financial Secretary", "Reviewed by"],
                ["President", "Approved by"]
            ];

            const signatureWidth = width / 3;

            roles.forEach(([role, label], index) => {
                const x = left + index * signatureWidth;

                doc.moveTo(x + 22, y)
                    .lineTo(x + signatureWidth - 22, y)
                    .strokeColor(DARK)
                    .lineWidth(0.6)
                    .stroke();

                doc.font("Helvetica-Bold")
                    .fontSize(9)
                    .text(role, x, y + 5, {
                        width: signatureWidth,
                        align: "center"
                    });

                doc.font("Helvetica")
                    .fontSize(8)
                    .text(label, x, y + 17, {
                        width: signatureWidth,
                        align: "center"
                    });

                doc.text(
                    "Date: __________________",
                    x, y + 29,
                    {
                        width: signatureWidth,
                        align: "center"
                    }
                );
            });

            const pages = doc.bufferedPageRange();

for (let index = 0; index < pages.count; index++) {
    doc.switchToPage(pages.start + index);

    const originalBottomMargin = doc.page.margins.bottom;

    try {
        // Prevent footer text from triggering automatic pagination.
        doc.page.margins.bottom = 0;

        const footerY = doc.page.height - 30;

        doc.moveTo(left, footerY - 6)
            .lineTo(left + width, footerY - 6)
            .strokeColor(BORDER)
            .lineWidth(0.5)
            .stroke();

        doc.font("Helvetica")
            .fontSize(7)
            .fillColor("#555555");

        doc.text(
            `Report: ${reference}`,
            left,
            footerY,
            {
                lineBreak: false
            }
        );

        doc.text(
            `Generated: ${generatedAt} WAT`,
            left,
            footerY + 10,
            {
                lineBreak: false
            }
        );

        const pageLabel =
            `Page ${index + 1} of ${pages.count}`;

        const pageLabelWidth =
            doc.widthOfString(pageLabel);

        doc.text(
            pageLabel,
            left + width - pageLabelWidth,
            footerY,
            {
                lineBreak: false
            }
        );

        // Development-only watermark.
        if (
            process.env.COOPERATIVE_ENV === "development"
        ) {
            const watermark =
                "DEVELOPMENT - NOT OFFICIAL";

            doc.save();

            doc.font("Helvetica-Bold")
                .fontSize(38)
                .fillColor("#777777")
                .fillOpacity(0.09);

            const watermarkWidth =
                doc.widthOfString(watermark);

            const centerX = doc.page.width / 2;
            const centerY = doc.page.height / 2;

            doc.rotate(-25, {
                origin: [centerX, centerY]
            });

            doc.text(
                watermark,
                centerX - watermarkWidth / 2,
                centerY - 19,
                {
                    lineBreak: false
                }
            );

            doc.restore();
        }

    } finally {
        doc.page.margins.bottom =
            originalBottomMargin;
    }
}

const finalPages = doc.bufferedPageRange();

if (finalPages.count !== pages.count) {
    throw new Error(
        "Unexpected pagination during PDF footer rendering."
    );
}

            doc.end();

        } catch (error) {
            doc.destroy();
            reject(error);
        }
    });
}

module.exports = { generateTreasuryCashBookPdf };
