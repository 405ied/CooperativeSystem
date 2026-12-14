import "./CashBookTraceability.css";

const statusLabels = {
    original: "Original",
    reversed: "Reversed",
    reversal_entry: "Reversal Entry",
    other_entry: "Other Entry",
    unverified_link: "Unverified Link"
};

const transactionLabels = {
    bank_withdrawal: "Bank Withdrawal",
    expense: "Expenditure",
    bank_return: "Bank Return",
    cash_receipt: "Cash Receipt",
    opening_balance: "Opening Balance",
    reversal: "Reversal"
};

function Detail({ label, value }) {
    return (
        <div className="cashbook-audit-field">
            <dt>{label}</dt>
            <dd>{value ?? "Unavailable"}</dd>
        </div>
    );
}

export default function CashBookTraceability({ record }) {
    const status = Object.hasOwn(
        statusLabels,
        record.accounting_status
    )
        ? record.accounting_status
        : "unknown";

    const isReversal = status === "reversal_entry";

    const isReversed = status === "reversed";

    const isSubsequent =
        status === "original" &&
        record.reversal_posted_after_period === true;

    const hasConfirmedReversal =
        isReversed || isSubsequent;

    return (
        <div className="cashbook-traceability">

            <span className={`cashbook-accounting-badge ${status}`}>
                {statusLabels[status] || "Status Unavailable"}
            </span>

            {isSubsequent && (
                <div className="cashbook-subsequent-notice">
                    Subsequently reversed on{" "}
                    {record.linked_reversal_date}.
                    Outside this reporting period.
                </div>
            )}

            {status === "unverified_link" && (
                <div className="cashbook-link-warning">
                    Accounting linkage requires verification.
                </div>
            )}

            <details className="cashbook-audit-details">

                <summary>Accounting Details</summary>

                <dl className="cashbook-audit-grid">

                    <Detail
                        label="Transaction ID"
                        value={record.transaction_id}
                    />

                    <Detail
                        label="Journal ID"
                        value={record.journal_id}
                    />

                    <Detail
                        label="Accounting status as of"
                        value={record.accounting_status_as_of}
                    />

                    {isReversal && (
                        <>
                            <Detail
                                label="Original reference"
                                value={record.original_transaction_reference}
                            />

                            <Detail
                                label="Original transaction date"
                                value={record.original_transaction_date}
                            />

                            <Detail
                                label="Original transaction type"
                                value={
                                    transactionLabels[
                                        record.original_transaction_type
                                    ] ||
                                    record.original_transaction_type
                                }
                            />

                            <Detail
                                label="Original transaction ID"
                                value={record.reversal_of_transaction_id}
                            />

                            <Detail
                                label="Original journal ID"
                                value={record.original_journal_id}
                            />

                            <Detail
                                label="Reversal journal ID"
                                value={record.journal_id}
                            />
                        </>
                    )}

                    {hasConfirmedReversal && (
                        <>
                            <Detail
                                label={
                                    isSubsequent
                                        ? "Subsequent reversal reference"
                                        : "Reversal reference"
                                }
                                value={record.linked_reversal_reference}
                            />

                            <Detail
                                label="Reversal posting date"
                                value={record.linked_reversal_date}
                            />

                            <Detail
                                label="Reversal transaction ID"
                                value={record.linked_reversal_transaction_id}
                            />

                            <Detail
                                label="Reversal journal ID"
                                value={record.linked_reversal_journal_id}
                            />
                        </>
                    )}

                </dl>

            </details>

        </div>
    );
}