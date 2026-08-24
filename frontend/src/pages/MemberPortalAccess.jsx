import { useCallback, useEffect, useMemo, useState } from "react";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

function MemberPortalAccess() {
    const [members, setMembers] = useState([]);
    const [search, setSearch] = useState("");
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [activatingId, setActivatingId] = useState(null);
    const [handoff, setHandoff] = useState(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const { data } = await api.get("/member-portal/accounts");
            setMembers(data.members || []);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to load member portal access.");
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const filteredMembers = useMemo(() => {
        const term = search.trim().toLowerCase();
        if (!term) return members;
        return members.filter((member) =>
            member.membershipNo.toLowerCase().includes(term) ||
            member.fullName.toLowerCase().includes(term) ||
            String(member.phone || "").includes(term)
        );
    }, [members, search]);

    const activate = async (member) => {
        if (!window.confirm(`Activate mobile portal access for ${member.fullName}?`)) return;
        setActivatingId(member.memberId);
        setError("");
        try {
            const { data } = await api.post("/member-portal/accounts", { memberId: member.memberId });
            setHandoff({
                fullName: member.fullName,
                username: data.account.username,
                initialPassword: data.account.initialPassword,
            });
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to activate member access.");
        } finally {
            setActivatingId(null);
        }
    };

    return (
        <DashboardLayout>
            <section className="portal-access-header">
                <div>
                    <span className="section-eyebrow">Member self-service</span>
                    <h2>Mobile Portal Access</h2>
                    <p>Activate members individually and monitor their first login.</p>
                </div>
                <div className="portal-access-totals">
                    <strong>{members.filter((member) => member.portalAccountId).length}</strong>
                    <span>of {members.length} activated</span>
                </div>
            </section>

            {handoff && (
                <section className="portal-handoff-card" role="status">
                    <div>
                        <span className="section-eyebrow">Access activated</span>
                        <h3>{handoff.fullName}</h3>
                        <p>Give these details directly to the member. Their surname works only as the initial password.</p>
                    </div>
                    <dl>
                        <div><dt>Membership number</dt><dd>{handoff.username}</dd></div>
                        <div><dt>Initial password</dt><dd>{handoff.initialPassword}</dd></div>
                    </dl>
                    <button type="button" onClick={() => setHandoff(null)}>Done</button>
                </section>
            )}

            <section className="portal-access-panel">
                <div className="portal-access-toolbar">
                    <input
                        type="search"
                        placeholder="Search membership number, name or phone..."
                        value={search}
                        onChange={(event) => setSearch(event.target.value)}
                    />
                    <button type="button" onClick={load}>Refresh</button>
                </div>
                {error && <div className="dashboard-error"><p>{error}</p></div>}
                {loading ? <div className="page-message">Loading portal access...</div> : (
                    <div className="table-wrapper">
                        <table className="dashboard-table portal-access-table">
                            <thead><tr><th>Member</th><th>Membership no.</th><th>Portal status</th><th>Last login</th><th>Action</th></tr></thead>
                            <tbody>
                                {filteredMembers.map((member) => (
                                    <tr key={member.memberId}>
                                        <td><strong>{member.fullName}</strong><small>{member.phone}</small></td>
                                        <td className="receipt-number">{member.membershipNo}</td>
                                        <td>
                                            <span className={`status-badge ${member.portalStatus === "active" ? "posted" : "pending"}`}>
                                                {member.portalStatus === "not_activated"
                                                    ? "Not activated"
                                                    : member.mustChangePassword ? "Awaiting password change" : member.portalStatus}
                                            </span>
                                        </td>
                                        <td>{member.lastLoginAt ? new Date(member.lastLoginAt).toLocaleString() : "Never"}</td>
                                        <td>
                                            {!member.portalAccountId ? (
                                                <button className="table-action-button" type="button"
                                                    disabled={member.memberStatus !== "active" || activatingId === member.memberId}
                                                    onClick={() => activate(member)}>
                                                    {activatingId === member.memberId ? "Activating..." : "Activate"}
                                                </button>
                                            ) : <span className="portal-access-ready">Ready</span>}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </section>
        </DashboardLayout>
    );
}

export default MemberPortalAccess;
