import ReversalBankAnalysis from "./ReversalBankAnalysis";
import { useEffect, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import ReportingPeriodSelector from "./ReportingPeriodSelector";
import ReversalFinancialSummary from "./ReversalFinancialSummary";
import ReversalExpenditureAnalysis from "./ReversalExpenditureAnalysis";
import "./FinancialAnalysis.css";

function todayInNigeria() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function cooperativeMonthStart(today) {
    const [year, month, day] = today.split("-").map(Number);

    const date = new Date(
        Date.UTC(year, day >= 21 ? month - 1 : month - 2, 21)
    );

    return date.toISOString().slice(0, 10);
}

function money(value) {
    const amount = String(value ?? "0.00");

    const negative = amount.startsWith("-");
    const unsigned = negative ? amount.slice(1) : amount;

    const [whole, fraction = "00"] = unsigned.split(".");

    return `${negative ? "-" : ""}â‚¦${BigInt(whole).toLocaleString(
        "en-NG"
    )}.${fraction.padEnd(2, "0")}`;
}

function displayDate(value) {
    return new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC"
    }).format(new Date(`${value}T00:00:00Z`));
}

function MetricCard({ label, value, tone = "" }) {
    return (
        <div className={`analysis-metric ${tone}`}>
            <span>{label}</span>
            <strong>{value}</strong>
        </div>
    );
}

function CashTrend({ points }) {
    if (!points?.length) {
        return <p>No cash balance data available.</p>;
    }

    const width = 760;
    const height = 260;

    const left = 100;
    const right = 25;
    const top = 25;
    const bottom = 55;

    const chartWidth = width - left - right;
    const chartHeight = height - top - bottom;

    const balances = points.map(point => Number(point.balance));

    const minimum = Math.min(0, ...balances);
    const maximum = Math.max(1, ...balances);
    const range = maximum - minimum;

    const timestamps = points.map(point =>
        Date.parse(`${point.date}T00:00:00Z`)
    );

    const firstTime = timestamps[0];
    const lastTime = timestamps[timestamps.length - 1];

    const timeRange = Math.max(
        lastTime - firstTime,
        86400000
    );

    const coordinates = points.map((point, index) => ({
        ...point,

        x: left +
            ((timestamps[index] - firstTime) / timeRange) *
            chartWidth,

        y: top +
            ((maximum - Number(point.balance)) / range) *
            chartHeight
    }));

    const line = coordinates.map(
        (point, index) =>
            `${index === 0 ? `M ${point.x} ${point.y}` : `H ${point.x} V ${point.y}`}`
    ).join(" ");

    const tickCount = 4;

    const ticks = Array.from(
        { length: tickCount + 1 },
        (_, index) => maximum - (range * index / tickCount)
    );

    return (
        <div className="analysis-chart-scroll">
            <svg
                viewBox={`0 0 ${width} ${height}`}
                className="analysis-trend-chart"
                role="img"
                aria-label="Treasury cash balance trend"
            >
                {ticks.map((tick, index) => {
                    const y =
                        top + ((maximum - tick) / range) * chartHeight;

                    return (
                        <g key={index}>
                            <line
                                x1={left}
                                y1={y}
                                x2={width - right}
                                y2={y}
                                stroke="#e2e8f0"
                            />

                            <text
                                x={left - 12}
                                y={y + 4}
                                textAnchor="end"
                                fontSize="11"
                                fill="#64748b"
                            >
                                â‚¦{Math.round(tick).toLocaleString("en-NG")}
                            </text>
                        </g>
                    );
                })}

                <path
                    d={line}
                    fill="none"
                    stroke="#15803d"
                    strokeWidth="3"
                    strokeLinejoin="round"
                />

                {coordinates.map((point, index) => (
                    <circle
                        key={index}
                        cx={point.x}
                        cy={point.y}
                        r="4"
                        fill="#15803d"
                        stroke="#ffffff"
                        strokeWidth="2"
                    >
                        <title>
                            {displayDate(point.date)}: {money(point.balance)}
                        </title>
                    </circle>
                ))}

                <text
                    x={left}
                    y={height - 18}
                    fontSize="12"
                    fill="#64748b"
                >
                    {displayDate(points[0].date)}
                </text>

                {points[0].date !== points[points.length - 1].date && (
                    <text
                        x={width - right}
                        y={height - 18}
                        textAnchor="end"
                        fontSize="12"
                        fill="#64748b"
                    >
                        {displayDate(points[points.length - 1].date)}
                    </text>
                )}
            </svg>
        </div>
    );
}

function ExecutiveReview({ counts, rate }) {
    const items = [
        {
            label: "Reviewed",
            count: counts.reviewed,
            tone: "reviewed"
        },
        {
            label: "Pending",
            count: counts.pending,
            tone: "pending"
        },
        {
            label: "Queried",
            count: counts.queried,
            tone: "queried"
        },
        {
            label: "Unclassified",
            count: counts.unclassified,
            tone: "unclassified"
        }
    ];

    const total = items.reduce(
        (sum, item) => sum + item.count,
        0
    );

    return (
        <>
            <div className="analysis-review-rate">
                <strong>
                    {rate === null ? "N/A" : `${rate}%`}
                </strong>
                <span>Transactions reviewed</span>
            </div>

            <div className="analysis-review-track">
                {total > 0 && items.map(item => (
                    <div
                        key={item.label}
                        className={`analysis-review-segment ${item.tone}`}
                        style={{
                            width: `${item.count / total * 100}%`
                        }}
                        title={`${item.label}: ${item.count}`}
                    />
                ))}
            </div>

            <div className="analysis-review-legend">
                {items.map(item => (
                    <div key={item.label}>
                        <span
                            className={`analysis-review-dot ${item.tone}`}
                        />
                        <span>{item.label}</span>
                        <strong>{item.count}</strong>
                    </div>
                ))}
            </div>
        </>
    );
}

export default function FinancialAnalysis() {
    const today = todayInNigeria();

    const [startDate, setStartDate] = useState(
        cooperativeMonthStart(today)
    );

    const [endDate, setEndDate] = useState(today);

    const [request, setRequest] = useState({
        startDate: cooperativeMonthStart(today),
        endDate: today
    });

    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");

    useEffect(() => {
        let active = true;

        async function loadAnalysis() {
            setLoading(true);
            setError("");
            setReport(null);

            try {
                const data = await treasuryApi.getFinancialAnalysis(
                    request.startDate,
                    request.endDate
                );

                if (active) {
                    setReport(data);
                }

            } catch (err) {
                if (active) {
                    setError(
                        err.response?.data?.message ||
                        err.message ||
                        "Unable to load financial analysis."
                    );
                }

            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        }

        loadAnalysis();

        return () => {
            active = false;
        };
    }, [request]);

    function generateReport(event) {
        event.preventDefault();

        if (!startDate || !endDate) {
            setError("Please select both reporting dates.");
            return;
        }

        if (startDate > endDate) {
            setError("Start date must not exceed end date.");
            return;
        }

        if (endDate > today) {
            setError("Reporting dates cannot be in the future.");
            return;
        }

        setRequest({ startDate, endDate });
    }

    function selectRange(start, end) {
        setStartDate(start);
        setEndDate(end);

        setRequest({
            startDate: start,
            endDate: end
        });
    }

    return (
        <section className="dashboard-panel financial-analysis">
            <div className="analysis-heading">
                <div>
                    <h2>Treasury Financial Analysis</h2>

                    <p>
                        Cash movements, operating expenditure
                        and executive oversight.
                    </p>
                </div>
            </div>

            <ReportingPeriodSelector
                startDate={startDate}
                endDate={endDate}
                onSelectRange={selectRange}
            />

            <form
                className="analysis-filter"
                onSubmit={generateReport}
            >
                <label>
                    Start date
                    <input
                        type="date"
                        value={startDate}
                        max={today}
                        required
                        onChange={event =>
                            setStartDate(event.target.value)
                        }
                    />
                </label>

                <label>
                    End date
                    <input
                        type="date"
                        value={endDate}
                        max={today}
                        required
                        onChange={event =>
                            setEndDate(event.target.value)
                        }
                    />
                </label>

                <button
                    type="submit"
                    className="analysis-primary-button"
                    disabled={loading}
                >
                    Generate Analysis
                </button>
            </form>

            <div className="analysis-shortcuts">

                <button
                    type="button"
                    onClick={() => selectRange(today, today)}
                >
                    Today
                </button>

            </div>

            {error && (
                <div className="analysis-error" role="alert">
                    {error}
                </div>
            )}

            {loading && (
                <p className="analysis-empty">
                    Loading financial analysis...
                </p>
            )}

            {!loading && report &&
                (
                    report.startDate !== startDate ||
                    report.endDate !== endDate
                ) && (
                    <div
                        className="reporting-period-notice"
                        role="status"
                    >
                        <strong>Reporting dates have changed.</strong>
                        <span>
                            Generate a new report to view or export
                            the selected reporting range.
                        </span>
                    </div>
                )}

            {!loading && report &&
                report.startDate === startDate &&
                report.endDate === endDate && (
                <>
                    <div className="analysis-period">
                        <strong>
                            {displayDate(report.startDate)}
                            {" to "}
                            {displayDate(report.endDate)}
                        </strong>

                        <span
                            className={
                                (report.reconciled && report.reversalAnalysis?.reconciled === true)
                                    ? "analysis-reconciled"
                                    : "analysis-not-reconciled"
                            }
                        >
                            {(report.reconciled && report.reversalAnalysis?.reconciled === true)
                                ? "Agrees with Cash Book"
                                : "Reconciliation required"}
                        </span>
                    </div>

                    <ReversalFinancialSummary
                        analysis={report.reversalAnalysis}
                    />

                    <div className="analysis-grid">
                        <article className="analysis-panel">
                            <h3>Cash Balance Trend</h3>

                            <p>Opening and daily closing balances.</p>

                            <CashTrend points={report.cashBalanceTrend} />
                        </article>

                        <article className="analysis-panel rea-full-width">
                            <h3>Reversal-Aware Expenditure Analysis</h3>

                            <p>
                                Gross expenditure, approved reversals
                                and net expenditure by category.
                            </p>

                            <ReversalExpenditureAnalysis
                                analysis={report.reversalAnalysis}
                            />
                        </article>

                        <article
    className="analysis-panel"
    style={{ gridColumn: "1 / -1" }}
>
    <ReversalBankAnalysis
        analysis={report.reversalAnalysis}
    />
</article>

                        <article className="analysis-panel">
                            <h3>Executive Review Status</h3>

                            <ExecutiveReview
                                counts={report.reviewCounts}
                                rate={report.reviewCompletionRate}
                            />
                        </article>
                    </div>

                    <div className="analysis-note">
                        Bank withdrawals and returns are internal
                        cash transfers, not revenue or expenditure.
                        Review status reflects the current executive
                        review position. Agreement with the Cash Book
                        does not certify physical cash verification.
                    </div>
                </>
            )}
        </section>
    );
}
