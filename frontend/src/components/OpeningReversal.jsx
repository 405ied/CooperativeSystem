import { useState } from "react";

export default function OpeningReversal({ member, reversal, form, busy, submit }) {
    const [number, setNumber] = useState("");
    const [reason, setReason] = useState("");
    const { last, canDecide } = reversal;
    const pending = last?.action === "request";
    const ready = !busy && number.trim() === member.number && reason.trim().length >= 10;
    const act = action => {
        const label = {request:"Request reversal for", approve:"Reverse all opening balances for", reject:"Reject the request for"}[action];
        if (!ready || !window.confirm(label + " " + member.name + " (" + member.number + ")?")) return;
        submit({action, membershipNo:number.trim(), memberName:member.name, reason:reason.trim(),
            openingBalanceId:form.openingBalanceId, expectedRevision:reversal.revision,
            requestId:last?.id ?? null});
    };
    return <section className="dashboard-panel">
        <span className="section-eyebrow">Wrong member correction</span>
        <h3>{pending ? "Reversal awaiting independent review" : "Request full opening balance reversal"}</h3>
        <p><strong>{member.name} · {member.number}</strong> · OPEN-{form.openingBalanceId} · {form.effectiveDate} · {form.sourceReference}</p>
        <p>Review every amount above. Approval offsets the opening credits and removes all opening obligations from this member’s active balances. No money moves to another member. The original record stays locked.</p>
        {last && <p>Request #{last.requestId || last.id} · {last.reason}
            {last.action === "reject" && <strong> · Rejected — {last.decisionReason}</strong>}</p>}
        {pending && !canDecide ? <p>A Super Administrator who neither posted nor requested this correction must review it on this member’s opening balance page.</p> :
        <div className="form-grid">
            <label className="payment-field">Retype the membership number
                <input autoComplete="off" disabled={busy} value={number} onChange={e=>setNumber(e.target.value)}/>
            </label>
            <label className="payment-field">Reason and supporting reference (10–500 characters)
                <textarea disabled={busy} maxLength={500} value={reason} onChange={e=>setReason(e.target.value)}/>
            </label>
            <div className="payment-form-actions">
                {pending && <button type="button" disabled={!ready} onClick={()=>act("reject")}>Reject request</button>}
                <button type="button" className="primary-button" disabled={!ready}
                    onClick={()=>act(pending ? "approve" : "request")}>
                    {pending ? "Approve full reversal" : "Submit reversal request"}
                </button>
            </div>
        </div>}
    </section>;
}
