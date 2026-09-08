import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";
const money = value => new Intl.NumberFormat("en-NG", { style:"currency", currency:"NGN" }).format(Number(value || 0));

export default function MemberGuarantees() {
    const navigate = useNavigate(); const [items,setItems]=useState([]); const [pins,setPins]=useState({});
    const [error,setError]=useState(""); const [message,setMessage]=useState(""); const [busy,setBusy]=useState(null);
    const load=useCallback(async()=>{try{const {data}=await memberApi.get("/guarantees");setItems(data.guarantees||[]);}catch(err){if(err.response?.status===401)navigate("/member/login",{replace:true});else setError(err.response?.data?.message||"Unable to load guarantee requests.");}},[navigate]);
    useEffect(()=>{load();},[load]);
    const respond=async(item,decision)=>{setBusy(item.requestId);setError("");setMessage("");try{const {data}=await memberApi.post(`/guarantees/${item.requestId}/respond`,{decision,transactionPin:pins[item.requestId]||""});setMessage(data.message);await load();}catch(err){if(err.response?.data?.code==="PIN_SETUP_REQUIRED")navigate("/member/security-pin");else setError(err.response?.data?.message||"Unable to record response.");}finally{setBusy(null);}};
    return <div className="member-portal-shell"><header className="member-portal-header"><div><p className="member-eyebrow">Member responsibility</p><h1>Guarantee requests</h1><p>Review requests carefully before accepting liability.</p></div><Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link></header>
    <main className="member-portal-main">{error&&<div className="member-form-error">{error}</div>}{message&&<div className="member-form-success">{message}</div>}<section className="member-panel"><div className="member-application-list">
    {!items.length&&<p className="member-empty-state">You have no guarantee requests.</p>}{items.map(item=><article key={item.requestId}><div className="member-application-heading"><div><strong>{item.applicantName}</strong><span>{item.applicantMembershipNo} · {item.applicationNo}</span></div><strong>{money(item.requestedAmount)}</strong></div><p>{item.productName} · {item.requestedTenureMonths} months</p><p>{item.purpose}</p><p className="member-rule-note"><strong>Liability declaration:</strong> {item.liabilityDeclaration}</p><span className={`status-badge ${item.status}`}>{item.status}</span>{item.status==='pending'&&<div className="member-loan-form"><label>Transaction PIN<input type="password" inputMode="numeric" maxLength="6" value={pins[item.requestId]||""} onChange={e=>setPins({...pins,[item.requestId]:e.target.value.replace(/\D/g,'')})}/></label><div><button className="member-primary-button" disabled={busy===item.requestId} onClick={()=>respond(item,'accepted')}>Accept guarantee</button> <button className="member-clear-draft-button" disabled={busy===item.requestId} onClick={()=>respond(item,'declined')}>Decline</button></div></div>}</article>)}
    </div></section></main></div>;
}
