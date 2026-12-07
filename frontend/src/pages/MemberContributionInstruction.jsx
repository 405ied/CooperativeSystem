import {groupMemberDeposits} from "../utils/groupMemberDeposits.mjs";
import {memberAllocationState} from "../utils/memberAllocationState.mjs";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

import { emptyAllocation as empty, formValues, fitInstructionToRemainder } from "../utils/contributionForm.mjs";
const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(value || 0));

function AllocationFields({ form, onChange, disabled, legacyCombined = false }) {
    return <><label>Internal Business repayment (NGN)<input name="businessPayment" type="number" min="0" step="0.01" value={form.businessPayment} onChange={onChange} disabled={disabled} /></label>
        <label>External loan/business repayment (NGN)<input name="externalBusinessPayment" type="number" min="0" step="0.01" value={form.externalBusinessPayment} onChange={onChange} disabled={disabled} /></label>
        <label>Compassion loan repayment (NGN)<input name="compassionLoanPayment" type="number" min="0" step="0.01" value={form.compassionLoanPayment} onChange={onChange} disabled={disabled} /></label>
        <label>{legacyCombined ? "Previously combined loan repayment (NGN)" : "Normal loan repayment (NGN)"}<input name="loanPayment" type="number" min="0" step="0.01" value={form.loanPayment} onChange={onChange} disabled={disabled} /></label>
        <label>Iléya or Ramadan Savings (NGN)<input name="targetSavings" type="number" min="0" step="0.01" value={form.targetSavings} onChange={onChange} disabled={disabled} /></label>
        <label>Ordinary Savings (NGN)<input name="ordinarySavings" type="number" min="0" step="0.01" value={form.ordinarySavings} onChange={onChange} disabled={disabled} /></label></>;
}

function MemberContributionInstruction() {
    const navigate = useNavigate();
    const [form, setForm] = useState(empty);
    const [instruction, setInstruction] = useState(null);
    const [deposits, setDeposits] = useState([]);
    const [allocations, setAllocations] = useState({});
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [allocationSupported, setAllocationSupported] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");

    const handleError = useCallback((requestError) => {
        if (requestError.response?.data?.code === "PASSWORD_CHANGE_REQUIRED") { navigate("/member/change-password", { replace: true }); return; }
        if (requestError.response?.status === 401) { navigate("/member/login", { replace: true }); return; }
        setError(requestError.response?.data?.message || "Unable to load your contribution information.");
    }, [navigate]);

    const load = useCallback(async () => {
        setLoading(true);setError("");
        try {
            const [standingResponse, depositResponse] = await Promise.all([
                memberApi.get("/contribution-instruction"), memberApi.get("/pending-deposits")
            ]);
            const supported = standingResponse.data.supportsSeparateLoanAllocation === true && standingResponse.data.supportsExternalBusinessAllocation === true;
            setAllocationSupported(supported);
            if (!supported) setError("Compassion-loan allocation is not available yet. Please contact the cooperative before saving an allocation.");
            const standing = standingResponse.data.instruction;
            setInstruction(standing);
            if (standing) setForm(formValues(standing));
            const pending = groupMemberDeposits(depositResponse.data.deposits || []).filter(deposit => Number(deposit.distributableAmount) > 0);
            setDeposits(pending);
            setAllocations(Object.fromEntries(pending.map((deposit) => [deposit.pendingDepositId,
                deposit.status === "awaiting_member" && standing
                    ? fitInstructionToRemainder(standing, deposit.distributableAmount)
                    : formValues(deposit, deposit.status !== "awaiting_member")
            ])));
        } catch (requestError) { handleError(requestError); }
        finally { setLoading(false); }
    }, [handleError]);

    useEffect(() => { load(); }, [load]);
    const total = useMemo(() => Object.values(form).reduce((sum, value) => sum + Number(value || 0), 0), [form]);
    const changeStanding = (event) => setForm((current) => ({ ...current, [event.target.name]: event.target.value }));
    const saveStanding = async (event) => {
        event.preventDefault(); if (!allocationSupported) return; setSaving(true); setError(""); setSuccess("");
        try {
            const payload = { ...Object.fromEntries(Object.entries(form).map(([key, value]) => [key, Number(value || 0)])), loanAllocationMode: "separate" };
            const { data } = await memberApi.put("/contribution-instruction", payload);
            setInstruction(data.instruction); setSuccess(data.message);
        } catch (requestError) { handleError(requestError); }
        finally { setSaving(false); }
    };
    const changeDeposit = (id, event) => setAllocations((current) => ({ ...current, [id]: { ...current[id], [event.target.name]: event.target.value } }));
    const authorizeDeposit = async (event, deposit) => {
        event.preventDefault(); if (!allocationSupported) return; setSaving(true); setError(""); setSuccess("");
        try {
            const allocation = allocations[deposit.pendingDepositId] || empty;
            const state=memberAllocationState(deposit,allocation,{supported:allocationSupported});if(!state.canAuthorize){setError(state.reasons.join(' '));return;}
            const payload = { ...Object.fromEntries(Object.entries(allocation).map(([key, value]) => [key, Number(value || 0)])), loanAllocationMode: "separate" };
            const { data } = await memberApi.put(deposit.groupedIds?`/pending-deposit-groups/${deposit.pendingDepositId}/allocation`:`/pending-deposits/${deposit.pendingDepositId}/allocation`,{...payload,...(deposit.groupedIds?{depositIds:deposit.groupedIds}:{})});
            setSuccess(data.message); await load();
        } catch (requestError) { handleError(requestError); }
        finally { setSaving(false); }
    };

    return <div className="member-portal-shell">
        <header className="member-portal-header"><div><p className="member-eyebrow">My contribution</p><h1>Contribution allocation</h1><p>Allocate confirmed deposits and manage your default instruction</p></div><Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link></header>
        <main className="member-portal-main member-loan-main">
            {error && <div className="member-form-error" role="alert">{error}</div>}{success && <div className="member-form-success" role="status">{success}</div>}
            <section className="member-panel"><div><p className="member-eyebrow">Action required</p><h2>Deposits awaiting allocation</h2><button type="button" className="table-action-button" disabled={loading||saving} onClick={load}>Refresh contribution information</button><p>You can allocate your deposit until the 19th of the cooperative period’s closing month. Respond before the cutoff shown below. If you do not respond, your balance after compulsory deductions covers business first, then compassion loan, then normal loan under the repayment rules. Active standing instructions are followed after required monthly minimums. Otherwise outstanding business is cleared before loans; the compassion period limit remains. Any money left after permitted debt repayments goes to ordinary savings.</p></div>
                {!loading && !deposits.length && <p className="member-empty-state">You have no confirmed deposit awaiting allocation.</p>}
                <div className="member-pending-deposits">{deposits.map((deposit) => {
                    const allocation = allocations[deposit.pendingDepositId] || empty;
                    const allocationState=memberAllocationState(deposit,allocation,{supported:allocationSupported});
                    const allocated = allocationState.total;
                    const locked = deposit.status !== "awaiting_member" || deposit.automaticEligible || !allocationSupported;
                    return <form key={deposit.pendingDepositId} className="member-deposit-card" onSubmit={(event) => authorizeDeposit(event, deposit)}>
                        <p>Automatic-allocation cutoff: {new Date(deposit.automaticAllocationAt).toLocaleString("en-NG",{timeZone:"Africa/Lagos"})} (Nigeria time). {deposit.automaticEligible && deposit.status === "awaiting_member" ? "This deposit is queued for automatic allocation." : ""}</p><div className="member-deposit-heading"><div><strong>{money(deposit.distributableAmount)}</strong><span>Available from {money(deposit.amount)} received · {String(deposit.paymentDate).slice(0, 10)}{deposit.externalReference ? ` · ${deposit.externalReference}` : ""}</span></div><span className={`status-badge ${deposit.status}`}>{deposit.status === "ready_to_post" ? (deposit.automaticPrepared ? "Automatically allocated · awaiting staff review" : "Member authorized · awaiting posting") : deposit.automaticEligible ? "Queued for automatic allocation" : "Your allocation required"}</span></div>
                        {deposit.sources&&<div className="member-rule-note"><strong>Combined payments for this allocation</strong>{deposit.sources.map(source=><p key={source.id}>{String(source.date).slice(0,10)} · {money(source.amount)} · {source.reference}</p>)}<p>Each payment retains its own receipt and payment date after posting.</p></div>}<div className="member-protected-summary"><div><span>Compulsory deductions reserved</span><strong>{money(deposit.protectedAmount)}</strong></div>{Object.entries(deposit.compulsoryAllocations || {}).filter(([key, value]) => !["ordinarySavings", "targetSavings"].includes(key) && Number(value) > 0).map(([key, value]) => <small key={key}>{key.replace(/([A-Z])/g, " $1").replace(/^./, letter => letter.toUpperCase())}: {money(value)}</small>)}</div>
                        <div className="member-rule-note"><strong>Unpaid monthly debt minimums</strong>{deposit.monthlyDebt&&<p>Internal business: {money(deposit.monthlyDebt.minimums.internalBusiness)} · External loan/business: {money(deposit.monthlyDebt.minimums.externalBusiness)} · Compassion loan: {money(deposit.monthlyDebt.minimums.compassionLoan)} · Normal loan: {money(deposit.monthlyDebt.minimums.normalLoan)}</p>}<p>These include any carried shortfall. Business installments become required on their due dates; future installments can be prepaid voluntarily. Posted payments already count. Allocation priority is business first, then compassion loan, then normal loan. Where this deposit is insufficient, allocate all available funds in that order.</p></div><div className="member-deposit-allocation"><AllocationFields form={allocation} onChange={(event) => changeDeposit(deposit.pendingDepositId, event)} disabled={locked || saving} legacyCombined={deposit.status === "ready_to_post" && deposit.loanAllocationMode === "combined"} /></div>
                        <div className="member-loan-estimate"><span>Remainder allocated now</span><strong>{money(allocated)} of {money(deposit.distributableAmount)}</strong></div>
                        <p className="member-rule-note">The compulsory amount shown above has already been reserved by the cooperative. Any part of the remainder you leave unused goes to Ordinary Savings.</p>
                        <div aria-live="polite">{allocationState.reasons.length>0&&<div className="member-rule-note"><strong>{allocationState.staffActionRequired?"Cooperative action required before you can authorize":"Why authorization is unavailable"}</strong>{allocationState.reasons.map((reason,index)=><p key={index}>{reason}</p>)}</div>}</div><button className="member-primary-button" disabled={saving || !allocationState.canAuthorize}>{saving ? "Authorizing..." : "Authorize this remainder"}</button>
                    </form>;
                })}</div>
            </section>
            <section className="member-loan-layout"><form className="member-panel member-loan-form" onSubmit={saveStanding}>
                <div><p className="member-eyebrow">Default arrangement</p><h2>My standing monthly instruction</h2></div>{instruction?.loanAllocationMode === "combined" && Number(instruction.loanPayment) > 0 && <p className="member-form-error">Your previous saved loan amount of {money(instruction.loanPayment)} combined normal and compassion loans. Enter the amounts in the correct separate boxes and save to replace that instruction. The old saved instruction remains unchanged until you save.</p>}<p className="member-rule-note">This prefills future deposits. You can still change an individual deposit before authorizing it.</p>
                <AllocationFields form={form} onChange={changeStanding} disabled={loading || !allocationSupported} /><div className="member-loan-estimate"><span>Planned monthly total</span><strong>{money(total)}</strong></div>
                <label className="member-declaration"><input type="checkbox" required /><span>I authorize the cooperative to retain this as my default contribution arrangement.</span></label>
                <button className="member-primary-button" disabled={loading || saving || total <= 0}>{saving ? "Saving..." : instruction ? "Update standing instruction" : "Save standing instruction"}</button>
            </form><aside className="member-panel member-eligibility-card"><p className="member-eyebrow">Protection</p><h2>How every deposit is handled</h2><ol className="member-contribution-rules"><li>The cooperative confirms the money received.</li><li>You allocate the confirmed amount.</li><li>Compulsory obligations remain first.</li><li>Staff performs the final posting and your receipt appears.</li></ol><p className="member-rule-note">A confirmed deposit is not spendable or withdrawable until final posting.</p></aside></section>
        </main>
    </div>;
}

export default MemberContributionInstruction;
