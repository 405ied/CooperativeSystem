import { useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";
import LoanEligibilityCard from "../components/LoanEligibilityCard";
import MemberSearchSelect from "../components/MemberSearchSelect";

const money = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency", currency: "NGN", minimumFractionDigits: 2,
}).format(Number(value || 0));

const initialForm = {
    memberId: "", productCode: "STANDARD_INTERNAL", itemDescription: "", costPrice: "", tenureMonths: "",
    transactionDate: "", firstDueDate: "",
};

const productName = (code) => {
    if (code === "RAMADAN_FOODSTUFF") return "Ramadan Foodstuff";
    if (code === "ILEYA_RAM") return "Ileya Ram";
    return "Standard Internal Business";
};

function InternalBusiness() {
    const navigate = useNavigate();
    const [members, setMembers] = useState([]);
    const [businesses, setBusinesses] = useState([]);
    const [eligibility, setEligibility] = useState(null);
    const [form, setForm] = useState(initialForm);
    const [loading, setLoading] = useState(true);
    const [eligibilityLoading, setEligibilityLoading] = useState(false);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");

    const loadBusinesses = () => api.get("/business/internal")
        .then(({ data }) => setBusinesses(data.businesses || []));

    useEffect(() => {
        Promise.all([api.get("/members"), api.get("/business/internal")])
            .then(([memberResponse, businessResponse]) => {
                setMembers(memberResponse.data.members || memberResponse.data.data || []);
                setBusinesses(businessResponse.data.businesses || []);
            })
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load internal business data."))
            .finally(() => setLoading(false));
    }, []);

    useEffect(() => {
        if (!form.memberId) { setEligibility(null); return; }
        let active = true;
        setEligibilityLoading(true);
        api.get(`/eligibility/members/${form.memberId}`)
            .then(({ data }) => active && setEligibility(data.eligibility))
            .catch((requestError) => active && setError(requestError.response?.data?.message || "Unable to load member eligibility."))
            .finally(() => active && setEligibilityLoading(false));
        return () => { active = false; };
    }, [form.memberId]);

    const cost = Number(form.costPrice || 0);
    const tenure = Number(form.tenureMonths || 0);
    const isRamadanFoodstuff = form.productCode === "RAMADAN_FOODSTUFF";
    const isIleyaRam = form.productCode === "ILEYA_RAM";
    const isSeasonalProduct = isRamadanFoodstuff || isIleyaRam;
    const requiredTenure = isRamadanFoodstuff ? 3 : isIleyaRam ? 4 : null;
    const profitPercent = isSeasonalProduct ? 5 : 10;
    const profit = Math.round(cost * profitPercent) / 100;
    const sellingPrice = Number((cost + profit).toFixed(2));
    const installment = tenure > 0 ? Math.floor((sellingPrice / tenure) * 100) / 100 : 0;

    const validation = useMemo(() => {
        if (eligibility?.retirementEligibility && !eligibility.retirementEligibility.canApplyForInternalBusiness) {
            return "Internal business access is unavailable within 10 months of the member's mandatory retirement date, or until their date details are recorded.";
        }
        if (isRamadanFoodstuff && tenure !== 3) return "Ramadan Foodstuff must be repaid in exactly 3 months.";
        if (isIleyaRam && tenure !== 4) return "Ileya Ram must be repaid in exactly 4 months.";
        if (!isSeasonalProduct && tenure > 10) return "Internal Business tenure cannot exceed 10 months.";
        if (eligibility && installment > eligibility.availableMonthlyCapacity) {
            return "The installment exceeds the member's remaining capacity under the 80% salary-deduction rule.";
        }
        return "";
    }, [eligibility, installment, isIleyaRam, isRamadanFoodstuff, isSeasonalProduct, tenure]);

    const update = (event) => setForm((current) => {
        const next = { ...current, [event.target.name]: event.target.value };
        if (event.target.name === "productCode" && event.target.value === "RAMADAN_FOODSTUFF") next.tenureMonths = "3";
        if (event.target.name === "productCode" && event.target.value === "ILEYA_RAM") next.tenureMonths = "4";
        return next;
    });

    const submit = async (event) => {
        event.preventDefault();
        if (!form.memberId) { setError("Search for and select a member before continuing."); return; }
        if (validation) return;
        setSubmitting(true); setError(""); setMessage("");
        try {
            const { data } = await api.post("/business/internal", {
                ...form,
                memberId: Number(form.memberId),
                costPrice: cost,
                tenureMonths: tenure,
            });
            setMessage(`${data.business.businessNo} created with fixed ${data.business.profitPercent}% markup and is awaiting approval.`);
            setForm(initialForm);
            setEligibility(null);
            await loadBusinesses();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to create internal business transaction.");
        } finally { setSubmitting(false); }
    };

    return (
        <DashboardLayout>
            <div className="page-header"><div><span className="section-eyebrow">Member trade financing</span><h2>Internal Business</h2><p>Cooperative-purchased goods resold to members at a fixed disclosed markup.</p></div></div>
            {error && <div className="form-alert error">{error}</div>}
            {message && <div className="form-alert loan-success">{message}</div>}
            <div className="loan-layout">
                <form className="dashboard-panel payment-form-panel" onSubmit={submit}>
                    <div className="panel-header"><div><span className="section-eyebrow">New transaction</span><h3>Asset purchase request</h3></div></div>
                    <div className="form-grid">
                        <label className="payment-field loan-field-full"><span>Business product</span><select name="productCode" required value={form.productCode} onChange={update}><option value="STANDARD_INTERNAL">Standard Internal Business — 10% markup</option><option value="RAMADAN_FOODSTUFF">Ramadan Foodstuff — 5% markup, 3 months</option><option value="ILEYA_RAM">Ileya Ram — 5% markup, 4 months</option></select></label>
                        <label className="payment-field loan-field-full"><span>Member</span><MemberSearchSelect members={members.filter((member) => member.status === "active")} value={form.memberId} onChange={(memberId) => setForm((current) => ({ ...current, memberId }))} disabled={loading} /></label>
                        <label className="payment-field loan-field-full"><span>Item or asset description</span><textarea name="itemDescription" rows="3" required value={form.itemDescription} onChange={update} /></label>
                        <label className="payment-field"><span>Cooperative cost price (NGN)</span><input name="costPrice" type="number" min="0.01" step="0.01" required value={form.costPrice} onChange={update} /></label>
                        <label className="payment-field"><span>Tenure (months)</span><input name="tenureMonths" type="number" min="1" max={requiredTenure || 10} readOnly={isSeasonalProduct} required value={form.tenureMonths} onChange={update} /></label>
                        <label className="payment-field"><span>Transaction date</span><input name="transactionDate" type="date" required value={form.transactionDate} onChange={update} /></label>
                        <label className="payment-field"><span>First due date</span><input name="firstDueDate" type="date" required value={form.firstDueDate} onChange={update} /></label>
                    </div>
                    {validation && <div className="form-alert error loan-inline-alert">{validation}</div>}
                    <div className="business-price-grid">
                        <div><span>Fixed markup ({profitPercent}%)</span><strong>{money(profit)}</strong></div>
                        <div><span>Selling price</span><strong>{money(sellingPrice)}</strong></div>
                        <div><span>Monthly installment</span><strong>{money(installment)}</strong></div>
                    </div>
                    <div className="payment-form-actions"><button className="primary-button large" disabled={submitting || !eligibility || Boolean(validation)}>{submitting ? "Creating..." : "Create for Approval"}</button></div>
                </form>
                <div className="collection-side"><LoanEligibilityCard eligibility={eligibility} loading={eligibilityLoading} /><div className="dashboard-panel loan-rule-card"><span className="section-eyebrow">Confirmed rules</span><h3>Fixed trade markup, not interest</h3><p>Standard Internal Business uses the configured 10% markup and up to 10 months. Ramadan Foodstuff uses 5% over three months; Ileya Ram uses 5% over four months. All products share the member's 80% salary ceiling with loan deductions.</p></div></div>
            </div>
            <div className="dashboard-panel loan-applications-panel">
                <div className="panel-header"><div><span className="section-eyebrow">Portfolio</span><h3>Internal business transactions</h3></div><button className="refresh-button" type="button" onClick={() => loadBusinesses().catch(() => setError("Unable to refresh transactions."))}>Refresh</button></div>
                <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Reference</th><th>Product</th><th>Member</th><th>Item</th><th>Cost</th><th>Profit</th><th>Selling price</th><th>Installment</th><th>Status</th><th>Action</th></tr></thead><tbody>{businesses.map((business) => <tr key={business.businessId}><td className="receipt-number">{business.businessNo}</td><td>{productName(business.productCode)}</td><td><strong>{business.memberName}</strong><small>{business.membershipNo}</small></td><td>{business.itemDescription}</td><td>{money(business.costPrice)}</td><td>{money(business.profitAmount)}</td><td className="amount-cell">{money(business.sellingPrice)}</td><td>{money(business.installmentAmount)}</td><td><span className={`status-badge ${business.status}`}>{business.status}</span></td><td><button type="button" className="table-action-button" onClick={() => navigate(`/business/${business.businessId}`)}>Review</button></td></tr>)}</tbody></table>{!loading && businesses.length === 0 && <div className="empty-state">No internal business transactions found.</div>}</div>
            </div>
        </DashboardLayout>
    );
}

export default InternalBusiness;
