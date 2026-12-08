import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", minimumFractionDigits: 2 }).format(Number(value || 0));
const date = (value) => value ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value)) : "—";

function ExternalBusinessDetails() {
    const { businessId } = useParams();
    const navigate = useNavigate();
    const [business, setBusiness] = useState(null);
    const [guarantorMembers,setGuarantorMembers]=useState([]);
    const [guarantorMemberId,setGuarantorMemberId]=useState('');
    const [options, setOptions] = useState({ paymentMethods: [], bankAccounts: [] });
    const [activation, setActivation] = useState({ paymentMethodId: "", bankAccountId: "", activationDate: "", paymentReference: "" });
    const [repayment, setRepayment] = useState({ amount: "", paymentDate: "", paymentMethodId: "", bankAccountId: "", externalReference: "" });
    const [review, setReview] = useState({ recommendation: "proceed", comments: "" });
    const [reversal, setReversal] = useState({ receiptId: "", reason: "" });
    const [working, setWorking] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    let user = null;
    try { user = JSON.parse(localStorage.getItem("user") || "null"); } catch { user = null; }
    const roles = user?.roles || [];
    const canRequestGuarantee=roles.some(role=>["Super Administrator","Manager","Financing Officer"].includes(role));
    const canApprove = roles.some((role) => ["Super Administrator", "Manager"].includes(role));
    const canActivate = roles.some((role) => ["Super Administrator", "Manager", "Accountant"].includes(role));
    const canCollect = roles.some((role) => ["Super Administrator", "Manager", "Accountant", "Cashier"].includes(role));
    const canReverse = roles.some((role) => ["Super Administrator", "Financial Secretary"].includes(role));

    const load = () => Promise.all([
        api.get(`/external-business/${businessId}`),
        canCollect ? api.get("/collections/payment-options") : Promise.resolve(null),
    ]).then(([businessResponse, optionResponse]) => {
        setBusiness(businessResponse.data.business);
        if (optionResponse) setOptions(optionResponse.data.paymentOptions || { paymentMethods: [], bankAccounts: [] });
    });

    useEffect(()=>{if(canRequestGuarantee)api.get('/members').then(({data})=>setGuarantorMembers(data.members||data.data||[])).catch(()=>setError('Unable to load guarantor members.'));},[canRequestGuarantee]);
    const requestGuarantee=async(event)=>{event.preventDefault();setWorking(true);setError('');try{const {data}=await api.post(`/external-business/${businessId}/guarantee`,{guarantorMemberId:Number(guarantorMemberId)});setMessage(data.message);await load();}catch(e){setError(e.response?.data?.message||'Unable to request guarantee.');}finally{setWorking(false);}};

    useEffect(() => {
        load().catch((requestError) => setError(requestError.response?.data?.message || "Unable to load external business."));
    }, [businessId, canCollect]);

    const approve = async () => {
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/external-business/${businessId}/approve`, review);
            setMessage(data.message); await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to approve external business.");
        } finally { setWorking(false); }
    };

    const selectedMethod = options.paymentMethods.find((item) => String(item.paymentMethodId) === String(activation.paymentMethodId));
    const selectedRepaymentMethod = options.paymentMethods.find((item) => String(item.paymentMethodId) === String(repayment.paymentMethodId));
    const activate = async (event) => {
        event.preventDefault(); setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/external-business/${businessId}/activate`, {
                paymentMethodId: Number(activation.paymentMethodId),
                bankAccountId: activation.bankAccountId ? Number(activation.bankAccountId) : null,
                activationDate: activation.activationDate,
                paymentReference: activation.paymentReference.trim() || null,
            });
            setMessage(data.message); await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to activate external business.");
        } finally { setWorking(false); }
    };

    const postRepayment = async (event) => {
        event.preventDefault(); setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/external-business/${businessId}/repay`, {
                ...repayment,
                amount: Number(repayment.amount),
                paymentMethodId: Number(repayment.paymentMethodId),
                bankAccountId: repayment.bankAccountId ? Number(repayment.bankAccountId) : null,
                externalReference: repayment.externalReference.trim() || null,
            });
            setMessage(`${data.receipt.receiptNo} posted successfully.`);
            setRepayment({ amount: "", paymentDate: "", paymentMethodId: "", bankAccountId: "", externalReference: "" });
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to post external business repayment.");
        } finally { setWorking(false); }
    };

    const openReceipt = async (receiptId) => {
        setWorking(true); setError("");
        try {
            const response = await api.get(`/reports/receipts/${receiptId}/pdf`, { responseType: "blob" });
            const url = URL.createObjectURL(response.data);
            window.open(url, "_blank", "noopener,noreferrer");
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to open receipt PDF.");
        } finally { setWorking(false); }
    };

    const reverseReceipt = async (event) => {
        event.preventDefault(); setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/collections/${reversal.receiptId}/reverse`, { reason: reversal.reason });
            setMessage(data.message);
            setReversal({ receiptId: "", reason: "" });
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to reverse receipt.");
        } finally { setWorking(false); }
    };

    return <DashboardLayout>
        <button className="back-button" type="button" onClick={() => navigate("/external-business")}>← Back to External Business</button>
        {error && <div className="form-alert error">{error}</div>}
        {message && <div className="form-alert loan-success">{message}</div>}
        {business && <>
            <div className="page-header"><div><span className="section-eyebrow">External Business</span><h2>{business.businessNo}</h2><p>{business.customerNo} — {business.customerName} — {business.customerPhone}</p></div><div className="page-header-actions"><span className={`status-badge ${business.status}`}>{business.status}</span></div></div>
            <div className="loan-detail-grid"><div className="stat-card"><p className="stat-title">Cooperative cost</p><h3 className="stat-value">{money(business.costPrice)}</h3></div><div className="stat-card"><p className="stat-title">Fixed markup (10%)</p><h3 className="stat-value">{money(business.profitAmount)}</h3></div><div className="stat-card"><p className="stat-title">Selling price</p><h3 className="stat-value">{money(business.sellingPrice)}</h3></div><div className="stat-card"><p className="stat-title">Outstanding</p><h3 className="stat-value">{money(business.outstandingBalance)}</h3></div></div>
            <div className="dashboard-panel loan-account-summary"><div><span>Item</span><strong>{business.itemDescription}</strong></div><div><span>Installment</span><strong>{money(business.installmentAmount)}</strong></div><div><span>Tenure</span><strong>{business.tenureMonths} months</strong></div><div><span>First due</span><strong>{date(business.firstDueDate)}</strong></div><div><span>Maturity</span><strong>{date(business.maturityDate)}</strong></div></div>
            {business.riskProfile && <div className="dashboard-panel loan-rule-card"><span className="section-eyebrow">Customer conduct report</span><h3>{business.riskProfile.reviewLevel.replaceAll("_", " ")}</h3><p>{business.riskProfile.recommendation}</p><div className="business-price-grid"><div><span>Previous engagements</span><strong>{business.riskProfile.totalEngagements}</strong></div><div><span>Completed</span><strong>{business.riskProfile.completedEngagements}</strong></div><div><span>Late installments</span><strong>{business.riskProfile.latePaidInstallments}</strong></div><div><span>On-time rate</span><strong>{business.riskProfile.onTimePaymentRate === null ? "No history" : `${business.riskProfile.onTimePaymentRate}%`}</strong></div><div><span>Current arrears</span><strong>{money(business.riskProfile.currentlyOverdueAmount)}</strong></div><div><span>Outstanding exposure</span><strong>{money(business.riskProfile.outstandingExposure)}</strong></div></div></div>}
            <section className="dashboard-panel"><h3>Guarantor consent for this business</h3><p>{business.guarantee?.status==='accepted'&&business.guarantee?.termsCurrent?'Accepted for the displayed terms':business.guarantee?.status==='accepted'?'Terms changed — this consent cannot authorize activation':business.guarantee?.status?.replaceAll('_',' ')||'Not requested'}</p>{business.guarantee?.guarantorName&&<p>{business.guarantee.guarantorName} · {business.guarantee.membershipNo}{business.guarantee.respondedAt&&` · ${date(business.guarantee.respondedAt)}`}</p>}{['pending','approved'].includes(business.status)&&<p>The guarantor must accept this specific business using their own transaction PIN under Guarantee requests in their member portal before activation.</p>}{canRequestGuarantee&&['pending','approved'].includes(business.status)&&business.guarantee?.status==='not_requested'&&<form className="form-grid" onSubmit={requestGuarantee}><label className="payment-field"><span>Member guarantor</span><select required value={guarantorMemberId} onChange={e=>setGuarantorMemberId(e.target.value)}><option value="">Select member</option>{guarantorMembers.map(m=><option key={m.memberId||m.member_id} value={m.memberId||m.member_id}>{m.membershipNo||m.membership_no} — {m.memberName||[m.first_name,m.middle_name,m.last_name].filter(Boolean).join(' ')}</option>)}</select></label><button className="primary-button" disabled={working}>Request guarantor consent</button></form>}</section>
            {business.status === "pending" && canApprove && <div className="dashboard-panel loan-disbursement-form"><div className="panel-header"><div><span className="section-eyebrow">Committee decision</span><h3>Record review recommendation</h3></div></div><p className="loan-form-note">The conduct report is advisory. The committee remains responsible for the final decision and must document its reason.</p><div className="form-grid"><label className="payment-field"><span>Recommendation</span><select value={review.recommendation} onChange={(event) => setReview({ ...review, recommendation: event.target.value })}><option value="proceed">Proceed</option><option value="defer">Defer for further review</option><option value="reject">Reject</option></select></label><label className="payment-field loan-field-full"><span>Committee comments</span><textarea rows="3" required value={review.comments} onChange={(event) => setReview({ ...review, comments: event.target.value })} /></label></div><div className="payment-form-actions"><button className="primary-button large" disabled={working || !review.comments.trim()} onClick={approve}>{working ? "Recording..." : "Record Committee Decision"}</button></div></div>}
            {business.status === "approved" && canActivate && <form className="dashboard-panel loan-disbursement-form" onSubmit={activate}><div className="panel-header"><div><span className="section-eyebrow">Controlled posting</span><h3>Activate purchase and receivable</h3></div></div><p className="loan-form-note">Posts External Business Receivable, the cooperative purchase outflow, and the fixed 10% trade profit in one balanced journal.</p><div className="form-grid"><label className="payment-field"><span>Payment method</span><select required value={activation.paymentMethodId} onChange={(event) => setActivation({ ...activation, paymentMethodId: event.target.value, bankAccountId: "" })}><option value="">Select method</option>{options.paymentMethods.map((item) => <option key={item.paymentMethodId} value={item.paymentMethodId}>{item.name}</option>)}</select></label><label className="payment-field"><span>Activation date</span><input type="date" required value={activation.activationDate} onChange={(event) => setActivation({ ...activation, activationDate: event.target.value })} /></label>{activation.paymentMethodId && selectedMethod?.code !== "CASH" && <label className="payment-field"><span>Cooperative bank</span><select required value={activation.bankAccountId} onChange={(event) => setActivation({ ...activation, bankAccountId: event.target.value })}><option value="">Select bank</option>{options.bankAccounts.map((item) => <option key={item.bankAccountId} value={item.bankAccountId}>{item.bankName} — {item.accountNumber}</option>)}</select></label>}<label className="payment-field"><span>{selectedMethod?.code === "CHEQUE" ? "Cheque number" : "Payment reference"}</span><input required={selectedMethod?.code === "CHEQUE"} value={activation.paymentReference} onChange={(event) => setActivation({ ...activation, paymentReference: event.target.value })} /></label></div><div className="payment-form-actions"><button className="primary-button large" disabled={working||business.guarantee?.status!=="accepted"||!business.guarantee?.termsCurrent}>{working ? "Posting..." : "Activate External Business"}</button></div></form>}
            <div className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Recovery</span><h3>Repayment schedule</h3></div></div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>No.</th><th>Due date</th><th>Due</th><th>Paid</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{business.installments.map((item) => <tr key={item.installmentId}><td>{item.installmentNo}</td><td>{date(item.dueDate)}</td><td>{money(item.amountDue)}</td><td>{money(item.amountPaid)}</td><td>{money(item.outstanding)}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span></td></tr>)}</tbody></table></div></div>
            {["active", "defaulted"].includes(business.status) && canCollect && <form className="dashboard-panel loan-disbursement-form" onSubmit={postRepayment}>
                <div className="panel-header"><div><span className="section-eyebrow">Collection</span><h3>Post external repayment</h3></div></div>
                <p className="loan-form-note">Allocates payment to the oldest outstanding installment and reduces External Business Receivable.</p>
                <div className="form-grid">
                    <label className="payment-field"><span>Amount</span><input type="number" min="0.01" max={business.outstandingBalance} step="0.01" required value={repayment.amount} onChange={(event) => setRepayment({ ...repayment, amount: event.target.value })} /></label>
                    <label className="payment-field"><span>Payment date</span><input type="date" required value={repayment.paymentDate} onChange={(event) => setRepayment({ ...repayment, paymentDate: event.target.value })} /></label>
                    <label className="payment-field"><span>Payment method</span><select required value={repayment.paymentMethodId} onChange={(event) => setRepayment({ ...repayment, paymentMethodId: event.target.value, bankAccountId: "" })}><option value="">Select method</option>{options.paymentMethods.map((item) => <option key={item.paymentMethodId} value={item.paymentMethodId}>{item.name}</option>)}</select></label>
                    {repayment.paymentMethodId && selectedRepaymentMethod?.code !== "CASH" && <label className="payment-field"><span>Cooperative bank</span><select required value={repayment.bankAccountId} onChange={(event) => setRepayment({ ...repayment, bankAccountId: event.target.value })}><option value="">Select bank</option>{options.bankAccounts.map((item) => <option key={item.bankAccountId} value={item.bankAccountId}>{item.bankName} — {item.accountNumber}</option>)}</select></label>}
                    <label className="payment-field"><span>{selectedRepaymentMethod?.code === "CHEQUE" ? "Cheque number" : "External reference"}</span><input required={selectedRepaymentMethod?.code === "CHEQUE"} value={repayment.externalReference} onChange={(event) => setRepayment({ ...repayment, externalReference: event.target.value })} /></label>
                </div>
                <div className="payment-form-actions"><button className="primary-button large" disabled={working}>{working ? "Posting..." : "Post Repayment"}</button></div>
            </form>}
            <div className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Audit trail</span><h3>External repayment receipts</h3></div></div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Receipt</th><th>Date</th><th>Amount</th><th>Reference</th><th>Status</th><th>Actions</th></tr></thead><tbody>{(business.repayments || []).map((item) => <tr key={item.receiptId}><td>{item.receiptNo}</td><td>{date(item.receiptDate)}</td><td>{money(item.amount)}</td><td>{item.externalReference || "—"}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span></td><td><div className="report-actions"><button className="table-action-button" type="button" disabled={working} onClick={() => openReceipt(item.receiptId)}>PDF</button>{item.status === "posted" && canReverse && <button className="table-action-button" type="button" disabled={working} onClick={() => setReversal({ receiptId: item.receiptId, reason: "" })}>Reverse</button>}</div></td></tr>)}</tbody></table>{(business.repayments || []).length === 0 && <div className="empty-state">No repayments posted.</div>}</div></div>
            {reversal.receiptId && <form className="dashboard-panel loan-disbursement-form" onSubmit={reverseReceipt}><div className="panel-header"><div><span className="section-eyebrow">Controlled reversal</span><h3>Reverse receipt #{reversal.receiptId}</h3></div></div><p className="loan-form-note">This restores the installment balance and posts a reversing journal. The original receipt remains in the audit trail.</p><label className="payment-field"><span>Reversal reason</span><textarea rows="3" required value={reversal.reason} onChange={(event) => setReversal({ ...reversal, reason: event.target.value })} /></label><div className="payment-form-actions"><button className="table-action-button" type="button" onClick={() => setReversal({ receiptId: "", reason: "" })}>Cancel</button><button className="primary-button large" disabled={working || !reversal.reason.trim()}>{working ? "Reversing..." : "Confirm Reversal"}</button></div></form>}
        </>}
    </DashboardLayout>;
}

export default ExternalBusinessDetails;
