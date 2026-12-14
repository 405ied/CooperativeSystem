import { useEffect, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import ReversalRequestForm from "./ReversalRequestForm";
import ReversalDetails from "./ReversalDetails";
import "./TreasuryReversals.css";

const PAGE_SIZE = 20;

const labels = {
    bank_withdrawal: "Bank withdrawal",
    expense: "Expenditure",
    bank_return: "Bank return"
};

function money(value) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN"
    }).format(Number(value));
}

function Status({ value }) {
    return (
        <span className={`treasury-status ${value}`}>
            {value}
        </span>
    );
}

export default function TreasuryReversals({
    canRequest = false,
    canDecide = false
}) {
    const [status, setStatus] = useState("all");
    const [offset, setOffset] = useState(0);
    const [revision, setRevision] = useState(0);
    const [report, setReport] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [showRequestForm, setShowRequestForm] = useState(false);
    const [selectedRequestId, setSelectedRequestId] = useState(null);
    const [submissionSuccess, setSubmissionSuccess] = useState("");

    useEffect(() => {
        let active = true;

        async function load() {
            setLoading(true);
            setError("");
            setReport(null);

            try {
                const result =
                    await treasuryApi.getReversalRequests({
                        status,
                        limit: PAGE_SIZE,
                        offset
                    });

                if (active) {
                    setReport(result);
                }
            } catch (err) {
                if (active) {
                    setError(
                        err.response?.data?.message ||
                        "Unable to load reversal requests."
                    );
                }
            } finally {
                if (active) {
                    setLoading(false);
                }
            }
        }

        load();

        return () => {
            active = false;
        };
    }, [status, offset, revision]);

    const records = report?.records || [];
    const summary = report?.summary || {};
    const pagination = report?.pagination || {};

    const total = Number(
        summary.total ??
        summary.total_requests ??
        Object.entries(summary)
            .filter(([key]) =>
                ["pending", "approved", "rejected", "cancelled"]
                    .includes(key)
            )
            .reduce((sum, [, value]) => sum + Number(value), 0)
    );

    const filteredTotal = Number(
        pagination.total ??
        pagination.totalRecords ??
        pagination.total_records ??
        pagination.totalCount ??
        NaN
    );

    const hasNext = Number.isFinite(filteredTotal)
        ? offset + records.length < filteredTotal
        : records.length === PAGE_SIZE;

    function changeStatus(event) {
        setOffset(0);
        setStatus(event.target.value);
    }

    return (
        <div className="reversal-workspace">
            <section className="dashboard-panel">
                <div className="reversal-heading">
                    <div>
                        <span className="section-eyebrow">
                            Financial Integrity
                        </span>

                        <h3>Transaction Reversals</h3>

                        <p>
                            Controlled correction of erroneous
                            Treasury postings.
                        </p>
                    </div>

                    <button
                        type="button"
                        className="treasury-review-button"
                        disabled={loading}
                        onClick={() =>
                            setRevision(value => value + 1)
                        }
                    >
                        Refresh Requests
                    </button>
                </div>

                {canRequest && !showRequestForm && (
                    <div className="reversal-heading-actions">
                        <button
                            type="button"
                            className="treasury-submit"
                            onClick={() => {
                                setSubmissionSuccess("");
                                setShowRequestForm(true);
                            }}
                        >
                            + Request Reversal
                        </button>
                    </div>
                )}

                {submissionSuccess && (
                    <div
                        role="status"
                        className="treasury-alert success"
                    >
                        {submissionSuccess}
                    </div>
                )}

                <div className="reversal-policy">
                    <strong>Accounting control</strong>

                    <p>
                        Original financial records are preserved.
                        Approved reversals create separate,
                        linked accounting entries.
                    </p>

                    <small>
                        {canRequest && canDecide
                            ? "Submission and decision access. Self-approval is prohibited."
                            : canRequest
                                ? "Treasurer: request submission access."
                                : canDecide
                                    ? "Financial Secretary: decision access."
                                    : "Read-only executive oversight."}
                    </small>
                </div>

                {error && (
                    <div
                        role="alert"
                        className="treasury-alert error"
                    >
                        {error}
                    </div>
                )}

                {loading && (
                    <p role="status">
                        Loading reversal requests...
                    </p>
                )}

                {report && (
                    <div className="reversal-summary">
                        {[
                            ["Total Requests", total, "total"],
                            ["Pending Approval", summary.pending, "pending"],
                            ["Approved", summary.approved, "approved"],
                            ["Rejected", summary.rejected, "rejected"]
                        ].map(([label, value, type]) => (
                            <div
                                key={type}
                                className={`reversal-metric ${type}`}
                            >
                                <span>{label}</span>
                                <h2>{value ?? 0}</h2>
                            </div>
                        ))}
                    </div>
                )}
            </section>

            {canRequest && showRequestForm && (
                <ReversalRequestForm
                    onCancel={() => {
                        setShowRequestForm(false);
                        setRevision(value => value + 1);
                    }}
                    onSuccess={result => {
                        setSubmissionSuccess(
                            `Reversal request submitted successfully. ` +
                            `Reference: ${result.reference}. ` +
                            `Awaiting Financial Secretary approval. ` +
                            `No financial balances have changed.`
                        );

                        setShowRequestForm(false);
                        setStatus("all");
                        setOffset(0);
                        setRevision(value => value + 1);
                    }}
                />
            )}

            <section className="dashboard-panel">
                <div className="reversal-heading">
                    <h3>Reversal Request Register</h3>

                    <label className="reversal-filter">
                        Request status

                        <select
                            value={status}
                            onChange={changeStatus}
                        >
                            <option value="all">
                                All Requests
                            </option>

                            <option value="pending">
                                Pending Approval
                            </option>

                            <option value="approved">
                                Approved
                            </option>

                            <option value="rejected">
                                Rejected
                            </option>

                            <option value="cancelled">
                                Cancelled
                            </option>
                        </select>
                    </label>
                </div>

                {report && (
                    <>
                        <div className="treasury-table-wrap">
                            <table className="treasury-table reversal-table">
                                <thead>
                                    <tr>
                                        <th>Request Reference</th>
                                        <th>Original Transaction</th>
                                        <th>Type</th>
                                        <th>Amount</th>
                                        <th>Requested By</th>
                                        <th>Posting Date</th>
                                        <th>Status</th>
                                        <th>Action</th>
                                    </tr>
                                </thead>

                                <tbody>
                                    {records.map(record => (
                                        <tr key={record.reversal_request_id}>
                                            <td>
                                                {record.request_reference}
                                            </td>

                                            <td>
                                                <strong>
                                                    {record.original_reference}
                                                </strong>

                                                <small>
                                                    {record.original_description}
                                                </small>
                                            </td>

                                            <td>
                                                {labels[record.original_transaction_type] ||
                                                    record.original_transaction_type}
                                            </td>

                                            <td className="reversal-amount">
                                                {money(record.original_amount)}
                                            </td>

                                            <td>
                                                {record.requested_by_name}
                                            </td>

                                            <td>
                                                {record.requested_posting_date}
                                            </td>

                                            <td>
                                                <Status value={record.status} />
                                            </td>
                                            <td>
                                                <button
                                                    type="button"
                                                    className="treasury-review-button reversal-details-action"
                                                    onClick={() => {
                                                        setSelectedRequestId(
                                                            record.reversal_request_id
                                                        );
                                                    }}
                                                >
                                                    View Details
                                                </button>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>

                            {records.length === 0 && (
                                <p className="empty-state">
                                    No matching reversal requests.
                                </p>
                            )}
                        </div>

                        <div className="reversal-pagination">
                            <span>
                                {records.length
                                    ? `Showing ${offset + 1} to ${offset + records.length}`
                                    : "No records on this page"}

                                {Number.isFinite(filteredTotal)
                                    ? ` of ${filteredTotal}`
                                    : ""}
                            </span>

                            <div>
                                <button
                                    type="button"
                                    className="treasury-review-button"
                                    disabled={offset === 0 || loading}
                                    onClick={() =>
                                        setOffset(value =>
                                            Math.max(0, value - PAGE_SIZE)
                                        )
                                    }
                                >
                                    Previous
                                </button>

                                <button
                                    type="button"
                                    className="treasury-review-button"
                                    disabled={!hasNext || loading}
                                    onClick={() =>
                                        setOffset(value => value + PAGE_SIZE)
                                    }
                                >
                                    Next
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </section>

            {selectedRequestId !== null && (
                <ReversalDetails
                    key={selectedRequestId}
                    requestId={selectedRequestId}
                    canDecide={canDecide}
                    onDecisionSuccess={() => {
                        setRevision(value => value + 1);
                    }}
                    onClose={() =>
                        setSelectedRequestId(null)
                    }
                />
            )}
        </div>
    );
}
