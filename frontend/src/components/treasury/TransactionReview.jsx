
import { useEffect, useState } from "react";
import treasuryApi from "../../api/treasuryApi";

function money(value) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN"
    }).format(Number(value));
}

const labels = {
    bank_withdrawal: "Bank withdrawal",
    expense: "Expenditure",
    bank_return: "Bank return",
    cash_receipt: "Cash receipt",
    opening_balance: "Opening balance",
    reversal: "Reversal"
};

export default function TransactionReview({
    transaction,
    canReview,
    onSuccess,
    onClose
}) {
    const [history, setHistory] = useState([]);
    const [decision, setDecision] = useState("reviewed");
    const [remarks, setRemarks] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    async function loadHistory() {
        setLoading(true);

        try {
            const records =
                await treasuryApi.getTransactionReviews(
                    transaction.transaction_id
                );

            setHistory(records);
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to load review history."
            );
        } finally {
            setLoading(false);
        }
    }

    useEffect(() => {
        loadHistory();
    }, [transaction.transaction_id]);

    async function handleSubmit(event) {
        event.preventDefault();

        if (!canReview || saving || loading) return;

        setError("");
        setSuccess("");

        if (decision === transaction.review_status) {
            setError("This decision is already recorded.");
            return;
        }

        if (decision === "queried" && !remarks.trim()) {
            setError("Please provide the reason for your query.");
            return;
        }

        const confirmed = window.confirm(
            decision === "reviewed"
                ? "Confirm that you have reviewed this transaction?"
                : "Submit this query to the Treasurer?"
        );

        if (!confirmed) return;

        setSaving(true);

        try {
            await treasuryApi.reviewTransaction(
                transaction.transaction_id,
                {
                    decision,
                    remarks: remarks.trim()
                }
            );
        } catch (err) {
            setError(
                err.response?.data?.message ||
                "Unable to confirm review submission. Refresh before retrying."
            );
            setSaving(false);
            return;
        }

        setSuccess("Review decision recorded successfully.");
        setRemarks("");

        try {
            await loadHistory();
            await onSuccess?.();
        } catch {
            setError(
                "Review saved, but refresh failed. Refresh the page."
            );
        } finally {
            setSaving(false);
        }
    }

    const details = [
        ["Transaction reference", transaction.transaction_reference],
        ["Transaction date", transaction.transaction_date],
        ["Transaction type", labels[transaction.transaction_type]],
        ["Cooperative period", transaction.period_name],
        ["Recorded by", transaction.recorded_by],
        ["Payee / Counterparty", transaction.counterparty],
        ["Expense category", transaction.category_name],
        ["Bank account", transaction.bank_account],
        ["Receipt / Bank reference", transaction.external_reference],
        ["Supporting evidence", transaction.evidence_reference],
        ["Journal ID", transaction.journal_id],
        ["Description", transaction.description]
    ];

    return (
        <section className="dashboard-panel treasury-review-panel">

            <div className="panel-header">
                <h3>Transaction Review Details</h3>

                <button
                    type="button"
                    className="treasury-review-button"
                    onClick={onClose}
                    disabled={saving}
                >
                    Close
                </button>
            </div>

            {error && (
                <div role="alert" className="treasury-alert error">
                    {error}
                </div>
            )}

            {success && (
                <div role="status" className="treasury-alert success">
                    {success}
                </div>
            )}

            <div className="treasury-review-summary">
                <div>
                    <span>Transaction amount</span>
                    <h2>{money(transaction.amount)}</h2>
                </div>

                <span className={
                    `treasury-status ${transaction.review_status}`
                }>
                    {transaction.review_status}
                </span>
            </div>

            <div className="treasury-review-details">
                {details.map(([label, value]) => (
                    <div key={label}>
                        <strong>{label}</strong>
                        <p>{value ?? "-"}</p>
                    </div>
                ))}
            </div>

            {canReview && (
                <form
                    className="treasury-review-form"
                    onSubmit={handleSubmit}
                >
                    <h3>Executive Decision</h3>

                    <label htmlFor="review-decision">
                        Review decision
                    </label>

                    <select
                        id="review-decision"
                        value={decision}
                        disabled={saving}
                        onChange={event =>
                            setDecision(event.target.value)
                        }
                    >
                        <option value="reviewed">
                            Mark as reviewed
                        </option>

                        <option value="queried">
                            Raise a query
                        </option>
                    </select>

                    <label htmlFor="review-remarks">
                        {decision === "queried"
                            ? "Reason for query (required)"
                            : "Review remarks (optional)"}
                    </label>

                    <textarea
                        id="review-remarks"
                        rows={4}
                        maxLength={500}
                        required={decision === "queried"}
                        disabled={saving}
                        value={remarks}
                        onChange={event =>
                            setRemarks(event.target.value)
                        }
                        placeholder="Enter your observations..."
                    />

                    <small>{remarks.length}/500 characters</small>

                    <button
                        type="submit"
                        className="treasury-review-submit"
                        disabled={
                            saving ||
                            loading ||
                            decision === transaction.review_status
                        }
                    >
                        {saving
                            ? "Submitting..."
                            : decision === "reviewed"
                                ? "Confirm Review"
                                : "Submit Query"}
                    </button>

                    <p className="treasury-review-note">
                        This decision does not alter the original
                        financial journal or cash balance.
                    </p>
                </form>
            )}

            <h3>Review History</h3>

            {loading ? (
                <p>Loading review history...</p>
            ) : history.length === 0 ? (
                <p>No previous review decisions found.</p>
            ) : (
                <div className="treasury-table-wrap">
                    <table className="treasury-table">
                        <thead>
                            <tr>
                                <th>Officer</th>
                                <th>Decision</th>
                                <th>Remarks</th>
                                <th>Date and Time</th>
                            </tr>
                        </thead>

                        <tbody>
                            {history.map(record => (
                                <tr key={record.review_id}>
                                    <td>{record.reviewed_by}</td>
                                    <td>
                                        <span className={
                                            `treasury-status ${record.decision}`
                                        }>
                                            {record.decision}
                                        </span>
                                    </td>
                                    <td>{record.remarks || "-"}</td>
                                    <td>
                                        {new Date(
                                            record.reviewed_at
                                        ).toLocaleString("en-NG", {
                                            timeZone: "Africa/Lagos"
                                        })}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            )}
        </section>
    );
}
