import { useEffect, useState } from "react";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", minimumFractionDigits: 2 }).format(Number(value || 0));

function Periods() {
    const [periods, setPeriods] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
    const [summary, setSummary] = useState(null);
    const [history, setHistory] = useState([]);
    const [form, setForm] = useState({ periodYear: new Date().getFullYear(), periodMonth: new Date().getMonth() + 1 });
    const [reason, setReason] = useState("");
    const [loading, setLoading] = useState(true);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");

    let user = null;
    try { user = JSON.parse(localStorage.getItem("user") || "null"); } catch { user = null; }
    const roles = user?.roles || [];
    const canManage = roles.some((role) => ["Super Administrator", "Manager", "Accountant"].includes(role));
    const canReopen = roles.some((role) => ["Super Administrator", "Manager"].includes(role));

    const loadPeriods = () => api.get("/periods").then(({ data }) => {
        setPeriods(data.periods || []);
        return data.periods || [];
    });

    const selectPeriod = async (periodId) => {
        setSelectedId(periodId); setError("");
        try {
            const [summaryResponse, historyResponse] = await Promise.all([
                api.get(`/periods/${periodId}/summary`),
                api.get(`/periods/${periodId}/history`),
            ]);
            setSummary(summaryResponse.data.summary);
            setHistory(historyResponse.data.history || []);
        } catch (requestError) { setError(requestError.response?.data?.message || "Unable to load period details."); }
    };

    useEffect(() => {
        loadPeriods().then((rows) => rows[0] && selectPeriod(rows[0].periodId))
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load cooperative periods."))
            .finally(() => setLoading(false));
    }, []);

    const openPeriod = async (event) => {
        event.preventDefault(); setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post("/periods/open", { periodYear: Number(form.periodYear), periodMonth: Number(form.periodMonth) });
            setMessage(`${data.cooperativePeriod.periodName} opened. ${data.developmentLevy.newlyAccruedMembers} member levies accrued, totalling ${money(data.developmentLevy.totalAccrued)}.`);
            await loadPeriods(); await selectPeriod(data.cooperativePeriod.periodId);
        } catch (requestError) { setError(requestError.response?.data?.message || "Unable to open cooperative period."); }
        finally { setWorking(false); }
    };

    const accrueMissingLevies = async () => {
        if (!current || current.status !== "open") return;
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post("/periods/open", {
                periodYear: Number(current.periodYear),
                periodMonth: Number(current.periodMonth),
            });
            const accruedCount = Number(data.developmentLevy.newlyAccruedMembers || 0);
            setMessage(accruedCount
                ? `Missing levies were accrued for ${accruedCount} member(s), totalling ${money(data.developmentLevy.totalAccrued)}.`
                : "No missing development levies were found for this period.");
            await loadPeriods();
            await selectPeriod(data.cooperativePeriod.periodId);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to accrue missing development levies.");
        } finally { setWorking(false); }
    };

    const changeStatus = async (action) => {
        if (!reason.trim()) { setError("A reason is required for period status changes."); return; }
        setWorking(true); setError(""); setMessage("");
        try {
            const { data } = await api.post(`/periods/${selectedId}/${action}`, { reason: reason.trim() });
            setMessage(data.message); setReason(""); await loadPeriods(); await selectPeriod(selectedId);
        } catch (requestError) { setError(requestError.response?.data?.message || `Unable to ${action} period.`); }
        finally { setWorking(false); }
    };

    const current = summary?.cooperativePeriod;
    return <DashboardLayout>
        <div className="page-header"><div><span className="section-eyebrow">21st to 20th control</span><h2>Cooperative Periods</h2><p>Open periods, review levy accrual and reconciliation, then close or formally reopen with an audit reason.</p></div></div>
        {error && <div className="form-alert error">{error}</div>}{message && <div className="form-alert loan-success">{message}</div>}
        {canManage && <form className="dashboard-panel period-open-form" onSubmit={openPeriod}><div><span className="section-eyebrow">Open period</span><h3>Accrue Development Levy</h3><p>Current levy: ₦300 per member per month through December 2026. The reviewed ₦1,000 rate takes effect January 2027.</p></div><div className="period-open-fields"><label className="payment-field"><span>Year</span><input type="number" min="2000" max="2100" required value={form.periodYear} onChange={(event) => setForm((value) => ({ ...value, periodYear: event.target.value }))} /></label><label className="payment-field"><span>Named month</span><select value={form.periodMonth} onChange={(event) => setForm((value) => ({ ...value, periodMonth: event.target.value }))}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Date(Date.UTC(2020, index, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })}</option>)}</select></label><button className="primary-button" disabled={working}>{working ? "Opening..." : "Open period"}</button></div></form>}
        <div className="period-layout"><div className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Periods</span><h3>Operational calendar</h3></div></div>{loading ? <div className="page-message">Loading periods...</div> : <div className="period-list">{periods.map((period) => <button type="button" key={period.periodId} className={`period-list-item ${selectedId === period.periodId ? "selected" : ""}`} onClick={() => selectPeriod(period.periodId)}><div><strong>{period.periodName}</strong><span>{period.startDate} — {period.endDate}</span></div><span className={`status-badge ${period.status}`}>{period.status}</span></button>)}</div>}</div>
        <div>{summary && <><div className="dashboard-panel"><div className="panel-header"><div><span className="section-eyebrow">Close readiness</span><h3>{current.periodName}</h3></div><span className={`period-readiness ${summary.closeReadiness.ready ? "ready" : "blocked"}`}>{summary.closeReadiness.ready ? "Ready" : "Blocked"}</span></div><div className="period-summary-grid"><div><span>Active members</span><strong>{summary.membership.activeMembers}</strong></div><div><span>Levy accrued</span><strong>{money(summary.developmentLevy.accrued)}</strong></div><div><span>Levy outstanding</span><strong>{money(summary.developmentLevy.outstanding)}</strong></div><div><span>Posted receipts</span><strong>{money(summary.receipts.totalReceived)}</strong></div><div><span>Pending receipts</span><strong>{summary.receipts.pendingCount}</strong></div><div><span>Allocation difference</span><strong>{money(summary.reconciliation.difference)}</strong></div></div>{current.status === "open" && canManage && <div className="period-status-action"><p className="member-rule-note">If members were added or uploaded after this period opened, use this to accrue only their missing levies. Existing levies and earlier opening-balance history are preserved.</p><button type="button" className="primary-button" disabled={working} onClick={accrueMissingLevies}>{working ? "Checking..." : "Accrue Missing Levies"}</button></div>}{summary.closeReadiness.blockers.length > 0 && <ul className="period-blockers">{summary.closeReadiness.blockers.map((blocker) => <li key={blocker}>{blocker}</li>)}</ul>}{((current.status === "open" && canManage) || (current.status === "closed" && canReopen)) && <div className="period-status-action"><label className="payment-field"><span>Reason</span><textarea rows="3" value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Required audit reason" /></label><button type="button" className="primary-button" disabled={working || (current.status === "open" && !summary.closeReadiness.ready)} onClick={() => changeStatus(current.status === "open" ? "close" : "reopen")}>{current.status === "open" ? "Close period" : "Reopen period"}</button></div>}</div><div className="dashboard-panel period-history"><div className="panel-header"><div><span className="section-eyebrow">Audit</span><h3>Status history</h3></div></div>{history.length === 0 ? <div className="empty-state">No close or reopen actions recorded.</div> : history.map((entry) => <div className="history-row" key={entry.historyId}><div><strong>{entry.oldStatus} → {entry.newStatus}</strong><span>{entry.reason}</span></div><small>{entry.changedBy}</small></div>)}</div></>}</div></div>
    </DashboardLayout>;
}

export default Periods;
