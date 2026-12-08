import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", minimumFractionDigits: 2,
}).format(Number(value || 0));

const emptyCustomer = {
    fullName: "", phone: "", email: "", address: "", occupation: "",
    identificationType: "NIN", identificationNo: "", contactPersonName: "",
    contactPersonPhone: "", contactPersonEmail: "", refereeMemberId: "",
};
const emptyBusiness = { guarantorMemberId:"",customerId: "", itemDescription: "", costPrice: "", tenureMonths: "", transactionDate: "", firstDueDate: "" };

function ExternalBusiness() {
    const navigate = useNavigate();
    let user = null;
    try { user = JSON.parse(localStorage.getItem("user") || "null"); } catch { user = null; }
    const canRefreshArrears = (user?.roles || []).some((role) => ["Super Administrator", "Manager", "Accountant"].includes(role));
    const canReview = (user?.roles || []).some((role) => ["Super Administrator", "Manager"].includes(role));
    const [customers, setCustomers] = useState([]);
    const [members, setMembers] = useState([]);
    const [businesses, setBusinesses] = useState([]);
    const [contactSchemaReady, setContactSchemaReady] = useState(true);
    const [customerRisk, setCustomerRisk] = useState(null);
    const [reviewQueue, setReviewQueue] = useState([]);
    const [reviewSummary, setReviewSummary] = useState({ pending: 0, highRisk: 0, enhancedReview: 0 });
    const [customer, setCustomer] = useState(emptyCustomer);
    const [business, setBusiness] = useState(emptyBusiness);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");

    const load = () => Promise.all([
        api.get("/external-business/customers"),
        api.get("/external-business"),
        api.get("/members"),
        canReview ? api.get("/external-business/reviews/pending") : Promise.resolve(null),
    ]).then(([customerResponse, businessResponse, memberResponse, reviewResponse]) => {
        setCustomers(customerResponse.data.customers || []);
        setBusinesses(businessResponse.data.businesses || []);
        setMembers(memberResponse.data.members || memberResponse.data.data || []);
        setContactSchemaReady(customerResponse.data.contactRefereeSchemaReady !== false);
        if (reviewResponse) {
            setReviewQueue(reviewResponse.data.reviews || []);
            setReviewSummary(reviewResponse.data.summary || { pending: 0, highRisk: 0, enhancedReview: 0 });
        }
    });

    useEffect(() => {
        load().catch((requestError) => setError(requestError.response?.data?.message || "Unable to load external business records."));
    }, []);

    useEffect(() => {
        if (!business.customerId) { setCustomerRisk(null); return; }
        let active = true;
        api.get(`/external-business/customers/${business.customerId}/risk-profile`)
            .then(({ data }) => { if (active) setCustomerRisk(data.riskProfile); })
            .catch((requestError) => { if (active) setError(requestError.response?.data?.message || "Unable to review customer history."); });
        return () => { active = false; };
    }, [business.customerId]);

    const cost = Number(business.costPrice || 0);
    const tenure = Number(business.tenureMonths || 0);
    const profit = Math.round(cost * 10) / 100;
    const sellingPrice = Number((cost + profit).toFixed(2));
    const installment = tenure ? Math.floor((sellingPrice / tenure) * 100) / 100 : 0;
    const validation = useMemo(() => tenure > 5 ? "External Business tenure cannot exceed five months." : "", [tenure]);

    const createCustomer = async (event) => {
        event.preventDefault(); setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post("/external-business/customers", customer);
            setMessage(`${data.customer.customerNo} created successfully.`);
            setCustomer(emptyCustomer);
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to create external customer.");
        } finally { setWorking(false); }
    };

    const createBusiness = async (event) => {
        event.preventDefault();
        if (validation) return;
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post("/external-business", {
                ...business,
                customerId: Number(business.customerId),
                costPrice: cost,
                tenureMonths: tenure,
            });
            setMessage(`${data.business.businessNo} created and awaiting approval.`);
            setBusiness(emptyBusiness);
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to create external business.");
        } finally { setWorking(false); }
    };

    const refreshArrears = async () => {
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post("/external-business/refresh-overdue");
            setMessage(data.message);
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to refresh external-business arrears.");
        } finally { setWorking(false); }
    };

    return <DashboardLayout>
        <div className="page-header"><div><span className="section-eyebrow">Non-member trade</span><h2>External Business</h2><p>Cooperative-purchased goods resold to registered external customers at a fixed 10% markup for up to five months.</p></div></div>
        {error && <div className="form-alert error">{error}</div>}
        {message && <div className="form-alert loan-success">{message}</div>}

        <div className="loan-layout">
            <form className="dashboard-panel payment-form-panel" onSubmit={createCustomer}>
                <div className="panel-header"><div><span className="section-eyebrow">Customer registry</span><h3>Register external customer</h3></div></div>
                <div className="form-grid">
                    <label className="payment-field loan-field-full"><span>Full name</span><input required value={customer.fullName} onChange={(event) => setCustomer({ ...customer, fullName: event.target.value })} /></label>
                    <label className="payment-field"><span>Phone</span><input required value={customer.phone} onChange={(event) => setCustomer({ ...customer, phone: event.target.value })} /></label>
                    <label className="payment-field"><span>Email</span><input type="email" value={customer.email} onChange={(event) => setCustomer({ ...customer, email: event.target.value })} /></label>
                    <label className="payment-field loan-field-full"><span>Address</span><input value={customer.address} onChange={(event) => setCustomer({ ...customer, address: event.target.value })} /></label>
                    <label className="payment-field"><span>Occupation</span><input value={customer.occupation} onChange={(event) => setCustomer({ ...customer, occupation: event.target.value })} /></label>
                    <label className="payment-field"><span>Means of identification</span><input value="NIN (National Identification Number)" readOnly /></label>
                    <label className="payment-field loan-field-full"><span>NIN (National Identification Number)</span><input required inputMode="numeric" value={customer.identificationNo} onChange={(event) => setCustomer({ ...customer, identificationNo: event.target.value })} /></label>
                    <label className="payment-field loan-field-full"><span>Next of kin / contact person</span><input required value={customer.contactPersonName} onChange={(event) => setCustomer({ ...customer, contactPersonName: event.target.value })} /></label>
                    <label className="payment-field"><span>Contact-person phone</span><input value={customer.contactPersonPhone} onChange={(event) => setCustomer({ ...customer, contactPersonPhone: event.target.value })} /></label>
                    <label className="payment-field"><span>Contact-person email</span><input type="email" value={customer.contactPersonEmail} onChange={(event) => setCustomer({ ...customer, contactPersonEmail: event.target.value })} /></label>
                    <label className="payment-field loan-field-full"><span>Cooperative-member referee</span><select required value={customer.refereeMemberId} onChange={(event) => setCustomer({ ...customer, refereeMemberId: event.target.value })}><option value="">Select referee</option>{members.map((member) => <option key={member.member_id || member.memberId} value={member.member_id || member.memberId}>{member.membership_no || member.membershipNo} — {member.memberName || `${member.first_name || ""} ${member.last_name || ""}`.trim()} — {member.phone || "No phone recorded"}</option>)}</select></label>
                </div>
                {!contactSchemaReady && <div className="form-alert error loan-inline-alert">Database migration 003 must be applied before registering customers with contact and referee information.</div>}
                <div className="payment-form-actions"><button className="primary-button large" disabled={working || !contactSchemaReady}>{working ? "Saving..." : "Register Customer"}</button></div>
            </form>

            <form className="dashboard-panel payment-form-panel" onSubmit={createBusiness}>
                <div className="panel-header"><div><span className="section-eyebrow">New transaction</span><h3>External purchase request</h3></div></div>
                <div className="form-grid">
                    <label className="payment-field loan-field-full"><span>External customer</span><select required value={business.customerId} onChange={(event) => setBusiness({ ...business, customerId: event.target.value })}><option value="">Select active customer</option>{customers.filter((item) => item.status === "active").map((item) => <option key={item.customerId} value={item.customerId}>{item.customerNo} — {item.fullName}</option>)}</select></label>
                    <label className="payment-field loan-field-full"><span>Member guarantor for this transaction</span><select required value={business.guarantorMemberId} onChange={e=>setBusiness({...business,guarantorMemberId:e.target.value})}><option value="">Select member guarantor</option>{members.map(m=><option key={m.memberId||m.member_id} value={m.memberId||m.member_id}>{m.membershipNo||m.membership_no} — {m.memberName||[m.first_name,m.middle_name,m.last_name].filter(Boolean).join(' ')}</option>)}</select><small>The member must have an active portal and transaction PIN. Registration as a referee does not authorize this purchase. Each new business requires fresh consent in the member portal.</small></label>
                    <label className="payment-field loan-field-full"><span>Item or asset</span><textarea rows="3" required value={business.itemDescription} onChange={(event) => setBusiness({ ...business, itemDescription: event.target.value })} /></label>
                    <label className="payment-field"><span>Cooperative cost (NGN)</span><input type="number" min="0.01" step="0.01" required value={business.costPrice} onChange={(event) => setBusiness({ ...business, costPrice: event.target.value })} /></label>
                    <label className="payment-field"><span>Tenure</span><input type="number" min="1" max="5" required value={business.tenureMonths} onChange={(event) => setBusiness({ ...business, tenureMonths: event.target.value })} /></label>
                    <label className="payment-field"><span>Transaction date</span><input type="date" required value={business.transactionDate} onChange={(event) => setBusiness({ ...business, transactionDate: event.target.value })} /></label>
                    <label className="payment-field"><span>First due date</span><input type="date" required value={business.firstDueDate} onChange={(event) => setBusiness({ ...business, firstDueDate: event.target.value })} /></label>
                </div>
                {validation && <div className="form-alert error loan-inline-alert">{validation}</div>}
                {customerRisk && <div className="dashboard-panel loan-rule-card"><span className="section-eyebrow">Returning-customer review</span><h3>{customerRisk.reviewLevel.replaceAll("_", " ")}</h3><p>{customerRisk.recommendation}</p><div className="business-price-grid"><div><span>Previous engagements</span><strong>{customerRisk.totalEngagements}</strong></div><div><span>Late installments</span><strong>{customerRisk.latePaidInstallments}</strong></div><div><span>Current arrears</span><strong>{money(customerRisk.currentlyOverdueAmount)}</strong></div></div></div>}
                <div className="business-price-grid"><div><span>Fixed markup (10%)</span><strong>{money(profit)}</strong></div><div><span>Selling price</span><strong>{money(sellingPrice)}</strong></div><div><span>Monthly installment</span><strong>{money(installment)}</strong></div></div>
                <div className="payment-form-actions"><button className="primary-button large" disabled={working || Boolean(validation)}>{working ? "Creating..." : "Create for Approval"}</button></div>
            </form>
        </div>

        {canReview && <div className="dashboard-panel loan-applications-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Committee queue</span><h3>Pending external-business reviews</h3></div><div className="report-actions"><span className="status-badge pending">{reviewSummary.pending} pending</span><span className="status-badge defaulted">{reviewSummary.highRisk} high risk</span></div></div>
            <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Reference</th><th>Customer</th><th>Item</th><th>Value</th><th>Conduct level</th><th>Arrears</th><th>Recommendation</th><th>Action</th></tr></thead><tbody>{reviewQueue.map((item) => <tr key={item.businessId}><td>{item.businessNo}</td><td><strong>{item.customerName}</strong><small>{item.customerNo}</small></td><td>{item.itemDescription}</td><td>{money(item.sellingPrice)}</td><td>{item.riskProfile.reviewLevel.replaceAll("_", " ")}</td><td>{money(item.riskProfile.currentlyOverdueAmount)}</td><td>{item.riskProfile.recommendation}</td><td><button className="table-action-button" type="button" onClick={() => navigate(`/external-business/${item.businessId}`)}>Review</button></td></tr>)}</tbody></table>{reviewQueue.length === 0 && <div className="empty-state">No external applications are awaiting committee review.</div>}</div>
        </div>}

        <div className="dashboard-panel loan-applications-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Register</span><h3>External customers</h3></div></div>
            <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Customer</th><th>Phone</th><th>Contact person</th><th>Contact details</th><th>Member referee</th><th>Referee phone</th><th>Status</th></tr></thead><tbody>{customers.map((item) => <tr key={item.customerId}><td><strong>{item.fullName}</strong><small>{item.customerNo}</small></td><td>{item.phone}</td><td>{item.contactPersonName || "Migration pending"}</td><td>{item.contactPersonPhone || item.contactPersonEmail || "—"}</td><td>{item.refereeName || "—"}</td><td>{item.refereePhone || "—"}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span></td></tr>)}</tbody></table></div>
        </div>

        <div className="dashboard-panel loan-applications-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Portfolio</span><h3>External business transactions</h3></div><div className="report-actions">{canRefreshArrears && <button className="table-action-button" type="button" disabled={working} onClick={refreshArrears}>Refresh arrears</button>}<button className="refresh-button" type="button" onClick={() => load().catch(() => setError("Unable to refresh external businesses."))}>Refresh</button></div></div>
            <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Reference</th><th>Customer</th><th>Item</th><th>Selling price</th><th>Installment</th><th>Overdue installments</th><th>Overdue amount</th><th>Status</th><th>Action</th></tr></thead><tbody>{businesses.map((item) => <tr key={item.businessId}><td className="receipt-number">{item.businessNo}</td><td><strong>{item.customerName}</strong><small>{item.customerNo}</small></td><td>{item.itemDescription}</td><td className="amount-cell">{money(item.sellingPrice)}</td><td>{money(item.installmentAmount)}</td><td>{item.overdueInstallmentCount}</td><td className="amount-cell">{money(item.overdueAmount)}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span></td><td><button className="table-action-button" type="button" onClick={() => navigate(`/external-business/${item.businessId}`)}>Review</button></td></tr>)}</tbody></table>{businesses.length === 0 && <div className="empty-state">No external business transactions found.</div>}</div>
        </div>
    </DashboardLayout>;
}

export default ExternalBusiness;
