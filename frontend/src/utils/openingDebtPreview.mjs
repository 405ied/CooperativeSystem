export const OPENING_DEBT_FIELDS = Object.freeze({
    normal_loan: "normalLoanOutstanding",
    compassion_loan: "compassionLoanOutstanding",
    internal_business: "internalBusinessOutstanding",
    external_business: "externalBusinessOutstanding"
});

function parseKobo(value) {
    const text = String(value ?? "").trim();

    if (text === "") return 0n;

    if (!/^\d+(?:\.\d{1,2})?$/.test(text)) {
        return null;
    }

    const [whole, fraction = ""] = text.split(".");

    const amount =
        BigInt(whole) * 100n +
        BigInt(fraction.padEnd(2, "0"));

    if (amount > 999999999999999n) {
        return null;
    }

    return amount;
}

function positiveInteger(value) {
    const text = String(value ?? "").trim();

    if (!/^\d+$/.test(text)) return null;

    const number = Number(text);

    return Number.isSafeInteger(number) && number > 0
        ? number
        : null;
}

function validDate(value) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) {
        return false;
    }

    const date = new Date(`${value}T00:00:00Z`);

    return Number.isFinite(date.getTime()) &&
        date.toISOString().slice(0, 10) === value;
}

export function addRepaymentMonths(date, months) {
    if (
        !validDate(date) ||
        !Number.isInteger(months) ||
        months < 0
    ) {
        return null;
    }

    const [year, month, day] = date.split("-").map(Number);

    const target = new Date(
        Date.UTC(year, month - 1 + months, 1)
    );

    const lastDay = new Date(
        Date.UTC(
            target.getUTCFullYear(),
            target.getUTCMonth() + 1,
            0
        )
    ).getUTCDate();

    target.setUTCDate(Math.min(day, lastDay));

    return target.toISOString().slice(0, 10);
}

function invalid(error) {
    return {
        valid: false,
        active: true,
        error
    };
}

export function previewOpeningDebt({
    type,
    amount,
    term = {},
    periods = [],
    effectiveDate = ""
}) {
    if (!Object.hasOwn(OPENING_DEBT_FIELDS, type)) {
        return invalid("Unknown debt category.");
    }

    const principal = parseKobo(amount);

    if (principal === null) {
        return invalid("Enter a valid outstanding amount.");
    }

    if (principal === 0n) {
        return {
            valid: true,
            active: false,
            monthlyMinimum: 0,
            finalPayment: 0
        };
    }

    const mode = term.repaymentMode ?? "installments";

    if (!["installments", "overdue"].includes(mode)) {
        return invalid("Invalid repayment mode.");
    }

    if (mode === "overdue" && type !== "external_business") {
        return invalid(
            "Overdue recovery is available only for external business."
        );
    }

    const overdue = mode === "overdue";

    const months = overdue
        ? 0
        : positiveInteger(term.remainingMonths);

    if (!overdue && (months === null || months > 600)) {
        return invalid("Enter 1-600 remaining monthly payments.");
    }

    const firstPeriodId = positiveInteger(term.firstPeriodId);

    const period = periods.find(
        item => Number(item.period_id) === firstPeriodId
    );

    if (!period || !validDate(period.end_date)) {
        return invalid("Select an available first repayment period.");
    }

    if (
        effectiveDate &&
        (
            !validDate(effectiveDate) ||
            period.end_date < effectiveDate
        )
    ) {
        return invalid(
            "The first repayment period cannot precede the opening balance."
        );
    }

    if (
        type === "compassion_loan" &&
        (principal + BigInt(months) - 1n) /
            BigInt(months) > 2000000n
    ) {
        return invalid(
            "Compassion-loan monthly repayments cannot exceed NGN 20,000."
        );
    }

    const monthly = overdue
        ? principal
        : principal / BigInt(months) / 100n * 100n;

    const final = overdue
        ? principal
        : principal - monthly * BigInt(months - 1);

    return {
        valid: true,
        active: true,
        liabilityType: type,
        repaymentMode: mode,
        remainingMonths: months,
        firstPeriodId,
        monthlyMinimum: Number(monthly) / 100,
        finalPayment: Number(final) / 100,
        firstDueDate: period.end_date,
        maturityDate: addRepaymentMonths(
            period.end_date,
            overdue ? 0 : months - 1
        )
    };
}

export function previewOpeningDebts(
    form,
    terms = {},
    periods = []
) {
    const previews = Object.entries(OPENING_DEBT_FIELDS)
        .map(([type, field]) => ({
            type,
            field,
            ...previewOpeningDebt({
                type,
                amount: form[field],
                term: terms[type] || {},
                periods,
                effectiveDate: form.effectiveDate
            })
        }));

    const active = previews.filter(item => item.active);

    const valid = active.every(item => item.valid);

    const monthlyKobo = active
        .filter(item =>
            item.valid &&
            item.repaymentMode !== "overdue"
        )
        .reduce(
            (sum, item) =>
                sum + Math.round(item.monthlyMinimum * 100),
            0
        );

    const overdueKobo = active
        .filter(item =>
            item.valid &&
            item.repaymentMode === "overdue"
        )
        .reduce(
            (sum, item) =>
                sum + Math.round(item.monthlyMinimum * 100),
            0
        );

    return {
        valid,
        previews,
        monthlyTotal: valid ? monthlyKobo / 100 : null,
        overdueTotal: valid ? overdueKobo / 100 : null
    };
}