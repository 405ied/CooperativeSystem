import { useCallback, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import memberRequestsApi from "../api/memberRequestsApi";

const money = (value) => `₦${Number(value || 0).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function MemberPortalRequests() {
    const navigate = useNavigate();
    const [events, setEvents] = useState([]);
    const [withdrawals, setWithdrawals] = useState([]);
    const [exitRequests, setExitRequests] = useState([]);
    const [retirementEligibility, setRetirementEligibility] = useState(null);
    const [availableBalance, setAvailableBalance] = useState(0);
    const [withdrawal, setWithdrawal] = useState({ eventId: "", amount: "", reason: "", transactionPin: "" });
    const [exit, setExit] = useState({ requestType: "retirement", reason: "", transactionPin: "" });
    const [busy, setBusy] = useState(false);
    const [message, setMessage] = useState("");
    const [error, setError] = useState("");

    const load = useCallback(async () => {
        try {
            const [seasonResponse, withdrawalResponse, exitResponse] = await Promise.all([
                memberRequestsApi.get("/member/events"),
                memberRequestsApi.get("/member/withdrawals"),
                memberRequestsApi.get("/member/exit-requests")
            ]);
            setEvents(seasonResponse.data.events || []);
            setAvailableBalance(Number(seasonResponse.data.availableBalance || 0));
            setWithdrawals(withdrawalResponse.data.requests || []);
            setExitRequests(exitResponse.data.requests || []);
            setRetirementEligibility(exitResponse.data.retirementEligibility || null);
            if (!exitResponse.data.retirementEligibility?.canRequestRetirement) {
                setExit(current => current.requestType === "retirement" ? { ...current, requestType: "exit" } : current);
            }
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to load your requests.");
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    const submitWithdrawal = async (event) => {
        event.preventDefault(); setBusy(true); setError(""); setMessage("");
        try {
            const { data } = await memberRequestsApi.post("/member/withdrawals", {
                eventId: Number(withdrawal.eventId), amount: Number(withdrawal.amount),
                reason: withdrawal.reason, transactionPin: withdrawal.transactionPin
            });
            setMessage(data.message); setWithdrawal({ eventId: "", amount: "", reason: "", transactionPin: "" }); await load();
        } catch (requestError) { setError(requestError.response?.data?.message || "Unable to submit the withdrawal request."); }
        finally { setBusy(false); }
    };

    const submitExit = async (event) => {
        event.preventDefault(); setBusy(true); setError(""); setMessage("");
        try {
            const { data } = await memberRequestsApi.post("/member/exit-requests", exit);
            setMessage(data.message); setExit({ requestType: "retirement", reason: "", transactionPin: "" }); await load();
        } catch (requestError) { setError(requestError.response?.data?.message || "Unable to submit the membership request."); }
        finally { setBusy(false); }
    };

    const selectableEvents = events.filter((event) => Number(event.in_request_window) && !event.withdrawal_request_id);
    return <div className="member-portal-shell">
        <header className="member-portal-header"><div><p className="member-eyebrow">Member requests</p><h1>Savings and membership requests</h1><p>Submit seasonal savings withdrawals or request retirement/exit review.</p></div><button className="member-header-link" onClick={() => navigate("/member/dashboard")}>Back to dashboard</button></header>
        <main className="member-portal-main">
            {message && <div className="member-form-success" role="status">{message}</div>}
            {error && <div className="member-form-error" role="alert">{error}</div>}
            <section className="member-panel">
                <div><p className="member-eyebrow">Seasonal savings</p><h2>Request Iléya or Ramadan savings</h2></div>
                <p className="member-rule-note">Requests are accepted during the 30 days before the event through the event date. You may request a partial amount or your full available balance. Staff approval is required before payment.</p>
                <p><strong>Available balance:</strong> {money(availableBalance)}</p>
                {selectableEvents.length ? <form className="member-loan-form" onSubmit={submitWithdrawal}>
                    <label>Event<select required value={withdrawal.eventId} onChange={(event) => setWithdrawal(current => ({ ...current, eventId: event.target.value }))}><option value="">Select an open event</option>{selectableEvents.map(item => <option key={item.seasonal_event_id} value={item.seasonal_event_id}>{item.event_type === "ileya" ? "Iléya" : "Ramadan"} {item.event_year} · {item.event_date}</option>)}</select></label>
                    <label>Amount<input type="number" min="0.01" step="0.01" max={availableBalance} required value={withdrawal.amount} onChange={(event) => setWithdrawal(current => ({ ...current, amount: event.target.value }))} /></label>
                    <label>Reason<textarea minLength="5" maxLength="500" required value={withdrawal.reason} onChange={(event) => setWithdrawal(current => ({ ...current, reason: event.target.value }))} /></label>
                    <label>Transaction PIN<input type="password" inputMode="numeric" autoComplete="off" required value={withdrawal.transactionPin} onChange={(event) => setWithdrawal(current => ({ ...current, transactionPin: event.target.value }))} /></label>
                    <button className="member-primary-button" disabled={busy}>{busy ? "Submitting..." : "Submit withdrawal request"}</button>
                </form> : <p className="member-empty-state">There is no event currently within its request window.</p>}
                <div className="member-update-list">{withdrawals.map(item => <article key={item.requestId} className="member-receipt-link"><div><strong>{item.eventType === "ileya" ? "Iléya" : "Ramadan"} {item.eventYear} · {money(item.requestedAmount)}</strong><span>{item.status.replaceAll("_", " ")}{item.approvedAmount ? ` · approved ${money(item.approvedAmount)}` : ""}</span>{item.reviewNote && <small>{item.reviewNote}</small>}{item.paymentReference && <small>Payment reference: {item.paymentReference}</small>}</div><span>{item.eventDate}</span></article>)}</div>
            </section>
            <section className="member-panel">
                <div><p className="member-eyebrow">Membership status</p><h2>Request retirement or cooperative exit</h2></div>
                <p className="member-rule-note">A request starts staff review only. Your membership and balances stay unchanged while it is reviewed. An approved retirement can become a separate special-retired profile; an exit request goes to settlement review and does not pay out or close your account automatically.</p>
                <p className="member-rule-note">Mandatory retirement is calculated as the earlier of age 60 or 35 years from first appointment. {retirementEligibility?.retirementDate ? <>Your current retirement date is <strong>{retirementEligibility.retirementDate}</strong>. {retirementEligibility.canRequestRetirement ? "Retirement requests are open." : `Retirement requests open on ${retirementEligibility.retirementRequestOpensOn}.`}</> : "Your date of birth and first appointment date must be recorded before your retirement date can be calculated."}</p>
                <form className="member-loan-form" onSubmit={submitExit}>
                    <label>Request type<select value={exit.requestType} onChange={(event) => setExit(current => ({ ...current, requestType: event.target.value }))}><option value="retirement" disabled={!retirementEligibility?.canRequestRetirement}>{retirementEligibility?.canRequestRetirement ? "Retirement and special-member review" : `Retirement request opens ${retirementEligibility?.retirementRequestOpensOn || "after date details are recorded"}`}</option><option value="exit">Leave the cooperative</option></select></label>
                    <label>Reason<textarea minLength="10" maxLength="1000" required value={exit.reason} onChange={(event) => setExit(current => ({ ...current, reason: event.target.value }))} /></label>
                    <label>Transaction PIN<input type="password" inputMode="numeric" autoComplete="off" required value={exit.transactionPin} onChange={(event) => setExit(current => ({ ...current, transactionPin: event.target.value }))} /></label>
                    <button className="member-primary-button" disabled={busy}>{busy ? "Submitting..." : "Submit membership request"}</button>
                </form>
                <div className="member-update-list">{exitRequests.map(item => <article key={item.requestId} className="member-receipt-link"><div><strong>{item.requestType === "retirement" ? "Retirement review" : "Exit review"}</strong><span>{item.status.replaceAll("_", " ")}</span>{item.reviewNote && <small>{item.reviewNote}</small>}{item.retiredMembershipNo && <small>Retired membership: {item.retiredMembershipNo}</small>}</div><span>{String(item.createdAt).slice(0, 10)}</span></article>)}</div>
            </section>
        </main>
    </div>;
}

export default MemberPortalRequests;
