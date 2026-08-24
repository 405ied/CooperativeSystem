import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

const empty = { loanPayment: "", businessPayment: "", targetSavings: "", ordinarySavings: "" };
const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(value || 0));

function MemberContributionInstruction() {
    const navigate = useNavigate();
    const [form, setForm] = useState(empty);
    const [instruction, setInstruction] = useState(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const handleError = useCallback((requestError) => {
        if (requestError.response?.data?.code === "PASSWORD_CHANGE_REQUIRED") { navigate("/member/change-password", { replace: true }); return; }
        if (requestError.response?.status === 401) { navigate("/member/login", { replace: true }); return; }
        setError(requestError.response?.data?.message || "Unable to load your instruction.");
    }, [navigate]);

    useEffect(() => {
        memberApi.get("/contribution-instruction").then(({ data }) => {
            setInstruction(data.instruction);
            if (data.instruction) setForm({
                loanPayment: String(data.instruction.loanPayment || ""),
                businessPayment: String(data.instruction.businessPayment || ""),
                targetSavings: String(data.instruction.targetSavings || ""),
                ordinarySavings: String(data.instruction.ordinarySavings || "")
            });
        }).catch(handleError).finally(() => setLoading(false));
    }, [handleError]);

    const total = useMemo(() => Object.values(form).reduce((sum, value) => sum + Number(value || 0), 0), [form]);
    const change = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    const save = async (event) => {
        event.preventDefault(); setSaving(true); setError(""); setSuccess("");
        try {
            const payload = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, Number(value || 0)]));
            const { data } = await memberApi.put("/contribution-instruction", payload);
            setInstruction(data.instruction); setSuccess(data.message);
        } catch (requestError) { handleError(requestError); }
        finally { setSaving(false); }
    };

    return <div className="member-portal-shell">
        <header className="member-portal-header"><div><p className="member-eyebrow">My contribution</p><h1>Monthly sharing instruction</h1><p>Authorize how your contribution should be allocated</p></div><Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link></header>
        <main className="member-portal-main member-loan-main">
            {error && <div className="member-form-error" role="alert">{error}</div>}
            {success && <div className="member-form-success" role="status">{success}</div>}
            <section className="member-loan-layout">
                <form className="member-panel member-loan-form" onSubmit={save}>
                    <div><p className="member-eyebrow">Standing authorization</p><h2>How I want my monthly contribution shared</h2></div>
                    <p className="member-rule-note">Enter the amount you authorize for each area. You can return and change this instruction before a future collection is posted.</p>
                    <label>Loan repayment (NGN)<input name="loanPayment" type="number" min="0" step="0.01" value={form.loanPayment} onChange={change} disabled={loading} /></label>
                    <label>Internal Business repayment (NGN)<input name="businessPayment" type="number" min="0" step="0.01" value={form.businessPayment} onChange={change} disabled={loading} /></label>
                    <label>Target Savings (NGN)<input name="targetSavings" type="number" min="0" step="0.01" value={form.targetSavings} onChange={change} disabled={loading} /></label>
                    <label>Ordinary Savings (NGN)<input name="ordinarySavings" type="number" min="0" step="0.01" value={form.ordinarySavings} onChange={change} disabled={loading} /></label>
                    <div className="member-loan-estimate"><span>Planned monthly total</span><strong>{money(total)}</strong></div>
                    <label className="member-declaration"><input type="checkbox" required /><span>I authorize the cooperative to use this instruction for future monthly collections, subject to the cooperative allocation rules.</span></label>
                    <button className="member-primary-button" disabled={loading || saving || total <= 0}>{saving ? "Saving instruction..." : instruction ? "Update my instruction" : "Authorize my instruction"}</button>
                </form>
                <aside className="member-panel member-eligibility-card"><p className="member-eyebrow">Important</p><h2>How it will be applied</h2><ol className="member-contribution-rules"><li>Compulsory levies and dues are removed first.</li><li>Required share capital and due repayments remain protected.</li><li>Your instruction guides loan, business and Target Savings allocation.</li><li>Any unused balance goes to Ordinary Savings.</li></ol><p className="member-rule-note">This page does not record a deposit. The allocation takes effect when the cooperative confirms and posts your payment.</p>{instruction && <div className="member-instruction-status"><strong>Active instruction</strong><span>Last authorized {instruction.updatedAt ? String(instruction.updatedAt).slice(0, 10) : "today"}</span></div>}</aside>
            </section>
        </main>
    </div>;
}

export default MemberContributionInstruction;
