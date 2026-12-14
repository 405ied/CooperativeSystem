import {
    isTreasuryClosureReady,
    treasuryPeriodEnded,
    treasuryReconciliationRequired,
    treasuryClosingReconciliationSatisfied,
    treasuryCountSatisfied
} from "../../utils/treasuryClosureReadiness";
import { formatAllocationMoney } from "../../utils/allocationMoney";
import "./TreasuryClosureReadiness.css";

function Metric({ label, value, warning = false }) {
    return (
        <div className={`allocation-metric${warning ? " warning" : ""}`}>
            <span>{label}</span>
            <strong>{value ?? "Unavailable"}</strong>
        </div>
    );
}

function Control({ label, satisfied, detail }) {
    const status = satisfied === true
        ? "satisfied"
        : satisfied === false
            ? "outstanding"
            : "unknown";

    return (
        <div className="treasury-closure-control">
            <div>
                <strong>{label}</strong>
                <small>{detail}</small>
            </div>

            <span className={`treasury-control-status ${status}`}>
                {status === "satisfied"
                    ? "Satisfied"
                    : status === "outstanding"
                        ? "Outstanding"
                        : "Unavailable"}
            </span>
        </div>
    );
}

function isZero(value) {
    if (value === null || value === undefined) return null;

    const text = String(value);

    if (!/^-?\d+(?:\.\d+)?$/.test(text)) return null;

    return /^-?0+(?:\.0+)?$/.test(text);
}

function displayDate(value) {
    if (!value) return "Unavailable";

    const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value));

    if (!match) return "Unavailable";

    return `${match[3]}/${match[2]}/${match[1]}`;
}

export default function TreasuryClosureReadiness({ readiness, period = null }) {
    if (
        !readiness ||
        typeof readiness.ready !== "boolean" ||
        !Array.isArray(readiness.blockers)
    ) {
        return (
            <section className="dashboard-panel treasury-closure-readiness">
                <h3>Treasury Closure Readiness</h3>

                <div className="allocation-notice warning">
                    Treasury readiness information is unavailable.
                    Refresh the selected accounting period.
                </div>
            </section>
        );
    }

    const latest = readiness.latestVerified;
    const closing = readiness.closingReconciliation;

    const ready = isTreasuryClosureReady(readiness, period);

    const inconsistent = readiness.ready === true && !ready;

    const periodEnded = treasuryPeriodEnded(readiness);

    const closingRequired =
        treasuryReconciliationRequired(readiness);

    const closingSatisfied =
        treasuryClosingReconciliationSatisfied(readiness);

    return (
        <section className="dashboard-panel treasury-closure-readiness">
            <div className="panel-header">
                <div>
                    <span className="section-eyebrow">
                        Treasury accounting control
                    </span>

                    <h3>Treasury Closure Readiness</h3>
                </div>

                <span className={`period-readiness ${ready ? "ready" : "blocked"}`}>
                    {ready ? "Ready" : "Blocked"}
                </span>
            </div>

            <p className="allocation-explanation">
                Treasury records must satisfy all applicable accounting
                controls before the selected period can be closed.
            </p>

            <div className="allocation-section-label">
                Treasury financial position
            </div>

            <div className="allocation-metrics-grid">
                <Metric
                    label="Opening cash balance"
                    value={formatAllocationMoney(readiness.openingBalance)}
                />

                <Metric
                    label="Closing book balance"
                    value={formatAllocationMoney(readiness.closingBalance)}
                />

                <Metric
                    label="Treasury transactions"
                    value={readiness.transactionCount}
                />

                <Metric
                    label="Last verified physical cash"
                    value={formatAllocationMoney(latest?.physical_balance)}
                />

                <Metric
                    label="Last verified reconciliation"
                    value={latest
                        ? displayDate(latest.reconciliation_date)
                        : "Not available"}
                />

                <Metric
                    label="Last verified cash variance"
                    value={formatAllocationMoney(latest?.variance)}
                    warning={Boolean(latest) && isZero(latest.variance) === false}
                />
            </div>

            <div className="treasury-closure-information">
                The latest verified physical cash balance relates to its
                reconciliation date. It may differ from the closing book
                balance because of subsequent transactions.
            </div>

            <div className="allocation-section-label">
                Accounting closure checklist
            </div>

            <div className="treasury-closure-checklist">
                <Control
                    label="Accounting period ended"
                    satisfied={periodEnded}
                    detail={`Period ends ${displayDate(readiness.endDate)}`}
                />

                <Control
                    label="Executive transaction reviews"
                    satisfied={treasuryCountSatisfied(readiness.pendingReviews)}
                    detail={`${readiness.pendingReviews ?? "Unknown"} pending reviews`}
                />

                <Control
                    label="Executive transaction queries"
                    satisfied={treasuryCountSatisfied(readiness.queriedReviews)}
                    detail={`${readiness.queriedReviews ?? "Unknown"} unresolved queries`}
                />

                <Control
                    label="Reversal requests"
                    satisfied={treasuryCountSatisfied(readiness.pendingReversals)}
                    detail={`${readiness.pendingReversals ?? "Unknown"} pending requests`}
                />

                <Control
                    label="Treasury journal posting"
                    satisfied={treasuryCountSatisfied(readiness.unpostedJournals)}
                    detail={`${readiness.unpostedJournals ?? "Unknown"} unposted journals`}
                />

                <Control
                    label="Treasury journal integrity"
                    satisfied={treasuryCountSatisfied(readiness.invalidJournals)}
                    detail={`${readiness.invalidJournals ?? "Unknown"} invalid journals`}
                />

                <Control
                    label="Outstanding reconciliations"
                    satisfied={treasuryCountSatisfied(readiness.outstandingReconciliations)}
                    detail={`${readiness.outstandingReconciliations ?? "Unknown"} outstanding reconciliations`}
                />

                <Control
                    label="Period-end cash reconciliation"
                    satisfied={closingSatisfied}
                    detail={
                        closingRequired === false
                            ? "Not required for this period"
                            : closing
                                ? `Reconciliation dated ${displayDate(closing.reconciliation_date)}`
                                : "Verified closing reconciliation required"
                    }
                />
            </div>

            {closing && (
                <>
                    <div className="allocation-section-label">
                        Period-end reconciliation record
                    </div>

                    <div className="allocation-metrics-grid">
                        <Metric
                            label="Reconciled book balance"
                            value={formatAllocationMoney(closing.book_balance)}
                        />

                        <Metric
                            label="Verified physical cash"
                            value={formatAllocationMoney(closing.physical_balance)}
                        />

                        <Metric
                            label="Closing variance"
                            value={formatAllocationMoney(closing.variance)}
                            warning={isZero(closing.variance) === false}
                        />
                    </div>
                </>
            )}

            <div
                className={`allocation-notice ${ready ? "success" : "warning"}`}
                role="status"
            >
                {ready
                    ? "Treasury accounting closure requirements are satisfied."
                    : inconsistent
                        ? "Treasury readiness information is inconsistent. Refresh the selected accounting period."
                        : "Treasury accounting closure requirements remain outstanding."}
            </div>

            {readiness.blockers.length > 0 && (
                <div className="treasury-closure-blockers">
                    <h4>Outstanding Treasury requirements</h4>

                    <ul>
                        {readiness.blockers.filter(blocker => blocker && typeof blocker.message === "string").map((blocker, index) => (
                            <li key={`${blocker.code}-${index}`}>
                                {blocker.message}
                            </li>
                        ))}
                    </ul>
                </div>
            )}

            <p className="allocation-explanation">
                Treasury readiness is only one part of overall accounting
                period readiness. Receipt allocations, deposits and other
                applicable controls must also be satisfied.
            </p>
        </section>
    );
}