import { useCallback, useEffect, useState } from "react";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

function AdminSecurity() {
    const user = (() => { try { return JSON.parse(localStorage.getItem("user") || "{}"); } catch { return {}; } })();
    const allowed = (user.roles || []).includes("Super Administrator");
    const [accounts, setAccounts] = useState({ staff: [], members: [] });
    const [activity, setActivity] = useState([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [notice, setNotice] = useState("");
    const [temporary, setTemporary] = useState(null);
    const [query, setQuery] = useState("");

    const load = useCallback(async () => {
        setLoading(true); setError("");
        try {
            const [accountResponse, activityResponse] = await Promise.all([
                api.get("/admin-security/accounts"), api.get("/admin-security/activity?limit=200")
            ]);
            setAccounts({ staff: accountResponse.data.staff || [], members: accountResponse.data.members || [] });
            setActivity(activityResponse.data.activity || []);
        } catch (e) { setError(e.response?.data?.message || "Unable to load security controls."); }
        finally { setLoading(false); }
    }, []);

    useEffect(() => { if (allowed) load(); }, [allowed, load]);

    const confirmPassword = () => window.prompt("Enter your current Super Administrator password to confirm:");
    const changeStatus = async (type, row, status) => {
        const adminPassword = confirmPassword(); if (adminPassword === null) return;
        setError(""); setNotice("");
        try {
            const url = type === "staff" ? `/admin-security/staff/${row.id}/status` : `/admin-security/members/${row.id}/status`;
            const { data } = await api.patch(url, { status, adminPassword });
            setNotice(data.message); await load();
        } catch (e) { setError(e.response?.data?.message || "Unable to update account."); }
    };
    const resetPassword = async (type, row) => {
        const accountName = type === "staff" ? row.fullName : `${row.fullName} (${row.membershipNo})`;
        if (!window.confirm(`Create a one-time temporary password for ${accountName}? They will need to change it at their next sign-in.`)) return;
        const adminPassword = confirmPassword(); if (adminPassword === null) return;
        setError(""); setNotice("");
        try {
            const url = type === "staff" ? `/admin-security/staff/${row.id}/reset-password` : `/admin-security/members/${row.id}/reset-password`;
            const { data } = await api.post(url, { adminPassword });
            setTemporary({ name: accountName, password: data.temporaryPassword });
            setNotice("Temporary password created. Copy it now and share it securely with the account holder.");
            await load();
        } catch (e) { setError(e.response?.data?.message || "Unable to reset password."); }
    };

    const filtered = (rows, fields) => rows.filter(row => fields.some(field => String(row[field] || "").toLowerCase().includes(query.trim().toLowerCase())));
    if (!allowed) return <DashboardLayout><section className="dashboard-panel"><h2>Access restricted</h2><p>Only a Super Administrator can open account security controls.</p></section></DashboardLayout>;

    return <DashboardLayout>
        <div className="page-header"><div><span className="section-eyebrow">Super Administrator only</span><h2>Admin Security</h2><p>Review staff activity, reset credentials, or suspend portal access. Passwords are never viewable.</p></div><button className="primary-button" onClick={load} disabled={loading}>Refresh</button></div>
        {error && <div className="form-alert error">{error}</div>}{notice && <div className="form-alert loan-success">{notice}</div>}
        {temporary && <div className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Shown once</span><h3>Temporary password for {temporary.name}</h3></div><button className="table-action-button" onClick={() => setTemporary(null)}>Dismiss</button></div><p className="member-rule-note">Give this password to the account holder through a secure channel. They must change it after signing in.</p><code className="admin-temp-password">{temporary.password}</code><button className="table-action-button" onClick={() => navigator.clipboard?.writeText(temporary.password).then(() => setNotice("Temporary password copied."))}>Copy password</button></div>}

        <section className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Account controls</span><h3>Staff accounts</h3></div><input aria-label="Filter accounts" placeholder="Filter accounts" value={query} onChange={e => setQuery(e.target.value)} /></div><p className="member-rule-note">Resetting creates a temporary password and forces a change at next sign-in. Suspending blocks the account immediately.</p>
            <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Administrator</th><th>Roles</th><th>Status</th><th>Last sign-in</th><th>Actions</th></tr></thead><tbody>{filtered(accounts.staff, ["username", "fullName", "email", "roles"]).map(row => <tr key={row.id}><td><strong>{row.fullName}</strong><small>{row.username} · {row.email}</small></td><td>{row.roles || "—"}</td><td><span className={`status-badge ${row.status === "active" ? "active" : "inactive"}`}>{row.status}</span></td><td>{row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString() : "Never"}</td><td><div className="report-actions"><button className="table-action-button" disabled={row.id === user.userId} onClick={() => resetPassword("staff", row)}>Reset password</button>{row.id !== user.userId && <button className="table-action-button" onClick={() => changeStatus("staff", row, row.status === "active" ? "disabled" : "active")}>{row.status === "active" ? "Suspend" : "Reactivate"}</button>}</div></td></tr>)}</tbody></table>{loading && <div className="empty-state">Loading accounts…</div>}{!loading && !accounts.staff.length && <div className="empty-state">No staff accounts found.</div>}</div>
        </section>

        <section className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Member portal</span><h3>Member accounts</h3></div></div><p className="member-rule-note">Suspending disables portal sign-in without changing the member’s cooperative record. If membership has ended, update the member status in Members as well.</p>
            <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Member</th><th>Membership</th><th>Portal status</th><th>Member status</th><th>Last sign-in</th><th>Actions</th></tr></thead><tbody>{filtered(accounts.members, ["fullName", "membershipNo", "username", "memberStatus"]).map(row => <tr key={row.id}><td><strong>{row.fullName}</strong><small>{row.username}</small></td><td>{row.membershipNo}</td><td><span className={`status-badge ${row.portalStatus === "active" ? "active" : "inactive"}`}>{row.portalStatus}</span></td><td>{row.memberStatus}</td><td>{row.lastLoginAt ? new Date(row.lastLoginAt).toLocaleString() : "Never"}</td><td><div className="report-actions"><button className="table-action-button" onClick={() => resetPassword("member", row)}>Reset password</button><button className="table-action-button" onClick={() => changeStatus("member", row, row.portalStatus === "active" ? "disabled" : "active")}>{row.portalStatus === "active" ? "Suspend access" : "Reactivate access"}</button></div></td></tr>)}</tbody></table>{!loading && !accounts.members.length && <div className="empty-state">No member portal accounts found.</div>}</div>
        </section>

        <section className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Audit trail</span><h3>Administrator activity</h3></div><span>{activity.length} recent API actions</span></div><p className="member-rule-note">Records include authenticated API requests, outcomes, and time. They do not record raw mouse clicks or capture passwords or request bodies.</p><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Time</th><th>Administrator</th><th>Action</th><th>Result</th><th>IP address</th></tr></thead><tbody>{activity.map(item => <tr key={item.activityId}><td>{new Date(item.occurredAt).toLocaleString()}</td><td>{item.username}</td><td><strong>{item.method}</strong><small>{item.route}</small></td><td>{item.responseStatus}</td><td>{item.ipAddress || "—"}</td></tr>)}</tbody></table>{!activity.length && <div className="empty-state">No activity recorded yet. Apply migration 024 to start the audit trail.</div>}</div></section>
    </DashboardLayout>;
}

export default AdminSecurity;
