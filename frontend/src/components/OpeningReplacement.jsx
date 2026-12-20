import {useState} from "react";
import OpeningDebtFields from "./OpeningDebtFields";
import {OPENING_DEBT_FIELDS,previewOpeningDebts} from "../utils/openingDebtPreview.mjs";

const amount = value => Number(value).toLocaleString("en-NG",{
    style:"currency",currency:"NGN",minimumFractionDigits:2
});
const types=Object.fromEntries(Object.entries(OPENING_DEBT_FIELDS).map(([type,key])=>[key,type]));

export default function OpeningReplacement({member,original,fields,reversal,state,busy,submit}){
    const [editing,setEditing]=useState(false);
    const [values,setValues]=useState({});
    const [terms,setTerms]=useState({});
    const [source,setSource]=useState("");
    const [reason,setReason]=useState("");
    const [number,setNumber]=useState("");
    const {last,canDecide,canRequest,periods,today}=state;
    const pending=last?.action==="request";
    const proposal=pending ? last.data.proposal : null;
    const showing=proposal?.amounts || values;
    const [selected,setSelected]=useState("");
    const day=proposal?.effectiveDate || selected || today;
    const fresh=!pending || (proposal.postingDay || day)===today;
    const available=periods.filter(p=>day===today ? p.end_date>=day :
        p.start_date===new Date(Date.parse(day+"T00:00:00Z")+86400000).toISOString().slice(0,10));
    const valid=fields.every(([,key])=>/^\d{1,16}(?:\.\d{1,2})?$/.test(showing[key]??"")) &&
        Number(showing.shareCapital)<=20000;
    const preview=previewOpeningDebts({...showing,effectiveDate:day},proposal?.repaymentTerms || terms,available);
    const identified=number.trim()===member.number && reason.trim().length>=10 && !busy;
    const ready=identified && valid && preview.valid && day && fresh &&
        (pending ? canDecide : canRequest && source.trim());
    const update=(key,value)=>{
        setValues(old=>({...old,[key]:value}));
        if(types[key] && !Number(value))setTerms(old=>{
            const copy={...old};
            delete copy[types[key]];
            return copy;
        });
    };
    const act=action=>{
        if(action==="reject" ? !identified || !canDecide : !ready)return;
        const label={request:"Submit for independent approval",approve:"Approve and post corrected amounts",reject:"Reject corrected amounts"}[action];
        if(!window.confirm(label+" for "+member.name+" ("+member.number+")?"))return;
        submit({action,membershipNo:number.trim(),memberName:member.name,reason:reason.trim(),
            openingBalanceId:original.openingBalanceId,reversalId:reversal.last.id,
            expectedRevision:reversal.revision,requestId:last?.id??null,
            ...(pending?{}:{amounts:values,repaymentTerms:terms,sourceReference:source.trim(),effectiveDate:day})});
    };
    if(!pending && !editing)return <section className="dashboard-panel">
        {last?.action==="reject" && <p role="status">Previous correction rejected · {last.data.decisionReason}</p>}
        {canRequest ? <button type="button" className="primary-button" disabled={busy}
            onClick={()=>setEditing(true)}>Create Corrected Opening Balance</button> :
            <p>The Financial Secretary can submit corrected figures for independent review.</p>}
    </section>;
    return <section className="dashboard-panel">
        <span className="section-eyebrow">{pending ? "Awaiting independent approval" : "Correction after reversal"}</span>
        <h2>{member.name} · {member.number}</h2>
        <p>Reversed OPEN-{original.openingBalanceId} · Original date {original.effectiveDate} · {original.sourceReference}</p>
        <p>Posting date (Lagos) · {today || "No open period"}. Submit and approve on the same day.</p>
        {pending ? <p>Effective date: {day}</p> :
            <label className="payment-field">Effective date
                <select value={selected} disabled={busy} onChange={e=>{setSelected(e.target.value);setTerms({});}}>
                    <option value="">Today ({today})</option>
                    {periods.filter(p=>p.end_date<today).map(p=>
                        <option key={p.period_id} value={p.end_date}>{p.end_date} - {p.period_name} close</option>)}
                </select>
            </label>}
        {pending ? <p>Request #{last.id} · Source {proposal.sourceReference} · {proposal.reason}</p> :
            <p>Use the verified member register. Enter zero for every item with no balance. No figures are copied from the incorrect record.</p>}
        <div className="table-container"><table>
            <thead><tr><th>Account</th><th>Reversed</th><th>Corrected (NGN)</th></tr></thead>
            <tbody>{fields.map(([label,key])=><tr key={key}>
                <th scope="row">{label}</th><td>{amount(original[key])}</td>
                <td>{pending ? amount(showing[key]) :
                    <label className="payment-field"><input aria-label={"Corrected "+label} type="text"
                        inputMode="decimal" autoComplete="off" disabled={busy} value={values[key]??""}
                        onChange={e=>update(key,e.target.value)}/></label>}</td>
            </tr>)}</tbody>
        </table></div>
        {!pending && fields.map(([label,key])=>types[key] && Number(values[key])>0 ?
            <div key={key}><h3>{label}</h3>
                <OpeningDebtFields type={types[key]} amount={values[key]} term={terms[types[key]]}
                    periods={available} effectiveDate={day} disabled={busy}
                    onChange={(type,term)=>setTerms(old=>({...old,[type]:term}))}/>
            </div>:null)}
        {pending && proposal.schedules.map(s=><p key={s.liabilityType}>
            {fields.find(([,key])=>types[key]===s.liabilityType)?.[0]} · First period {periods.find(p=>Number(p.period_id)===s.firstPeriodId)?.period_name || "Unavailable"} · {" "}
            {s.remainingMonths===0 ? "Overdue recovery" : s.remainingMonths+" months at "+amount(s.monthlyMinimum)} · Final {amount(s.finalPayment)}
        </p>)}
        {!pending && !valid && <p>Complete all ten amounts with up to two decimal places. Maximum share capital is ₦20,000.</p>}
        {pending && (!fresh || !preview.valid) && <p role="alert">Posting date or repayment terms have expired. Reject and request fresh figures.</p>}
        {pending && !canDecide ? <p>A different Super Administrator must review this request.</p> :
        <div className="form-grid">
            {!pending && <label className="payment-field">Corrected source reference
                <input value={source} maxLength={120} disabled={busy} onChange={e=>setSource(e.target.value)}/></label>}
            <label className="payment-field">Retype the membership number
                <input value={number} disabled={busy} autoComplete="off" onChange={e=>setNumber(e.target.value)}/></label>
            <label className="payment-field">Reason and supporting reference (10–500 characters)
                <textarea value={reason} maxLength={500} disabled={busy} onChange={e=>setReason(e.target.value)}/></label>
            <div className="payment-form-actions">
                {pending ? <button type="button" className="table-action-button" disabled={!identified}
                    onClick={()=>act("reject")}>Reject correction</button> :
                    <button type="button" disabled={busy} onClick={()=>setEditing(false)}>Back</button>}
                <button type="button" className="primary-button" disabled={!ready}
                    onClick={()=>act(pending?"approve":"request")}>
                    {pending?"Approve and post corrected balance":"Submit corrected balance for approval"}
                </button>
            </div>
        </div>}
    </section>;
}
