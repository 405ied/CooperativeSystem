import React from "react";
import {
    previewOpeningDebt
} from "../utils/openingDebtPreview.mjs";

const money = value =>
    new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        minimumFractionDigits: 2,
        maximumFractionDigits: 2
    }).format(value);

const formatDate = value => {
    if (!value) return "Not available";

    return new Intl.DateTimeFormat("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC"
    }).format(new Date(`${value}T00:00:00Z`));
};

export default function OpeningDebtFields({
    type,
    amount,
    term = {},
    periods = [],
    effectiveDate,
    onChange,
    disabled = false
}) {
    if (!(Number(amount) > 0)) return null;

    const mode = term.repaymentMode || "installments";
    const overdue = mode === "overdue";

    const preview = previewOpeningDebt({
        type,
        amount,
        term,
        periods,
        effectiveDate
    });

    const eligiblePeriods = periods.filter(
        period =>
            !effectiveDate ||
            period.end_date >= effectiveDate
    );

    const selectedPeriodAvailable = eligiblePeriods.some(
        period =>
            String(period.period_id) ===
            String(term.firstPeriodId)
    );

    const update = (field, value) => {
        onChange(type, {
            ...term,
            [field]: value
        });
    };

    return (
        <fieldset
            disabled={disabled}
            style={{
                border: "1px solid #cbd5e1",
                borderRadius: 8,
                padding: 14,
                marginTop: 8,
                marginBottom: 12
            }}
        >
            <legend style={{ fontWeight: 600 }}>
                Opening repayment terms
            </legend>

            {type === "external_business" && (
                <label className="payment-field">
                    <span>Repayment mode</span>

                    <select
                        value={mode}
                        onChange={event =>
                            onChange(type, {
                                ...term,
                                repaymentMode: event.target.value,
                                remainingMonths:
                                    event.target.value === "overdue"
                                        ? 0
                                        : ""
                            })
                        }
                    >
                        <option value="installments">
                            Remaining monthly installments
                        </option>

                        <option value="overdue">
                            Verified overdue recovery
                        </option>
                    </select>
                </label>
            )}

            {!overdue && (
                <label className="payment-field">
                    <span>Remaining months</span>

                    <input
                        type="number"
                        min="1"
                        max="600"
                        step="1"
                        required
                        value={term.remainingMonths ?? ""}
                        onChange={event =>
                            update(
                                "remainingMonths",
                                event.target.value
                            )
                        }
                        placeholder="Enter remaining months"
                    />
                </label>
            )}

            <label className="payment-field">
                <span>
                    {overdue
                        ? "Recovery period"
                        : "First repayment period"}
                </span>

                <select
                    required
                    value={term.firstPeriodId ?? ""}
                    onChange={event =>
                        update(
                            "firstPeriodId",
                            event.target.value
                        )
                    }
                >
                    <option value="">
                        Select cooperative period
                    </option>

                    {term.firstPeriodId &&
                        !selectedPeriodAvailable && (
                            <option
                                value={term.firstPeriodId}
                                disabled
                            >
                                Previously selected period
                                is unavailable
                            </option>
                        )}

                    {eligiblePeriods.map(period => (
                        <option
                            key={period.period_id}
                            value={period.period_id}
                        >
                            {period.period_name}
                            {" - Due "}
                            {formatDate(period.end_date)}
                        </option>
                    ))}
                </select>
            </label>

            {eligiblePeriods.length === 0 && (
                <p role="alert" style={{ color: "#b45309" }}>
                    No eligible repayment period is available.
                    Verify the cooperative accounting period.
                </p>
            )}

            {preview.valid ? (
                <div
                    style={{
                        background: "#f0fdf4",
                        color: "#14532d",
                        borderRadius: 6,
                        padding: 12,
                        marginTop: 10
                    }}
                    aria-live="polite"
                >
                    <div>
                        <strong>
                            {overdue
                                ? "Outstanding recovery: "
                                : "Regular monthly repayment: "}
                        </strong>

                        {money(preview.monthlyMinimum)}
                    </div>

                    {!overdue && (
                        <div>
                            Final repayment:{" "}
                            {money(preview.finalPayment)}
                        </div>
                    )}

                    <div>
                        {overdue
                            ? "Recovery due date: "
                            : "First due date: "}

                        {formatDate(preview.firstDueDate)}
                    </div>

                    {!overdue && (
                        <div>
                            Expected maturity:{" "}
                            {formatDate(preview.maturityDate)}
                        </div>
                    )}
                </div>
            ) : (
                <p
                    role="status"
                    style={{
                        color: "#b45309",
                        fontSize: 13
                    }}
                >
                    {preview.error}
                </p>
            )}

            {type === "compassion_loan" && (
                <small>
                    Standard monthly repayment limit:
                    {" "}{money(20000)}.
                </small>
            )}

            {(type === "internal_business" ||
                type === "external_business") && (
                <small>
                    Enter the existing contractual outstanding
                    balance. No additional business profit
                    is calculated here.
                </small>
            )}
        </fieldset>
    );
}
