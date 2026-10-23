import { useState } from "react";
import { Link } from "react-router-dom";
import api from "../api/api";

export default function ForgotPassword({ accountType }) {
    const isMember=accountType==='member'; const [identifier,setIdentifier]=useState(''); const [message,setMessage]=useState(''); const [error,setError]=useState(''); const [busy,setBusy]=useState(false);
    const submit=async event=>{event.preventDefault();setBusy(true);setError('');setMessage('');try{const {data}=await api.post('/password-recovery/request',{accountType,identifier});setMessage(data.message);}catch(err){setError(err.response?.data?.message||'Unable to request password recovery.');}finally{setBusy(false);}};
    return <main className="member-login-page"><section className="member-login-card"><div className="member-login-mark">{isMember?<img src="/cooperative-logo.jpg" alt="NIS Al-Ameen Cooperative logo" />:'NA'}</div><p className="member-eyebrow">Account recovery</p><h1>Forgot password</h1><p className="member-login-intro">Enter your {isMember?'membership number or registered email':'username or registered email'}. We will email a secure link if it matches an active account.</p>
    <form onSubmit={submit} className="member-login-form"><label>{isMember?'Membership number or email':'Username or email'}<input value={identifier} onChange={e=>setIdentifier(e.target.value)} required autoComplete="username" /></label>{error&&<div className="member-form-error">{error}</div>}{message&&<div className="member-form-success">{message}</div>}<button className="member-primary-button" disabled={busy}>{busy?'Sending...':'Send reset link'}</button></form>
    <Link className="member-staff-link" to={isMember?'/member/login':'/login'}>Back to sign in</Link></section></main>;
}
