import { useRef, useState } from "react";
import treasuryApi from "../../api/treasuryApi";
import "./ReversalDecision.css";

export default function ReversalDecision({
    request,
    onSuccess
}) {
    const [decision, setDecision] = useState("");
    const [remarks, setRemarks] = useState("");
    const [confirmed, setConfirmed] = useState(false);
    const [busy, setBusy] = useState(false);
    const [completed, setCompleted] = useState(false);
    const [error, setError] = useState("");

    const submitting = useRef(false);

    if (!request || request.status !== "pending") {
        return null;
    }

    const isApproval = decision === "approve";
    const isRejection = decision === "reject";

    const validRemarks =
        remarks.trim().length > 0 &&
        remarks.trim().length <= 500;

    const canSubmit =
        !busy &&
        !completed &&
        validRemarks &&
        (
            isRejection ||
            (isApproval && confirmed)
        );

    function selectDecision(value) {
        if (submitting.current || completed) return;

        setDecision(value);
        setRemarks("");
        setConfirmed(false);
        setError("");
    }

    async function submitDecision(event) {
        event.preventDefault();

        if (!canSubmit || submitting.current) {
            return;
        }

        submitting.current = true;
        setBusy(true);
        setError("");

        let result;

        try {
            if (isApproval) {
                result = await treasuryApi.approveReversal(
                    request.reversal_request_id,
                    {
                        financialConfirmation: true,
                        remarks: remarks.trim()
                    }
                );
            } else {
                result = await treasuryApi.rejectReversal(
                    request.reversal_request_id,
                    {
                        remarks: remarks.trim()
                    }
                );
            }

            setCompleted(true);

        } catch (err) {
            const response = err.response?.data;

            if (!err.response) {
                setError(
                    "The decision outcome could not be confirmed. " +
                    "Refresh the request details before trying again."
                );
                setCompleted(true);
            } else if (
                response?.code === "REQUEST_ALREADY_DECIDED" ||
                err.response.status >= 500
            ) {
                setError(
                    (response?.message ||
                        "The decision outcome requires verification.") +
                    " Refresh the request details before continuing."
                );
                setCompleted(true);
            } else {
                setError(
                    response?.message ||
                    "Unable to complete the reversal decision."
                );
            }

        } finally {
            submitting.current = false;
            setBusy(false);
        }

        if (result) {
            onSuccess?.(result);
        }
    }

    return (
        <section className="reversal-decision-panel">
            <div className="reversal-decision-heading">
                <div>
                    <span className="section-eyebrow">
                        Financial Authorization
                    </span>

                    <h3>Financial Secretary Decision</h3>

                    <p>
                        Examine the original transaction, supporting
                        information and proposed journal before making
                        a decision.
                    </p>
                </div>

                <span className="reversal-decision-role">
                    FINANCIAL SECRETARY
                </span>
            </div>

            <div className="reversal-decision-warning">
                <strong>Accounting responsibility</strong>

                <p>
                    Approval creates a separate, linked financial
                    journal. Rejection does not create a journal
                    or change financial balances.
                </p>

                <p>
                    A reversal must correct an accounting error.
                    It must not falsely represent money recovered
                    or refunded.
                </p>
            </div>

            {!completed && (
                <div className="reversal-decision-options">
                    <button
                        type="button"
                        className={
                            "reversal-decision-option approve " +
                            (isApproval ? "selected" : "")
                        }
                        aria-pressed={isApproval}
                        disabled={busy}
                        onClick={() => selectDecision("approve")}
                    >
                        Approve Reversal
                    </button>

                    <button
                        type="button"
                        className={
                            "reversal-decision-option reject " +
                            (isRejection ? "selected" : "")
                        }
                        aria-pressed={isRejection}
                        disabled={busy}
                        onClick={() => selectDecision("reject")}
                    >
                        Reject Request
                    </button>
                </div>
            )}

            {error && (
                <div
                    role="alert"
                    className="treasury-alert error"
                >
                    {error}
                </div>
            )}

            {decision && !completed && (
                <form
                    className="reversal-decision-form"
                    onSubmit={submitDecision}
                >
                    <h4>
                        {isApproval
                            ? "Approval Authorization"
                            : "Rejection Authorization"}
                    </h4>

                    <label>
                        {isApproval
                            ? "Approval remarks *"
                            : "Reason for rejection *"}

                        <textarea
                            value={remarks}
                            onChange={event =>
                                setRemarks(event.target.value)
                            }
                            maxLength={500}
                            rows={4}
                            required
                            disabled={busy}
                            placeholder={
                                isApproval
                                    ? "Explain why the accounting correction is justified."
                                    : "Explain why this reversal request is rejected."
                            }
                        />
                    </label>

                    <small className="reversal-remarks-counter">
                        {remarks.length}/500 characters
                    </small>

                    {isApproval && (
                        <label className="reversal-financial-confirmation">
                            <input
                                type="checkbox"
                                checked={confirmed}
                                disabled={busy}
                                onChange={event =>
                                    setConfirmed(event.target.checked)
                                }
                            />

                            <span>
                                I have examined the original transaction,
                                supporting information and proposed
                                accounting entries. I confirm that this
                                reversal is justified and accurately
                                reflects the required accounting
                                correction.
                            </span>
                        </label>
                    )}

                    <div className="reversal-decision-impact">
                        {isApproval
                            ? "Approval will post the reversal journal and update the affected ledger balances."
                            : "Rejection will preserve the original posting without creating a reversal journal."}
                    </div>

                    <div className="reversal-decision-actions">
                        <button
                            type="button"
                            className="treasury-review-button"
                            disabled={busy}
                            onClick={() => selectDecision("")}
                        >
                            Cancel
                        </button>

                        <button
                            type="submit"
                            className={
                                "reversal-decision-submit " +
                                (isApproval ? "approve" : "reject")
                            }
                            disabled={!canSubmit}
                        >
                            {busy
                                ? "Processing decision..."
                                : isApproval
                                    ? "Confirm Approval and Post Reversal"
                                    : "Confirm Rejection"}
                        </button>
                    </div>
                </form>
            )}
        </section>
    );
}
