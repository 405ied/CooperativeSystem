import {
    useEffect,
    useMemo,
    useState,
} from "react";

import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";


function Collections() {

    const [members, setMembers] =
        useState([]);

    const [paymentMethods, setPaymentMethods] =
        useState([]);

    const [bankAccounts, setBankAccounts] =
        useState([]);

    const [loading, setLoading] =
        useState(true);

    const [submitting, setSubmitting] =
        useState(false);

    const [error, setError] =
        useState("");

    const [result, setResult] =
        useState(null);


    const today =
        new Date()
            .toISOString()
            .slice(0, 10);


    const [form, setForm] =
        useState({
            memberId: "",
            paymentMethodId: "",
            bankAccountId: "",
            paymentDate: today,
            totalAmount: "",
            externalReference: "",

            loanPayment: "",
            businessPayment: "",
            targetSavings: "",
            ordinarySavings: "",
        });


    const money =
        (value) =>
            `₦${Number(
                value || 0
            ).toLocaleString(
                "en-NG",
                {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                }
            )}`;


    /*
    |--------------------------------------------------------------------------
    | LOAD MEMBERS + PAYMENT OPTIONS
    |--------------------------------------------------------------------------
    */

    const loadPage =
        async () => {

            setLoading(true);
            setError("");

            try {

                const [
                    memberResponse,
                    optionsResponse,
                ] =
                    await Promise.all([
                        api.get(
                            "/members"
                        ),

                        api.get(
                            "/collections/payment-options"
                        ),
                    ]);


                const memberData =
                    memberResponse.data;

                const optionData =
                    optionsResponse.data;


                setMembers(
                    memberData.members ||
                    memberData.data ||
                    []
                );


                setPaymentMethods(
                    optionData
                        .paymentOptions
                        ?.paymentMethods ||
                    []
                );


                setBankAccounts(
                    optionData
                        .paymentOptions
                        ?.bankAccounts ||
                    []
                );


                /*
                 * Default to BANK if available.
                 */

                const bankMethod =
                    optionData
                        .paymentOptions
                        ?.paymentMethods
                        ?.find(
                            method =>
                                method.code ===
                                "BANK"
                        );


                const firstBank =
                    optionData
                        .paymentOptions
                        ?.bankAccounts?.[0];


                setForm(
                    previous => ({
                        ...previous,

                        paymentMethodId:
                            bankMethod
                                ?.paymentMethodId ||
                            "",

                        bankAccountId:
                            firstBank
                                ?.bankAccountId ||
                            "",
                    })
                );


            } catch (error) {

                console.error(
                    "Collections load error:",
                    error
                );


                setError(
                    error.response
                        ?.data
                        ?.message ||
                    error.message ||
                    "Unable to load collection form."
                );


            } finally {

                setLoading(false);
            }
        };


    useEffect(
        () => {
            loadPage();
        },
        []
    );


    /*
    |--------------------------------------------------------------------------
    | SELECTED PAYMENT METHOD
    |--------------------------------------------------------------------------
    */

    const selectedMethod =
        useMemo(
            () =>
                paymentMethods.find(
                    method =>
                        String(
                            method.paymentMethodId
                        ) ===
                        String(
                            form.paymentMethodId
                        )
                ),
            [
                paymentMethods,
                form.paymentMethodId,
            ]
        );


    const requiresBank =
        [
            "BANK",
            "CHEQUE",
            "POS",
        ].includes(
            selectedMethod?.code
        );


    /*
    |--------------------------------------------------------------------------
    | FORM CHANGE
    |--------------------------------------------------------------------------
    */

    const changeField =
        (
            field,
            value
        ) => {

            setForm(
                previous => ({
                    ...previous,
                    [field]:
                        value,
                })
            );
        };


    /*
    |--------------------------------------------------------------------------
    | SUBMIT PAYMENT
    |--------------------------------------------------------------------------
    */

    const handleSubmit =
        async (event) => {

            event.preventDefault();

            setSubmitting(true);
            setError("");
            setResult(null);


            try {

                if (
                    !form.memberId
                ) {
                    throw new Error(
                        "Please select a member."
                    );
                }


                if (
                    !form.paymentMethodId
                ) {
                    throw new Error(
                        "Please select a payment method."
                    );
                }


                if (
                    !form.totalAmount ||
                    Number(
                        form.totalAmount
                    ) <= 0
                ) {
                    throw new Error(
                        "Enter a valid payment amount."
                    );
                }


                if (
                    requiresBank &&
                    !form.bankAccountId
                ) {
                    throw new Error(
                        "Please select the receiving bank account."
                    );
                }


                const payload = {

                    memberId:
                        Number(
                            form.memberId
                        ),

                    paymentMethodId:
                        Number(
                            form.paymentMethodId
                        ),

                    bankAccountId:
                        requiresBank
                            ? Number(
                                form.bankAccountId
                            )
                            : null,

                    paymentDate:
                        form.paymentDate,

                    totalAmount:
                        Number(
                            form.totalAmount
                        ),

                    externalReference:
                        form.externalReference
                            .trim() ||
                        null,


                    instructions: {

                        loanPayment:
                            Number(
                                form.loanPayment ||
                                0
                            ),

                        businessPayment:
                            Number(
                                form.businessPayment ||
                                0
                            ),

                        targetSavings:
                            Number(
                                form.targetSavings ||
                                0
                            ),

                        ordinarySavings:
                            Number(
                                form.ordinarySavings ||
                                0
                            ),
                    },
                };


                const response =
                    await api.post(
                        "/collections/member-payment",
                        payload
                    );


                if (
                    !response.data.success
                ) {
                    throw new Error(
                        response.data.message ||
                        "Payment failed."
                    );
                }


                setResult(
                    response.data.receipt
                );


                /*
                 * Clear transaction amounts but keep
                 * selected member/payment settings.
                 */

                setForm(
                    previous => ({
                        ...previous,

                        totalAmount:
                            "",

                        externalReference:
                            "",

                        loanPayment:
                            "",

                        businessPayment:
                            "",

                        targetSavings:
                            "",

                        ordinarySavings:
                            "",
                    })
                );


            } catch (error) {

                console.error(
                    "Payment submission error:",
                    error
                );


                setError(
                    error.response
                        ?.data
                        ?.message ||
                    error.message ||
                    "Unable to post payment."
                );


            } finally {

                setSubmitting(false);
            }
        };


    /*
    |--------------------------------------------------------------------------
    | PRINT RECEIPT
    |--------------------------------------------------------------------------
    */

    const openReceiptPdf =
        async () => {

            if (
                !result?.receiptId
            ) {
                return;
            }


            try {

                const response =
                    await api.get(
                        `/reports/receipts/${result.receiptId}/pdf`,
                        {
                            responseType:
                                "blob",
                        }
                    );


                const url =
                    URL.createObjectURL(
                        response.data
                    );


                window.open(
                    url,
                    "_blank"
                );


                setTimeout(
                    () =>
                        URL.revokeObjectURL(
                            url
                        ),
                    60000
                );


            } catch (error) {

                console.error(
                    "Receipt PDF error:",
                    error
                );


                setError(
                    "Payment posted, but the receipt PDF could not be opened."
                );
            }
        };


    if (
        loading
    ) {
        return (
            <DashboardLayout>
                <div className="page-message">
                    Loading collection form...
                </div>
            </DashboardLayout>
        );
    }


    return (
        <DashboardLayout>

            <div className="page-header">

                <div>

                    <span className="section-eyebrow">
                        Collections
                    </span>

                    <h2>
                        Member Payment
                    </h2>

                    <p>
                        Receive and automatically allocate
                        member payments.
                    </p>

                </div>

            </div>


            {error && (
                <div className="form-alert error">
                    {error}
                </div>
            )}


            <div className="collection-layout">

                <form
                    className="dashboard-panel payment-form-panel"
                    onSubmit={
                        handleSubmit
                    }
                >

                    <div className="panel-header">
                        <div>
                            <span className="section-eyebrow">
                                New Transaction
                            </span>

                            <h3>
                                Payment Details
                            </h3>
                        </div>
                    </div>


                    <div className="form-grid">

                        <FormField
                            label="Member"
                        >
                            <select
                                value={
                                    form.memberId
                                }
                                onChange={
                                    event =>
                                        changeField(
                                            "memberId",
                                            event.target.value
                                        )
                                }
                                required
                            >

                                <option value="">
                                    Select member
                                </option>

                                {
                                    members.map(
                                        member => {

                                            const id =
                                                member.member_id ||
                                                member.memberId;

                                            const no =
                                                member.membership_no ||
                                                member.membershipNo;

                                            const name =
                                                member.memberName ||
                                                `${member.first_name || member.firstName || ""} ${member.last_name || member.lastName || ""}`.trim();


                                            return (
                                                <option
                                                    key={id}
                                                    value={id}
                                                >
                                                    {no} · {name}
                                                </option>
                                            );
                                        }
                                    )
                                }

                            </select>
                        </FormField>


                        <FormField
                            label="Payment Date"
                        >
                            <input
                                type="date"
                                value={
                                    form.paymentDate
                                }
                                onChange={
                                    event =>
                                        changeField(
                                            "paymentDate",
                                            event.target.value
                                        )
                                }
                                required
                            />
                        </FormField>


                        <FormField
                            label="Payment Method"
                        >
                            <select
                                value={
                                    form.paymentMethodId
                                }
                                onChange={
                                    event =>
                                        changeField(
                                            "paymentMethodId",
                                            event.target.value
                                        )
                                }
                                required
                            >

                                <option value="">
                                    Select method
                                </option>

                                {
                                    paymentMethods.map(
                                        method => (
                                            <option
                                                key={
                                                    method.paymentMethodId
                                                }
                                                value={
                                                    method.paymentMethodId
                                                }
                                            >
                                                {method.name}
                                            </option>
                                        )
                                    )
                                }

                            </select>
                        </FormField>


                        <FormField
                            label="Receiving Bank"
                        >
                            <select
                                value={
                                    form.bankAccountId
                                }
                                onChange={
                                    event =>
                                        changeField(
                                            "bankAccountId",
                                            event.target.value
                                        )
                                }
                                disabled={
                                    !requiresBank
                                }
                            >

                                <option value="">
                                    {
                                        requiresBank
                                            ? "Select bank"
                                            : "Not required"
                                    }
                                </option>

                                {
                                    bankAccounts.map(
                                        bank => (
                                            <option
                                                key={
                                                    bank.bankAccountId
                                                }
                                                value={
                                                    bank.bankAccountId
                                                }
                                            >
                                                {bank.bankName}
                                                {" · "}
                                                {bank.accountNumber}
                                            </option>
                                        )
                                    )
                                }

                            </select>
                        </FormField>


                        <FormField
                            label="Amount Received"
                        >
                            <input
                                type="number"
                                min="0"
                                step="0.01"
                                placeholder="0.00"
                                value={
                                    form.totalAmount
                                }
                                onChange={
                                    event =>
                                        changeField(
                                            "totalAmount",
                                            event.target.value
                                        )
                                }
                                required
                            />
                        </FormField>


                        <FormField
                            label="Transaction Reference"
                        >
                            <input
                                type="text"
                                placeholder="NIP / cheque / transfer reference"
                                value={
                                    form.externalReference
                                }
                                onChange={
                                    event =>
                                        changeField(
                                            "externalReference",
                                            event.target.value
                                        )
                                }
                            />
                        </FormField>

                    </div>


                    <div className="form-section-divider">

                        <div>
                            <strong>
                                Member Instructions
                            </strong>

                            <span>
                                Optional. Mandatory obligations
                                still take priority.
                            </span>
                        </div>

                    </div>


                    <div className="form-grid">

                        <MoneyField
                            label="Loan Payment"
                            value={
                                form.loanPayment
                            }
                            onChange={
                                value =>
                                    changeField(
                                        "loanPayment",
                                        value
                                    )
                            }
                        />


                        <MoneyField
                            label="Internal Business Payment"
                            value={
                                form.businessPayment
                            }
                            onChange={
                                value =>
                                    changeField(
                                        "businessPayment",
                                        value
                                    )
                            }
                        />


                        <MoneyField
                            label="Target Savings"
                            value={
                                form.targetSavings
                            }
                            onChange={
                                value =>
                                    changeField(
                                        "targetSavings",
                                        value
                                    )
                            }
                        />


                        <MoneyField
                            label="Ordinary Savings Request"
                            value={
                                form.ordinarySavings
                            }
                            onChange={
                                value =>
                                    changeField(
                                        "ordinarySavings",
                                        value
                                    )
                            }
                        />

                    </div>


                    <div className="payment-form-actions">

                        <button
                            type="submit"
                            className="primary-button large"
                            disabled={
                                submitting
                            }
                        >
                            {
                                submitting
                                    ? "Posting Payment..."
                                    : "Post Member Payment"
                            }
                        </button>

                    </div>

                </form>


                <div className="collection-side">

                    <div className="dashboard-panel">

                        <div className="panel-header">

                            <div>
                                <span className="section-eyebrow">
                                    Allocation Rules
                                </span>

                                <h3>
                                    Payment Priority
                                </h3>
                            </div>

                        </div>


                        <ol className="priority-list">

                            <li>
                                Monthly levies
                            </li>

                            <li>
                                Onboarding obligations
                            </li>

                            <li>
                                Required Share Capital
                            </li>

                            <li>
                                Due Internal Business
                            </li>

                            <li>
                                Due loan repayments
                            </li>

                            <li>
                                Member-directed extra repayments
                            </li>

                            <li>
                                Target Savings
                            </li>

                            <li>
                                Residual to Ordinary Savings
                            </li>

                        </ol>

                    </div>


                    {
                        result &&
                        (
                            <PaymentResult
                                result={
                                    result
                                }
                                money={
                                    money
                                }
                                onPrint={
                                    openReceiptPdf
                                }
                            />
                        )
                    }

                </div>

            </div>

        </DashboardLayout>
    );
}


function FormField({
    label,
    children,
}) {

    return (
        <label className="payment-field">

            <span>
                {label}
            </span>

            {children}

        </label>
    );
}


function MoneyField({
    label,
    value,
    onChange,
}) {

    return (
        <FormField label={label}>

            <div className="money-input">

                <span>
                    ₦
                </span>

                <input
                    type="number"
                    min="0"
                    step="0.01"
                    placeholder="0.00"
                    value={value}
                    onChange={
                        event =>
                            onChange(
                                event.target.value
                            )
                    }
                />

            </div>

        </FormField>
    );
}


function PaymentResult({
    result,
    money,
    onPrint,
}) {

    const allocationRows = [
        [
            "Development Levy",
            result.allocations
                ?.developmentLevy,
        ],
        [
            "Feasibility/Fine Levy",
            result.allocations
                ?.feasibilityLevy,
        ],
        [
            "Registration Fee",
            result.allocations
                ?.registrationFee,
        ],
        [
            "Bylaw Fee",
            result.allocations
                ?.bylawFee,
        ],
        [
            "Passbook Fee",
            result.allocations
                ?.passbookFee,
        ],
        [
            "Share Capital",
            result.allocations
                ?.shares,
        ],
        [
            "Normal Loan",
            result.allocations
                ?.normalLoan,
        ],
        [
            "Compassion Loan",
            result.allocations
                ?.compassionLoan,
        ],
        [
            "Internal Business",
            result.allocations
                ?.internalBusiness,
        ],
        [
            "Target Savings",
            result.allocations
                ?.targetSavings,
        ],
        [
            "Ordinary Savings",
            result.allocations
                ?.ordinarySavings,
        ],
    ].filter(
        ([, value]) =>
            Number(
                value || 0
            ) > 0
    );


    return (
        <div className="dashboard-panel payment-success">

            <div className="success-icon">
                ✓
            </div>

            <span className="section-eyebrow">
                Payment Posted
            </span>

            <h3>
                {result.receiptNo}
            </h3>

            <p className="success-member">
                {result.memberName}
                {" · "}
                {result.membershipNo}
            </p>


            <div className="success-total">

                <span>
                    Amount Received
                </span>

                <strong>
                    {money(
                        result.totalAmount
                    )}
                </strong>

            </div>


            <div className="allocation-list">

                {
                    allocationRows.map(
                        (
                            [
                                label,
                                value,
                            ]
                        ) => (

                            <div
                                className="allocation-row"
                                key={label}
                            >

                                <span>
                                    {label}
                                </span>

                                <strong>
                                    {money(value)}
                                </strong>

                            </div>

                        )
                    )
                }

            </div>


            <button
                type="button"
                className="receipt-button"
                onClick={
                    onPrint
                }
            >
                Print / View Receipt
            </button>

        </div>
    );
}


export default Collections;
