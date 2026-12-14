import { useEffect, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import ReversalDecision from "./ReversalDecision";
import "./ReversalDetails.css";

const labels = {
    bank_withdrawal: "Bank withdrawal",
    expense: "Expenditure",
    bank_return: "Bank return"
};

function toKobo(value) {
    const text = String(value ?? "0.00");

    if (!/^\d+(\.\d{1,2})?$/.test(text)) {
        throw new Error("Invalid journal amount");
    }

    const [whole, fraction = ""] = text.split(".");

    return BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));
}

function formatKobo(value) {
    return `₦${(value / 100n).toLocaleString("en-NG")}.${String(value % 100n).padStart(2, "0")}`;
}

function money(value) {
    return formatKobo(toKobo(value));
}

function dateTime(value) {
    if (!value) return "-";

    return new Date(value).toLocaleString("en-NG", {
        timeZone: "Africa/Lagos",
        dateStyle: "medium",
        timeStyle: "short"
    });
}

function Status({ value }) {
    return (
        <span className={`treasury-status ${value}`}>
            {value}
        </span>
    );
}

function DetailsGrid({ fields }) {
    return (
        <div className="reversal-details-grid">
            {fields.map(([label, value]) => (
                <div key={label}>
                    <span>{label}</span>
                    <strong>{value ?? "-"}</strong>
                </div>
            ))}
        </div>
    );
}

function JournalTable({ title, lines, proposed = false }) {
    const debit = lines.reduce(
        (sum, line) => sum + toKobo(line.debit),
        0n
    );

    const credit = lines.reduce(
        (sum, line) => sum + toKobo(line.credit),
        0n
    );

    const balanced =
        lines.length > 0 &&
        debit > 0n &&
        debit === credit;

    return (
        <div className="reversal-journal-card">
            <div className="reversal-journal-heading">
                <h4>{title}</h4>

                {proposed && (
                    <span className="reversal-preview-badge">
                        NOT POSTED
                    </span>
                )}
            </div>

            {lines.length === 0 ? (
                <p>No journal entries available.</p>
            ) : (
                <>
                    <div className="treasury-table-wrap">
                        <table className="treasury-table reversal-journal-table">
                            <thead>
                                <tr>
                                    <th>Account</th>
                                    <th>Debit</th>
                                    <th>Credit</th>
                                </tr>
                            </thead>

                            <tbody>
                                {lines.map((line, index) => (
                                    <tr key={line.line_id ?? index}>
                                        <td>
                                            <strong>
                                                {line.account_code}
                                            </strong>

                                            <small>
                                                {line.account_name}
                                            </small>
                                        </td>

                                        <td>{money(line.debit)}</td>
                                        <td>{money(line.credit)}</td>
                                    </tr>
                                ))}
                            </tbody>

                            <tfoot>
                                <tr>
                                    <th>Total</th>
                                    <th>{formatKobo(debit)}</th>
                                    <th>{formatKobo(credit)}</th>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    <div className={
                        balanced
                            ? "reversal-journal-balanced"
                            : "reversal-journal-warning"
                    }>
                        {balanced
                            ? "Balanced journal"
                            : "Journal requires investigation"}
                    </div>
                </>
            )}
        </div>
    );
}

export default function ReversalDetails({
    requestId,
    onClose,
    canDecide = false,
    onDecisionSuccess
}) {
    const [details, setDetails] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [revision, setRevision] = useState(0);
    const [decisionSuccess, setDecisionSuccess] = useState("");

    useEffect(() => {
        let active = true;

        async function load() {
            setLoading(true);
            setError("");
            setDetails(null);

            try {
                const result =
                    await treasuryApi.getReversalDetails(
                        requestId
                    );

                if (!active) return;

                setDetails(result);

            } catch (err) {
                if (!active) return;

                setError(
                    err.response?.data?.message ||
                    "Unable to retrieve reversal details."
                );

            } finally {
                if (active) setLoading(false);
            }
        }

        load();

        return () => {
            active = false;
        };
    }, [requestId, revision]);

    const request = details?.request;

    const originalLines =
        details?.originalJournalLines || [];

    const postedLines =
        details?.reversalJournalLines || [];

    const proposedLines = originalLines.map(line => ({
        ...line,
        debit: line.credit,
        credit: line.debit
    }));

    return (
        <section className="dashboard-panel reversal-details-panel">
            <div className="reversal-heading">
                <div>
                    <span className="section-eyebrow">
                        Financial Audit Trail
                    </span>

                    <h3>Reversal Request Details</h3>
                </div>

                <div className="reversal-heading-actions">
                    <button
                        type="button"
                        className="treasury-review-button"
                        disabled={loading}
                        onClick={() =>
                            setRevision(value => value + 1)
                        }
                    >
                        Refresh Details
                    </button>

                    <button
                        type="button"
                        className="treasury-review-button"
                        onClick={onClose}
                    >
                        Close Details
                    </button>
                </div>
            </div>

            {loading && (
                <p role="status">
                    Loading reversal details...
                </p>
            )}

            {error && (
                <div role="alert" className="treasury-alert error">
                    {error}
                </div>
            )}

            {decisionSuccess && (
                <div
                    role="status"
                    className="treasury-alert success"
                >
                    {decisionSuccess}
                </div>
            )}

            {request && (
                <>
                    <div className="reversal-details-banner">
                        <div>
                            <span>Reversal amount</span>
                            <h2>{money(request.original_amount)}</h2>
                            <small>{request.request_reference}</small>
                        </div>

                        <Status value={request.status} />
                    </div>

                    <h4>Request Information</h4>

                    <DetailsGrid fields={[
                        ["Request ID", request.reversal_request_id],
                        ["Requested by", request.requested_by_name],
                        ["Submitted (WAT)", dateTime(request.requested_at)],
                        ["Requested posting date", request.requested_posting_date],
                        ["Approval request ID", request.approval_request_id],
                        ["Supporting evidence", request.evidence_reference]
                    ]} />

                    <div className="reversal-reason-box">
                        <strong>Reason for reversal</strong>
                        <p>{request.reason}</p>
                    </div>

                    <h4>Original Transaction</h4>

                    <DetailsGrid fields={[
                        ["Original reference", request.original_reference],
                        ["Transaction date", request.original_date],
                        ["Transaction type",
                            labels[request.original_transaction_type] ||
                            request.original_transaction_type],
                        ["Original amount", money(request.original_amount)],
                        ["Counterparty", request.original_counterparty],
                        ["Original journal ID", request.original_journal_id],
                        ["Original review status", request.original_review_status],
                        ["Description", request.original_description]
                    ]} />

                    <h4>Accounting Journal Comparison</h4>

                    {request.status === "pending" && (
                        <div className="reversal-preview-notice">
                            The proposed entries below are a preview
                            only. No reversal journal has been posted.
                            Financial Secretary approval is required.
                        </div>
                    )}

                    <div className="reversal-journal-grid">
                        <JournalTable
                            title="Original Journal"
                            lines={originalLines}
                        />

                        {request.status === "approved" ? (
                            <JournalTable
                                title="Posted Reversal Journal"
                                lines={postedLines}
                            />
                        ) : request.status === "pending" ? (
                            <JournalTable
                                title="Proposed Reversal Journal"
                                lines={proposedLines}
                                proposed
                            />
                        ) : (
                            <div className="reversal-journal-card">
                                <h4>No Reversal Posted</h4>
                                <p>
                                    This request is {request.status}.
                                    No financial reversal was created.
                                </p>
                            </div>
                        )}
                    </div>

                    {request.status === "approved" && (
                        <>
                            <h4>Posted Reversal Information</h4>

                            <DetailsGrid fields={[
                                ["Reversal reference", request.reversal_reference],
                                ["Reversal transaction ID", request.reversal_transaction_id],
                                ["Reversal journal ID", request.reversal_journal_id],
                                ["Posting date", request.reversal_posting_date]
                            ]} />
                        </>
                    )}

                    <h4>Approval History</h4>

                    <div className="treasury-table-wrap">
                        <table className="treasury-table reversal-history-table">
                            <thead>
                                <tr>
                                    <th>Action</th>
                                    <th>Officer</th>
                                    <th>Remarks</th>
                                    <th>Date and Time (WAT)</th>
                                </tr>
                            </thead>

                            <tbody>
                                {(details.history || []).map(record => (
                                    <tr key={record.approval_action_id}>
                                        <td>
                                            <Status value={record.action} />
                                        </td>

                                        <td>{record.acted_by_name}</td>
                                        <td>{record.comments || "-"}</td>
                                        <td>{dateTime(record.acted_at)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {!details.history?.length && (
                        <p>No approval history available.</p>
                    )}

                    {canDecide && request.status === "pending" && (
                        <ReversalDecision
                            key={`${request.reversal_request_id}-${revision}`}
                            request={request}
                            onSuccess={result => {
                                setDecisionSuccess(
                                    result.status === "approved"
                                        ? "Reversal approved successfully. The linked accounting journal has been posted."
                                        : "Reversal request rejected successfully. No financial journal was created."
                                );

                                setDetails(null);
                                setLoading(true);
                                setRevision(value => value + 1);

                                onDecisionSuccess?.(result);
                            }}
                        />
                    )}

                    <div className="reversal-policy reversal-details-policy">
                        <strong>Accounting integrity</strong>

                        <p>
                            Original financial records are retained.
                            Approved reversals are recorded as separate,
                            linked accounting entries.
                        </p>

                        <small>
                            {canDecide && request.status === "pending"
                                ? "Financial changes require explicit authorization through the decision controls above."
                                : "This inspection interface does not modify financial records."}
                        </small>
                    </div>
                </>
            )}
        </section>
    );
}

