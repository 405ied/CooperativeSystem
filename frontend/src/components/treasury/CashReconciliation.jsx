
import { useRef, useState } from "react";
import treasuryApi from "../../api/treasuryApi";

function money(value) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        minimumFractionDigits: 2
    }).format(Number(value));
}

function todayInNigeria() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function errorMessage(error) {
    return error.response?.data?.message ||
        error.message ||
        "Unable to complete reconciliation.";
}

export default function CashReconciliation({
    cashBalance,
    records = [],
    canSubmit,
    canVerify,
    onSuccess
}) {
    const [date, setDate] = useState(todayInNigeria);
    const [physical, setPhysical] = useState("");
    const [remarks, setRemarks] = useState("");
    const [selectedId, setSelectedId] = useState(null);
    const [decision, setDecision] = useState("verified");
    const [verificationRemarks, setVerificationRemarks] =
        useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const inFlight = useRef(false);

    const selected = records.find(
        record => record.reconciliation_id === selectedId
    );

    const lastVerified = records.find(
        record => record.status === "verified"
    );

    const lockedDate = records.some(
        record =>
            record.reconciliation_date === date &&
            record.status === "verified"
    );

    const validPhysical =
        /^\d{1,16}(\.\d{1,2})?$/.test(physical);

    const previewVariance =
        validPhysical && date === todayInNigeria()
            ? Math.round(
                (Number(physical) - Number(cashBalance)) * 100
              ) / 100
            : null;

    async function submitCount(event) {
        event.preventDefault();

        if (!canSubmit || inFlight.current) return;

        setError("");
        setSuccess("");

        if (!validPhysical) {
            setError("Enter a valid physical cash amount.");
            return;
        }

        if (lockedDate) {
            setError(
                "This date already has a verified reconciliation."
            );
            return;
        }

        if (date > todayInNigeria()) {
            setError("Future dates are not permitted.");
            return;
        }

        if (
            previewVariance !== null &&
            previewVariance !== 0 &&
            !remarks.trim()
        ) {
            setError("Explain the cash discrepancy.");
            return;
        }

        inFlight.current = true;
        setBusy(true);

        try {
            const result =
                await treasuryApi.submitReconciliation({
                    reconciliationDate: date,
                    physicalBalance: physical,
                    remarks: remarks.trim()
                });

            setSuccess(
                `Cash count submitted. Recorded variance: ${
                    money(result.variance)
                }. Awaiting Financial Secretary verification.`
            );

            setPhysical("");
            setRemarks("");

            await onSuccess?.();

        } catch (error) {
            setError(errorMessage(error));
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    async function verifyCount(event) {
        event.preventDefault();

        if (
            !canVerify ||
            !selected ||
            selected.status !== "submitted" ||
            inFlight.current
        ) return;

        setError("");
        setSuccess("");

        if (
            decision === "verified" &&
            Number(selected.variance) !== 0
        ) {
            setError(
                "A reconciliation with an unresolved variance cannot be verified."
            );
            return;
        }

        if (
            decision === "queried" &&
            !verificationRemarks.trim()
        ) {
            setError("Provide a reason for the query.");
            return;
        }

        inFlight.current = true;
        setBusy(true);

        try {
            await treasuryApi.verifyReconciliation(
                selected.reconciliation_id,
                {
                    decision,
                    remarks: verificationRemarks.trim()
                }
            );

            setSuccess(
                decision === "verified"
                    ? "Cash reconciliation verified successfully."
                    : "Reconciliation queried successfully."
            );

            setVerificationRemarks("");

            await onSuccess?.();

        } catch (error) {
            setError(errorMessage(error));
        } finally {
            inFlight.current = false;
            setBusy(false);
        }
    }

    function inspect(record) {
        setSelectedId(record.reconciliation_id);
        setDecision(
            Number(record.variance) === 0
                ? "verified"
                : "queried"
        );
        setVerificationRemarks("");
        setError("");
        setSuccess("");
    }

    return (
        <div className="reconciliation-workspace">

            {error && (
                <div role="alert"
                    className="treasury-alert error">
                    {error}
                </div>
            )}

            {success && (
                <div role="status"
                    className="treasury-alert success">
                    {success}
                </div>
            )}

            <div className="reconciliation-summary">
                <div className="reconciliation-metric">
                    <span>Current Book Balance</span>
                    <h2>{money(cashBalance)}</h2>
                </div>

                <div className="reconciliation-metric">
                    <span>Last Verified Cash</span>
                    <h2>
                        {lastVerified
                            ? money(lastVerified.physical_balance)
                            : "Not yet verified"}
                    </h2>
                    <small>
                        {lastVerified?.reconciliation_date}
                    </small>
                </div>
            </div>

            {canSubmit && (
                <section className="dashboard-panel">
                    <h3>Submit Physical Cash Count</h3>

                    <p>
                        Declare the actual cash in your custody.
                        The system calculates the official book
                        balance and variance.
                    </p>

                    <form
                        className="reconciliation-form"
                        onSubmit={submitCount}
                    >
                        <div className="reconciliation-fields">
                            <label>
                                Reconciliation Date
                                <input
                                    type="date"
                                    value={date}
                                    max={todayInNigeria()}
                                    onChange={event =>
                                        setDate(event.target.value)
                                    }
                                    required
                                    disabled={busy}
                                />
                            </label>

                            <label>
                                Physical Cash (NGN)
                                <input
                                    type="text"
                                    inputMode="decimal"
                                    value={physical}
                                    placeholder="0.00"
                                    onChange={event =>
                                        setPhysical(event.target.value)
                                    }
                                    required
                                    disabled={busy}
                                />
                            </label>
                        </div>

                        {lockedDate && (
                            <div className="treasury-alert error">
                                This date has already been verified.
                            </div>
                        )}

                        {previewVariance !== null && (
                            <div className="reconciliation-metric">
                                <span>Estimated Cash Variance</span>
                                <h2>{money(previewVariance)}</h2>
                                <small>
                                    {previewVariance === 0
                                        ? "Cash matches current book balance."
                                        : previewVariance < 0
                                            ? "Cash shortage detected."
                                            : "Cash surplus detected."}
                                </small>
                            </div>
                        )}

                        {date !== todayInNigeria() && (
                            <p>
                                The historical book balance will be
                                calculated by the server.
                            </p>
                        )}

                        <label>
                            Remarks
                            <textarea
                                value={remarks}
                                maxLength={500}
                                rows={4}
                                onChange={event =>
                                    setRemarks(event.target.value)
                                }
                                disabled={busy}
                                placeholder="Explain discrepancies or record observations."
                            />
                        </label>

                        <button
                            className="reconciliation-primary"
                            type="submit"
                            disabled={busy || lockedDate}
                        >
                            {busy
                                ? "Processing..."
                                : "Submit Cash Count"}
                        </button>
                    </form>
                </section>
            )}

            <section className="dashboard-panel">
                <h3>Cash Reconciliation History</h3>

                <div className="treasury-table-wrap">
                    <table className="treasury-table">
                        <thead>
                            <tr>
                                <th>Date</th>
                                <th>Book Balance</th>
                                <th>Physical Cash</th>
                                <th>Variance</th>
                                <th>Status</th>
                                <th>Submitted By</th>
                                <th>Verified By</th>
                                <th>Action</th>
                            </tr>
                        </thead>

                        <tbody>
                            {records.map(record => (
                                <tr key={record.reconciliation_id}>
                                    <td>{record.reconciliation_date}</td>
                                    <td>{money(record.book_balance)}</td>
                                    <td>{money(record.physical_balance)}</td>
                                    <td>{money(record.variance)}</td>
                                    <td>
                                        <span className={
                                            `treasury-status ${record.status}`
                                        }>
                                            {record.status}
                                        </span>
                                    </td>
                                    <td>{record.submitted_by}</td>
                                    <td>{record.verified_by || "-"}</td>
                                    <td>
                                        <button
                                            type="button"
                                            className="treasury-review-button"
                                            onClick={() => inspect(record)}
                                            disabled={busy}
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
                            No reconciliation records.
                        </p>
                    )}
                </div>
            </section>

            {selected && (
                <section className="dashboard-panel">
                    <div className="reconciliation-heading">
                        <h3>Reconciliation Details</h3>

                        <button
                            type="button"
                            className="treasury-review-button"
                            onClick={() => setSelectedId(null)}
                            disabled={busy}
                        >
                            Close
                        </button>
                    </div>

                    <div className="reconciliation-summary">
                        {[
                            ["Date", selected.reconciliation_date],
                            ["Cooperative Period", selected.period_name],
                            ["Book Balance", money(selected.book_balance)],
                            ["Physical Cash", money(selected.physical_balance)],
                            ["Variance", money(selected.variance)],
                            ["Status", selected.status],
                            ["Submitted By", selected.submitted_by],
                            ["Verified By", selected.verified_by || "-"],
                            ["Treasurer Remarks", selected.remarks || "-"],
                            ["Verification Remarks",
                                selected.verification_remarks || "-"]
                        ].map(([label, value]) => (
                            <div
                                className="reconciliation-metric"
                                key={label}
                            >
                                <span>{label}</span>
                                <strong>{value}</strong>
                            </div>
                        ))}
                    </div>

                    {canVerify &&
                        selected.status === "submitted" && (
                        <form
                            className="reconciliation-form"
                            onSubmit={verifyCount}
                        >
                            <h3>Financial Secretary Decision</h3>

                            <label>
                                Decision
                                <select
                                    value={decision}
                                    onChange={event =>
                                        setDecision(event.target.value)
                                    }
                                    disabled={busy}
                                >
                                    <option
                                        value="verified"
                                        disabled={
                                            Number(selected.variance) !== 0
                                        }
                                    >
                                        Verify Reconciliation
                                    </option>
                                    <option value="queried">
                                        Query Reconciliation
                                    </option>
                                </select>
                            </label>

                            <label>
                                Verification Remarks
                                <textarea
                                    rows={4}
                                    maxLength={500}
                                    value={verificationRemarks}
                                    onChange={event =>
                                        setVerificationRemarks(
                                            event.target.value
                                        )
                                    }
                                    required={decision === "queried"}
                                    disabled={busy}
                                />
                            </label>

                            <button
                                type="submit"
                                className="reconciliation-primary"
                                disabled={busy}
                            >
                                {busy
                                    ? "Processing..."
                                    : "Record Decision"}
                            </button>
                        </form>
                    )}
                </section>
            )}
        </div>
    );
}
