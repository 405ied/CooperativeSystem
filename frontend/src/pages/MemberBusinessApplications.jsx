import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(value || 0));
const names = { STANDARD_INTERNAL: "Standard Internal Business", RAMADAN_FOODSTUFF: "Ramadan Foodstuff", ILEYA_RAM: "Ileya Ram" };

function MemberBusinessApplications() {
    const navigate = useNavigate();
    const [products, setProducts] = useState([]);
    const [eligibility, setEligibility] = useState(null);
    const [applications, setApplications] = useState([]);
    const [form, setForm] = useState({ productCode: "STANDARD_INTERNAL", itemDescription: "", costPrice: "", tenureMonths: "", firstDueDate: "" });
    const [loading, setLoading] = useState(true);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const authError = useCallback((requestError) => {
        if (requestError.response?.data?.code === "PASSWORD_CHANGE_REQUIRED") { navigate("/member/change-password", { replace: true }); return true; }
        if (requestError.response?.status === 401) { navigate("/member/login", { replace: true }); return true; }
        return false;
    }, [navigate]);

    const load = useCallback(async () => {
        setLoading(true);
        try {
            const [options, requests] = await Promise.all([memberApi.get("/business/options"), memberApi.get("/business/applications")]);
            setProducts(options.data.products || []);
            setEligibility(options.data.eligibility);
            setApplications(requests.data.applications || []);
        } catch (requestError) {
            if (!authError(requestError)) setError(requestError.response?.data?.message || "Unable to load business services.");
        } finally { setLoading(false); }
    }, [authError]);

    useEffect(() => { load(); }, [load]);
    const product = products.find((item) => item.productCode === form.productCode);
    const cost = Number(form.costPrice || 0);
    const sellingPrice = cost * (1 + Number(product?.profitPercent || 0) / 100);
    const installment = Number(form.tenureMonths) > 0 ? sellingPrice / Number(form.tenureMonths) : 0;
    const validation = useMemo(() => !eligibility?.retirementEligibility?.canApplyForInternalBusiness
        ? eligibility?.retirementEligibility?.message || "Internal business requests are unavailable within 10 months of mandatory retirement."
        : installment > Number(eligibility?.availableMonthlyCapacity || 0) && installment > 0
            ? `Estimated installment exceeds your available monthly capacity of ${money(eligibility?.availableMonthlyCapacity)}.` : "",
    [eligibility, installment]);

    const update = (event) => {
        const { name, value } = event.target;
        if (name === "productCode") {
            const next = products.find((item) => item.productCode === value);
            setForm((current) => ({ ...current, productCode: value,
                tenureMonths: next && next.minTenureMonths === next.maxTenureMonths ? String(next.maxTenureMonths) : "" }));
        } else setForm((current) => ({ ...current, [name]: value }));
        setSuccess("");
    };

    const submit = async (event) => {
        event.preventDefault();
        if (validation) return;
        setSubmitting(true); setError(""); setSuccess("");
        try {
            const { data } = await memberApi.post("/business/applications", {
                ...form, costPrice: cost, tenureMonths: Number(form.tenureMonths), itemDescription: form.itemDescription.trim()
            });
            setSuccess(`${data.message} Reference: ${data.application.businessNo}`);
            setForm((current) => ({ ...current, itemDescription: "", costPrice: "", tenureMonths: current.productCode === "STANDARD_INTERNAL" ? "" : current.tenureMonths, firstDueDate: "" }));
            await load();
        } catch (requestError) {
            if (!authError(requestError)) setError(requestError.response?.data?.message || "Unable to submit your business request.");
        } finally { setSubmitting(false); }
    };

    return <div className="member-portal-shell">
        <header className="member-portal-header"><div><p className="member-eyebrow">Member request</p><h1>Internal Business</h1><p>Request cooperative goods and repay monthly</p></div><Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link></header>
        <main className="member-portal-main member-loan-main">
            {error && <div className="member-form-error" role="alert">{error}</div>}{success && <div className="member-form-success" role="status">{success}</div>}
            <section className="member-loan-layout">
                <form className="member-panel member-loan-form" onSubmit={submit}>
                    <div><p className="member-eyebrow">New request</p><h2>Business details</h2></div>
                    <label>Business product<select name="productCode" value={form.productCode} onChange={update} disabled={loading}>{products.map((item) => <option key={item.productCode} value={item.productCode}>{item.productName} · {item.profitPercent}% fixed profit</option>)}</select></label>
                    <label>Goods or item requested<textarea name="itemDescription" rows="4" maxLength="255" required value={form.itemDescription} onChange={update} placeholder="Describe the goods and quantity required" /></label>
                    <label>Estimated cooperative cost (NGN)<input name="costPrice" type="number" min="1" step="0.01" required value={form.costPrice} onChange={update} /></label>
                    <label>Repayment tenure (months)<input name="tenureMonths" type="number" min={product?.minTenureMonths || 1} max={product?.maxTenureMonths || 10} required value={form.tenureMonths} onChange={update} readOnly={product?.minTenureMonths === product?.maxTenureMonths} /></label>
                    <label>Preferred first deduction date<input name="firstDueDate" type="date" min={new Date().toISOString().slice(0, 10)} required value={form.firstDueDate} onChange={update} /></label>
                    <div className="member-loan-estimate"><span>Estimated selling price</span><strong>{money(sellingPrice)}</strong></div>
                    <div className="member-loan-estimate"><span>Estimated monthly installment</span><strong>{money(installment)}</strong></div>
                    {validation && <div className="member-form-error">{validation}</div>}
                    <label className="member-declaration"><input type="checkbox" required /><span>I understand that final item cost, availability and approval remain subject to cooperative review.</span></label>
                    <button className="member-primary-button" disabled={loading || submitting || Boolean(validation)}>{submitting ? "Submitting..." : "Submit business request"}</button>
                </form>
                <aside className="member-panel member-eligibility-card"><p className="member-eyebrow">My capacity</p><h2>Repayment check</h2><dl><div><dt>Estimated mandatory retirement</dt><dd>{eligibility?.retirementEligibility?.retirementDate || "Date details required"}</dd></div><div><dt>Monthly capacity available</dt><dd>{money(eligibility?.availableMonthlyCapacity)}</dd></div><div><dt>Current business obligation</dt><dd>{money(eligibility?.obligations?.internalBusinessMonthly)}</dd></div><div><dt>Current loan obligation</dt><dd>{money(eligibility?.obligations?.loanMonthly)}</dd></div></dl><p className="member-rule-note">Internal business requests are unavailable within 10 months of the estimated mandatory retirement date. Standard Business uses the configured fixed profit and up to 10 months. Ramadan Foodstuff uses 5% over 3 months; Ileya Ram uses 5% over 4 months.</p></aside>
            </section>
            <section className="member-panel"><div className="member-section-heading"><div><p className="member-eyebrow">Tracking</p><h2>My business requests</h2></div><button type="button" className="member-inline-button" onClick={load}>Refresh</button></div>
                <div className="member-application-list">{!loading && !applications.length && <p className="member-empty-state">You have not submitted a business request.</p>}{applications.map((item) => <article key={item.businessId}><div className="member-application-heading"><div><strong>{names[item.productCode]}</strong><span>{item.businessNo} · {String(item.transactionDate).slice(0, 10)}</span></div><div className="member-application-status"><strong>{money(item.sellingPrice)}</strong><span className={`status-badge ${item.status}`}>{item.status.replaceAll("_", " ")}</span></div></div><div className="member-application-copy"><p>{item.itemDescription}</p><p className="member-document-confirmation">{item.status === "pending" ? "Received and awaiting cooperative review" : item.status === "approved" ? "Approved and awaiting activation" : item.status === "active" ? `Active · ${money(item.sellingPrice - item.totalPaid)} outstanding` : item.status === "fully_paid" ? "Completed and fully paid" : "Contact the cooperative office for an update"}</p><dl className="member-decision-details"><div><dt>Cost</dt><dd>{money(item.costPrice)}</dd></div><div><dt>Fixed profit</dt><dd>{money(item.profitAmount)} ({item.profitPercent}%)</dd></div><div><dt>Monthly installment</dt><dd>{money(item.installmentAmount)}</dd></div><div><dt>Tenure</dt><dd>{item.tenureMonths} months</dd></div></dl></div></article>)}</div>
            </section>
        </main>
    </div>;
}

export default MemberBusinessApplications;
