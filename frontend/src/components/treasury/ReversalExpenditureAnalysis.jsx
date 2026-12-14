import "./ReversalExpenditureAnalysis.css";

const amountPattern = /^-?\d+\.\d{2}$/;

function validAmount(value) {
    return typeof value === "string" &&
        amountPattern.test(value);
}

function kobo(value) {
    return BigInt(value.replace(".", ""));
}

function money(value) {
    if (!validAmount(value)) return "Unavailable";

    const negative = value.startsWith("-");
    const unsigned = negative ? value.slice(1) : value;
    const [whole, fraction] = unsigned.split(".");

    return `${negative ? "-" : ""}\u20A6${BigInt(whole).toLocaleString("en-NG")}.${fraction}`;
}

function absolute(value) {
    return value < 0n ? -value : value;
}

function validCount(value) {
    return Number.isSafeInteger(value) && value >= 0;
}

function validateAnalysis(analysis) {
    if (
        analysis?.reconciled !== true ||
        !analysis.summary ||
        !Array.isArray(analysis.expenditureBreakdown)
    ) {
        return false;
    }

    const summary = analysis.summary;

    if (
        ![
            summary.grossExpenditure,
            summary.expenditureReversals,
            summary.netExpenditure
        ].every(validAmount)
    ) {
        return false;
    }

    let gross = 0n;
    let reversed = 0n;
    let net = 0n;

    const categories = new Set();

    for (const record of analysis.expenditureBreakdown) {
        if (
            !record ||
            typeof record.category !== "string" ||
            !record.category.trim() ||
            categories.has(record.category) ||
            ![
                record.grossAmount,
                record.reversalAmount,
                record.netAmount
            ].every(validAmount) ||
            !validCount(record.transactionCount) ||
            !validCount(record.reversalCount)
        ) {
            return false;
        }

        categories.add(record.category);

        const g = kobo(record.grossAmount);
        const r = kobo(record.reversalAmount);
        const n = kobo(record.netAmount);

        if (g < 0n || r < 0n || g - r !== n) {
            return false;
        }

        gross += g;
        reversed += r;
        net += n;
    }

    return (
        gross === kobo(summary.grossExpenditure) &&
        reversed === kobo(summary.expenditureReversals) &&
        net === kobo(summary.netExpenditure)
    );
}

function ComparisonBar({ label, value, maximum, tone }) {
    const amount = kobo(value);

    const width = maximum === 0n
        ? 0
        : Number(
            absolute(amount) * 10000n / maximum
        ) / 100;

    return (
        <div className="rea-bar-row">
            <span className="rea-bar-label">
                {label}
            </span>

            <div
                className="rea-bar-track"
                aria-hidden="true"
            >
                <div
                    className={`rea-bar-fill ${tone}`}
                    style={{ width: `${width}%` }}
                />
            </div>

            <strong className={
                amount < 0n ? "rea-negative" : ""
            }>
                {money(value)}
            </strong>
        </div>
    );
}

export default function ReversalExpenditureAnalysis({
    analysis
}) {
    if (!validateAnalysis(analysis)) {
        return (
            <div className="rea-error" role="alert">
                Expenditure analysis is unavailable or
                does not agree with the financial control
                totals. Please regenerate the report.
            </div>
        );
    }

    const summary = analysis.summary;

    const records = [
        ...analysis.expenditureBreakdown
    ].sort((a, b) => {
        const first = absolute(kobo(a.netAmount));
        const second = absolute(kobo(b.netAmount));

        if (first !== second) {
            return first > second ? -1 : 1;
        }

        const grossA = kobo(a.grossAmount);
        const grossB = kobo(b.grossAmount);

        if (grossA !== grossB) {
            return grossA > grossB ? -1 : 1;
        }

        return a.category.localeCompare(b.category);
    });

    if (!records.length) {
        return (
            <div className="rea-empty">
                No expenditure or expenditure reversals
                recorded for this reporting period.
            </div>
        );
    }

    let maximum = 0n;

    for (const record of records) {
        for (const value of [
            record.grossAmount,
            record.reversalAmount,
            record.netAmount
        ]) {
            const magnitude = absolute(kobo(value));

            if (magnitude > maximum) {
                maximum = magnitude;
            }
        }
    }

    const transactionCount = records.reduce(
        (sum, record) => sum + record.transactionCount,
        0
    );

    const reversalCount = records.reduce(
        (sum, record) => sum + record.reversalCount,
        0
    );

    const hasNegative = records.some(
        record => kobo(record.netAmount) < 0n
    );

    return (
        <div className="rea-container">

            <div className="rea-summary">
                <div>
                    <span>Gross Expenditure</span>
                    <strong>
                        {money(summary.grossExpenditure)}
                    </strong>
                </div>

                <div className="rea-correction">
                    <span>Expenditure Reversals</span>
                    <strong>
                        {money(summary.expenditureReversals)}
                    </strong>
                </div>

                <div className={
                    kobo(summary.netExpenditure) < 0n
                        ? "rea-correction"
                        : "rea-net"
                }>
                    <span>Net Expenditure</span>
                    <strong>
                        {money(summary.netExpenditure)}
                    </strong>
                </div>
            </div>

            <div className="rea-table-scroll">
                <table className="rea-table">
                    <thead>
                        <tr>
                            <th>Category</th>
                            <th>Gross</th>
                            <th>Reversed</th>
                            <th>Net</th>
                            <th>Postings</th>
                            <th>Reversals</th>
                        </tr>
                    </thead>

                    <tbody>
                        {records.map(record => (
                            <tr key={record.category}>
                                <th scope="row">
                                    {record.category}
                                </th>

                                <td>
                                    {money(record.grossAmount)}
                                </td>

                                <td className="rea-reversal">
                                    {money(record.reversalAmount)}
                                </td>

                                <td className={
                                    kobo(record.netAmount) < 0n
                                        ? "rea-negative"
                                        : "rea-net-value"
                                }>
                                    {money(record.netAmount)}
                                </td>

                                <td>
                                    {record.transactionCount}
                                </td>

                                <td>
                                    {record.reversalCount}
                                </td>
                            </tr>
                        ))}
                    </tbody>

                    <tfoot>
                        <tr>
                            <th scope="row">Total</th>

                            <td>
                                {money(summary.grossExpenditure)}
                            </td>

                            <td>
                                {money(summary.expenditureReversals)}
                            </td>

                            <td>
                                {money(summary.netExpenditure)}
                            </td>

                            <td>{transactionCount}</td>

                            <td>{reversalCount}</td>
                        </tr>
                    </tfoot>
                </table>
            </div>

            <div className="rea-chart-heading">
                <h4>Comparative Expenditure Analysis</h4>

                <p>
                    All bars use the same monetary scale.
                    Bar length represents absolute magnitude;
                    signed labels indicate financial direction.
                </p>
            </div>

            <div className="rea-chart">
                {records.map(record => (
                    <div
                        className="rea-category"
                        key={record.category}
                    >
                        <h5>{record.category}</h5>

                        <ComparisonBar
                            label="Gross"
                            value={record.grossAmount}
                            maximum={maximum}
                            tone="gross"
                        />

                        <ComparisonBar
                            label="Reversed"
                            value={record.reversalAmount}
                            maximum={maximum}
                            tone="reversed"
                        />

                        <ComparisonBar
                            label="Net"
                            value={record.netAmount}
                            maximum={maximum}
                            tone={
                                kobo(record.netAmount) < 0n
                                    ? "negative"
                                    : "net"
                            }
                        />
                    </div>
                ))}
            </div>

            {hasNegative && (
                <div className="rea-notice" role="status">
                    <strong>
                        Prior-period accounting adjustments
                    </strong>

                    <p>
                        Negative net expenditure may occur
                        when expenditure from an earlier
                        reporting period is reversed.
                        Such adjustments are not revenue.
                    </p>
                </div>
            )}

            <p className="rea-footnote">
                Expenditure reversals are recognised on
                their posting dates. Original transactions
                remain in the accounting records.
            </p>

        </div>
    );
}