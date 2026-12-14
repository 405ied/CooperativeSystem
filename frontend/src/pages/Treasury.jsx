
import { useEffect, useState } from "react";

import DashboardLayout from "../layouts/DashboardLayout";
import StatCard from "../components/StatCard";
import treasuryApi from "../api/treasuryApi";
import TransactionForm from "../components/treasury/TransactionForm";
import TransactionReview from "../components/treasury/TransactionReview";
import CashReconciliation from "../components/treasury/CashReconciliation";
import CashBook from "../components/treasury/CashBook";
import FinancialAnalysis from "../components/treasury/FinancialAnalysis";
import TreasuryReversals from "../components/treasury/TreasuryReversals";

import {
    canViewTreasuryReversals,
    canRequestTreasuryReversal,
    canDecideTreasuryReversal
} from "../utils/treasuryAccess.mjs";

import {
    getStaffUser,
    canViewTreasury,
    canRecordTreasury,
    canReviewTreasury,
    canSubmitReconciliation,
    canVerifyReconciliation
} from "../utils/treasuryAccess.mjs";

import "./Treasury.css";

function money(value) {
    if (value === null || value === undefined) {
        return "Unavailable";
    }

    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        minimumFractionDigits: 2
    }).format(Number(value));
}

const transactionLabels = {
    bank_withdrawal: "Bank withdrawal",
    expense: "Expenditure",
    bank_return: "Bank return",
    cash_receipt: "Cash receipt",
    opening_balance: "Opening balance",
    reversal: "Reversal"
};

function Treasury() {
    const user = getStaffUser();
    const authorized = canViewTreasury(user);
    const canRecord = canRecordTreasury(user);
    const canReview = canReviewTreasury(user);

    const [dashboard, setDashboard] = useState(null);
    const [transactions, setTransactions] = useState([]);
    const [reconciliations, setReconciliations] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [tab, setTab] = useState("overview");
    const [selectedReviewId, setSelectedReviewId] = useState(null);

    async function loadTreasury() {
        setLoading(true);
        setError("");

        try {
            const [summary, records, reconciled] =
                await Promise.all([
                    treasuryApi.getDashboard(),
                    treasuryApi.getTransactions(),
                    treasuryApi.getReconciliations()
                ]);

            setDashboard(summary);
            setTransactions(records);
            setReconciliations(reconciled);

        } catch (error) {
            setError(
                error.response?.data?.message ||
                error.message ||
                "Unable to load Treasury records."
            );
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        if (authorized) {
            loadTreasury();
        }
    }, [authorized]);

    if (!authorized) {
        return (
            <DashboardLayout>
                <div className="dashboard-error">
                    <h3>Access denied</h3>
                    <p>
                        Your role does not permit access
                        to Treasury Management.
                    </p>
                </div>
            </DashboardLayout>
        );
    }

    if (loading && !dashboard) {
        return (
            <DashboardLayout>
                <div className="page-message">
                    Loading Treasury records...
                </div>
            </DashboardLayout>
        );
    }

    if (error && !dashboard) {
        return (
            <DashboardLayout>
                <div className="dashboard-error">
                    <h3>Unable to load Treasury</h3>
                    <p>{error}</p>
                    <button onClick={loadTreasury}>
                        Try Again
                    </button>
                </div>
            </DashboardLayout>
        );
    }

    const lastVerified = reconciliations.find(
        record => record.status === "verified"
    );

    const reviewRecords = transactions.filter(
        record => record.review_status !== "reviewed"
    );
    const selectedReview = transactions.find(
        record => record.transaction_id === selectedReviewId
    );

    return (
        <DashboardLayout>
            <div className="treasury-workspace">
		{error && (
    			<div role="alert" className="treasury-alert error">
        			{error}
        			<button onClick={loadTreasury}>
            				Retry Refresh
        			</button>
    			</div>
	)}
                <section className="period-banner">
                    <div>
                        <span className="section-eyebrow">
                            Financial Management
                        </span>
                        <h2>Treasury Management</h2>
                        <p>
                            Cash custody, expenditure,
                            executive oversight and reconciliation
                        </p>
                    </div>

                    <button
                        className="refresh-button"
                        onClick={loadTreasury}
                    >
                        Refresh
                    </button>
                </section>

                <nav
                    className="treasury-tabs"
                    aria-label="Treasury sections"
                >
                    {[
    			["overview", "Overview"],

    			...(canRecord
        		? [["record", "Record Transaction"]]
        		: []),

    			["cashbook", "Cash Book"],
    			["reviews", "Reviews"],
    			["reconciliation", "Reconciliation"],
                           ["analysis", "Financial Analysis"],
                        ...(canViewTreasuryReversals(user)
                            ? [["reversals", "Transaction Reversals"]]
                            : [])
		    
                    ].map(([key, label]) => (
                        <button
                            key={key}
                            type="button"
                            className={
                                tab === key ? "active" : ""
                            }
                            aria-pressed={tab === key}
                            onClick={() => setTab(key)}
                        >
                            {label}
                        </button>
                    ))}
                </nav>

{tab === "record" && canRecord && (
    <TransactionForm
        cashBalance={dashboard.cashBalance}
        lastVerifiedDate={
            lastVerified?.reconciliation_date
        }
        onSuccess={loadTreasury}
    />
)}
                {tab === "overview" && (
    <>
        <TreasuryOverview
            dashboard={dashboard}
            lastVerified={lastVerified}
            refreshing={loading}
            refreshError={error}
        />

        <section className="dashboard-panel">
            <div className="panel-header">
                <h3>Recent Treasury Activity</h3>
            </div>

            <TransactionTable
                records={transactions.slice(0, 10)}
            />
        </section>
    </>
)}

                {tab === "cashbook" && (
                    <section className="dashboard-panel">
                        <CashBook />
                        <div className="panel-header">
                            <h3>Treasury Transaction Register</h3>
                        </div>
                        <p>Latest 500 transactions at most.</p>
                       <TransactionTable
    				records={transactions}
    				onInspect={setSelectedReviewId}
			/>
                    </section>
                )}

                {tab === "reviews" && (
    <section className="dashboard-panel">
        <div className="panel-header">
            <h3>Pending and Queried Transactions</h3>
        </div>

        <p>
            {canReview
                ? "Inspect transactions and record executive decisions."
                : "View outstanding reviews and executive observations."}
        </p>

        <TransactionTable
            records={reviewRecords}
            onInspect={setSelectedReviewId}
        />
    </section>
)}

{selectedReview &&
    (tab === "reviews" || tab === "cashbook") && (
        <TransactionReview
            key={selectedReview.transaction_id}
            transaction={selectedReview}
            canReview={canReview}
            onSuccess={loadTreasury}
            onClose={() => setSelectedReviewId(null)}
        />
)}

                {tab === "analysis" && <FinancialAnalysis />}

                {tab === "reversals" &&
                    canViewTreasuryReversals(user) && (
                        <TreasuryReversals
                            canRequest={canRequestTreasuryReversal(user)}
                            canDecide={canDecideTreasuryReversal(user)}
                        />
                    )}

                {tab === "reconciliation" && (
    <CashReconciliation
        cashBalance={dashboard.cashBalance}
        records={reconciliations}
        canSubmit={canSubmitReconciliation(user)}
        canVerify={canVerifyReconciliation(user)}
        onSuccess={loadTreasury}
    />
)}
            </div>
        </DashboardLayout>
    );
}

function Status({ value }) {
    return (
        <span className={`treasury-status ${value}`}>
            {value}
        </span>
    );
}

function TransactionTable({ records, onInspect }) {
    return (
        <div className="treasury-table-wrap">
            <table className="treasury-table">
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Reference</th>
                        <th>Type</th>
                        <th>Description</th>
                        <th>Cash In</th>
                        <th>Cash Out</th>
                        <th>Review</th>
		{onInspect && <th>Action</th>}
                    </tr>
                </thead>

                <tbody>
                    {records.map(record => (
                        <tr key={record.transaction_id}>
                            <td>{record.transaction_date}</td>
                            <td>{record.transaction_reference}</td>
                            <td>
                                {transactionLabels[
                                    record.transaction_type
                                ] || record.transaction_type}
                            </td>
                            <td>{record.description}</td>
                            <td>
                                {record.direction === "in"
                                    ? money(record.amount)
                                    : "-"}
                            </td>
                            <td>
                                {record.direction === "out"
                                    ? money(record.amount)
                                    : "-"}
                            </td>
                            <td>
                                <Status value={record.review_status}/>
                            </td>
		{onInspect && (
       			   <td>
        			<button
            				type="button"
            				className="treasury-review-button"
            				onClick={() => onInspect(record.transaction_id)}
        			>
            				View Details
        			</button>
    			  </td>
			)}
                        </tr>
                    ))}
                </tbody>
            </table>

            {records.length === 0 && (
                <p className="empty-state">
                    No Treasury transactions found.
                </p>
            )}
        </div>
    );
}


// Reversal-aware Treasury Overview

function overviewKobo(value) {
    const text = String(value ?? "");

    if (!/^-?\d{1,16}(\.\d{1,2})?$/.test(text)) {
        return null;
    }

    const negative = text.startsWith("-");
    const unsigned = negative ? text.slice(1) : text;
    const [whole, fraction = ""] = unsigned.split(".");

    const amount =
        BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));

    return negative ? -amount : amount;
}

function overviewMoney(value) {
    const amount = overviewKobo(value);

    if (amount === null) {
        return "Unavailable";
    }

    const absolute = amount < 0n ? -amount : amount;

    const whole = (absolute / 100n)
        .toLocaleString("en-NG");

    const fraction = String(absolute % 100n)
        .padStart(2, "0");

    return `${amount < 0n ? "-" : ""}\u20A6${whole}.${fraction}`;
}

function overviewSignedMoney(amount) {
    if (amount === null) {
        return "Unavailable";
    }

    const absolute = amount < 0n ? -amount : amount;

    const decimal =
        `${absolute / 100n}.${String(
            absolute % 100n
        ).padStart(2, "0")}`;

    const sign =
        amount < 0n ? "-" :
        amount > 0n ? "+" : "";

    return sign + overviewMoney(decimal);
}

function TreasuryOverview({
    dashboard,
    lastVerified,
    refreshing,
    refreshError
}) {
    const summary = dashboard?.reversalSummary;
    const reviews = dashboard?.reviewCounts;

    const bookKobo = overviewKobo(
        summary?.closingBalance
    );

    const legacyKobo = overviewKobo(
        dashboard?.cashBalance
    );

    const verifiedBookKobo = overviewKobo(
        lastVerified?.book_balance
    );

    const movement =
        bookKobo !== null &&
        verifiedBookKobo !== null
            ? bookKobo - verifiedBookKobo
            : null;

    const consistent =
        dashboard?.reportReconciled === true &&
        bookKobo !== null &&
        legacyKobo !== null &&
        bookKobo === legacyKobo;

    const stale = refreshing || Boolean(refreshError);

    function grossAndReversed(gross, reversed) {
        return (
            <>
                Gross: {overviewMoney(gross)}
                <br />
                Reversed: {overviewMoney(reversed)}
            </>
        );
    }

    return (
        <>
            {stale && (
                <div
                    className="treasury-overview-warning"
                    role="status"
                >
                    {refreshing
                        ? "Refreshing Treasury balances..."
                        : "Refresh failed. Displaying previously loaded information."}
                </div>
            )}

            <section className="treasury-balance">
                <span>Current Book Cash Balance</span>

                <h2>
                    {overviewMoney(summary?.closingBalance)}
                </h2>

                <div className="treasury-custody-details">
                    <div>
                        <span>Last Verified Physical Cash</span>

                        <strong>
                            {overviewMoney(
                                lastVerified?.physical_balance
                            )}
                        </strong>
                    </div>

                    <div>
                        <span>Reconciliation Date</span>

                        <strong>
                            {lastVerified?.reconciliation_date ||
                                "Not yet verified"}
                        </strong>
                    </div>

                    <div>
                        <span>
                            Net Book Movement Since Last Count
                        </span>

                        <strong>
                            {overviewSignedMoney(movement)}
                        </strong>
                    </div>
                </div>

                <p>
                    The current book balance is not a new
                    physical cash count. A subsequent cash
                    reconciliation is required to establish
                    any physical shortage or surplus.
                </p>
            </section>

            {!consistent && (
                <div
                    className="treasury-overview-warning"
                    role="alert"
                >
                    Adjusted financial totals are unavailable
                    or inconsistent. Refresh the Treasury
                    dashboard before relying on these figures.
                </div>
            )}

            <section className="stats-grid treasury-overview-stats">
                <StatCard
                    title="Net Withdrawals"
                    value={overviewMoney(
                        summary?.netWithdrawals
                    )}
                    subtitle={grossAndReversed(
                        summary?.grossWithdrawals,
                        summary?.withdrawalReversals
                    )}
                    icon="IN"
                />

                <StatCard
                    title="Net Expenditure"
                    value={overviewMoney(
                        summary?.netExpenditure
                    )}
                    subtitle={grossAndReversed(
                        summary?.grossExpenditure,
                        summary?.expenditureReversals
                    )}
                    icon="OUT"
                />

                <StatCard
                    title="Net Bank Returns"
                    value={overviewMoney(
                        summary?.netReturns
                    )}
                    subtitle={grossAndReversed(
                        summary?.grossReturns,
                        summary?.returnReversals
                    )}
                    icon="BANK"
                />

                <StatCard
                    title="Pending Reviews"
                    value={reviews?.pending ?? "Unavailable"}
                    subtitle={
                        <>
                            Reviewed: {reviews?.reviewed ?? "Unavailable"}
                            <br />
                            Queried: {reviews?.queried ?? "Unavailable"}
                        </>
                    }
                    icon="!"
                />
            </section>

            <section className="dashboard-panel treasury-control-panel">
                <div className="panel-header">
                    <h3>Accounting Control Summary</h3>
                </div>

                <p className="treasury-control-period">
                    Reporting scope:{" "}
                    {dashboard?.reportStartDate || "Unavailable"}
                    {" to "}
                    {dashboard?.reportEndDate || "Unavailable"}
                </p>

                <div className="treasury-control-grid">
                    <div>
                        <span>Adjusted Net Bank Funding</span>
                        <strong>
                            {overviewMoney(
                                summary?.adjustedNetBankFunding
                            )}
                        </strong>
                    </div>

                    <div>
                        <span>Net Expenditure</span>
                        <strong>
                            {overviewMoney(
                                summary?.netExpenditure
                            )}
                        </strong>
                    </div>

                    <div>
                        <span>Net Accounting Reversal Movement</span>
                        <strong>
                            {overviewMoney(
                                summary?.netReversalCashMovement
                            )}
                        </strong>
                    </div>

                    <div>
                        <span>Posted Reversals</span>
                        <strong>
                            {summary?.reversalCount ?? "Unavailable"}
                        </strong>
                    </div>

                    <div>
                        <span>Total Ledger Movements</span>
                        <strong>
                            {summary?.transactionCount ?? "Unavailable"}
                        </strong>
                    </div>

                    <div>
                        <span>Closing Book Cash</span>
                        <strong>
                            {overviewMoney(summary?.closingBalance)}
                        </strong>
                    </div>
                </div>

                <div
                    className={
                        consistent && !stale
                            ? "treasury-control-status passed"
                            : "treasury-control-status warning"
                    }
                    role="status"
                >
                    {stale
                        ? "Reporting status requires refresh"
                        : consistent
                            ? "Financial reporting totals reconciled"
                            : "Financial reporting consistency not confirmed"}
                </div>

                <p className="treasury-control-note">
                    Reversal movements are already reflected
                    in the net financial amounts and must not
                    be counted again. Reporting reconciliation
                    does not certify physical cash.
                </p>
            </section>
        </>
    );
}

export default Treasury;



