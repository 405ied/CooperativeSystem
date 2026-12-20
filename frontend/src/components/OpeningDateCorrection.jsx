import {useState} from "react";

export default function OpeningDateCorrection({state,member,form,reversal,busy,submit}){
    const [date,setDate]=useState("");
    const [number,setNumber]=useState("");
    const [reason,setReason]=useState("");
    const {last,options,loans,canRequest,canDecide}=state;
    const pending=last?.action==="request";
    const proposal=last?.proposal;
    const choice=options.find(p=>p.date===(pending?proposal.date:date));
    const ready=!busy && number.trim()===member.number && reason.trim().length>=10;
    if(last?.action==="approve")return <section className="dashboard-panel" role="status">
        <h2>Effective date correction approved</h2>
        <p>OPEN-DATE-{form.openingBalanceId} | {proposal.before} to {proposal.date} | {last.decision}</p>
    </section>;
    if(!pending && (!canRequest || !options.length))return null;
    function act(action){
        const label={request:"Request",approve:"Approve",reject:"Reject"}[action];
        if(!ready || !window.confirm(label+" effective date correction for "+member.name+" ("+
            member.number+") to "+(pending?proposal.date:date)+"?"))return;
        submit({action,openingBalanceId:form.openingBalanceId,expectedRevision:reversal.revision,
            memberName:member.name,membershipNo:number.trim(),requestId:last?.id??null,
            reason:reason.trim(),...(pending?{}:{effectiveDate:date,firstPeriodId:choice.id})});
    }
    return <section className="dashboard-panel">
        <h2>{pending?"Review effective date correction":"Request effective date correction"}</h2>
        <p>{member.name} | {member.number} | OPEN-{form.openingBalanceId} | Current effective date {form.effectiveDate}</p>
        <p>Amounts, posting timestamp and loan terms stay unchanged. Review pending deposits separately before allocation.</p>
        {last?.action==="reject" && <p>Previous request rejected: {last.decision}</p>}
        {pending ? <p>Request #{last.id} | Proposed date {proposal.date} | {proposal.reason}</p> :
            <label className="payment-field">Cooperative closing date
                <select value={date} disabled={busy} onChange={e=>setDate(e.target.value)}>
                    <option value="">Select a closing date</option>
                    {options.map(p=><option key={p.id} value={p.date}>{p.label} - {p.date}</option>)}
                </select>
            </label>}
        {loans.map(l=><p key={l.type}>{l.type==="normal_loan"?"Normal loan":"Compassion loan"} |
            {" "}{l.months} months | First repayment: {l.first} to {pending?proposal.firstName:choice?.first || "select a date"}</p>)}
        {pending && !canDecide ? <p>Awaiting independent Super Administrator review.</p> :
            <div className="form-grid">
                <label className="payment-field">Confirm membership number
                    <input autoComplete="off" disabled={busy} value={number} onChange={e=>setNumber(e.target.value)}/></label>
                <label className="payment-field">Reason and source reference (10-500 characters)
                    <textarea maxLength={500} disabled={busy} value={reason} onChange={e=>setReason(e.target.value)}/></label>
                <div className="payment-form-actions">
                    {pending && <button type="button" disabled={!ready} onClick={()=>act("reject")}>Reject date correction</button>}
                    <button type="button" className="primary-button" disabled={!ready || !choice}
                        onClick={()=>act(pending?"approve":"request")}>
                        {pending?"Approve date correction":"Submit date correction"}</button>
                </div>
            </div>}
    </section>;
}
