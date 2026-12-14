import "./ReversalBankAnalysis.css";

function toKobo(value) {
    const text = String(value);

    if (!/^-?\d+(\.\d{1,2})?$/.test(text)) {
        throw new Error("Invalid bank analysis amount");
    }

    const negative = text.startsWith("-");
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ""] = unsigned.split(".");

    const amount =
        BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));

    return negative ? -amount : amount;
}

function money(value) {
    const amount = toKobo(value);
    const negative = amount < 0n;
    const absolute = negative ? -amount : amount;

    const whole = (absolute / 100n).toLocaleString("en-NG");
    const fraction = String(absolute % 100n).padStart(2, "0");

    return `${negative ? "-" : ""}₦${whole}.${fraction}`;
}

function absolute(value) {
    return value < 0n ? -value : value;
}

function amountClass(value, reversal = false) {
    if (toKobo(value) < 0n) {
        return "rba-negative";
    }

    return reversal ? "rba-reversal" : "";
}

function Metric({ label, value, tone = "" }) {
    const negative = toKobo(value) < 0n;

    return (
        <div className={`rba-metric ${negative ? "rba-warning" : tone}`}>
            <span>{label}</span>
            <strong>{money(value)}</strong>
        </div>
    );
}

function ComparisonBar({ label, value, maximum, tone }) {
    const amount = toKobo(value);

    const width = maximum > 0n
        ? Number(absolute(amount) * 10000n / maximum) / 100
        : 0;

    const style = amount < 0n ? "negative" : tone;

    return (
        <div className="rba-bar-row">
            <span>{label}</span>

            <div className="rba-bar-track">
                <div
                    className={`rba-bar-fill ${style}`}
                    style={{ width: `${width}%` }}
                />
            </div>

            <strong className={amountClass(value)}>
                {money(value)}
            </strong>
        </div>
    );
}

export default function ReversalBankAnalysis({ analysis }) {
    if (
        !analysis ||
        analysis.reconciled !== true ||
        !analysis.summary ||
        !Array.isArray(analysis.bankBreakdown)
    ) {
        return (
            <p role="alert" className="rba-notice">
                Reconciled bank movement analysis is unavailable.
            </p>
        );
    }

    const summary = analysis.summary;
    const records = analysis.bankBreakdown;

    const fields = [
        "grossWithdrawals",
        "withdrawalReversals",
        "netWithdrawals",
        "grossReturns",
        "returnReversals",
        "netReturns",
        "adjustedNetFunding"
    ];

    const maximum = records.reduce((largest, record) => {
        return fields.reduce((current, field) => {
            const amount = absolute(toKobo(record[field]));
            return amount > current ? amount : current;
        }, largest);
    }, 0n);

    const originalCount = records.reduce(
        (total, record) => total + record.transactionCount,
        0
    );

    const reversalCount = records.reduce(
        (total, record) => total + record.reversalCount,
        0
    );

    const hasNegative = records.some(record =>
        toKobo(record.netWithdrawals) < 0n ||
        toKobo(record.netReturns) < 0n ||
        toKobo(record.adjustedNetFunding) < 0n
    );

    return (
        <section className="rba-section">
            <div className="rba-heading">
                <h3>Reversal-Aware Bank Movement Analysis</h3>
                <p>
                    Original bank transfers, approved reversals
                    and adjusted Treasury funding.
                </p>
            </div>

            <div className="rba-metrics">
                <Metric
                    label="Gross Bank Withdrawals"
                    value={summary.grossWithdrawals}
                    tone="rba-gross"
                />

                <Metric
                    label="Withdrawal Reversals"
                    value={summary.withdrawalReversals}
                    tone="rba-warning"
                />

                <Metric
                    label="Net Bank Withdrawals"
                    value={summary.netWithdrawals}
                    tone="rba-positive"
                />

                <Metric
                    label="Gross Bank Returns"
                    value={summary.grossReturns}
                    tone="rba-gross"
                />

                <Metric
                    label="Bank Return Reversals"
                    value={summary.returnReversals}
                    tone="rba-warning"
                />

                <Metric
                    label="Net Bank Returns"
                    value={summary.netReturns}
                    tone="rba-positive"
                />
            </div>

            <h4>Adjusted Bank Funding Position</h4>

            <div className="rba-metrics">
                <Metric
                    label="Gross Net Bank Funding"
                    value={summary.grossNetBankFunding}
                    tone="rba-gross"
                />

                <Metric
                    label="Accounting Reversal Adjustment"
                    value={summary.bankFundingAdjustment}
                    tone="rba-warning"
                />

                <Metric
                    label="Adjusted Net Bank Funding"
                    value={summary.adjustedNetBankFunding}
                    tone="rba-positive"
                />
            </div>

            <h4>Bank Account Breakdown</h4>

            <div className="analysis-table-scroll">
                <table className="analysis-table rba-table">
                    <thead>
                        <tr>
                            <th>Bank Account</th>
                            <th>Gross Withdrawals</th>
                            <th>Withdrawal Reversals</th>
                            <th>Net Withdrawals</th>
                            <th>Gross Returns</th>
                            <th>Return Reversals</th>
                            <th>Net Returns</th>
                            <th>Adjusted Funding</th>
                            <th>Postings</th>
                            <th>Reversals</th>
                        </tr>
                    </thead>

                    <tbody>
                        {records.map(record => (
                            <tr key={record.bank}>
                                <td>{record.bank}</td>

                                {fields.map(field => (
                                    <td
                                        key={field}
                                        className={amountClass(
                                            record[field],
                                            field.endsWith("Reversals")
                                        )}
                                    >
                                        {money(record[field])}
                                    </td>
                                ))}

                                <td>{record.transactionCount}</td>
                                <td>{record.reversalCount}</td>
                            </tr>
                        ))}

                        {!records.length && (
                            <tr>
                                <td colSpan="10">
                                    No bank movements recorded
                                    in this reporting period.
                                </td>
                            </tr>
                        )}
                    </tbody>

                    <tfoot>
                        <tr>
                            <th>Total</th>
                            <th>{money(summary.grossWithdrawals)}</th>
                            <th>{money(summary.withdrawalReversals)}</th>
                            <th>{money(summary.netWithdrawals)}</th>
                            <th>{money(summary.grossReturns)}</th>
                            <th>{money(summary.returnReversals)}</th>
                            <th>{money(summary.netReturns)}</th>
                            <th>{money(summary.adjustedNetBankFunding)}</th>
                            <th>{originalCount}</th>
                            <th>{reversalCount}</th>
                        </tr>
                    </tfoot>
                </table>
            </div>

            {records.length > 0 && (
                <>
                    <h4>Comparative Bank Movement Analysis</h4>

                    <p className="rba-caption">
                        All bars use the same monetary scale.
                        Bar lengths represent absolute amounts;
                        signed labels indicate financial direction.
                    </p>

                    <div className="rba-chart-grid">
                        {records.map(record => (
                            <div
                                className="rba-chart"
                                key={record.bank}
                            >
                                <h5>{record.bank}</h5>

                                <ComparisonBar
                                    label="Gross withdrawals"
                                    value={record.grossWithdrawals}
                                    maximum={maximum}
                                    tone="gross"
                                />

                                <ComparisonBar
                                    label="Withdrawal reversals"
                                    value={record.withdrawalReversals}
                                    maximum={maximum}
                                    tone="reversal"
                                />

                                <ComparisonBar
                                    label="Net withdrawals"
                                    value={record.netWithdrawals}
                                    maximum={maximum}
                                    tone="net"
                                />

                                <ComparisonBar
                                    label="Gross returns"
                                    value={record.grossReturns}
                                    maximum={maximum}
                                    tone="gross"
                                />

                                <ComparisonBar
                                    label="Return reversals"
                                    value={record.returnReversals}
                                    maximum={maximum}
                                    tone="reversal"
                                />

                                <ComparisonBar
                                    label="Net returns"
                                    value={record.netReturns}
                                    maximum={maximum}
                                    tone="net"
                                />

                                <ComparisonBar
                                    label="Adjusted funding"
                                    value={record.adjustedNetFunding}
                                    maximum={maximum}
                                    tone="net"
                                />
                            </div>
                        ))}
                    </div>
                </>
            )}

            {hasNegative && (
                <div className="rba-notice">
                    <strong>Negative bank movement adjustments</strong>
                    <p>
                        Negative net withdrawals or returns may arise
                        when transfers from an earlier reporting period
                        are reversed. Negative adjusted funding indicates
                        a net reduction in Treasury funding for the
                        selected period.
                    </p>
                </div>
            )}

            <p className="rba-caption">
                Bank withdrawals and returns are internal transfers,
                not income or expenditure. Accounting reversals are
                recognised on their posting dates and do not, by
                themselves, establish that physical cash or bank funds
                have moved.
            </p>
        </section>
    );
}
