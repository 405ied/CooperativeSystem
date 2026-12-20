import OpeningDateCorrection from "../components/OpeningDateCorrection";
import OpeningReplacement from "../components/OpeningReplacement";
import OpeningReversal from "../components/OpeningReversal";
import RepaymentScheduleEditor from "../components/RepaymentScheduleEditor";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";
import { openingSharesError } from "../utils/shareCapital.mjs";

const empty = { effectiveDate: new Date().toISOString().slice(0,10), ordinarySavings:"", targetSavings:"", shareCapital:"", normalLoanOutstanding:"", compassionLoanOutstanding:"", internalBusinessOutstanding:"", externalBusinessOutstanding:"", otherMemberAsset:"", developmentLevyArrears:"", otherMemberLiability:"", sourceReference:"", notes:"" };
const amounts = [["Ordinary Savings","ordinarySavings"],["Iléya or Ramadan Savings","targetSavings"],["Shares and Capital (maximum ₦20,000)","shareCapital"],["Normal Loan Outstanding","normalLoanOutstanding"],["Compassionate Loan Outstanding","compassionLoanOutstanding"],["Internal Business Outstanding","internalBusinessOutstanding"],["External Business Outstanding","externalBusinessOutstanding"],["Other Member Asset","otherMemberAsset"],["Development Levy Due Hold (Arrears)","developmentLevyArrears"],["Other Member Liability","otherMemberLiability"]];

function MemberOpeningBalances(){
 const {memberId}=useParams();
 return <Record key={memberId} memberId={memberId}/>;
}
function Record({memberId}){
 const [dateCorrection,setDateCorrection]=useState(null);
    const [replacement,setReplacement]=useState(null);
 const [predecessor,setPredecessor]=useState(null);
 const [member,setMember]=useState(null);
 const [revision,setRevision]=useState(null);
 const [reversal,setReversal]=useState(null);
 const [shareAvailable,setShareAvailable]=useState(20000);
 const [shareBalance,setShareBalance]=useState(0);
 const navigate=useNavigate(); const [form,setForm]=useState(empty); const [status,setStatus]=useState("draft"); const [busy,setBusy]=useState(true); const [message,setMessage]=useState(""); const [adjustments,setAdjustments]=useState([]); const [adjustmentSchemaReady,setAdjustmentSchemaReady]=useState(false); const [adjustment,setAdjustment]=useState({amount:"",reason:""});
 const load=async()=>{setBusy(true);setRevision(null);setReversal(null);try{const {data}=await api.get(`/opening-balances/members/${memberId}`);if(String(data.member?.memberId)!==String(memberId))throw Error("Unexpected member");
 setMember(data.member);
 setDateCorrection(data.dateCorrection || null);
        setReplacement(data.replacement || null);
 setPredecessor(data.replacesOpeningId || null);
 setRevision(data.draftRevision);
 setReversal(data.reversal);
 setShareAvailable(data.shareCapitalAvailable??20000);setShareBalance(data.shareCapitalBalance??0);setAdjustments(data.adjustments||[]);setAdjustmentSchemaReady(Boolean(data.adjustmentSchemaReady));if(data.balance){setForm(Object.fromEntries(Object.entries({...empty,...data.balance}).map(([k,v])=>[k,v??""])));setStatus(data.balance.status);}else{setForm(empty);setStatus("draft");}}catch(e){setMessage(e.response?.data?.message||"Unable to load opening balances.");}finally{setBusy(false);}};
 useEffect(()=>{load();},[memberId]);
 const update=({target:{name,value}})=>{setRevision(null);setForm(c=>({...c,[name]:value}));};
 const save=async(e)=>{e.preventDefault();const error=openingSharesError(form.shareCapital,shareAvailable);if(error){setMessage(error);return;}setBusy(true);setMessage("");try{const {data}=await api.put(`/opening-balances/members/${memberId}`,form);setMessage(data.message);await load();}catch(x){setMessage(x.response?.data?.message||"Unable to save the draft.");setBusy(false);}};
 const post=async()=>{
    if(busy || !revision || !member?.number || !member.name)return;
        if (!member?.number || !member.name ||
        window.prompt("Verify " + member.name + " (" + member.number + "). Retype the membership number to post.")?.trim() !== member.number) {
        setMessage("Posting cancelled. Verify the name and membership number.");
        return;
    }
    if (!window.confirm(
        "Post these verified opening balances for " + member.name + " (" + member.number + ")? They cannot be overwritten afterward."
    )) return;


    setBusy(true);
    try{
        const {data}=await api.post("/opening-balances/members/"+memberId+"/post",{
            membershipNo:member.number,memberName:member.name,expectedRevision:revision
        });
        setMessage(data.message);
        await load();
    }catch(x){setMessage(x.response?.data?.message||"Reload to verify the posting.");setBusy(false);}
 };
 const correctOpening=async(payload, replacing=false,dating=false)=>{
    if(busy || status!==(replacing?"reversed":"posted"))return;
    setBusy(true);
    try{
        const {data} = await api.post("/opening-balances/members/" + memberId + (dating?"/effective-date":replacing?"/replacement":"/reversal"), payload);
        setMessage(data.reference ? (dating?"Effective date corrected: ":replacing?"Corrected balance posted: ":"Reversal recorded: ") + data.reference :
            data.action==="request" ? "Request submitted for independent review." : "Request rejected.");
    }catch(x){setMessage(x.response?.data?.message||"Check correction status before retrying.");}
    finally{await load();}
 };
 const reclassify=async(e)=>{e.preventDefault();const amount=Number(adjustment.amount);if(!window.confirm(`Move ₦${amount.toLocaleString()} from Other Member Liability to Development Levy Due Hold? Total liabilities will stay the same, and arrears will be collected before current development levy.`))return;setBusy(true);setMessage("");try{const {data}=await api.post(`/opening-balances/members/${memberId}/reclassify-development-arrears`,adjustment);setMessage(data.message);setAdjustment({amount:"",reason:""});await load();}catch(x){setMessage(x.response?.data?.message||"Unable to record the correction.");setBusy(false);}};
 const total=(keys)=>keys.reduce((s,k)=>s+Number(form[k]||0),0); const assets=total(["ordinarySavings","targetSavings","shareCapital","otherMemberAsset"]); const liabilities=total(["normalLoanOutstanding","compassionLoanOutstanding","internalBusinessOutstanding","externalBusinessOutstanding","developmentLevyArrears","otherMemberLiability"]);
 if (status === "reversed") return <DashboardLayout>
    <button className="back-button" onClick={()=>navigate("/members/" + memberId)}>Member Financial Record</button>
    {message && <p className="form-alert" role="status">{message}</p>}
    <section className="dashboard-panel">
        <h2>Opening balance reversed</h2>
        <p>{member?.name} · {member?.number} · {reversal?.last?.reference}</p>
        <p>{reversal?.last?.reason} · {reversal?.last?.decisionReason}</p>
        <h3>Original amounts for audit only</h3>
        <p>{form.effectiveDate} · {form.sourceReference}</p>
        {amounts.map(([label,key])=><p key={key}>{label} · {Number(form[key]).toLocaleString("en-NG",{style:"currency",currency:"NGN"})}</p>)}
    </section>
    {replacement && member && reversal?.last?.action==="approve" &&
        <OpeningReplacement key={replacement.last?.id || "new"} member={member} original={form}
            fields={amounts} reversal={reversal} state={replacement} busy={busy}
            submit={payload=>correctOpening(payload,true)}/>}
 </DashboardLayout>;

 return <DashboardLayout><div className="page-header"><div><button className="back-button" onClick={()=>navigate(`/members/${memberId}`)}>← Member Financial Record</button><span className="section-eyebrow">Controlled migration</span><h2>Existing Member Opening Balances</h2>{member && <h3>{member.name} · {member.number}</h3>}{predecessor && <p>Corrected OPEN-{form.openingBalanceId} replaces reversed OPEN-{predecessor}.</p>}<p>Financial Secretary and Super Administrator only.</p></div><span className={`status-badge ${status==='posted'?'active':'pending'}`}>{status}</span></div>{message&&<div className="form-alert">{message}</div>}<form className="dashboard-panel" onSubmit={save}><div className="business-price-grid"><div><span>Total member assets</span><strong>₦{assets.toLocaleString()}</strong></div><div><span>Total member liabilities</span><strong>₦{liabilities.toLocaleString()}</strong></div></div><p className="member-rule-note">Current posted share capital: ₦{shareBalance.toLocaleString()}. Available for this opening balance: ₦{shareAvailable.toLocaleString()}. The server checks the balance again when saving and posting.</p><div className="form-grid"><label className="payment-field"><span>Effective Date *</span><input name="effectiveDate" type="date" required disabled={status==='posted'} value={form.effectiveDate} onChange={update}/></label><label className="payment-field"><span>Source Reference *</span><input name="sourceReference" required disabled={status==='posted'} placeholder="Ledger/page or approved schedule" value={form.sourceReference} onChange={update}/></label>{amounts.map(([label,name])=><label className="payment-field" key={name}><span>{label}</span><input name={name} type="number" min="0" max={name==="shareCapital"?shareAvailable:undefined} step="0.01" disabled={status==='posted'} value={form[name]} onChange={update}/></label>)}<label className="payment-field loan-field-full"><span>Verification Notes</span><textarea name="notes" rows="3" disabled={status==='posted'} value={form.notes} onChange={update}/></label></div><div className="form-alert">Enter unpaid development levies from before the opening-balance month here. For example, August and September at ₦300 each is ₦600. The current month accrues automatically; do not include it. Feasibility/Fisebililah is charged separately when due. Keep other liabilities in “Other Member Liability.” If this levy arrears amount is already in that field in a draft, move it here and clear the old field before posting.</div>{status==='draft'&&<div className="payment-form-actions"><button className="table-action-button" disabled={busy}>{busy?"Saving...":"Save Draft"}</button><button type="button" className="primary-button" disabled={busy || !revision} onClick={post}>Post Verified Balances</button></div>}</form>
{status==="posted" && member && reversal && dateCorrection && reversal.last?.action!=="request" &&
    <OpeningDateCorrection key={member.number+":"+(dateCorrection.last?.id || "new")} member={member}
        state={dateCorrection} form={form} reversal={reversal} busy={busy} submit={body=>correctOpening(body,false,true)}/>}
{status==="posted" && member && reversal && !["request","approve"].includes(dateCorrection?.last?.action) &&
 <OpeningReversal key={reversal.last?.id || "new"} member={member} reversal={reversal}
 form={form} busy={busy} submit={correctOpening}/>}
{status==='posted'&&!adjustmentSchemaReady&&<div className="dashboard-panel form-alert">Posted-balance correction history is not installed yet. Apply migration 034 before recording a reclassification.</div>}{status==='posted'&&adjustmentSchemaReady&&<section className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Controlled correction</span><h3>Reclassify a posted liability</h3><p>Move a verified amount from Other Member Liability into Development Levy Due Hold without changing total liabilities. Each correction is recorded in the adjustment history.</p></div></div><p className="member-rule-note">Available Other Member Liability: ₦{Number(form.otherMemberLiability||0).toLocaleString()}. Development Levy Due Hold: ₦{Number(form.developmentLevyArrears||0).toLocaleString()}.</p><form className="form-grid" onSubmit={reclassify}><label className="payment-field"><span>Amount to move (₦)</span><input type="number" min="0.01" max={form.otherMemberLiability} step="0.01" required value={adjustment.amount} onChange={event=>setAdjustment(current=>({...current,amount:event.target.value}))}/></label><label className="payment-field loan-field-full"><span>Reason and supporting reference</span><textarea minLength="5" maxLength="500" required rows="3" value={adjustment.reason} onChange={event=>setAdjustment(current=>({...current,reason:event.target.value}))}/></label><div className="payment-form-actions"><button className="primary-button" disabled={busy||Number(adjustment.amount)<=0||Number(adjustment.amount)>Number(form.otherMemberLiability)}>Record liability reclassification</button></div></form><h3>Opening-balance correction history</h3><div className="table-container"><table><thead><tr><th>Date</th><th>Amount</th><th>Correction</th><th>Reason</th><th>Recorded by</th></tr></thead><tbody>{adjustments.map(item=><tr key={item.adjustment_id}><td>{String(item.created_at).slice(0,19)}</td><td>₦{Number(item.amount).toLocaleString()}</td><td>{item.adjustment_type === "share_capital_correction" ? `Share capital: ₦${Number(item.previousShareCapital).toLocaleString()} → ₦${Number(item.correctedShareCapital).toLocaleString()} (reversed and reposted)` : `${item.from_field.replaceAll("_"," ")} → ${item.to_field.replaceAll("_"," ")}`}</td><td>{item.reason}</td><td>{item.adjusted_by_name||"Administrator"}</td></tr>)}{!adjustments.length&&<tr><td colSpan="5">No posted-balance corrections have been recorded.</td></tr>}</tbody></table></div></section>}{status==='posted'&&<RepaymentScheduleEditor memberId={memberId}/>}</DashboardLayout>;
}
export default MemberOpeningBalances;
