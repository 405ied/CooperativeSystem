import { useCallback, useEffect, useState } from "react";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => `₦${Number(value || 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const today = new Date().toISOString().slice(0, 10);

function MemberRequests() {
    const [events, setEvents] = useState([]);
    const [withdrawals, setWithdrawals] = useState([]);
    const [exitRequests, setExitRequests] = useState([]);
    const [bankAccounts, setBankAccounts] = useState([]);
    const [eventForm, setEventForm] = useState({ eventType: "ileya", eventDate: "" });
    const [paymentForm, setPaymentForm] = useState({ requestId: "", bankAccountId: "", paymentDate: today, paymentReference: "" });
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    const load = useCallback(async () => {
        setBusy(true); setError("");
        try {
            const [eventResponse, withdrawalResponse, exitResponse] = await Promise.all([
                api.get("/member-requests/events"), api.get("/member-requests/withdrawals"),
                api.get("/member-requests/exit-requests")
            ]);
            setEvents(eventResponse.data.events || []);
            setWithdrawals(withdrawalResponse.data.requests || []);
            setExitRequests(exitResponse.data.requests || []);
            try {
                const paymentOptions = await api.get("/collections/payment-options");
                setBankAccounts(paymentOptions.data.paymentOptions?.bankAccounts || []);
            } catch { setBankAccounts([]); }
        } catch (requestError) { setError(requestError.response?.data?.message || "Unable to load member requests."); }
        finally { setBusy(false); }
    }, []);

    useEffect(() => { load(); }, [load]);

    const saveEvent = async (event) => {
        event.preventDefault(); setBusy(true); setError(""); setMessage("");
        try { const { data } = await api.post("/member-requests/events", eventForm); setMessage(data.message); setEventForm({ eventType: "ileya", eventDate: "" }); await load(); }
        catch (requestError) { setError(requestError.response?.data?.message || "Unable to save the event date."); }
        finally { setBusy(false); }
    };

    const toggleEvent = async (eventRow) => {
        setBusy(true); setError("");
        try { const { data } = await api.patch(`/member-requests/events/${eventRow.seasonal_event_id}`, { isOpen: !eventRow.is_open }); setMessage(data.message); await load(); }
        catch (requestError) { setError(requestError.response?.data?.message || "Unable to update the event."); }
        finally { setBusy(false); }
    };

    const reviewWithdrawal = async (item, decision) => {
        const note = window.prompt(decision === "approve" ? "Review note for approval:" : "Reason for rejection:");
        if (!note?.trim()) return;
        const approvedAmount = decision === "approve" ? Number(window.prompt(`Approved amount (requested ${money(item.requested_amount)}):`, Number(item.requested_amount).toFixed(2))) : null;
        if (decision === "approve" && (!Number.isFinite(approvedAmount) || approvedAmount <= 0)) return;
        setBusy(true); setError(""); setMessage("");
        try { const { data } = await api.post(`/member-requests/withdrawals/${item.withdrawal_request_id}/review`, { decision, approvedAmount, note }); setMessage(data.message); await load(); }
        catch (requestError) { setError(requestError.response?.data?.message || "Unable to review the withdrawal."); }
        finally { setBusy(false); }
    };

    const payWithdrawal = async (event) => {
        event.preventDefault(); if (!paymentForm.requestId) return;
        setBusy(true); setError(""); setMessage("");
        try { const { data } = await api.post(`/member-requests/withdrawals/${paymentForm.requestId}/pay`, {
            bankAccountId: Number(paymentForm.bankAccountId), paymentDate: paymentForm.paymentDate,
            paymentReference: paymentForm.paymentReference
        }); setMessage(data.message); setPaymentForm({ requestId: "", bankAccountId: "", paymentDate: today, paymentReference: "" }); await load(); }
        catch (requestError) { setError(requestError.response?.data?.message || "Unable to record the payout."); }
        finally { setBusy(false); }
    };

    const reviewExit = async (item, decision) => {
        const note = window.prompt("Executive/staff review note:");
        if (!note?.trim()) return;
        setBusy(true); setError(""); setMessage("");
        try { const { data } = await api.post(`/member-requests/exit-requests/${item.exit_request_id}/review`, { decision, note }); setMessage(data.message); await load(); }
        catch (requestError) { setError(requestError.response?.data?.message || "Unable to save the membership review."); }
        finally { setBusy(false); }
    };

    const convertRetirement = async (item) => {
        const membershipNo = window.prompt("New special-retired membership number (OS/AS/YY/NNN):");
        if (!membershipNo) return;
        if (!window.confirm("Create the linked retired profile and transfer its savings, shares, and open obligations? This will archive the former profile and move its portal login.")) return;
        setBusy(true); setError(""); setMessage("");
        try { const { data } = await api.post(`/member-requests/exit-requests/${item.exit_request_id}/convert-retirement`, { confirmMembershipNo: membershipNo }); setMessage(data.message); await load(); }
        catch (requestError) { setError(requestError.response?.data?.message || "Unable to convert the member profile."); }
        finally { setBusy(false); }
    };

    return <DashboardLayout>
        <div className="page-header"><div><span className="section-eyebrow">Member services</span><h2>Member Requests</h2><p>Seasonal savings withdrawals, exit review, and special-retired conversion.</p></div><button className="secondary-button" onClick={load} disabled={busy}>Refresh</button></div>
        {message && <div className="form-alert success">{message}</div>}{error && <div className="form-alert error">{error}</div>}
        <section className="dashboard-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Annual setup</span><h3>Iléya and Ramadan dates</h3><p>Enter the date each year. Member requests open 30 days before and close on the event date.</p></div></div>
            <form className="form-grid" onSubmit={saveEvent}>
                <label className="payment-field"><span>Event</span><select value={eventForm.eventType} onChange={event => setEventForm(current => ({ ...current, eventType: event.target.value }))}><option value="ileya">Iléya</option><option value="ramadan">Ramadan</option></select></label>
                <label className="payment-field"><span>Event date</span><input type="date" required value={eventForm.eventDate} onChange={event => setEventForm(current => ({ ...current, eventDate: event.target.value }))} /></label>
                <div className="payment-form-actions"><button className="primary-button" disabled={busy}>Save event date</button></div>
            </form>
            <div className="table-container"><table><thead><tr><th>Event</th><th>Date</th><th>Request window</th><th>Status</th><th></th></tr></thead><tbody>
                {!events.length && <tr><td colSpan="5">No seasonal event dates are configured.</td></tr>}
                {events.map(item => <tr key={item.seasonal_event_id}><td>{item.event_type === "ileya" ? "Iléya" : "Ramadan"} {item.event_year}</td><td>{item.event_date}</td><td>{item.request_start} to {item.event_date}</td><td><span className={`status-badge ${item.is_open ? "active" : "pending"}`}>{item.is_open ? "Open" : "Closed"}</span></td><td><button className="table-action-button" disabled={busy} onClick={() => toggleEvent(item)}>{item.is_open ? "Close requests" : "Reopen"}</button></td></tr>)}
            </tbody></table></div>
        </section>

        <section className="dashboard-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Review queue</span><h3>Seasonal savings withdrawals</h3><p>Approve an amount first, then record the bank payout. Only paid requests leave the member savings ledger.</p></div></div>
            <div className="table-container"><table><thead><tr><th>Member</th><th>Event</th><th>Requested</th><th>Reason</th><th>Status</th><th>Review / payment</th></tr></thead><tbody>
                {!withdrawals.length && <tr><td colSpan="6">No withdrawal requests.</td></tr>}
                {withdrawals.map(item => <tr key={item.withdrawal_request_id}><td>{item.member_name}<small>{item.membership_no}</small></td><td>{item.event_type === "ileya" ? "Iléya" : "Ramadan"} {item.event_year}<small>{item.event_date}</small></td><td>{money(item.requested_amount)}{item.approved_amount ? <small>Approved {money(item.approved_amount)}</small> : null}</td><td>{item.reason}</td><td><span className={`status-badge ${item.status}`}>{item.status}</span>{item.review_note && <small>{item.review_note}</small>}</td><td>
                    {item.status === "submitted" && <div className="report-actions"><button className="table-action-button" disabled={busy} onClick={() => reviewWithdrawal(item, "approve")}>Approve</button><button className="table-action-button" disabled={busy} onClick={() => reviewWithdrawal(item, "reject")}>Reject</button></div>}
                    {item.status === "approved" && <button className="table-action-button" disabled={busy} onClick={() => setPaymentForm(current => ({ ...current, requestId: String(item.withdrawal_request_id) }))}>Record payment</button>}
                    {item.status === "paid" && <small>{item.payment_date} · {item.payment_reference}</small>}
                </td></tr>)}
            </tbody></table></div>
            {paymentForm.requestId && <form className="form-grid" onSubmit={payWithdrawal}>
                <label className="payment-field"><span>Payout bank account</span><select required value={paymentForm.bankAccountId} onChange={event => setPaymentForm(current => ({ ...current, bankAccountId: event.target.value }))}><option value="">Select bank account</option>{bankAccounts.map(bank => <option key={bank.bankAccountId} value={bank.bankAccountId}>{bank.bankName} · {bank.accountNumber}</option>)}</select></label>
                <label className="payment-field"><span>Payment date</span><input type="date" required value={paymentForm.paymentDate} onChange={event => setPaymentForm(current => ({ ...current, paymentDate: event.target.value }))} /></label>
                <label className="payment-field"><span>Transfer reference</span><input required value={paymentForm.paymentReference} onChange={event => setPaymentForm(current => ({ ...current, paymentReference: event.target.value }))} /></label>
                <div className="payment-form-actions"><button className="primary-button" disabled={busy}>Record payout</button><button type="button" className="secondary-button" onClick={() => setPaymentForm({ requestId: "", bankAccountId: "", paymentDate: today, paymentReference: "" })}>Cancel</button></div>
            </form>}
        </section>

        <section className="dashboard-panel">
            <div className="panel-header"><div><span className="section-eyebrow">Membership changes</span><h3>Exit and retirement reviews</h3><p>Exit requests stop at settlement review. Retirement conversion creates a linked OS/AS profile after executive approval.</p></div></div>
            <div className="table-container"><table><thead><tr><th>Member</th><th>Request</th><th>Balance snapshot</th><th>Status</th><th>Decision</th></tr></thead><tbody>
                {!exitRequests.length && <tr><td colSpan="5">No exit or retirement requests.</td></tr>}
                {exitRequests.map(item => <tr key={item.exit_request_id}><td>{item.member_name}<small>{item.membership_no}</small></td><td>{item.request_type === "retirement" ? "Retirement" : "Exit"}<small>{String(item.created_at).slice(0, 10)}</small><small>{item.reason}</small></td><td><pre className="request-snapshot">{JSON.stringify(item.balance_snapshot, null, 2)}</pre></td><td><span className={`status-badge ${item.status}`}>{item.status.replaceAll("_", " ")}</span>{item.review_note && <small>{item.review_note}</small>}{item.retired_membership_no && <small>{item.retired_membership_no}</small>}</td><td>
                    {['submitted', 'under_review'].includes(item.status) && <div className="report-actions"><button className="table-action-button" disabled={busy} onClick={() => reviewExit(item, "start_review")}>Start review</button>{item.request_type === "retirement" ? <button className="table-action-button" disabled={busy} onClick={() => reviewExit(item, "approve_retirement")}>Approve retirement</button> : <button className="table-action-button" disabled={busy} onClick={() => reviewExit(item, "review_exit")}>Send to settlement review</button>}<button className="table-action-button" disabled={busy} onClick={() => reviewExit(item, "reject")}>Reject</button></div>}
                    {item.status === "approved_for_retirement" && <button className="table-action-button" disabled={busy} onClick={() => convertRetirement(item)}>Create retired profile and transfer</button>}
                    {item.status === "settlement_review" && <small>Awaiting approved payout and closure rules. No money moved.</small>}
                </td></tr>)}
            </tbody></table></div>
        </section>
    </DashboardLayout>;
}

export default MemberRequests;
