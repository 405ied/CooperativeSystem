import PendingDepositTopUp from "../components/PendingDepositTopUp";
import {
    useEffect,
    useMemo,
    useState,
} from "react";

import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";
import MemberSearchSelect from "../components/MemberSearchSelect";


function Collections() {

    let storedUser = null;
    try { storedUser = JSON.parse(localStorage.getItem("user") || "null"); } catch { storedUser = null; }
    const canReverse = (storedUser?.roles || []).some(
        (role) => ["Super Administrator", "Financial Secretary"].includes(role)
    );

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
    const [success, setSuccess] = useState("");

    const [result, setResult] =
        useState(null);

    const [pendingDeposits, setPendingDeposits] = useState([]);
    const [finalizingId, setFinalizingId] = useState(null);
    const [recalculatingDepositId, setRecalculatingDepositId] = useState(null);
    const [previewingDepositId, setPreviewingDepositId] = useState(null);
    const [preparingAutomaticId,setPreparingAutomaticId]=useState(null);
    const [allocationPreviews, setAllocationPreviews] = useState({});
    const [allocationEdits, setAllocationEdits] = useState({});
    const [receipts, setReceipts] = useState([]);
    const [receiptSearch, setReceiptSearch] = useState("");
    const [reversingReceipt, setReversingReceipt] = useState(null);
    const [reversalReason, setReversalReason] = useState("");
    const [reversing, setReversing] = useState(false);
    const [scheduleFile, setScheduleFile] = useState(null);
    const [scheduleForm, setScheduleForm] = useState({ bankAccountId: "", paymentDate: new Date().toISOString().slice(0, 10), scheduleReference: "" });
    const [uploadingSchedule, setUploadingSchedule] = useState(false);
    const [recalculatingSchedule, setRecalculatingSchedule] = useState(false);
    const [restoringOctoberLevies, setRestoringOctoberLevies] = useState(false);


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
            compassionLoanPayment: "",
            businessPayment: "",externalBusinessPayment:"",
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
                    pendingResponse,
                    receiptResponse,
                ] =
                    await Promise.all([
                        api.get(
                            "/members"
                        ),

                        api.get(
                            "/collections/payment-options?memberCollections=1"
                        ),
                        api.get("/collections/pending-deposits"),
                        api.get("/collections/receipts"),
                    ]);


                const memberData =
                    memberResponse.data;

                const optionData =
                    optionsResponse.data;

                setPendingDeposits(pendingResponse.data.deposits || []);
                setAllocationPreviews({});
                setReceipts(receiptResponse.data.receipts || []);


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

                const availableBanks = optionData.paymentOptions?.bankAccounts || [];
                setScheduleForm((current) => ({
                    ...current,
                    bankAccountId: current.bankAccountId || String(availableBanks[0]?.bankAccountId || ""),
                }));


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

    const uploadSchedule = async (event) => {
        event.preventDefault();
        const uploadForm = event.currentTarget;
        if (!scheduleFile) {
            setError("Choose the bank schedule file to upload.");
            return;
        }
        setUploadingSchedule(true);
        setError("");
        setSuccess("");
        try {
            const body = new FormData();
            body.append("scheduleFile", scheduleFile);
            body.append("bankAccountId", scheduleForm.bankAccountId);
            body.append("paymentDate", scheduleForm.paymentDate);
            body.append("scheduleReference", scheduleForm.scheduleReference.trim());
            const { data } = await api.post("/collections/scheduled-payments/upload", body, {
                headers: { "Content-Type": "multipart/form-data" },
            });
            setSuccess(`${data.message} Reference: ${data.scheduleReference}. Total: ${money(data.totalAmount)}.`);
            setScheduleFile(null);
            uploadForm.reset();
            await loadPage();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to upload the scheduled payment file.");
        } finally {
            setUploadingSchedule(false);
        }
    };

    const recalculateScheduledDeposits = async () => {
        setRecalculatingSchedule(true);
        setError("");
        setSuccess("");
        try {
            const { data } = await api.post("/collections/scheduled-payments/recalculate");
            await loadPage();
            setSuccess(data.message);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to recalculate scheduled deductions.");
        } finally {
            setRecalculatingSchedule(false);
        }
    };

    const restoreOctoberScheduledLevies = async () => {
        setRestoringOctoberLevies(true);
        setError("");
        setSuccess("");
        try {
            const { data } = await api.post("/collections/scheduled-payments/restore-october-levies");
            await api.post("/collections/scheduled-payments/recalculate");
            await loadPage();
            setSuccess(`${data.message} Pending scheduled deductions have been recalculated.`);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to restore October levy deductions.");
        } finally {
            setRestoringOctoberLevies(false);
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
            "BANK_SCHEDULE",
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
            setSuccess("");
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
                        compassionLoanPayment: Number(form.compassionLoanPayment || 0),
                        externalBusinessPayment:Number(form.externalBusinessPayment||0),
                        loanAllocationMode: "separate",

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


                const response = await api.post("/collections/pending-deposits", payload);


                if (
                    !response.data.success
                ) {
                    throw new Error(
                        response.data.message ||
                        "Payment failed."
                    );
                }


                setSuccess(response.data.message);
                await loadPage();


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

    const finalizeDeposit = async (pendingDepositId) => {
        setFinalizingId(pendingDepositId); setError(""); setSuccess("");
        try {
            const { staffAllocation, reviewDigest } = allocationPreviews[pendingDepositId] || {};
            const { data } = await api.post(`/collections/pending-deposits/${pendingDepositId}/finalize`, { staffAllocation, reviewDigest });
            setAllocationEdits((current) => { const next = { ...current }; delete next[pendingDepositId]; return next; });
            setResult(data.receipt);
            setSuccess("Reviewed allocation posted successfully. The receipt is ready.");
            setAllocationPreviews((current) => { const next = { ...current }; delete next[pendingDepositId]; return next; });
            await loadPage();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to post this allocated deposit.");
            if (["ALLOCATION_MISMATCH","AUTO_ALLOCATION_CHANGED","AUTO_REVIEW_REQUIRED","MONTHLY_DEBT_MINIMUM","STAFF_ALLOCATION_CHANGED"].includes(requestError.response?.data?.code)) {
                setAllocationPreviews((current) => { const next = { ...current }; delete next[pendingDepositId]; return next; });
                await loadPage();
            }
        } finally { setFinalizingId(null); }
    };

    const previewDepositAllocation = async (pendingDepositId, staffAllocation) => {
        setPreviewingDepositId(pendingDepositId);
        setError("");
        setSuccess("");
        try {
            const { data } = await api.post(`/collections/pending-deposits/${pendingDepositId}/preview-allocation`, { staffAllocation });
            if (!staffAllocation) setAllocationEdits((current) => { const next = { ...current }; delete next[pendingDepositId]; return next; });
            setAllocationPreviews((current) => ({ ...current, [pendingDepositId]: data }));
            setSuccess(data.valid ? "Allocation preview is ready and the selected repayments can be applied." : "Allocation preview found amounts that cannot be applied as requested. Return it to the member for correction.");
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to preview this member allocation.");
        } finally {
            setPreviewingDepositId(null);
        }
    };

    const prepareAutomaticDeposit=async(id)=>{
        setPreparingAutomaticId(id);setError('');setSuccess('');
        try{const {data}=await api.post(`/collections/pending-deposits/${id}/prepare-automatic-allocation`);
            await loadPage();setSuccess(data.message);await previewDepositAllocation(id);
        }catch(e){setError(e.response?.data?.message||'Unable to prepare this automatic allocation. Check the repayment terms.');}
        finally{setPreparingAutomaticId(null);}
    };

    const recalculateDeposit = async (pendingDepositId) => {
        setRecalculatingDepositId(pendingDepositId);
        setError("");
        setSuccess("");
        try {
            const { data } = await api.post(`/collections/pending-deposits/${pendingDepositId}/recalculate`);
            await loadPage();
            setSuccess(`${data.message} Compulsory: ${money(data.protectedAmount)}; member allocation: ${money(data.distributableAmount)}.`);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to recalculate this scheduled deduction.");
        } finally {
            setRecalculatingDepositId(null);
        }
    };

    const searchReceipts = async (event) => {
        event.preventDefault();
        setError("");
        try {
            const { data } = await api.get("/collections/receipts", { params: { search: receiptSearch.trim() } });
            setReceipts(data.receipts || []);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to search receipt history.");
        }
    };

    const reverseReceipt = async (event) => {
        event.preventDefault();
        if (!reversingReceipt || !reversalReason.trim()) return;
        setReversing(true); setError(""); setSuccess("");
        try {
            const { data } = await api.post(`/collections/${reversingReceipt.receiptId}/reverse`, { reason: reversalReason.trim() });
            setSuccess(data.message || `Receipt ${reversingReceipt.receiptNo} reversed successfully.`);
            setReversingReceipt(null); setReversalReason("");
            const response = await api.get("/collections/receipts", { params: { search: receiptSearch.trim() } });
            setReceipts(response.data.receipts || []);
            await loadPage();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to reverse this receipt.");
        } finally {
            setReversing(false);
        }
    };

    const reopenReversedAllocation = async (receipt) => {
        setError("");
        setSuccess("");
        try {
            const { data } = await api.post(`/collections/receipts/${receipt.receiptId}/reopen-allocation`);
            setSuccess(data.message || "The reversed deposit is available for member reallocation.");
            const [receiptResponse] = await Promise.all([
                api.get("/collections/receipts", { params: { search: receiptSearch.trim() } }),
                loadPage()
            ]);
            setReceipts(receiptResponse.data.receipts || []);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to return this deposit for reallocation.");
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

                    <p>Confirm deposits, receive member authorization, and post the final allocation.</p>

                </div>

            </div>


            {error && (
                <div className="form-alert error">
                    {error}
                </div>
            )}
            {success && <div className="form-alert success">{success}</div>}

            <form className="dashboard-panel payment-form-panel" onSubmit={uploadSchedule}>
                <div className="panel-header">
                    <div>
                        <span className="section-eyebrow">Bank schedule</span>
                        <h3>Upload scheduled member deductions</h3>
                        <p>Upload a CSV or Excel file with one row per member. Only this period’s development and feasibility levies are reserved automatically; members allocate the remaining amount. Uploading the same date and reference again refreshes entries that are still awaiting member authorization.</p>
                    </div>
                    <a className="secondary-button" href="/scheduled-payment-template.csv" download>Download template</a>
                </div>
                <div className="form-grid">
                    <FormField label="Cooperative bank">
                        <select required value={scheduleForm.bankAccountId} onChange={(event) => setScheduleForm((current) => ({ ...current, bankAccountId: event.target.value }))}>
                            <option value="">Select bank</option>
                            {bankAccounts.map((bank) => <option key={bank.bankAccountId} value={bank.bankAccountId}>{bank.bankName} · {bank.accountNumber}</option>)}
                        </select>
                    </FormField>
                    <FormField label="Deduction date">
                        <input type="date" required value={scheduleForm.paymentDate} onChange={(event) => setScheduleForm((current) => ({ ...current, paymentDate: event.target.value }))} />
                    </FormField>
                    <FormField label="Bank schedule reference">
                        <input required maxLength="90" value={scheduleForm.scheduleReference} onChange={(event) => setScheduleForm((current) => ({ ...current, scheduleReference: event.target.value }))} placeholder="e.g. October 2026 schedule" />
                    </FormField>
                    <FormField label="Schedule file">
                        <input type="file" required accept=".csv,.xlsx,.xls" onChange={(event) => setScheduleFile(event.target.files?.[0] || null)} />
                    </FormField>
                </div>
                <p className="loan-form-note">Required columns: <strong>Membership Number</strong> and <strong>Amount</strong>. Duplicate members, unknown accounts, or invalid amounts will stop the entire upload. Maximum file size: 10 MB.</p>
                <div className="payment-form-actions"><button className="primary-button" disabled={uploadingSchedule || loading || !bankAccounts.length}>{uploadingSchedule ? "Uploading schedule..." : "Upload scheduled payments"}</button></div>
            </form>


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
                                Deposit confirmation
                            </span>

                            <h3>
                                Confirm money received
                            </h3>
                        </div>
                    </div>


                    <div className="form-grid">

                        <FormField
                            label="Member"
                        >
                            <MemberSearchSelect
                                members={members}
                                value={form.memberId}
                                onChange={(memberId) => changeField("memberId", memberId)}
                                disabled={loading}
                            />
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
                                placeholder={selectedMethod?.code === "BANK_SCHEDULE" ? "Bank schedule reference (optional)" : "Bank transfer reference"}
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


                    <div className="form-section-divider"><div><strong>Member allocation</strong><span>After confirmation, this deposit appears in the member portal for authorization. No ledger balance is changed yet.</span></div></div>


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
                                    ? "Confirming Deposit..."
                                    : "Confirm Deposit"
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
                                Iléya or Ramadan Savings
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

            <section className="dashboard-panel pending-deposit-panel">
                <div className="panel-header"><div><span className="section-eyebrow">Two-stage posting</span><h3>Deposits awaiting completion</h3><p>Only current-period development and feasibility levies are reserved; members allocate the balance.</p><small>Restoring October levy payments credits the same amounts to members’ Ordinary Savings, preserving the original bank receipts.</small></div><div className="report-actions"><button type="button" className="table-action-button" disabled={restoringOctoberLevies || loading || recalculatingSchedule} onClick={restoreOctoberScheduledLevies}>{restoringOctoberLevies ? "Restoring..." : "Restore October Levies & Recalculate"}</button><button type="button" className="table-action-button" disabled={recalculatingSchedule || loading || restoringOctoberLevies} onClick={recalculateScheduledDeposits}>{recalculatingSchedule ? "Recalculating..." : "Recalculate Scheduled Deposits"}</button><button type="button" className="secondary-button" onClick={loadPage}>Refresh</button></div></div>
                <div className="form-alert"><strong>Unposted deposits: {money(pendingDeposits.reduce((sum,deposit)=>sum+deposit.amount,0))}</strong><p>These confirmed deposits are not yet included in posted receipts or the accounting journals. Keep this total in your bank reconciliation until posting completes.</p><p>From the 19th of the closing month (Nigeria time), the system suggests allocations for deposits the member has yet to authorize. The Financial Secretary or Super Administrator can edit the suggestion and preview the result before final posting.</p></div>
                {!pendingDeposits.length && <p className="member-empty-state">There are no deposits awaiting member allocation.</p>}
                <div className="pending-deposit-list">{pendingDeposits.map((deposit) => {
                    const allocationPreview = allocationPreviews[deposit.pendingDepositId];
                    const edit = allocationEdits[deposit.pendingDepositId];
                    const editing = canReverse && deposit.automaticPrepared && Boolean(edit);
                    const editedPreview = editing && Object.entries(edit).every(([key, value]) =>
                        Number(value) === allocationPreview?.staffAllocation?.[key]);
                    const reviewing = previewingDepositId === deposit.pendingDepositId || finalizingId === deposit.pendingDepositId;
                    const allocationOrder={businessPayment:0,externalBusinessPayment:1,compassionLoanPayment:2,loanPayment:3,targetSavings:4,ordinarySavings:5};
                    const allocationNames = { loanPayment: allocationPreview?.loanAllocationMode === "combined" ? "Combined loan repayment (previous instruction)" : "Normal loan repayment", compassionLoanPayment: "Compassion loan repayment", externalBusinessPayment:"External loan/business repayment",externalBusiness:"External loan/business repayment",businessPayment: "Internal business repayment", normalLoan: "Normal loan repayment", compassionLoan: "Compassion loan repayment", internalBusiness: "Internal business repayment", developmentLevyArrears: "Development levy arrears", developmentLevy: "Current development levy", feasibilityLevy: "Feasibility levy", targetSavings: "Iléya or Ramadan savings", ordinarySavings: "Ordinary savings" };
                    return <article key={deposit.pendingDepositId}>
                        <div className="pending-deposit-row">
                            <div><strong>{deposit.memberName}</strong><span>{deposit.membershipNo} · {String(deposit.paymentDate).slice(0, 10)}</span></div>
                            <div><strong>{money(deposit.amount)}</strong><span>{money(deposit.protectedAmount)} compulsory · {money(deposit.distributableAmount)} member allocation</span><span>{deposit.status === "ready_to_post" ? (deposit.automaticPrepared ? "Automatic allocation ready for staff review" : Number(deposit.distributableAmount) === 0 ? "Compulsory only - ready to post" : "Member authorized") : deposit.status === "processing" ? "Posting in progress" : deposit.automaticReviewRequired ? "Automatic allocation needs staff review" : deposit.automaticEligible ? "Eligible - allocation not yet prepared" : "Awaiting member"}</span><span>Automatic allocation from {new Date(deposit.automaticAllocationAt).toLocaleString("en-NG",{timeZone:"Africa/Lagos"})} (Nigeria time)</span></div>
                            <div className="report-actions">
                                {deposit.status==='awaiting_member'&&deposit.automaticEligible&&<button type="button" className="table-action-button" disabled={preparingAutomaticId===deposit.pendingDepositId} onClick={()=>prepareAutomaticDeposit(deposit.pendingDepositId)}>{preparingAutomaticId===deposit.pendingDepositId?'Preparing…':'Prepare automatic allocation'}</button>}
                                <PendingDepositTopUp deposit={deposit} onSaved={loadPage}/>
                                {['awaiting_member', 'ready_to_post'].includes(deposit.status) && <button type="button" className="table-action-button" disabled={recalculatingDepositId === deposit.pendingDepositId} onClick={() => recalculateDeposit(deposit.pendingDepositId)}>{recalculatingDepositId === deposit.pendingDepositId ? "Recalculating..." : "Recalculate"}</button>}
                                {deposit.status === "ready_to_post" && <button type="button" className="table-action-button" disabled={previewingDepositId === deposit.pendingDepositId} onClick={() => previewDepositAllocation(deposit.pendingDepositId)}>{previewingDepositId === deposit.pendingDepositId ? "Previewing..." : "Preview allocation"}</button>}
                                {deposit.status==='ready_to_post'&&<button type="button" className="primary-button" disabled={!allocationPreview?.valid || reviewing || (editing && !editedPreview)} onClick={() => finalizeDeposit(deposit.pendingDepositId)}>{finalizingId === deposit.pendingDepositId ? "Posting..." : "Final post"}</button>}
                            </div>
                        </div>
                        {allocationPreview && <div className={`pending-deposit-preview ${allocationPreview.valid ? "valid" : "invalid"}`}>
                            <strong>{allocationPreview.valid ? "Preview: allocation can be posted" : "Preview: staff review needed"}</strong>
                            <span>Compulsory deductions: {money(allocationPreview.compulsoryAmount)} · Available to allocate: {money(allocationPreview.distributableAmount)}</span>
                            {canReverse && deposit.automaticPrepared && (
                                editing ? <div>
                                    <p>Allocate the full {money(allocationPreview.distributableAmount)} across these fields.</p>
                                    <div className="form-grid">{Object.keys(allocationOrder).map((key) => <label key={key}>
                                        {allocationNames[key]}
                                        <input type="number" min="0" step="0.01" value={edit[key]} disabled={reviewing}
                                            onChange={(event) => {
                                                const value = event.target.value;
                                                setAllocationEdits((current) => ({ ...current, [deposit.pendingDepositId]: { ...edit, [key]: value } }));
                                            }} />
                                    </label>)}</div>
                                    <button type="button" className="table-action-button" disabled={reviewing}
                                        onClick={() => previewDepositAllocation(deposit.pendingDepositId, edit)}>
                                        {reviewing ? "Working…" : "Preview edited allocation"}
                                    </button>
                                </div> : <button type="button" className="table-action-button" disabled={reviewing}
                                    onClick={() => setAllocationEdits((current) => ({ ...current, [deposit.pendingDepositId]: allocationPreview.requested }))}>
                                    Edit suggested allocation
                                </button>
                            )}
                            <div className="allocation-preview-columns">
                                <div>{deposit.automaticPrepared&&!allocationPreview.staffAllocation&&<p>Active standing instructions apply after required monthly minimums, counting payments already posted this period. Unassigned money clears business before loans: foodstuff, Iléya ram, then commodities. Target savings requires an instruction.</p>}<b>{allocationPreview.staffAllocation ? "Staff-edited allocation" : deposit.automaticPrepared ? "Suggested allocation" : "Member requested"}</b>{Object.entries(allocationPreview.requested || {}).sort(([a],[b])=>(allocationOrder[a]??9)-(allocationOrder[b]??9)).filter(([, amount]) => Number(amount) > 0).map(([key, amount]) => <span key={key}>{allocationNames[key] || key}: <strong>{money(amount)}</strong></span>)}</div>
                                <div><b>Calculated posting</b>{Object.entries(allocationPreview.applied || {}).sort(([a],[b])=>(allocationOrder[a]??9)-(allocationOrder[b]??9)).filter(([, amount]) => Number(amount) > 0).map(([key, amount]) => <span key={key}>{allocationNames[key] || key}: <strong>{money(amount)}</strong></span>)}</div>
                            </div>
                            {allocationPreview.issues?.map((issue) => <small key={issue}>{issue}</small>)}
                        </div>}
                    </article>;
                })}</div>
            </section>

            <section className="dashboard-panel">
                <div className="panel-header"><div><span className="section-eyebrow">Audit control</span><h3>Posted Receipts</h3><p>Search, review allocations and reverse an incorrect posted receipt.</p></div></div>
                <form className="members-toolbar" onSubmit={searchReceipts}>
                    <div className="search-box"><input type="search" value={receiptSearch} onChange={(event) => setReceiptSearch(event.target.value)} placeholder="Membership no., receipt no., reference or member name" /></div>
                    <button type="submit" className="secondary-button">Search receipts</button>
                </form>
                <div className="table-wrapper">
                    <table className="dashboard-table">
                        <thead><tr><th>Receipt</th><th>Member</th><th>Date</th><th>Reference</th><th>Amount</th><th>Allocations</th><th>Status</th><th>Action</th></tr></thead>
                        <tbody>{receipts.map((receipt) => <tr key={receipt.receiptId}>
                            <td><strong className="receipt-number">{receipt.receiptNo}</strong><small>ID #{receipt.receiptId}</small></td>
                            <td><strong>{receipt.memberName}</strong><small>{receipt.membershipNo}</small></td>
                            <td>{String(receipt.receiptDate).slice(0, 10)}</td>
                            <td>{receipt.externalReference || receipt.paymentMethod}</td>
                            <td className="amount-cell">{money(receipt.amount)}</td>
                            <td>{receipt.allocations.length ? receipt.allocations.map((allocation) => <small key={`${receipt.receiptId}-${allocation.allocationType}`}>{allocation.allocationType.replaceAll("_", " ")}: {money(allocation.amount)}</small>) : "—"}</td>
                            <td><span className={`status-badge ${receipt.status}`}>{receipt.status}</span>{receipt.reversalReason && <small>{receipt.reversalReason}</small>}</td>
                            <td>{receipt.status === "posted" && canReverse ? <button type="button" className="table-action-button" onClick={() => { setReversingReceipt(receipt); setReversalReason(""); }}>Reverse</button> : receipt.status === "reversed" && receipt.hasPendingDeposit && canReverse ? <button type="button" className="table-action-button" onClick={() => reopenReversedAllocation(receipt)}>Return for reallocation</button> : "—"}</td>
                        </tr>)}</tbody>
                    </table>
                    {!receipts.length && <div className="empty-state">No matching member-payment receipts found.</div>}
                </div>
            </section>

            {reversingReceipt && canReverse && <form className="dashboard-panel loan-disbursement-form" onSubmit={reverseReceipt}>
                <div className="panel-header"><div><span className="section-eyebrow">Controlled reversal</span><h3>Reverse {reversingReceipt.receiptNo}</h3><p>{reversingReceipt.memberName} · {money(reversingReceipt.amount)}</p></div></div>
                <p className="loan-form-note">This posts a reversing journal and preserves the original receipt in the audit trail. It cannot be undone from this screen.</p>
                <label className="payment-field"><span>Mandatory reversal reason</span><textarea rows="3" required value={reversalReason} onChange={(event) => setReversalReason(event.target.value)} placeholder="Explain why this receipt must be reversed" /></label>
                <div className="payment-form-actions"><button type="button" className="table-action-button" disabled={reversing} onClick={() => { setReversingReceipt(null); setReversalReason(""); }}>Cancel</button><button type="submit" className="primary-button large" disabled={reversing || !reversalReason.trim()}>{reversing ? "Reversing..." : "Confirm Reversal"}</button></div>
            </form>}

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
            "Fisebililah/Fine",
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
            "Iléya or Ramadan Savings",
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
