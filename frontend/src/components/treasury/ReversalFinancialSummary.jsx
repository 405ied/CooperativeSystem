import "./ReversalFinancialSummary.css";

function money(value) {
    if (
        typeof value !== "string" ||
        !/^-?\d+\.\d{2}$/.test(value)
    ) {
        return "Unavailable";
    }

    const negative = value.startsWith("-");
    const unsigned = negative ? value.slice(1) : value;
    const [whole, fraction] = unsigned.split(".");

    return `${negative ? "-" : ""}\u20A6${BigInt(whole).toLocaleString("en-NG")}.${fraction}`;
}

function isNegative(value) {
    return String(value).startsWith("-");
}

function SummaryCard({
    label,
    value,
    description,
    tone = ""
}) {
    return (
        <div className={`rfs-card ${tone}`}>
            <span className="rfs-label">{label}</span>
            <strong>{money(value)}</strong>
            <small>{description}</small>
        </div>
    );
}

function FinancialMovementTable({ summary }) {
    const rows = [
        {
            label: "Bank Withdrawals",
            gross: summary.grossWithdrawals,
            reversed: summary.withdrawalReversals,
            net: summary.netWithdrawals
        },
        {
            label: "Treasury Expenditure",
            gross: summary.grossExpenditure,
            reversed: summary.expenditureReversals,
            net: summary.netExpenditure
        },
        {
            label: "Cash Returned to Bank",
            gross: summary.grossReturns,
            reversed: summary.returnReversals,
            net: summary.netReturns
        }
    ];

    return (
        <div className="rfs-panel">
            <h3>Financial Movement Analysis</h3>

            <p>
                Original postings, approved reversals and
                adjusted financial movements within the
                selected reporting period.
            </p>

            <div className="rfs-table-scroll">
                <table className="rfs-table">
                    <thead>
                        <tr>
                            <th>Financial Movement</th>
                            <th>Gross Amount</th>
                            <th>Reversals</th>
                            <th>Net Amount</th>
                        </tr>
                    </thead>

                    <tbody>
                        {rows.map(row => (
                            <tr key={row.label}>
                                <th scope="row">{row.label}</th>
                                <td>{money(row.gross)}</td>
                                <td className="rfs-reversal-value">
                                    {money(row.reversed)}
                                </td>
                                <td className={
                                    isNegative(row.net)
                                        ? "rfs-negative-value"
                                        : "rfs-net-value"
                                }>
                                    {money(row.net)}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

export default function ReversalFinancialSummary({
    analysis
}) {
    if (!analysis?.summary || analysis.reconciled !== true) {
        return (
            <div className="rfs-error" role="alert">
                Reversal-aware financial analysis is unavailable
                or has not reconciled with the Cash Book.
                Please regenerate the report.
            </div>
        );
    }

    const summary = analysis.summary;

    const requiredAmounts = [
        "openingBalance",
        "closingBalance",
        "adjustedNetBankFunding",
        "netExpenditure",
        "grossWithdrawals",
        "withdrawalReversals",
        "netWithdrawals",
        "grossExpenditure",
        "expenditureReversals",
        "grossReturns",
        "returnReversals",
        "netReturns",
        "reversalCashIn",
        "reversalCashOut",
        "netReversalCashMovement",
        "totalCashIn",
        "totalCashOut"
    ];

    const invalidAmounts = requiredAmounts.some(
        field =>
            typeof summary[field] !== "string" ||
            !/^-?\d+\.\d{2}$/.test(summary[field])
    );

    if (
        invalidAmounts ||
        !Number.isSafeInteger(summary.reversalCount) ||
        summary.reversalCount < 0 ||
        !Number.isSafeInteger(summary.transactionCount) ||
        summary.transactionCount < summary.reversalCount
    ) {
        return (
            <div className="rfs-error" role="alert">
                The financial analysis response is incomplete
                or invalid. Financial indicators cannot be
                displayed safely.
            </div>
        );
    }

    const hasNegativeNet = [
        summary.netWithdrawals,
        summary.netExpenditure,
        summary.netReturns,
        summary.adjustedNetBankFunding
    ].some(isNegative);

    return (
        <section className="rfs-container">
            <div className="rfs-heading">
                <div>
                    <h3>Executive Financial Summary</h3>
                    <p>
                        Financial position after approved
                        accounting reversals.
                    </p>
                </div>

                
            </div>

            <div className="rfs-primary-grid">
                <SummaryCard
                    label="Opening Cash Balance"
                    value={summary.openingBalance}
                    description="Balance brought forward"
                />

                <SummaryCard
                    label="Adjusted Net Bank Funding"
                    value={summary.adjustedNetBankFunding}
                    description="Net withdrawals less net bank returns"
                    tone={
                        isNegative(summary.adjustedNetBankFunding)
                            ? "correction"
                            : "funding"
                    }
                />

                <SummaryCard
                    label="Net Expenditure"
                    value={summary.netExpenditure}
                    description="Gross expenditure less reversals"
                    tone={
                        isNegative(summary.netExpenditure)
                            ? "correction"
                            : "expenditure"
                    }
                />

                <SummaryCard
                    label="Closing Cash Balance"
                    value={summary.closingBalance}
                    description="Ledger balance at reporting end date"
                    tone={
                        isNegative(summary.closingBalance)
                            ? "invalid-balance"
                            : "closing"
                    }
                />
            </div>

            <FinancialMovementTable summary={summary} />

            <div className="rfs-panel">
                <h3>Accounting Reversal Summary</h3>

                <p>
                    {summary.reversalCount} posted reversal(s)
                    across {summary.transactionCount} recorded
                    ledger movement(s).
                </p>

                <div className="rfs-secondary-grid">
                    <SummaryCard
                        label="Reversal Cash Inflows"
                        value={summary.reversalCashIn}
                        description="Reversal-related cash ledger debits"
                        tone="correction"
                    />

                    <SummaryCard
                        label="Reversal Cash Outflows"
                        value={summary.reversalCashOut}
                        description="Reversal-related cash ledger credits"
                        tone="correction"
                    />

                    <SummaryCard
                        label="Net Reversal Movement"
                        value={summary.netReversalCashMovement}
                        description="Combined effect on the cash ledger"
                    />
                </div>

                {summary.reversalCount === 0 && (
                    <p className="rfs-empty">
                        No posted reversals in this reporting period.
                    </p>
                )}
            </div>

            <div className="rfs-panel">
                <h3>Cash Book Control Totals</h3>

                <div className="rfs-secondary-grid">
                    <SummaryCard
                        label="Total Cash In"
                        value={summary.totalCashIn}
                        description="All recorded cash ledger inflows"
                    />

                    <SummaryCard
                        label="Total Cash Out"
                        value={summary.totalCashOut}
                        description="All recorded cash ledger outflows"
                    />

                    <SummaryCard
                        label="Closing Cash"
                        value={summary.closingBalance}
                        description="Opening balance plus inflows less outflows"
                    />
                </div>
            </div>

            {hasNegativeNet && (
                <div className="rfs-warning" role="status">
                    <strong>Accounting adjustment notice</strong>

                    <p>
                        Negative net financial movements can arise
                        when transactions from earlier reporting
                        periods are reversed. Negative expenditure
                        is not revenue, and these adjustments do
                        not necessarily represent new physical
                        cash movements.
                    </p>
                </div>
            )}

            <div className="rfs-note">
                Reversals are recognised on their accounting
                posting dates. Earlier reporting periods are
                not retrospectively changed. Agreement with
                the Cash Book does not establish that physical
                cash has been independently verified.
            </div>
        </section>
    );
}