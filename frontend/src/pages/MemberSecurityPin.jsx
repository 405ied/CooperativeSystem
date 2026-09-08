import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

export default function MemberSecurityPin() {
    const navigate = useNavigate();
    const [status, setStatus] = useState(null);
    const [form, setForm] = useState({ currentPassword: "", pin: "", confirmPin: "" });
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");
    const [saving, setSaving] = useState(false);
    useEffect(() => { memberApi.get("/security/pin-status").then(({ data }) => setStatus(data)).catch(err => {
        if (err.response?.status === 401) navigate("/member/login", { replace: true });
        else setError(err.response?.data?.message || "Unable to load PIN status.");
    }); }, [navigate]);
    const submit = async event => {
        event.preventDefault(); setSaving(true); setError(""); setMessage("");
        try {
            const { data } = await memberApi.post("/security/pin", form);
            setMessage(data.message); setStatus({ pinSet: true });
            setForm({ currentPassword: "", pin: "", confirmPin: "" });
        } catch (err) { setError(err.response?.data?.message || "Unable to save transaction PIN."); }
        finally { setSaving(false); }
    };
    return <div className="member-portal-shell"><header className="member-portal-header">
        <div><p className="member-eyebrow">Account security</p><h1>Transaction PIN</h1><p>Authorize sensitive member transactions separately from login.</p></div>
        <Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link>
    </header><main className="member-portal-main"><section className="member-panel member-loan-form">
        <h2>{status?.pinSet ? "Change transaction PIN" : "Set transaction PIN"}</h2>
        <p className="member-rule-note">Use 4–6 digits that others cannot guess. Five failed attempts lock the PIN for 15 minutes.</p>
        {error && <div className="member-form-error" role="alert">{error}</div>}{message && <div className="member-form-success">{message}</div>}
        <form onSubmit={submit}>
            <label>Current login password<input type="password" value={form.currentPassword} onChange={e => setForm({...form,currentPassword:e.target.value})} required /></label>
            <label>New transaction PIN<input type="password" inputMode="numeric" pattern="[0-9]{4,6}" maxLength="6" value={form.pin} onChange={e => setForm({...form,pin:e.target.value.replace(/\D/g,'')})} required /></label>
            <label>Confirm transaction PIN<input type="password" inputMode="numeric" pattern="[0-9]{4,6}" maxLength="6" value={form.confirmPin} onChange={e => setForm({...form,confirmPin:e.target.value.replace(/\D/g,'')})} required /></label>
            <button className="member-primary-button" disabled={saving}>{saving ? "Saving..." : "Save transaction PIN"}</button>
        </form>
    </section></main></div>;
}
