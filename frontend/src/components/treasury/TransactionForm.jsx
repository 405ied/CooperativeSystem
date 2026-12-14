
import { useEffect, useState, useRef } from "react";
import treasuryApi from "../../api/treasuryApi";

function today() {
    return new Intl.DateTimeFormat("en-CA", {
        timeZone: "Africa/Lagos",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
    }).format(new Date());
}

function newReference() {
    return `TRY-${crypto.randomUUID()}`;
}

function money(value) {
    return new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN"
    }).format(Number(value));
}

function initialForm() {
    return {
        transactionType: "expense",
        transactionDate: today(),
        transactionReference: newReference(),
        amount: "",
        bankAccountId: "",
        categoryId: "",
        counterparty: "",
        description: "",
        externalReference: "",
        evidenceReference: ""
    };
}

export default function TransactionForm({
    cashBalance,
    lastVerifiedDate,
    onSuccess
}) {
    const [form, setForm] = useState(initialForm);
    const [categories, setCategories] = useState([]);
    const [banks, setBanks] = useState([]);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const posting = useRef(false);

    useEffect(() => {
        let active = true;

        Promise.all([
            treasuryApi.getCategories(),
            treasuryApi.getBankAccounts()
        ])
            .then(([categoryRows, bankRows]) => {
                if (!active) return;

                setCategories(categoryRows);
                setBanks(bankRows);
            })
            .catch(error => {
                if (!active) return;

                setError(
                    error.response?.data?.message ||
                    "Unable to load transaction options."
                );
            })
            .finally(() => {
                if (active) setLoading(false);
            });

        return () => {
            active = false;
        };
    }, []);

    function update(field, value) {
        setForm(previous => ({
            ...previous,
            [field]: value
        }));
    }

    const isExpense =
        form.transactionType === "expense";

    const isWithdrawal =
        form.transactionType === "bank_withdrawal";

    const amount = Number(form.amount || 0);

    const projectedBalance =
        Number(cashBalance) +
        (isWithdrawal ? amount : -amount);

    const lockedDate =
        Boolean(lastVerifiedDate) &&
        form.transactionDate <= lastVerifiedDate;

    const insufficientCash =
        !isWithdrawal &&
        amount > Number(cashBalance);

    const validAmount =
        /^\d{1,16}(\.\d{1,2})?$/.test(form.amount) &&
        amount > 0;

    async function submit(event) {
        event.preventDefault();

        if (posting.current) return;

        setError("");
        setSuccess("");

        if (!validAmount) {
            setError("Enter a valid positive amount.");
            return;
        }

        if (lockedDate) {
            setError(
                "This date is protected by a verified reconciliation."
            );
            return;
        }

        if (form.transactionDate > today()) {
            setError("Future transactions are not permitted.");
            return;
        }

        if (insufficientCash) {
            setError("Insufficient cash at hand.");
            return;
        }

        if (!form.description.trim()) {
            setError("Transaction description is required.");
            return;
        }

        if (isExpense && !form.categoryId) {
            setError("Select an expense category.");
            return;
        }

        if (!isExpense && !form.bankAccountId) {
            setError("Select a bank account.");
            return;
        }

        const confirmed = window.confirm(
            `Record ${money(amount)} as ${
                isExpense
                    ? "expenditure"
                    : isWithdrawal
                        ? "a bank withdrawal"
                        : "a bank return"
            }?\n\n` +
            `Reference: ${form.transactionReference}\n` +
            "This will create a financial journal."
        );

        if (!confirmed) return;

        posting.current = true;
        setSaving(true);

        try {
            const payload = {
                transactionDate: form.transactionDate,
                transactionReference: form.transactionReference,
                amount: form.amount,
                description: form.description.trim(),
                counterparty: form.counterparty.trim(),
                externalReference:
                    form.externalReference.trim(),
                evidenceReference:
                    form.evidenceReference.trim()
            };

            if (isExpense) {
                payload.categoryId = form.categoryId;
            } else {
                payload.bankAccountId = form.bankAccountId;
            }

            let result;

            if (isWithdrawal) {
                result =
                    await treasuryApi.recordWithdrawal(payload);
            } else if (isExpense) {
                result =
                    await treasuryApi.recordExpense(payload);
            } else {
                result =
                    await treasuryApi.recordBankReturn(payload);
            }

            setSuccess(
                `Transaction recorded successfully. ` +
                `Reference: ${result.transactionReference}. ` +
                `Cash balance: ${money(result.cashBalance)}.`
            );

            setForm(initialForm());

        } catch (error) {
            setError(
                error.response?.data?.message ||
                "Posting could not be confirmed. Refresh the cash book and check the transaction reference before retrying."
            );

            return;

        } finally {
            posting.current = false;
            setSaving(false);
        }

        try {
            await onSuccess?.();
        } catch {
            setError(
                "Transaction was recorded, but the dashboard could not be refreshed."
            );
        }
    }

    return (
        <section className="dashboard-panel treasury-entry">
            <div className="panel-header">
                <h3>Record Treasury Transaction</h3>
            </div>

            <p>
                Record cash movements and automatically
                generate accounting journals.
            </p>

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

            <form onSubmit={submit}>
                <fieldset disabled={saving || loading}>

                    <div className="treasury-form-grid">

                        <label>
                            Transaction type
                            <select
                                value={form.transactionType}
                                onChange={e => update(
                                    "transactionType",
                                    e.target.value
                                )}
                            >
                                <option value="expense">
                                    Expenditure
                                </option>
                                <option value="bank_withdrawal">
                                    Bank withdrawal
                                </option>
                                <option value="bank_return">
                                    Return cash to bank
                                </option>
                            </select>
                        </label>

                        <label>
                            Transaction date
                            <input
                                type="date"
                                required
                                max={today()}
                                value={form.transactionDate}
                                onChange={e => update(
                                    "transactionDate",
                                    e.target.value
                                )}
                            />
                        </label>

                        <label>
                            Amount (NGN)
                            <input
                                type="text"
                                inputMode="decimal"
                                required
                                placeholder="0.00"
                                value={form.amount}
                                onChange={e => update(
                                    "amount",
                                    e.target.value
                                )}
                            />
                        </label>

                        {isExpense ? (
                            <label>
                                Expense category
                                <select
                                    required
                                    value={form.categoryId}
                                    onChange={e => update(
                                        "categoryId",
                                        e.target.value
                                    )}
                                >
                                    <option value="">
                                        Select category
                                    </option>

                                    {categories.map(category => (
                                        <option
                                            key={category.category_id}
                                            value={category.category_id}
                                        >
                                            {category.category_name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        ) : (
                            <label>
                                {isWithdrawal
                                    ? "Source bank account"
                                    : "Destination bank account"}

                                <select
                                    required
                                    value={form.bankAccountId}
                                    onChange={e => update(
                                        "bankAccountId",
                                        e.target.value
                                    )}
                                >
                                    <option value="">
                                        Select bank account
                                    </option>

                                    {banks.map(bank => (
                                        <option
                                            key={bank.bank_account_id}
                                            value={bank.bank_account_id}
                                        >
                                            {bank.account_name}
                                        </option>
                                    ))}
                                </select>
                            </label>
                        )}

                        <label>
                            Payee / Counterparty
                            <input
                                maxLength={150}
                                value={form.counterparty}
                                onChange={e => update(
                                    "counterparty",
                                    e.target.value
                                )}
                            />
                        </label>

                        <label>
                            Receipt / Bank reference
                            <input
                                maxLength={120}
                                value={form.externalReference}
                                onChange={e => update(
                                    "externalReference",
                                    e.target.value
                                )}
                            />
                        </label>

                        <label className="treasury-full-width">
                            Transaction description
                            <textarea
                                required
                                rows={3}
                                maxLength={255}
                                value={form.description}
                                onChange={e => update(
                                    "description",
                                    e.target.value
                                )}
                            />
                        </label>

                        <label>
                            Supporting document reference
                            <input
                                maxLength={255}
                                value={form.evidenceReference}
                                onChange={e => update(
                                    "evidenceReference",
                                    e.target.value
                                )}
                            />
                        </label>

                        <label>
                            System transaction reference
                            <input
                                readOnly
                                value={form.transactionReference}
                            />
                        </label>

                    </div>

                    <div className="treasury-posting-summary">
                        <div>
                            <span>Current cash balance</span>
                            <strong>{money(cashBalance)}</strong>
                        </div>

                        <div>
                            <span>Cash movement</span>
                            <strong>
                                {isWithdrawal ? "+" : "-"}
                                {money(amount)}
                            </strong>
                        </div>

                        <div>
                            <span>Estimated balance after posting</span>
                            <strong>
                                {money(projectedBalance)}
                            </strong>
                        </div>
                    </div>

                    {lockedDate && (
                        <p className="treasury-alert error">
                            This date is protected by a verified
                            cash reconciliation.
                        </p>
                    )}

                    {insufficientCash && (
                        <p className="treasury-alert error">
                            Insufficient cash at hand.
                        </p>
                    )}

                    <button
                        type="submit"
                        className="treasury-submit"
                        disabled={
                            saving ||
                            loading ||
                            lockedDate ||
                            insufficientCash ||
                            !validAmount
                        }
                    >
                        {saving
                            ? "Recording transaction..."
                            : "Record Transaction"}
                    </button>

                </fieldset>
            </form>
        </section>
    );
}
