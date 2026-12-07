import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../api/api";
import LoanEligibilityCard from "../components/LoanEligibilityCard";
import LoanScheduleTable from "../components/LoanScheduleTable";
import DashboardLayout from "../layouts/DashboardLayout";

const initialForm = {
    memberId: "",
    productCode: "QH-001",
    amount: "",
    tenureMonths: "",
    purpose: "",
};

function Loans() {
    const navigate = useNavigate();
    const [members, setMembers] = useState([]);
    const [applications, setApplications] = useState([]);
    const [form, setForm] = useState(initialForm);
    const [eligibility, setEligibility] = useState(null);
    const [loading, setLoading] = useState(true);
    const [eligibilityLoading, setEligibilityLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState(null);
    const [approval, setApproval] = useState(null);
    const [approving, setApproving] = useState(false);
    const [staffReviews,setStaffReviews]=useState([]);
    const [staffReview,setStaffReview]=useState({findings:'',recommendation:'further_review'});
    const [staffReviewBusy,setStaffReviewBusy]=useState(false);
    const [compliance, setCompliance] = useState(null);
    const [statementFile, setStatementFile] = useState(null);
    const [complianceBusy, setComplianceBusy] = useState(false);
    const [review, setReview] = useState({
        salaryVerified: false,
        interestBasedBorrowingDetected: false,
        findings: "",
        recommendation: "proceed",
    });

    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const canApprove = (storedUser?.roles || []).some((role) =>
        ["Super Administrator", "Manager"].includes(role)
    );

    const canReadStatements=(storedUser?.roles||[]).some(role=>['Super Administrator','Manager','Financing Officer'].includes(role));
    const loadStaffReviews=async(id)=>{const {data}=await api.get(`/loans/applications/${id}/staff-reviews`);setStaffReviews(data.reviews||[]);};
    const saveStaffReview=async(event)=>{event.preventDefault();setStaffReviewBusy(true);setError('');try{await api.post(`/loans/applications/${approval.applicationId}/staff-reviews`,staffReview);setStaffReview({findings:'',recommendation:'further_review'});await loadStaffReviews(approval.applicationId);}catch(e){setError(e.response?.data?.message||'Unable to save staff review.');}finally{setStaffReviewBusy(false);}};

    const parseReview = (latestReview) => {
        if (!latestReview?.review) return null;
        if (typeof latestReview.review === "object") return latestReview.review;
        try { return JSON.parse(latestReview.review); } catch { return null; }
    };

    const loadCompliance = async (applicationId) => {
        const { data } = await api.get(`/loans/applications/${applicationId}/compliance`);
        setCompliance(data.compliance);
        const existingReview = parseReview(data.compliance?.latestReview);
        if (existingReview) setReview((current) => ({ ...current, ...existingReview }));
    };

    useEffect(() => {
        setCompliance(null);
        setStatementFile(null);
        setReview({ salaryVerified: false, interestBasedBorrowingDetected: false, findings: "", recommendation: "proceed" });
        setStaffReviews([]);setStaffReview({findings:'',recommendation:'further_review'});
        if(approval)loadStaffReviews(approval.applicationId).catch(e=>setError(e.response?.data?.message||'Unable to load staff reviews.'));
        if (canReadStatements && approval?.productCode === "QH-001") {
            loadCompliance(approval.applicationId)
                .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load salary-statement compliance."));
        }
    }, [approval?.applicationId, approval?.productCode,canReadStatements]);

    const loadApplications = () => api.get("/loans/applications")
        .then(({ data }) => setApplications(data.applications || []));

    useEffect(() => {
        Promise.all([api.get("/members"), api.get("/loans/applications")])
            .then(([membersResponse, applicationsResponse]) => {
                setMembers(membersResponse.data.members || membersResponse.data.data || []);
                setApplications(applicationsResponse.data.applications || []);
            })
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load members."))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        if (!form.memberId) {
            setEligibility(null);
            return;
        }

        let active = true;
        setEligibilityLoading(true);
        setError("");
        api.get(`/eligibility/members/${form.memberId}`)
            .then(({ data }) => active && setEligibility(data.eligibility))
            .catch((requestError) => active && setError(requestError.response?.data?.message || "Unable to load eligibility."))
            .finally(() => active && setEligibilityLoading(false));
        return () => { active = false; };
    }, [form.memberId]);

    const amount = Number(form.amount || 0);
    const tenure = Number(form.tenureMonths || 0);
    const monthlyInstallment = tenure > 0 ? amount / tenure : 0;

    const validationMessage = useMemo(() => {
        if (!eligibility || amount <= 0 || tenure <= 0) return "";
        const additionalLimit = eligibility.maximumAdditionalNormalLoan ?? eligibility.maximumNormalLoanBySavings;
        if (form.productCode === "QH-001" && amount > additionalLimit) {
            return "Amount exceeds the remaining 2× ordinary-savings limit after existing normal-loan principal.";
        }
        if (form.productCode === "QH-001" && tenure > 18) return "Normal loan tenure cannot exceed 18 months.";
        if (form.productCode === "CL-001" && amount > 100000) return "Compassion Loan cannot exceed ₦100,000.";
        if (form.productCode === "CL-001" && tenure > 5) return "Compassion Loan tenure cannot exceed 5 months.";
        if (monthlyInstallment > eligibility.availableMonthlyCapacity) {
            return "The proposed installment exceeds the member's available monthly deduction capacity.";
        }
        return "";
    }, [amount, eligibility, form.productCode, monthlyInstallment, tenure]);

    const update = (event) => {
        const { name, value } = event.target;
        setForm((current) => ({ ...current, [name]: value }));
        setSuccess(null);
    };

    const submit = async (event) => {
        event.preventDefault();
        if (validationMessage) return;
        setSubmitting(true);
        setError("");
        setSuccess(null);
        try {
            const { data } = await api.post("/loans/applications", {
                memberId: Number(form.memberId),
                productCode: form.productCode,
                amount,
                tenureMonths: tenure,
                purpose: form.purpose.trim(),
            });
            setSuccess(data.application);
            setForm((current) => ({ ...initialForm, memberId: current.memberId }));
            await loadApplications();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to submit the loan application.");
        } finally {
            setSubmitting(false);
        }
    };

    const memberLabel = (member) => {
        const number = member.membership_no || member.membershipNo;
        const name = member.memberName || `${member.first_name || ""} ${member.last_name || ""}`.trim();
        return `${number} — ${name}`;
    };

    const complianceLabel = (application) => {
        const status = application.compliance?.status;
        if (status === "not_required") return "Not required";
        if (status === "missing_statements") return `${application.compliance.statementMonths}/3 statements`;
        if (status === "awaiting_review") return "Awaiting review";
        if (status === "review_outdated") return "Review outdated";
        if (status === "cleared") return "Cleared";
        if (status === "blocked") return "Blocked / referred";
        return "Pending";
    };

    const approve = async (event) => {
        event.preventDefault();
        setApproving(true);
        setError("");
        try {
            const { data } = await api.post(`/loans/applications/${approval.applicationId}/approve`, {
                approvedAmount: Number(approval.approvedAmount),
                approvedTenureMonths: Number(approval.approvedTenureMonths),
                firstDueDate: approval.firstDueDate,
            });
            setApproval(null);
            await loadApplications();
            navigate(`/loans/${data.loan.financingId}`);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to approve the application.");
        } finally {
            setApproving(false);
        }
    };

    const uploadStatement = async (event) => {
        event.preventDefault();
        if (!statementFile) return;
        setComplianceBusy(true);
        setError("");
        try {
            const body = new FormData();
            body.append("statement", statementFile);
            await api.post(`/loans/applications/${approval.applicationId}/statements`, body);
            setStatementFile(null);
            event.currentTarget.reset();
            await loadCompliance(approval.applicationId);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to upload the salary statement.");
        } finally {
            setComplianceBusy(false);
        }
    };

    const viewStatement = async (document) => {
        try {
            const response = await api.get(`/loans/applications/${approval.applicationId}/statements/${document.documentId}`, { responseType: "blob" });
            const url = URL.createObjectURL(response.data);
            window.open(url, "_blank", "noopener,noreferrer");
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to open the salary statement.");
        }
    };

    const saveComplianceReview = async (event) => {
        event.preventDefault();
        setComplianceBusy(true);
        setError("");
        try {
            await api.post(`/loans/applications/${approval.applicationId}/compliance-review`, review);
            await loadCompliance(approval.applicationId);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to save the compliance review.");
        } finally {
            setComplianceBusy(false);
        }
    };

    return (
        <DashboardLayout>
            <div className="page-header">
                <div>
                    <span className="section-eyebrow">Interest-free financing</span>
                    <h2>Loan Applications</h2>
                    <p>Assess affordability and submit normal or emergency Compassion Loan applications.</p>
                </div>
            </div>

            {error && <div className="form-alert error">{error}</div>}
            {success && (
                <div className="form-alert loan-success">
                    Application <strong>{success.applicationNo}</strong> was submitted successfully with no interest.
                </div>
            )}

            <div className="loan-layout">
                <form className="dashboard-panel payment-form-panel" onSubmit={submit}>
                    <div className="panel-header">
                        <div><span className="section-eyebrow">New application</span><h3>Loan request</h3></div>
                    </div>
                    <div className="form-grid">
                        <label className="payment-field loan-field-full">
                            <span>Member</span>
                            <select name="memberId" value={form.memberId} onChange={update} required disabled={loading}>
                                <option value="">{loading ? "Loading members..." : "Select an active member"}</option>
                                {members.filter((member) => member.status === "active").map((member) => (
                                    <option key={member.member_id || member.memberId} value={member.member_id || member.memberId}>{memberLabel(member)}</option>
                                ))}
                            </select>
                        </label>
                        <label className="payment-field">
                            <span>Loan product</span>
                            <select name="productCode" value={form.productCode} onChange={update}>
                                <option value="QH-001">Normal Interest-Free Loan</option>
                                <option value="CL-001">Compassion Loan</option>
                            </select>
                        </label>
                        <label className="payment-field">
                            <span>Amount (NGN)</span>
                            <input name="amount" type="number" min="0.01" step="0.01" value={form.amount} onChange={update} required />
                        </label>
                        <label className="payment-field">
                            <span>Tenure (months)</span>
                            <input name="tenureMonths" type="number" min="1" max={form.productCode === "CL-001" ? 5 : 18} value={form.tenureMonths} onChange={update} required />
                        </label>
                        <label className="payment-field loan-field-full">
                            <span>Purpose</span>
                            <textarea name="purpose" rows="4" value={form.purpose} onChange={update} required />
                        </label>
                    </div>
                    {validationMessage && <div className="form-alert error loan-inline-alert">{validationMessage}</div>}
                    <div className="loan-installment-summary">
                        <span>Estimated monthly principal installment</span>
                        <strong>{new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(monthlyInstallment || 0)}</strong>
                    </div>
                    <div className="payment-form-actions">
                        <button className="primary-button large" disabled={submitting || !eligibility || Boolean(validationMessage)}>
                            {submitting ? "Submitting..." : "Submit Application"}
                        </button>
                    </div>
                    <LoanScheduleTable amount={form.amount} tenureMonths={form.tenureMonths} />
                </form>
                <div className="collection-side">
                    <LoanEligibilityCard eligibility={eligibility} loading={eligibilityLoading} />
                    <div className="dashboard-panel loan-rule-card">
                        <span className="section-eyebrow">Confirmed rules</span>
                        <h3>No interest is charged</h3>
                        <p>Normal loans: combined outstanding principal up to 2× ordinary savings and 18 months. An additional loan must mature within the initial loan tenure. Compassion Loans: up to ₦100,000 and 5 months. Loan and internal-business deductions together remain within 80% of salary.</p>
                    </div>
                </div>
            </div>

            <div className="dashboard-panel loan-applications-panel">
                <div className="panel-header">
                    <div><span className="section-eyebrow">Pipeline</span><h3>Loan applications</h3></div>
                    <button type="button" className="refresh-button" onClick={() => loadApplications().catch(() => setError("Unable to refresh loan applications."))}>Refresh</button>
                </div>
                {approval && (
                    <div className="loan-approval-form">
                        <div>
                            <span className="section-eyebrow">Loan review</span>
                            <h3>Review {approval.applicationNo}</h3>
                            <p>Review this application and record your findings for the approving officers.</p>
                        </div>
                        <div className="dashboard-panel">
                            <h3>Staff reviews</h3>
                            {staffReviews.map(item=>{let details=item.details||{};if(typeof details==='string'){try{details=JSON.parse(details);}catch{details={};}}return <div key={item.reviewId}><strong>{item.reviewerName||'Staff reviewer'}</strong><p>{details.recommendation?.replaceAll('_',' ')}: {details.findings}</p><small>{new Date(item.reviewedAt).toLocaleString()}</small></div>;})}
                            <form className="form-grid" onSubmit={saveStaffReview}>
                                <label className="payment-field"><span>Recommendation</span><select value={staffReview.recommendation} onChange={e=>setStaffReview(v=>({...v,recommendation:e.target.value}))}><option value="further_review">Further review needed</option><option value="support">Support application</option><option value="concerns">Concerns raised</option></select></label>
                                <label className="payment-field loan-field-full"><span>Review findings</span><textarea required maxLength={5000} value={staffReview.findings} onChange={e=>setStaffReview(v=>({...v,findings:e.target.value}))}/></label>
                                <button className="primary-button" disabled={staffReviewBusy}>{staffReviewBusy?'Saving...':'Save staff review'}</button>
                            </form>
                        </div>
                        {canReadStatements && approval.productCode === "QH-001" && (
                            <div className="dashboard-panel loan-rule-card">
                                <span className="section-eyebrow">Salary-account compliance</span>
                                <h3>{compliance?.uploadedMonths >= 3 ? "Combined statement received" : "Statement required"}</h3>
                                <p>Review one combined file containing at least three months of salary-account statements. PDF, JPG, and PNG files up to 10 MB are accepted and stored privately.</p>
                                {compliance?.latestReview && !compliance.latestReview.reviewCurrent && <div className="form-alert error loan-inline-alert">A statement was uploaded after the last review. The committee must record a new review before approval.</div>}
                                {(compliance?.uploadedMonths || 0) < 3 && <form className="form-grid" onSubmit={uploadStatement}>
                                    <label className="payment-field loan-field-full"><span>Combined statement file (minimum 3 months)</span><input type="file" required accept="application/pdf,image/jpeg,image/png" onChange={(event) => setStatementFile(event.target.files?.[0] || null)} /></label>
                                    <button className="primary-button" disabled={complianceBusy}>{complianceBusy ? "Saving..." : "Upload combined statement"}</button>
                                </form>}
                                {(compliance?.documents || []).map((document) => (
                                    <button key={document.documentId} type="button" className="table-action-button" onClick={() => viewStatement(document)}>
                                        {document.documentType === "salary_account_statement_combined"
                                            ? `Combined statement (${document.coverageMonths || 3}+ months)`
                                            : document.documentType.replace("salary_account_statement_", "").replace("_", "-")} — {document.fileName}
                                    </button>
                                ))}
                                {canApprove && compliance?.uploadedMonths >= 3 && (
                                    <form className="form-grid" onSubmit={saveComplianceReview}>
                                        <label className="payment-field"><span>Salary verified</span><select value={String(review.salaryVerified)} onChange={(event) => setReview((current) => ({ ...current, salaryVerified: event.target.value === "true" }))}><option value="false">No</option><option value="true">Yes</option></select></label>
                                        <label className="payment-field"><span>Interest-based borrowing found</span><select value={String(review.interestBasedBorrowingDetected)} onChange={(event) => setReview((current) => ({ ...current, interestBasedBorrowingDetected: event.target.value === "true" }))}><option value="false">No</option><option value="true">Yes</option></select></label>
                                        <label className="payment-field"><span>Recommendation</span><select value={review.recommendation} onChange={(event) => setReview((current) => ({ ...current, recommendation: event.target.value }))}><option value="proceed">Proceed</option><option value="deny">Deny application</option><option value="disciplinary_review">Refer for disciplinary review</option></select></label>
                                        <label className="payment-field loan-field-full"><span>Review findings</span><textarea required rows="3" value={review.findings} onChange={(event) => setReview((current) => ({ ...current, findings: event.target.value }))} /></label>
                                        <button className="primary-button" disabled={complianceBusy}>{complianceBusy ? "Saving..." : "Record compliance review"}</button>
                                    </form>
                                )}
                            </div>
                        )}
                        {canApprove && <form onSubmit={approve}>
                            <div className="form-grid">
                                <label className="payment-field"><span>Approved amount (NGN)</span><input type="number" min="0.01" step="0.01" required value={approval.approvedAmount} onChange={(event) => setApproval((current) => ({ ...current, approvedAmount: event.target.value }))} /></label>
                                <label className="payment-field"><span>Approved tenure</span><input type="number" min="1" max={approval.productCode === "CL-001" ? 5 : 18} required value={approval.approvedTenureMonths} onChange={(event) => setApproval((current) => ({ ...current, approvedTenureMonths: event.target.value }))} /></label>
                                <label className="payment-field"><span>First due date</span><input type="date" required value={approval.firstDueDate} onChange={(event) => setApproval((current) => ({ ...current, firstDueDate: event.target.value }))} /></label>
                            </div>
                            <div className="loan-approval-actions">
                                <button type="button" className="refresh-button" onClick={() => setApproval(null)}>Cancel</button>
                                <button className="primary-button" disabled={approving || (approval.productCode === "QH-001" && !(compliance?.latestReview?.reviewCurrent && parseReview(compliance?.latestReview)?.salaryVerified && !parseReview(compliance?.latestReview)?.interestBasedBorrowingDetected && parseReview(compliance?.latestReview)?.recommendation === "proceed"))}>{approving ? "Approving..." : "Approve and create schedule"}</button>
                            </div>
                        </form>}
                        {!canApprove && <button type="button" className="refresh-button" onClick={()=>setApproval(null)}>Close review</button>}
                    </div>
                )}
                <div className="table-wrapper">
                    <table className="dashboard-table">
                        <thead><tr><th>Application</th><th>Member</th><th>Product</th><th>Amount</th><th>Tenure</th><th>Compliance</th><th>Status</th><th>Account</th></tr></thead>
                        <tbody>{applications.map((application) => (
                            <tr key={application.applicationId}>
                                <td className="receipt-number">{application.applicationNo}</td>
                                <td><strong>{application.memberName}</strong><small>{application.membershipNo}</small></td>
                                <td>{application.productName}</td>
                                <td className="amount-cell">{new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(application.requestedAmount)}</td>
                                <td>{application.requestedTenureMonths} months</td>
                                <td><span className={`status-badge ${application.compliance?.status === "cleared" || application.compliance?.status === "not_required" ? "active" : application.compliance?.status === "blocked" ? "defaulted" : "pending"}`}>{complianceLabel(application)}</span></td>
                                <td><span className={`status-badge ${application.status}`}>{application.status}</span></td>
                                <td>{application.financingId ? (
                                    <button type="button" className="table-action-button" onClick={() => navigate(`/loans/${application.financingId}`)}>View schedule</button>
                                ) : ["submitted", "under_review"].includes(application.status) ? (
                                    <button type="button" className="table-action-button" onClick={() => setApproval({
                                        ...application,
                                        approvedAmount: application.requestedAmount,
                                        approvedTenureMonths: application.requestedTenureMonths,
                                        firstDueDate: "",
                                    })}>Review</button>
                                ) : "Awaiting approval"}</td>
                            </tr>
                        ))}</tbody>
                    </table>
                    {!loading && applications.length === 0 && <div className="empty-state">No loan applications found.</div>}
                </div>
            </div>
        </DashboardLayout>
    );
}

export default Loans;
