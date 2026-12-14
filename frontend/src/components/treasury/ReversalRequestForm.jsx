import { useEffect, useRef, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import "./ReversalRequestForm.css";

const PAGE_SIZE = 20;

const labels = {
    bank_withdrawal: "Bank withdrawal",
    expense: "Expenditure",
    bank_return: "Bank return"
};

function money(value) {
    const [whole, fraction = "00"] =
        String(value ?? "0.00").split(".");

    return `₦${BigInt(whole).toLocaleString("en-NG")}.${fraction.padEnd(2, "0")}`;
}

export default function ReversalRequestForm({
    onCancel,
    onSuccess
}) {
    const [search, setSearch] = useState("");
    const [query, setQuery] = useState("");
    const [offset, setOffset] = useState(0);
    const [revision, setRevision] = useState(0);
    const [result, setResult] = useState(null);
    const [selected, setSelected] = useState(null);
    const [postingDate, setPostingDate] = useState("");
    const [reason, setReason] = useState("");
    const [evidence, setEvidence] = useState("");
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [uncertain, setUncertain] = useState(false);

    const submitting = useRef(false);

    useEffect(() => {
        let active = true;

        async function load() {
            setLoading(true);
            setError("");
            setResult(null);

            try {
                const data =
                    await treasuryApi.getEligibleReversalTransactions({
                        search: query,
                        limit: PAGE_SIZE,
                        offset
                    });

                if (!active) return;

                setResult(data);

                const windows =
                    data.postingControls?.postingWindows || [];

                setPostingDate(previous => {
                    const valid = windows.some(window =>
                        previous >= window.startDate &&
                        previous <= window.endDate
                    );

                    if (valid) return previous;

                    return windows.at(-1)?.endDate || "";
                });

            } catch (err) {
                if (!active) return;

                setError(
                    err.response?.data?.message ||
                    "Unable to retrieve eligible transactions."
                );

            } finally {
                if (active) setLoading(false);
            }
        }

        load();

        return () => {
            active = false;
        };
    }, [query, offset, revision]);

    const records = result?.records || [];
    const total = Number(result?.pagination?.total || 0);
    const controls = result?.postingControls;
    const windows = controls?.postingWindows || [];

    const validDate =
        Boolean(selected && postingDate) &&
        postingDate >= selected.transaction_date &&
        windows.some(window =>
            postingDate >= window.startDate &&
            postingDate <= window.endDate
        );

    const canSubmit =
        Boolean(selected) &&
        Boolean(controls?.canSubmit) &&
        validDate &&
        reason.trim().length > 0 &&
        reason.trim().length <= 500 &&
        evidence.trim().length <= 255 &&
        !loading &&
        !saving &&
        !uncertain;

    function searchTransactions() {
        setSelected(null);
        setOffset(0);
        setQuery(search.trim());
        setRevision(value => value + 1);
    }

    function changePage(value) {
        setSelected(null);
        setOffset(value);
    }

    function selectTransaction(record) {
        setSelected(record);
        setError("");
    }

    async function submit(event) {
        event.preventDefault();

        if (submitting.current || !canSubmit) return;

        const confirmed = window.confirm(
            `Request a full reversal of ${money(selected.amount)}?\n\n` +
            `Original reference: ${selected.transaction_reference}\n` +
            `Proposed posting date: ${postingDate}\n\n` +
            "Submission will not change financial balances. " +
            "Financial Secretary approval is required."
        );

        if (!confirmed) return;

        submitting.current = true;
        setSaving(true);
        setError("");

        let response;

        try {
            response = await treasuryApi.requestReversal({
                originalTransactionId:
                    selected.transaction_id,
                postingDate,
                reason: reason.trim(),
                evidenceReference: evidence.trim()
            });

        } catch (err) {
            const status = err.response?.status;

            if (!status || status >= 500) {
                setUncertain(true);

                setError(
                    "Submission could not be confirmed. " +
                    "Close this form and check the reversal register " +
                    "before attempting another request."
                );
            } else {
                setError(
                    err.response?.data?.message ||
                    "The reversal request was rejected."
                );

                if (status === 409) {
                    setSelected(null);
                    setRevision(value => value + 1);
                }
            }

            return;

        } finally {
            submitting.current = false;
            setSaving(false);
        }

        onSuccess(response);
    }

    return (
        <section className="dashboard-panel reversal-request-form">
            <div className="reversal-heading">
                <div>
                    <span className="section-eyebrow">
                        Controlled Financial Correction
                    </span>

                    <h3>New Reversal Request</h3>

                    <p>
                        Select the original transaction and explain
                        why its accounting entry requires reversal.
                    </p>
                </div>

                <button
                    type="button"
                    className="treasury-review-button"
                    disabled={saving}
                    onClick={onCancel}
                >
                    Close Form
                </button>
            </div>

            {error && (
                <div
                    role="alert"
                    className="treasury-alert error"
                >
                    {error}
                </div>
            )}

            <fieldset disabled={saving || uncertain}>
                <div className="reversal-search">
                    <label>
                        Find an eligible transaction

                        <input
                            type="search"
                            maxLength={100}
                            value={search}
                            placeholder="Reference, description or counterparty"
                            onChange={event =>
                                setSearch(event.target.value)
                            }
                            onKeyDown={event => {
                                if (event.key === "Enter") {
                                    event.preventDefault();
                                    searchTransactions();
                                }
                            }}
                        />
                    </label>

                    <button
                        type="button"
                        className="treasury-review-button"
                        disabled={loading}
                        onClick={searchTransactions}
                    >
                        Search
                    </button>

                    <button
                        type="button"
                        className="treasury-review-button"
                        disabled={loading}
                        onClick={() => {
                            setSearch("");
                            setQuery("");
                            setOffset(0);
                            setSelected(null);
                            setRevision(value => value + 1);
                        }}
                    >
                        Clear
                    </button>
                </div>

                {loading && (
                    <p role="status">
                        Loading eligible transactions...
                    </p>
                )}

                {result && (
                    <>
                        <div className="treasury-table-wrap">
                            <table className="treasury-table reversal-selection-table">
                                <thead>
                                    <tr>
                                        <th>Select</th>
                                        <th>Reference / Description</th>
                                        <th>Date</th>
                                        <th>Type</th>
                                        <th>Amount</th>
                                    </tr>
                                </thead>

                                <tbody>
                                    {records.map(record => (
                                        <tr
                                            key={record.transaction_id}
                                            className={
                                                selected?.transaction_id ===
                                                record.transaction_id
                                                    ? "selected"
                                                    : ""
                                            }
                                        >
                                            <td>
                                                <input
                                                    type="radio"
                                                    name="originalTransaction"
                                                    aria-label={`Select ${record.transaction_reference}`}
                                                    checked={
                                                        selected?.transaction_id ===
                                                        record.transaction_id
                                                    }
                                                    onChange={() =>
                                                        selectTransaction(record)
                                                    }
                                                />
                                            </td>

                                            <td>
                                                <strong>
                                                    {record.transaction_reference}
                                                </strong>

                                                <small>
                                                    {record.description}
                                                </small>
                                            </td>

                                            <td>
                                                {record.transaction_date}
                                            </td>

                                            <td>
                                                {labels[record.transaction_type] ||
                                                    record.transaction_type}
                                            </td>

                                            <td className="reversal-amount">
                                                {money(record.amount)}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {records.length === 0 && (
                            <p className="empty-state">
                                No eligible transactions match your search.
                            </p>
                        )}

                        <div className="reversal-pagination">
                            <span>
                                {total} eligible transaction(s)
                            </span>

                            <div>
                                <button
                                    type="button"
                                    className="treasury-review-button"
                                    disabled={offset === 0 || loading}
                                    onClick={() =>
                                        changePage(
                                            Math.max(0, offset - PAGE_SIZE)
                                        )
                                    }
                                >
                                    Previous
                                </button>

                                <button
                                    type="button"
                                    className="treasury-review-button"
                                    disabled={
                                        offset + records.length >= total ||
                                        loading
                                    }
                                    onClick={() =>
                                        changePage(offset + PAGE_SIZE)
                                    }
                                >
                                    Next
                                </button>
                            </div>
                        </div>
                    </>
                )}
            </fieldset>

            {selected && (
                <div className="reversal-selected-details">
                    <div>
                        <span>Original reference</span>
                        <strong>
                            {selected.transaction_reference}
                        </strong>
                    </div>

                    <div>
                        <span>Original amount</span>
                        <strong>{money(selected.amount)}</strong>
                    </div>

                    <div>
                        <span>Original transaction date</span>
                        <strong>{selected.transaction_date}</strong>
                    </div>

                    <div>
                        <span>Original transaction type</span>
                        <strong>
                            {labels[selected.transaction_type]}
                        </strong>
                    </div>
                </div>
            )}

            {controls && (
                <div className="reversal-date-controls">
                    <strong>Accounting date controls</strong>

                    <p>
                        Latest verified reconciliation:{" "}
                        {controls.latestVerifiedReconciliation ||
                            "None"}
                    </p>

                    <p>
                        Latest Treasury posting:{" "}
                        {controls.latestTransactionDate ||
                            "None"}
                    </p>

                    {windows.length > 0 ? (
                        <ul>
                            {windows.map(window => (
                                <li key={window.periodId}>
                                    {window.periodName}:{" "}
                                    {window.startDate} to{" "}
                                    {window.endDate}
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p role="alert">
                            No permissible posting date is currently
                            available. Contact the Financial Secretary.
                        </p>
                    )}
                </div>
            )}

            <form onSubmit={submit}>
                <fieldset disabled={saving || uncertain}>
                    <div className="treasury-form-grid">
                        <label>
                            Proposed posting date *

                            <input
                                type="date"
                                required
                                min={windows[0]?.startDate}
                                max={controls?.today}
                                value={postingDate}
                                disabled={!controls?.canSubmit}
                                onChange={event =>
                                    setPostingDate(event.target.value)
                                }
                            />
                        </label>

                        <label>
                            Supporting evidence reference

                            <input
                                maxLength={255}
                                value={evidence}
                                placeholder="Receipt or document reference"
                                onChange={event =>
                                    setEvidence(event.target.value)
                                }
                            />
                        </label>

                        <label className="treasury-full-width">
                            Reason for reversal *

                            <textarea
                                required
                                rows={4}
                                maxLength={500}
                                value={reason}
                                placeholder="Explain the original posting error."
                                onChange={event =>
                                    setReason(event.target.value)
                                }
                            />

                            <small>
                                {reason.length}/500 characters
                            </small>
                        </label>
                    </div>

                    {selected && postingDate && !validDate && (
                        <div
                            role="alert"
                            className="treasury-alert error"
                        >
                            Select a date within an eligible accounting
                            period and outside reconciliation protection.
                        </div>
                    )}

                    <div className="reversal-policy">
                        <strong>Important financial control</strong>

                        <p>
                            This request does not create a financial
                            journal or change the cash balance.
                            The Financial Secretary must approve it.
                        </p>

                        <p>
                            A reversal corrects an accounting entry.
                            It must not be used to represent money
                            recovered or refunded when no such
                            movement occurred.
                        </p>
                    </div>

                    <div className="reversal-form-actions">
                        <button
                            type="button"
                            className="treasury-review-button"
                            onClick={onCancel}
                        >
                            Cancel
                        </button>

                        <button
                            type="submit"
                            className="treasury-submit"
                            disabled={!canSubmit}
                        >
                            {saving
                                ? "Submitting request..."
                                : "Submit Reversal Request"}
                        </button>
                    </div>
                </fieldset>
            </form>
        </section>
    );
}
