import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", minimumFractionDigits: 2,
}).format(Number(value || 0));

const date = (value) => value
    ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value))
    : "—";

const productName = (code) => {
    if (code === "RAMADAN_FOODSTUFF") return "Ramadan Foodstuff";
    if (code === "ILEYA_RAM") return "Ileya Ram";
    return "Standard Internal Business";
};

function InternalBusinessDetails() {
    const { businessId } = useParams();
    const navigate = useNavigate();
    const [business, setBusiness] = useState(null);
    const [paymentOptions, setPaymentOptions] = useState({ paymentMethods: [], bankAccounts: [] });
    const [loading, setLoading] = useState(true);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [cancelReason,setCancelReason]=useState("");
    const [activation, setActivation] = useState({ paymentMethodId: "", bankAccountId: "", activationDate: "", paymentReference: "" });

    let user = null;
    try { user = JSON.parse(localStorage.getItem("user") || "null"); } catch { user = null; }
    const roles = user?.roles || [];
    const canApprove = roles.some((role) => ["Super Administrator", "Manager"].includes(role));
    const canActivate = roles.some((role) => ["Super Administrator", "Manager", "Accountant"].includes(role));

    const loadBusiness = () => api.get(`/business/internal/${businessId}`)
        .then(({ data }) => setBusiness(data.business));

    useEffect(() => {
        Promise.all([
            api.get(`/business/internal/${businessId}`),
            canActivate ? api.get("/collections/payment-options") : Promise.resolve(null),
        ]).then(([businessResponse, optionsResponse]) => {
            setBusiness(businessResponse.data.business);
            if (optionsResponse) setPaymentOptions(optionsResponse.data.paymentOptions || { paymentMethods: [], bankAccounts: [] });
        }).catch((requestError) => setError(requestError.response?.data?.message || "Unable to load internal business details."))
            .finally(() => setLoading(false));
    }, [businessId, canActivate]);

    const approve = async () => {
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/business/internal/${businessId}/approve`);
            setMessage(data.message);
            await loadBusiness();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to approve internal business.");
        } finally { setWorking(false); }
    };

    const cancelApplication=async()=>{setWorking(true);setError('');try{const {data}=await api.post(`/business/internal/${businessId}/cancel`,{reason:cancelReason});setMessage(data.message);await loadBusiness();}catch(e){setError(e.response?.data?.message||'Unable to cancel application.');}finally{setWorking(false);}};
    const selectedMethod = paymentOptions.paymentMethods.find((method) => String(method.paymentMethodId) === String(activation.paymentMethodId));

    const activate = async (event) => {
        event.preventDefault();
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/business/internal/${businessId}/activate`, {
                paymentMethodId: Number(activation.paymentMethodId),
                bankAccountId: activation.bankAccountId ? Number(activation.bankAccountId) : null,
                activationDate: activation.activationDate,
                paymentReference: activation.paymentReference.trim() || null,
            });
            setMessage(data.message);
            await loadBusiness();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to activate internal business.");
        } finally { setWorking(false); }
    };

    return (
        <DashboardLayout>
            <button className="back-button" type="button" onClick={() => navigate("/business")}>← Back to Internal Business</button>
            {loading && <div className="page-message">Loading transaction...</div>}
            {error && <div className="form-alert error">{error}</div>}
            {message && <div className="form-alert loan-success">{message}</div>}
            {business && <>
                <div className="page-header"><div><span className="section-eyebrow">Internal Business</span><h2>{business.businessNo}</h2><p>{business.membershipNo} — {business.memberName}</p></div><div className="page-header-actions"><span className={`status-badge ${business.status}`}>{business.status}</span>{canActivate&&['pending','approved'].includes(business.status)&&<div><label>Cancellation reason<input value={cancelReason} maxLength={500} onChange={e=>setCancelReason(e.target.value)} /></label><button type="button" className="table-action-button" disabled={working||cancelReason.trim().length<5} onClick={cancelApplication}>Cancel unused application</button></div>}{business.status === "pending" && canApprove && <button type="button" className="primary-button" disabled={working} onClick={approve}>{working ? "Checking..." : "Approve transaction"}</button>}</div></div>
                <div className="loan-detail-grid">
                    <div className="stat-card"><p className="stat-title">Cooperative cost</p><h3 className="stat-value">{money(business.costPrice)}</h3></div>
                    <div className="stat-card"><p className="stat-title">Fixed markup ({business.profitPercent}%)</p><h3 className="stat-value">{money(business.profitAmount)}</h3></div>
                    <div className="stat-card"><p className="stat-title">Selling price</p><h3 className="stat-value">{money(business.sellingPrice)}</h3></div>
                    <div className="stat-card"><p className="stat-title">Outstanding</p><h3 className="stat-value">{money(business.outstandingBalance)}</h3></div>
                </div>
                <div className="dashboard-panel loan-account-summary">
                    <div><span>Product</span><strong>{productName(business.productCode)}</strong></div><div><span>Item or asset</span><strong>{business.itemDescription}</strong></div><div><span>Monthly installment</span><strong>{money(business.installmentAmount)}</strong></div><div><span>Tenure</span><strong>{business.tenureMonths} months</strong></div><div><span>Transaction date</span><strong>{date(business.transactionDate)}</strong></div><div><span>First due date</span><strong>{date(business.firstDueDate)}</strong></div><div><span>Maturity date</span><strong>{date(business.maturityDate)}</strong></div>
                </div>
                {business.status === "approved" && canActivate && <form className="dashboard-panel loan-disbursement-form" onSubmit={activate}>
                    <div className="panel-header"><div><span className="section-eyebrow">Controlled posting</span><h3>Activate purchase and receivable</h3></div></div>
                    <p className="loan-form-note">Activation posts the cooperative’s purchase outflow, member receivable, and fixed {business.profitPercent}% Internal Business markup in one transaction. Affordability is rechecked first.</p>
                    <div className="form-grid">
                        <label className="payment-field"><span>Payment method</span><select required value={activation.paymentMethodId} onChange={(event) => setActivation((current) => ({ ...current, paymentMethodId: event.target.value, bankAccountId: "" }))}><option value="">Select method</option>{paymentOptions.paymentMethods.map((method) => <option key={method.paymentMethodId} value={method.paymentMethodId}>{method.name}</option>)}</select></label>
                        <label className="payment-field"><span>Activation date</span><input type="date" required value={activation.activationDate} onChange={(event) => setActivation((current) => ({ ...current, activationDate: event.target.value }))} /></label>
                        {activation.paymentMethodId && selectedMethod?.code !== "CASH" && <label className="payment-field"><span>Cooperative bank account</span><select required value={activation.bankAccountId} onChange={(event) => setActivation((current) => ({ ...current, bankAccountId: event.target.value }))}><option value="">Select bank</option>{paymentOptions.bankAccounts.map((bank) => <option key={bank.bankAccountId} value={bank.bankAccountId}>{bank.bankName} — {bank.accountNumber}</option>)}</select></label>}
                        <label className="payment-field"><span>{selectedMethod?.code === "CHEQUE" ? "Cheque number" : "Payment reference"}</span><input required={selectedMethod?.code === "CHEQUE"} value={activation.paymentReference} onChange={(event) => setActivation((current) => ({ ...current, paymentReference: event.target.value }))} /></label>
                    </div><div className="payment-form-actions"><button className="primary-button large" disabled={working}>{working ? "Posting..." : "Activate Internal Business"}</button></div>
                </form>}
                <div className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Recovery</span><h3>Repayment schedule</h3></div><strong>Internal Business priority</strong></div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>No.</th><th>Due date</th><th>Amount due</th><th>Paid</th><th>Outstanding</th><th>Status</th></tr></thead><tbody>{business.installments.map((installment) => <tr key={installment.installmentId}><td>{installment.installmentNo}</td><td>{date(installment.dueDate)}</td><td className="amount-cell">{money(installment.amountDue)}</td><td>{money(installment.amountPaid)}</td><td className="amount-cell">{money(installment.outstanding)}</td><td><span className={`status-badge ${installment.status}`}>{installment.status}</span></td></tr>)}</tbody></table></div></div>
            </>}
        </DashboardLayout>
    );
}

export default InternalBusinessDetails;
