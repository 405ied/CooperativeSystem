import { useState } from "react";
import { useNavigate } from "react-router-dom";
import api from "../api/api";

function StaffChangePassword(){
 const navigate=useNavigate(); const [form,setForm]=useState({currentPassword:"",newPassword:"",confirmPassword:""}); const [error,setError]=useState(""); const [busy,setBusy]=useState(false);
 const submit=async(e)=>{e.preventDefault();setError("");if(form.newPassword!==form.confirmPassword){setError("New passwords do not match.");return;}setBusy(true);try{await api.post("/auth/change-password",{currentPassword:form.currentPassword,newPassword:form.newPassword});const user=JSON.parse(localStorage.getItem("user")||"{}");user.mustChangePassword=false;localStorage.setItem("user",JSON.stringify(user));navigate("/dashboard",{replace:true});}catch(x){setError(x.response?.data?.message||"Unable to change password.");}finally{setBusy(false);}};
 return <main className="member-login-page"><section className="member-login-card"><p className="member-eyebrow">Official account security</p><h1>Change temporary password</h1><p>Create a private password of at least 12 characters before using the management system.</p><form className="member-login-form" onSubmit={submit}>{[["Current temporary password","currentPassword"],["New password","newPassword"],["Confirm new password","confirmPassword"]].map(([label,name])=><label key={name}>{label}<input type="password" autoComplete={name==="currentPassword"?"current-password":"new-password"} required minLength={name==="currentPassword"?1:12} value={form[name]} onChange={e=>setForm(c=>({...c,[name]:e.target.value}))}/></label>)}{error&&<div className="member-form-error">{error}</div>}<button className="member-primary-button" disabled={busy}>{busy?"Changing...":"Change password"}</button></form></section></main>;
}
export default StaffChangePassword;
