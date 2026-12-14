import { isTreasuryClosureReady } from "../utils/treasuryClosureReadiness";
import { isReceiptClosureReady } from "../utils/receiptClosureReadiness";
import ReceiptAllocationReconciliation from "../components/periods/ReceiptAllocationReconciliation";
import ReceiptExceptionRegister from "../components/periods/ReceiptExceptionRegister";
import TreasuryClosureReadiness from "../components/periods/TreasuryClosureReadiness";

import { useEffect, useRef, useState } from "react";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN", minimumFractionDigits: 2 }).format(Number(value || 0));

function Periods() {
    const [periods, setPeriods] = useState([]);
    const [selectedId, setSelectedId] = useState(null);
    const [summary, setSummary] = useState(null);
    const [detailsLoading, setDetailsLoading] = useState(false);
    const selectionSequence = useRef(0);
    const selectedPeriodRef = useRef(null);
    const mutationLock = useRef(false);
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
        const requestId = ++selectionSequence.current;

        selectedPeriodRef.current = periodId;

        setSelectedId(periodId);
        setSummary(null);
        setHistory([]);
        setReason("");
        setError("");
        setDetailsLoading(true);

        try {
            const [summaryResponse, historyResponse] = await Promise.all([
                api.get(`/periods/${periodId}/summary`),
                api.get(`/periods/${periodId}/history`),
            ]);

            if (requestId !== selectionSequence.current) return;

            const nextSummary = summaryResponse.data?.summary;

            if (
                !nextSummary?.cooperativePeriod ||
                String(nextSummary.cooperativePeriod.periodId) !== String(periodId)
            ) {
                throw new Error("Returned period details do not match the selected period.");
            }

            if (
                !nextSummary.closeReadiness ||
                typeof nextSummary.closeReadiness.ready !== "boolean" ||
                !Array.isArray(nextSummary.closeReadiness.blockers)
            ) {
                throw new Error("Period closure readiness information is incomplete.");
            }

            setSummary(nextSummary);
            setHistory(historyResponse.data.history || []);

        } catch (requestError) {
            if (requestId !== selectionSequence.current) return;

            setSummary(null);
            setHistory([]);

            setError(
                requestError.response?.data?.message ||
                requestError.message ||
                "Unable to load period details."
            );

        } finally {
            if (requestId === selectionSequence.current) {
                setDetailsLoading(false);
            }
        }
    };

    useEffect(() => {
        loadPeriods().then((rows) => {
            setLoading(false);

            if (rows[0]) {
                void selectPeriod(rows[0].periodId);
            }
        })
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load cooperative periods."))
            .finally(() => setLoading(false));
    }, []);

    const beginMutation = () => {
        if (mutationLock.current) return false;

        mutationLock.current = true;
        setWorking(true);
        setError("");
        setMessage("");

        return true;
    };

    const endMutation = () => {
        mutationLock.current = false;
        setWorking(false);
    };

    const openPeriod = async (event) => {
        event.preventDefault(); if (!canManage || loading || detailsLoading || !beginMutation()) return;
        try {
            const { data } = await api.post("/periods/open", { periodYear: Number(form.periodYear), periodMonth: Number(form.periodMonth) });
            setMessage(`${data.cooperativePeriod.periodName} opened. ${data.developmentLevy.newlyAccruedMembers} member levies accrued, totalling ${money(data.developmentLevy.totalAccrued)}.`);
            await loadPeriods(); await selectPeriod(data.cooperativePeriod.periodId);
        } catch (requestError) { setError(requestError.response?.data?.message || "Unable to open cooperative period."); }
        finally { endMutation(); }
    };

    const accrueMissingLevies = async () => {
        if (
            !canManage ||
            !detailsMatchSelection ||
            current?.status !== "open" ||
            String(selectedPeriodRef.current) !== String(current.periodId) ||
            !beginMutation()
        ) return;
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
        } finally { endMutation(); }
    };

    const changeStatus = async (action) => {
        if (mutationLock.current) return;

        if (
            !detailsMatchSelection ||
            String(selectedPeriodRef.current) !== String(current?.periodId)
        ) {
            setError("Refresh the selected period before changing its status.");
            return;
        }

        if (action !== "close" && action !== "reopen") {
            setError("Unsupported period status action.");
            return;
        }

        if (
            action === "close" &&
            (!canManage || current.status !== "open" || !closureReady)
        ) {
            setError("The selected period is not eligible for closure.");
            return;
        }

        if (
            action === "reopen" &&
            (!canReopen || current.status !== "closed")
        ) {
            setError("The selected period is not eligible for reopening.");
            return;
        }

        const auditReason = reason.trim();

        if (!auditReason) {
            setError("A reason is required for period status changes.");
            return;
        }

        const targetPeriodId = current.periodId;

        if (!beginMutation()) return;

        try {
            const { data } = await api.post(
                `/periods/${targetPeriodId}/${action}`,
                { reason: auditReason }
            );

            setMessage(data.message);
            setReason("");

            await loadPeriods();
            await selectPeriod(targetPeriodId);

        } catch (requestError) {
            const failureMessage =
                requestError.response?.data?.message ||
                `Unable to ${action} period.`;

            try {
                await loadPeriods();
                await selectPeriod(targetPeriodId);
            } catch {
                setSummary(null);
                setHistory([]);
            }

            setError(failureMessage);

        } finally {
            endMutation();
        }
    };

    const current = summary?.cooperativePeriod;

    const detailsMatchSelection =
        !detailsLoading &&
        Boolean(current) &&
        String(current.periodId) === String(selectedId);

    const closureReady =
        detailsMatchSelection &&
        summary?.closeReadiness?.ready === true &&
        isReceiptClosureReady(summary?.closeReadiness?.receiptAllocation) &&
        isTreasuryClosureReady(summary?.closeReadiness?.treasury, current) &&
        Array.isArray(summary?.closeReadiness?.structuredBlockers) &&
        summary.closeReadiness.structuredBlockers.length === 0 &&
        Array.isArray(summary?.closeReadiness?.blockers) &&
        summary.closeReadiness.blockers.length === 0;
    return <DashboardLayout>
        <div className="page-header"><div><span className="section-eyebrow">21st to 20th control</span><h2>Cooperative Periods</h2><p>Open periods, review levy accrual and reconciliation, then close or formally reopen with an audit reason.</p></div></div>
        {error && <div className="form-alert error">{error}</div>}{message && <div className="form-alert loan-success">{message}</div>}
        {canManage && <form className="dashboard-panel period-open-form" onSubmit={openPeriod}><div><span className="section-eyebrow">Open period</span><h3>Accrue Development Levy</h3><p>Current levy: ₦300 per member per month through December 2026. The reviewed ₦1,000 rate takes effect January 2027.</p></div><div className="period-open-fields"><label className="payment-field"><span>Year</span><input type="number" min="2000" max="2100" required value={form.periodYear} onChange={(event) => setForm((value) => ({ ...value, periodYear: event.target.value }))} /></label><label className="payment-field"><span>Named month</span><select value={form.periodMonth} onChange={(event) => setForm((value) => ({ ...value, periodMonth: event.target.value }))}>{Array.from({ length: 12 }, (_, index) => <option key={index + 1} value={index + 1}>{new Date(Date.UTC(2020, index, 1)).toLocaleString("en-US", { month: "long", timeZone: "UTC" })}</option>)}</select></label><button className="primary-button" disabled={loading || working || detailsLoading}>{working ? "Opening..." : "Open period"}</button></div></form>}
        <div className="period-layout">
            <div className="dashboard-panel">
                <div className="panel-header">
                    <div>
                        <span className="section-eyebrow">Periods</span>
                        <h3>Operational calendar</h3>
                    </div>
                </div>

                {loading ? (
                    <div className="page-message">Loading periods...</div>
                ) : (
                    <div className="period-list">
                        {periods.length === 0 && (
                            <div className="empty-state">
                                No cooperative periods have been registered.
                            </div>
                        )}

                        {periods.map((period) => (
                            <button
                                type="button"
                                key={period.periodId}
                                className={`period-list-item ${String(selectedId) === String(period.periodId) ? "selected" : ""}`}
                                disabled={working}
                                aria-pressed={String(selectedId) === String(period.periodId)}
                                onClick={() => {
                                    if (!mutationLock.current) {
                                        selectPeriod(period.periodId);
                                    }
                                }}
                            >
                                <div>
                                    <strong>{period.periodName}</strong>
                                    <span>{period.startDate} to {period.endDate}</span>
                                </div>

                                <span className={`status-badge ${period.status}`}>
                                    {period.status}
                                </span>
                            </button>
                        ))}
                    </div>
                )}
            </div>

            <div>
                {detailsLoading && (
                    <div className="dashboard-panel page-message" role="status">
                        Loading selected period details...
                    </div>
                )}

                {!detailsLoading && !detailsMatchSelection && (
                    <div className="dashboard-panel page-message">
                        Select a period to review its accounting position.
                    </div>
                )}

                {detailsMatchSelection && summary && (
                    <div className="dashboard-panel">
                        <div className="panel-header">
                            <div>
                                <span className="section-eyebrow">
                                    Close readiness
                                </span>
                                <h3>{current.periodName}</h3>
                            </div>

                            <span className={`period-readiness ${closureReady ? "ready" : "blocked"}`}>
                                {current.status === "closed"
                                    ? "Closed"
                                    : closureReady
                                        ? "Ready"
                                        : "Blocked"}
                            </span>
                        </div>

                        <div className="period-summary-grid">
                            <div>
                                <span>Active members</span>
                                <strong>{summary.membership.activeMembers}</strong>
                            </div>

                            <div>
                                <span>Levy accrued</span>
                                <strong>{money(summary.developmentLevy.accrued)}</strong>
                            </div>

                            <div>
                                <span>Levy outstanding</span>
                                <strong>{money(summary.developmentLevy.outstanding)}</strong>
                            </div>

                            <div>
                                <span>Posted receipts</span>
                                <strong>{money(summary.receipts.totalReceived)}</strong>
                            </div>

                            <div>
                                <span>Pending receipts</span>
                                <strong>{summary.receipts.pendingCount}</strong>
                            </div>

                            <div>
                                <span>Allocation difference (net)</span>
                                <strong>{money(summary.reconciliation.difference)}</strong>
                            </div>
                        </div>

                        {current.status === "open" && canManage && (
                            <div className="period-status-action">
                                <p className="member-rule-note">
                                    If members were added or uploaded after this period opened,
                                    use this to accrue only their missing levies.
                                    Existing levies and earlier opening-balance history
                                    are preserved.
                                </p>

                                <button
                                    type="button"
                                    className="primary-button"
                                    disabled={working || detailsLoading}
                                    onClick={accrueMissingLevies}
                                >
                                    {working ? "Checking..." : "Accrue Missing Levies"}
                                </button>
                            </div>
                        )}

                        {summary.closeReadiness.blockers.length > 0 && (
                            <ul className="period-blockers">
                                {summary.closeReadiness.blockers.map((blocker, index) => (
                                    <li key={`${index}-${blocker}`}>{blocker}</li>
                                ))}
                            </ul>
                        )}

                        {current.status === "open" && !closureReady &&
                            summary.closeReadiness.blockers.length === 0 && (
                                <div className="allocation-notice warning">
                                    Complete closure readiness could not be established.
                                    Refresh the selected period before proceeding.
                                </div>
                            )}

                        <div className="period-status-action">
                            <button
                                type="button"
                                className="primary-button"
                                disabled={working || detailsLoading}
                                onClick={() => {
                                    if (!mutationLock.current) {
                                        selectPeriod(current.periodId);
                                    }
                                }}
                            >
                                Refresh Readiness
                            </button>
                        </div>
                    </div>
                )}
            </div>
        </div>

        {detailsMatchSelection && summary && (
            <>
                <ReceiptAllocationReconciliation
                    readiness={summary.closeReadiness.receiptAllocation}
                />

                <ReceiptExceptionRegister
                    key={selectedId}
                    readiness={summary.closeReadiness.receiptAllocation}
                />

                <TreasuryClosureReadiness
                    readiness={summary.closeReadiness.treasury} period={current}
                />

                <section
                    className="dashboard-panel"
                    style={{ marginTop: 20 }}
                >
                    <div className="panel-header">
                        <div>
                            <span className="section-eyebrow">
                                Administrative control
                            </span>
                            <h3>Period Status Management</h3>
                        </div>

                        <span className={`status-badge ${current.status}`}>
                            {current.status}
                        </span>
                    </div>

                    <p className="allocation-explanation">
                        Selected period: {current.periodName}.
                        Status changes require an authorized officer
                        and a recorded audit reason.
                    </p>

                    {current.status === "open" && !closureReady && (
                        <div className="allocation-notice warning">
                            Period closure is unavailable until all applicable
                            accounting requirements are satisfied.
                        </div>
                    )}

                    {((current.status === "open" && canManage) ||
                        (current.status === "closed" && canReopen)) ? (
                        <div className="period-status-action">
                            <label className="payment-field">
                                <span>Audit reason</span>

                                <textarea
                                    rows="3"
                                    value={reason}
                                    disabled={working || detailsLoading}
                                    onChange={(event) => setReason(event.target.value)}
                                    placeholder="Required audit reason"
                                />
                            </label>

                            <button
                                type="button"
                                className="primary-button"
                                disabled={
                                    working ||
                                    detailsLoading ||
                                    !detailsMatchSelection ||
                                    !reason.trim() ||
                                    (current.status === "open" && !closureReady)
                                }
                                onClick={() => changeStatus(
                                    current.status === "open"
                                        ? "close"
                                        : "reopen"
                                )}
                            >
                                {working
                                    ? "Processing..."
                                    : current.status === "open"
                                        ? "Close period"
                                        : "Reopen period"}
                            </button>
                        </div>
                    ) : (
                        <div className="allocation-notice warning">
                            Your assigned role does not permit this period
                            status change.
                        </div>
                    )}
                </section>

                <div className="dashboard-panel period-history">
                    <div className="panel-header">
                        <div>
                            <span className="section-eyebrow">Audit</span>
                            <h3>Status history</h3>
                        </div>
                    </div>

                    {history.length === 0 ? (
                        <div className="empty-state">
                            No close or reopen actions recorded.
                        </div>
                    ) : (
                        history.map((entry) => (
                            <div className="history-row" key={entry.historyId}>
                                <div>
                                    <strong>
                                        {entry.oldStatus} to {entry.newStatus}
                                    </strong>
                                    <span>{entry.reason}</span>
                                </div>

                                <small>{entry.changedBy}</small>
                            </div>
                        ))
                    )}
                </div>
            </>
        )}

    </DashboardLayout>;
}

export default Periods;
