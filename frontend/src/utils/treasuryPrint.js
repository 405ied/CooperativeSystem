function escapeHtml(value) {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    }[char]));
}

function formatMoney(value) {
    const match = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(
        String(value ?? "")
    );

    if (!match) return "Unavailable";

    const [, sign, whole, fraction = ""] = match;

    return `${sign}NGN ${BigInt(whole).toLocaleString("en-NG")}.${fraction.padEnd(2, "0")}`;
}

function formatDate(value) {
    const date = new Date(`${value}T12:00:00Z`);

    if (Number.isNaN(date.getTime())) {
        return escapeHtml(value);
    }

    return new Intl.DateTimeFormat("en-GB", {
        day: "2-digit",
        month: "short",
        year: "numeric",
        timeZone: "Africa/Lagos"
    }).format(date);
}

const transactionLabels = {
    bank_withdrawal: "Bank Withdrawal",
    expense: "Expenditure",
    bank_return: "Bank Return",
    cash_receipt: "Cash Receipt",
    opening_balance: "Opening Balance",
    reversal: "Reversal"
};

const accountingStatusLabels = {
    original: "Original",
    reversed: "Reversed",
    reversal_entry: "Reversal Entry",
    other_entry: "Other Entry",
    unverified_link: "Unverified Link"
};

function auditField(label, value) {
    return `
        <div class="audit-field">
            <strong>${escapeHtml(label)}:</strong>
            ${escapeHtml(value ?? "Unavailable")}
        </div>
    `;
}

function auditDate(value) {
    return value ? formatDate(value) : "Unavailable";
}

function renderAccountingTraceability(record) {
    const status = Object.hasOwn(
        accountingStatusLabels,
        record.accounting_status
    )
        ? record.accounting_status
        : "unknown";

    const label =
        accountingStatusLabels[status] ||
        "Status Unavailable";

    const subsequent =
        status === "original" &&
        record.reversal_posted_after_period === true;

    const details = [
        auditField("Transaction ID", record.transaction_id),
        auditField("Journal ID", record.journal_id)
    ];

    if (status === "reversal_entry") {
        details.push(
            auditField(
                "Original reference",
                record.original_transaction_reference
            ),
            auditField(
                "Original transaction date",
                record.original_transaction_date
            ),
            auditField(
                "Original transaction type",
                transactionLabels[
                    record.original_transaction_type
                ] || record.original_transaction_type
            ),
            auditField(
                "Original transaction ID",
                record.reversal_of_transaction_id
            ),
            auditField(
                "Original journal ID",
                record.original_journal_id
            ),
            auditField(
                "Reversal journal ID",
                record.journal_id
            )
        );
    }

    if (status === "reversed" || subsequent) {
        details.push(
            auditField(
                subsequent
                    ? "Subsequent reversal reference"
                    : "Reversal reference",
                record.linked_reversal_reference
            ),
            auditField(
                "Reversal posting date",
                record.linked_reversal_date
            ),
            auditField(
                "Reversal transaction ID",
                record.linked_reversal_transaction_id
            ),
            auditField(
                "Reversal journal ID",
                record.linked_reversal_journal_id
            )
        );
    }

    const notice = subsequent
        ? `
            <div class="audit-notice">
                Subsequently reversed on
                ${auditDate(record.linked_reversal_date)}.
                Outside this reporting period.
            </div>
        `
        : "";

    const warning =
        status === "unverified_link" ||
        status === "unknown"
            ? `
                <div class="audit-warning">
                    Accounting linkage requires verification.
                </div>
            `
            : "";

    return `
        <div class="accounting-audit">
            <div class="audit-status ${status}">
                Accounting status: ${escapeHtml(label)}
            </div>
            ${notice}
            ${warning}
            ${details.join("")}
        </div>
    `;
}

export function printTreasuryCashBook(report) {
    if (!report || !Array.isArray(report.transactions)) {
        throw new Error("Generate a Cash Book report first.");
    }

    const generatedAt = new Intl.DateTimeFormat("en-GB", {
        dateStyle: "medium",
        timeStyle: "medium",
        timeZone: "Africa/Lagos"
    }).format(new Date());

    const rows = report.transactions.map(record => `
        <tr>
            <td>${formatDate(record.transaction_date)}</td>
            <td class="reference">
                ${escapeHtml(record.reference_no)}
            </td>
            <td>
                <strong>${escapeHtml(
                    transactionLabels[record.transaction_type] ||
                    record.source_type
                )}</strong>
                <div>${escapeHtml(record.description)}</div>
                <div>${escapeHtml(record.counterparty)}</div>
                ${renderAccountingTraceability(record)}
            </td>
            <td>${escapeHtml(
                record.category_name ||
                record.bank_account ||
                "-"
            )}</td>
            <td class="amount">${formatMoney(record.cash_in)}</td>
            <td class="amount">${formatMoney(record.cash_out)}</td>
            <td class="amount">
                ${formatMoney(record.running_balance)}
            </td>
            <td>${escapeHtml(record.review_status || "-")}</td>
        </tr>
    `).join("");

    const printWindow = window.open(
        "",
        "_blank",
        "width=1200,height=850"
    );

    if (!printWindow) {
        throw new Error(
            "Allow pop-ups in your browser to print the report."
        );
    }

    printWindow.opener = null;

    printWindow.document.write(`
        <!DOCTYPE html>
        <html lang="en">
        <head>
            <meta charset="UTF-8">
            <title>Treasurer Cash Book</title>
            <style>
                @page {
                    size: A4 landscape;
                    margin: 12mm;
                }

                * {
                    box-sizing: border-box;
                }

                body {
                    font-family: Arial, sans-serif;
                    font-size: 10px;
                    color: #222;
                    margin: 0;
                }

                .heading {
                    text-align: center;
                    border-bottom: 2px solid #294b35;
                    padding-bottom: 14px;
                    margin-bottom: 16px;
                }

                h1 {
                    font-size: 19px;
                    color: #294b35;
                    margin: 5px 0;
                }

                h2 {
                    font-size: 15px;
                    margin: 8px 0;
                }

                p {
                    margin: 5px 0;
                }

                .summary {
                    display: grid;
                    grid-template-columns: repeat(4, 1fr);
                    gap: 10px;
                    margin: 16px 0;
                    break-inside: avoid;
                }

                .metric {
                    border: 1px solid #aaa;
                    padding: 12px;
                }

                .metric strong {
                    display: block;
                    font-size: 14px;
                    margin-top: 7px;
                }

                table {
                    width: 100%;
                    border-collapse: collapse;
                    table-layout: fixed;
                }

                th, td {
                    border: 1px solid #aaa;
                    padding: 7px;
                    vertical-align: top;
                    overflow-wrap: anywhere;
                }

                th {
                    background: #e7eee8;
                    text-align: left;
                }

                thead {
                    display: table-header-group;
                }

                tfoot {
                    display: table-row-group;
                }

                tr {
                    break-inside: avoid;
                }

                .amount {
                    text-align: right;
                    font-variant-numeric: tabular-nums;
                }

                .reference {
                    font-size: 9px;
                }

                .totals {
                    font-weight: bold;
                    background: #e7eee8;
                }

                .note {
                    margin-top: 15px;
                    line-height: 1.5;
                }

                .signatures {
                    display: grid;
                    grid-template-columns: repeat(3, 1fr);
                    gap: 35px;
                    margin-top: 25px;
                    break-inside: avoid;
                }

                .signature {
                    border-top: 1px solid #333;
                    padding-top: 8px;
                    text-align: center;
                }

                .footer {
                    margin-top: 25px;
                    border-top: 1px solid #aaa;
                    padding-top: 8px;
                    color: #555;
                    font-size: 9px;
                }

                .accounting-audit {
                    margin-top: 5px;
                    padding-top: 4px;
                    border-top: 1px solid #cbd5d1;
                    font-size: 8px;
                    line-height: 1.35;
                    overflow-wrap: anywhere;
                }

                .audit-status {
                    font-weight: bold;
                    margin-bottom: 3px;
                    color: #475569;
                }

                .audit-status.reversed {
                    color: #1e40af;
                }

                .audit-status.reversal_entry {
                    color: #6d28d9;
                }

                .audit-status.unverified_link,
                .audit-status.unknown {
                    color: #991b1b;
                }

                .audit-field {
                    margin-top: 2px;
                }

                .audit-notice {
                    border-left: 2px solid #b45309;
                    padding: 3px 5px;
                    margin: 4px 0;
                    color: #92400e;
                    background: #fffbeb;
                }

                .audit-warning {
                    color: #991b1b;
                    font-weight: bold;
                    margin: 4px 0;
                }

                .development-notice {
                    border: 1px solid #b45309;
                    color: #92400e;
                    text-align: center;
                    font-weight: bold;
                    padding: 6px;
                    margin: 8px 0;
                }

                .empty-notice {
                    padding: 8px;
                    border: 1px solid #aaa;
                    margin-top: 10px;
                }

                @media screen {
                    body {
                        max-width: 1150px;
                        margin: 25px auto;
                        padding: 20px;
                    }
                }
            </style>
        </head>

        <body>
            <div class="heading">
                <h1>
                    NIS Al-Ameen Interest-Free
                    Multipurpose Cooperative Society
                </h1>

                <h2>TREASURER'S CASH BOOK</h2>

                <p>${escapeHtml(report.custodyName)}</p>

                <p>
                    Reporting Period:
                    ${formatDate(report.startDate)}
                    to
                    ${formatDate(report.endDate)}
                </p>
            </div>

            ${["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)
                ? `
                    <div class="development-notice">
                        LOCAL DEVELOPMENT REPORT - NOT FOR OFFICIAL USE
                    </div>
                `
                : ""}

            <div class="summary">
                <div class="metric">
                    Opening Balance
                    <strong>${formatMoney(report.openingBalance)}</strong>
                </div>

                <div class="metric">
                    Total Cash In
                    <strong>${formatMoney(report.totalCashIn)}</strong>
                </div>

                <div class="metric">
                    Total Cash Out
                    <strong>${formatMoney(report.totalCashOut)}</strong>
                </div>

                <div class="metric">
                    Closing Balance
                    <strong>${formatMoney(report.closingBalance)}</strong>
                </div>
            </div>

            <table>
                <colgroup>
                    <col style="width:9%">
                    <col style="width:13%">
                    <col style="width:25%">
                    <col style="width:12%">
                    <col style="width:10%">
                    <col style="width:10%">
                    <col style="width:12%">
                    <col style="width:9%">
                </colgroup>

                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Reference</th>
                        <th>Particulars</th>
                        <th>Category / Bank</th>
                        <th>Cash In</th>
                        <th>Cash Out</th>
                        <th>Running Balance</th>
                        <th>Review Status</th>
                    </tr>
                </thead>

                <tbody>
                    <tr>
                        <td>${formatDate(report.startDate)}</td>
                        <td>-</td>
                        <td>Opening Balance</td>
                        <td>-</td>
                        <td>-</td>
                        <td>-</td>
                        <td class="amount">
                            ${formatMoney(report.openingBalance)}
                        </td>
                        <td>-</td>
                    </tr>

                    ${rows}
                </tbody>

                <tfoot>
                    <tr class="totals">
                        <td colspan="4">Totals / Closing Balance</td>
                        <td class="amount">
                            ${formatMoney(report.totalCashIn)}
                        </td>
                        <td class="amount">
                            ${formatMoney(report.totalCashOut)}
                        </td>
                        <td class="amount">
                            ${formatMoney(report.closingBalance)}
                        </td>
                        <td>-</td>
                    </tr>
                </tfoot>
            </table>

            ${report.transactions.length === 0
                ? `
                    <div class="empty-notice">
                        No cash movements within the selected dates.
                        The opening balance is carried forward.
                    </div>
                `
                : ""}

            <div class="note">
                <p>
                    Accounting status as of:
                    ${formatDate(report.endDate)}.
                    Subsequent reversals are outside the selected
                    reporting period and do not affect its totals.
                </p>
                <p>
                    Accounting entries:
                    ${escapeHtml(report.transactionCount)}
                </p>

                <p>
                    Bank withdrawals and returns represent transfers
                    between custody accounts and bank accounts.
                    They do not constitute income or expenditure.
                </p>

                <p>
                    Executive review statuses are independent of accounting status and reflect the records at the time
                    the report data was retrieved.
                </p>

                <p>
                    Signature fields below are for subsequent
                    certification and do not indicate automatic approval.
                </p>
            </div>

            <div class="signatures">
                <div class="signature">
                    <strong>Treasurer</strong>
                    <p>Prepared by</p>
                    <p>Date: __________________</p>
                </div>

                <div class="signature">
                    <strong>Financial Secretary</strong>
                    <p>Reviewed by</p>
                    <p>Date: __________________</p>
                </div>

                <div class="signature">
                    <strong>President</strong>
                    <p>Approved by</p>
                    <p>Date: __________________</p>
                </div>
            </div>

            <div class="footer">
                Printed: ${escapeHtml(generatedAt)} WAT |
                NIS Al-Ameen Cooperative Management System
            </div>
        </body>
        </html>
    `);

    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
}
