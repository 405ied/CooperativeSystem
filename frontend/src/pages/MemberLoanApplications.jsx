import {statementFileIssue,loanSubmissionMessage} from "../utils/loanSubmission.mjs";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import memberApi from "../api/memberApi";

const money = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", minimumFractionDigits: 2,
}).format(Number(value || 0));

const applicationGuidance = (application) => {
    if (application.status === "draft") return { title: "Incomplete old request", message: "Start a new application above using the combined statement upload.", step: 0 };
    if (application.status === "awaiting_guarantors") return { title: "Awaiting guarantors", message: "Both selected guarantors must accept before officials receive this application.", step: 0 };
    if (application.status === "guarantor_declined") return { title: "Guarantor declined", message: "A guarantor declined. Submit a new application with two willing guarantors.", step: 0 };
    if (application.status === "submitted") return { title: "Submitted successfully", message: "The cooperative has received your request. No further action is required now.", step: 1 };
    if (application.status === "under_review") return { title: "Under cooperative review", message: "Your eligibility and supporting documents are being assessed.", step: 2 };
    if (application.status === "approved" && application.financingStatus === "active") return { title: "Approved and active", message: "Your loan account is active. Repayment information is available on your dashboard.", step: 3 };
    if (application.status === "approved") return { title: "Application approved", message: "The cooperative has approved your request. Please await disbursement or further instructions.", step: 3 };
    if (application.status === "rejected") return { title: "Application not approved", message: "Contact the cooperative office if you need clarification or wish to discuss another option.", step: 3 };
    if (application.status === "cancelled") return { title: "Application cancelled", message: "This request is closed. You may submit a new request when appropriate.", step: 3 };
    return { title: "Processing", message: "The cooperative is processing this request.", step: 1 };
};

function MemberLoanApplications() {
    const navigate = useNavigate();
    const [searchParams]=useSearchParams();
    const [products, setProducts] = useState([]);
    const [eligibility, setEligibility] = useState(null);
    const [applications, setApplications] = useState([]);
    const [form, setForm] = useState({ productCode: searchParams.get("type")==="additional"?"QH-ADD":"QH-001", amount: "", tenureMonths: "", purpose: "", guarantorOne: "", guarantorTwo: "", transactionPin: "" });
    const [statementFile, setStatementFile] = useState(null);
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [clearingDraftId, setClearingDraftId] = useState(null);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const handleAuthError = useCallback((requestError) => {
        if (requestError.response?.data?.code === "PASSWORD_CHANGE_REQUIRED") {
            navigate("/member/change-password", { replace: true });
            return true;
        }
        if (requestError.response?.status === 401) {
            navigate("/member/login", { replace: true });
            return true;
        }
        return false;
    }, [navigate]);

    const load = useCallback(async (message = "") => {
        setLoading(true);
        setError("");
        try {
            const [optionsResponse, applicationsResponse] = await Promise.all([
                memberApi.get("/loans/options"),
                memberApi.get("/loans/applications"),
            ]);
            setProducts(optionsResponse.data.products || []);
            setEligibility(optionsResponse.data.eligibility);
            setApplications(applicationsResponse.data.applications || []);
            if (message) setSuccess(message);
        } catch (requestError) {
            if (!handleAuthError(requestError)) {
                setError(requestError.response?.data?.message || "Unable to load loan services.");
            }
        } finally {
            setLoading(false);
        }
    }, [handleAuthError]);

    useEffect(() => { load(); }, [load]);

    useEffect(()=>{if(form.productCode==='QH-ADD'){const p=products.find(x=>x.productCode==='QH-ADD');if(p?.remainingPayments)setForm(current=>({...current,tenureMonths:String(p.remainingPayments)}));}},[products,form.productCode]);
    const selectedProduct = products.find((product) => product.productCode === form.productCode);
    const activeUpdates = applications.filter((application) => ["submitted", "under_review"].includes(application.status)).length;
    const completedDecisions = applications.filter((application) => ["approved", "rejected"].includes(application.status)).length;
    const monthlyInstallment = Number(form.tenureMonths) > 0
        ? Number(form.amount || 0) / Number(form.tenureMonths)
        : 0;
    const validation = useMemo(() => {
        const amount = Number(form.amount || 0);
        const tenure = Number(form.tenureMonths || 0);
        if(form.productCode==="QH-ADD"&&!eligibility?.additionalLoan?.available)return eligibility?.additionalLoan?.message||"An additional loan requires a verified existing normal loan.";
        if (eligibility && !eligibility.retirementEligibility?.canApplyForLoans) return eligibility.retirementEligibility?.message || "New loans are unavailable within 18 months of mandatory retirement.";
        if (!amount || !tenure || !selectedProduct || !eligibility) return "";
        if (selectedProduct.maxAmount !== null && amount > selectedProduct.maxAmount) {
            return `The maximum currently available for this product is ${money(selectedProduct.maxAmount)}.`;
        }
        if (tenure < selectedProduct.minTenureMonths || tenure > selectedProduct.maxTenureMonths) {
            return `Choose a tenure between ${selectedProduct.minTenureMonths} and ${selectedProduct.maxTenureMonths} months.`;
        }
        if (monthlyInstallment > eligibility.availableMonthlyCapacity) {
            return `The estimated installment exceeds your available monthly capacity of ${money(eligibility.availableMonthlyCapacity)}.`;
        }
        return "";
    }, [eligibility, form.amount, form.tenureMonths, monthlyInstallment, selectedProduct,form.productCode]);

    const update = (event) => {
        const { name, value } = event.target;
        setForm((current) => ({ ...current, [name]: value,...(name==="productCode"&&value==="QH-ADD"?{tenureMonths:String(products.find(p=>p.productCode==="QH-ADD")?.remainingPayments||"")}: {}) }));
        setSuccess("");
    };

    const submit = async (event) => {
        event.preventDefault();
        if (validation) return;
        const fileIssue=["QH-001","QH-ADD"].includes(form.productCode)?statementFileIssue(statementFile):"";
        if (fileIssue) {
            setError(fileIssue);
            return;
        }
        const applicationForm = event.currentTarget;
        setSubmitting(true);
        setError("");
        setSuccess("");
        try {
            const body = new FormData();
            body.append("productCode", form.productCode);
            body.append("amount", String(Number(form.amount)));
            body.append("tenureMonths", String(Number(form.tenureMonths)));
            body.append("purpose", form.purpose.trim());
            body.append("guarantorOne", form.guarantorOne.trim());
            body.append("guarantorTwo", form.guarantorTwo.trim());
            body.append("transactionPin", form.transactionPin);
            if (["QH-001","QH-ADD"].includes(form.productCode) && statementFile) body.append("statement", statementFile);
            const { data } = await memberApi.post("/loans/applications", body);
            setSuccess(`${data.message} Reference: ${data.application.applicationNo}`);
            setForm((current) => ({ ...current, amount: "", tenureMonths: "", purpose: "", guarantorOne: "", guarantorTwo: "", transactionPin: "" }));
            setStatementFile(null);
            applicationForm.reset();
            await load();
        } catch (requestError) {
            if (requestError.response?.data?.code === "PIN_SETUP_REQUIRED") {
                navigate("/member/security-pin");
                return;
            }
            if (!handleAuthError(requestError)) {
                setError(loanSubmissionMessage(requestError));
            }
        } finally {
            setSubmitting(false);
        }
    };

    const clearDraft = async (applicationId) => {
        setClearingDraftId(applicationId);
        setError("");
        setSuccess("");
        try {
            const { data } = await memberApi.post(`/loans/applications/${applicationId}/cancel`);
            await load(data.message);
        } catch (requestError) {
            if (!handleAuthError(requestError)) {
                setError(requestError.response?.data?.message || "Unable to clear this draft.");
            }
        } finally {
            setClearingDraftId(null);
        }
    };

    return (
        <div className="member-portal-shell">
            <header className="member-portal-header">
                <div><p className="member-eyebrow">Member request</p><h1>Loan application</h1><p>Interest-free cooperative financing</p></div>
                <Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link>
            </header>
            <main className="member-portal-main member-loan-main">
                {error && <div className="member-form-error" role="alert">{error}</div>}
                {success && <div className="member-form-success" role="status">{success}</div>}

                <section className="member-loan-layout">
                    <form className="member-panel member-loan-form" onSubmit={submit}>
                        <div><p className="member-eyebrow">New application</p><h2>Request details</h2></div>
                        <label>Loan type
                            <select name="productCode" value={form.productCode} onChange={update} disabled={loading}>
                                {products.map((product) => <option key={product.productCode} value={product.productCode} disabled={product.available===false}>{product.productName}</option>)}
                            </select>
                        </label>
                        {form.productCode==="QH-ADD"&&<p className="member-rule-note">No new guarantors. First repayment: {selectedProduct?.firstDueDate}. Ends with the original loan: {selectedProduct?.maturityDate}. If already paid manually, contact the office to reconcile it before another disbursement.</p>}<label>Amount requested (NGN)
                            <input name="amount" type="number" min="1" step="0.01" inputMode="decimal" value={form.amount} onChange={update} required />
                        </label>
                        <label>Repayment tenure (months)
                            <input name="tenureMonths" readOnly={form.productCode==="QH-ADD"} type="number" min="1" max={selectedProduct?.maxTenureMonths || 18} inputMode="numeric" value={form.tenureMonths} onChange={update} required />
                        </label>
                        <label>Purpose
                            <textarea name="purpose" rows="4" maxLength="255" value={form.purpose} onChange={update} required placeholder="Briefly explain why you need this financing" />
                        </label>
                        {!["CL-001","QH-ADD"].includes(form.productCode) && <>
                            <label>First guarantor membership number
                                <input name="guarantorOne" value={form.guarantorOne} onChange={update} required placeholder="OS/A/13/0045" />
                            </label>
                            <label>Second guarantor membership number
                                <input name="guarantorTwo" value={form.guarantorTwo} onChange={update} required placeholder="OS/A/14/0046" />
                            </label>
                        </>}
                        <label>Your transaction PIN
                            <input name="transactionPin" type="password" inputMode="numeric" pattern="[0-9]{4,6}" maxLength="6" value={form.transactionPin} onChange={(event) => setForm(current => ({...current, transactionPin: event.target.value.replace(/\D/g, '')}))} required />
                            <span className="member-rule-note">{["CL-001","QH-ADD"].includes(form.productCode) ? "This authorizes your request." : "This authorizes the request. Your two guarantors will separately approve it with their own PINs."}</span>
                        </label>
                        {["QH-001","QH-ADD"].includes(form.productCode) && <label>Combined salary-account statements (minimum 3 months)
                            <input name="statement" type="file" accept="application/pdf,image/jpeg,image/png"
                                onChange={(event) => setStatementFile(event.target.files?.[0] || null)} required />
                            <span className="member-rule-note">Upload one PDF, JPG or PNG file containing all three months. Maximum size: 10 MB.</span>
                        </label>}
                        {validation && <div className="member-form-error">{validation}</div>}
                        <div className="member-loan-estimate"><span>Estimated monthly installment</span><strong>{money(monthlyInstallment)}</strong></div>
                        <label className="member-declaration">
                            <input type="checkbox" required />
                            <span>{["QH-001","QH-ADD"].includes(form.productCode)
                                ? "I confirm that this request is accurate and the attached file contains at least three months of salary-account statements."
                                : "I confirm that this request is accurate and may be reviewed under cooperative rules."}</span>
                        </label>
                        <button className="member-primary-button" disabled={submitting || loading || Boolean(validation)}>
                            {submitting ? "Submitting..." : "Submit application"}
                        </button>
                    </form>

                    <aside className="member-panel member-eligibility-card">
                        <p className="member-eyebrow">My eligibility</p><h2>Current limits</h2>
                        {loading ? <p>Calculating...</p> : eligibility && <dl>
                            <div><dt>Ordinary savings</dt><dd>{money(eligibility.ordinarySavings)}</dd></div>
                            <div><dt>Shares and capital</dt><dd>{money(eligibility.shareCapital)}</dd></div>
                            <div><dt>Qualifying savings + shares</dt><dd>{money(eligibility.qualifyingSavingsAndShares)}</dd></div>
                            <div><dt>Normal loan available</dt><dd>{money(eligibility.maximumAdditionalNormalLoan)}</dd></div>
                            <div><dt>Monthly capacity available</dt><dd>{money(eligibility.availableMonthlyCapacity)}</dd></div>
                            <div><dt>Existing loan obligation</dt><dd>{money(eligibility.obligations.loanMonthly)}</dd></div>
                            <div><dt>Business obligation</dt><dd>{money(eligibility.obligations.internalBusinessMonthly)}</dd></div>
                            <div><dt>Estimated mandatory retirement</dt><dd>{eligibility.retirementEligibility?.retirementDate || "Date details required"}</dd></div>
                        </dl>}
                        <p className="member-rule-note">Final approval remains subject to cooperative review and salary-account compliance where required.</p>
                    </aside>
                </section>

                <section className="member-panel">
                    <div className="member-section-heading"><div><p className="member-eyebrow">Tracking</p><h2>My applications</h2></div><button type="button" className="member-inline-button" onClick={load}>Refresh</button></div>
                    {!loading && applications.length > 0 && <div className="member-tracking-summary" role="status">
                        <span><strong>{activeUpdates}</strong> awaiting decision</span>
                        <span><strong>{completedDecisions}</strong> decision{completedDecisions === 1 ? "" : "s"} recorded</span>
                    </div>}
                    <div className="member-application-list">
                        {!loading && applications.length === 0 && <p className="member-empty-state">You have not submitted a loan application.</p>}
                        {applications.map((application) => {
                            const guidance = applicationGuidance(application);
                            return <article key={application.applicationId} className={application.status === "draft" ? "member-application-draft" : ""}>
                                <div className="member-application-heading">
                                    <div><strong>{application.productName}</strong><span>{application.applicationNo} · Submitted {String(application.applicationDate).slice(0, 10)}</span></div>
                                    <div className="member-application-status"><strong>{money(application.requestedAmount)}</strong><span className={`status-badge ${application.status}`}>{application.status.replaceAll("_", " ")}</span></div>
                                </div>
                                <div className="member-application-progress" aria-label={`Application progress: ${guidance.title}`}>
                                    {["Submitted", "Review", "Decision"].map((label, index) => <div key={label} className={guidance.step >= index + 1 ? "complete" : ""}><i /> <span>{label}</span></div>)}
                                </div>
                                <div className="member-application-copy">
                                    <p>{application.purpose}</p>
                                    <div className="member-application-guidance"><strong>{guidance.title}</strong><p>{guidance.message}</p></div>
                                    {application.status === "draft" && <button type="button" className="member-clear-draft-button"
                                        disabled={clearingDraftId === application.applicationId}
                                        onClick={() => clearDraft(application.applicationId)}>
                                        {clearingDraftId === application.applicationId ? "Clearing..." : "Clear old draft"}
                                    </button>}
                                    {application.productCode === "QH-001" && application.statementMonths >= 3 && <p className="member-document-confirmation">✓ Combined statement received (3+ months)</p>}
                                    {application.guarantors?.length > 0 && <dl className="member-decision-details">
                                        {application.guarantors.map((guarantor) => <div key={guarantor.membershipNo}><dt>{guarantor.fullName} ({guarantor.membershipNo})</dt><dd>{guarantor.status}</dd></div>)}
                                    </dl>}
                                    {application.status === "approved" && <dl className="member-decision-details">
                                        <div><dt>Approved amount</dt><dd>{money(application.approvedAmount)}</dd></div>
                                        <div><dt>Approved tenure</dt><dd>{application.approvedTenureMonths || "—"} months</dd></div>
                                        <div><dt>Decision date</dt><dd>{application.decisionDate ? String(application.decisionDate).slice(0, 10) : "—"}</dd></div>
                                        {application.financingNo && <div><dt>Loan account</dt><dd>{application.financingNo}</dd></div>}
                                    </dl>}
                                </div>
                            </article>;
                        })}
                    </div>
                </section>
            </main>
        </div>
    );
}

export default MemberLoanApplications;
