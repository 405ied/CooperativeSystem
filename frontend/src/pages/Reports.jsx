import { useEffect, useState } from "react";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";
import {Link} from "react-router-dom";
import {canViewMonthlyAccountBook} from "../utils/monthlyAccountBookAccess.mjs";

function Reports() {
    const [members, setMembers] = useState([]);
    const [periods, setPeriods] = useState([]);
    const [memberId, setMemberId] = useState("");
    const [periodId, setPeriodId] = useState("");
    const [receiptId, setReceiptId] = useState("");
    const [externalAsOf, setExternalAsOf] = useState(() => new Date().toISOString().slice(0, 10));
    const [result, setResult] = useState(null);
    const [loading, setLoading] = useState(true);
    const [working, setWorking] = useState(false);
    const [error, setError] = useState("");
    const [successMessage, setSuccessMessage] = useState("");
    const [historicalPreview, setHistoricalPreview] = useState(null);
    const [historicalFile, setHistoricalFile] = useState(null);
    const [stagedBatch, setStagedBatch] = useState(null);
    const [historicalBatches, setHistoricalBatches] = useState([]);
    const [memberImportPreview, setMemberImportPreview] = useState(null);
    const [memberImportFile, setMemberImportFile] = useState(null);
    const [memberStagedBatch, setMemberStagedBatch] = useState(null);
    const [memberOnboardingBatches, setMemberOnboardingBatches] = useState([]);
    const [selectedOnboardingBatch, setSelectedOnboardingBatch] = useState(null);
    const [memberReviewNotes, setMemberReviewNotes] = useState({});
    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const canApproveHistorical = (storedUser?.roles || []).some((role) => ["Super Administrator", "Manager", "Financial Secretary"].includes(role));
    const canPostMembers = (storedUser?.roles || []).some((role) => ["Super Administrator", "Manager"].includes(role));
    const canManageHistoricalBalances = (storedUser?.roles || []).some((role) => ["Super Administrator", "Financial Secretary"].includes(role));

    useEffect(() => {
        Promise.all([api.get("/members"), api.get("/periods")])
            .then(([memberResponse, periodResponse]) => {
                setMembers(memberResponse.data.members || memberResponse.data.data || []);
                setPeriods(periodResponse.data.periods || []);
            })
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load report options."))
            .finally(() => setLoading(false));
    }, []);

    const loadHistoricalBatches = () => api.get("/reports/historical-imports/batches")
        .then(({ data }) => setHistoricalBatches(data.batches || []));

    const loadMemberOnboardingBatches = () => api.get("/members/imports/batches")
        .then(({ data }) => setMemberOnboardingBatches(data.data || []));

    useEffect(() => {
        if (canManageHistoricalBalances) loadHistoricalBatches().catch(() => { /* migration may not yet be installed */ });
        loadMemberOnboardingBatches().catch(() => { /* migration may not yet be installed */ });
    }, []);

    const loadJson = async (title, path, view = null) => {
        setWorking(true); setError("");
        try {
            const { data } = await api.get(path);
            setResult({ title, data, view });
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to generate report.");
        } finally { setWorking(false); }
    };

    const openPdf = async (path) => {
        setWorking(true); setError("");
        try {
            const response = await api.get(path, { responseType: "blob" });
            const url = URL.createObjectURL(response.data);
            window.open(url, "_blank", "noopener,noreferrer");
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to open PDF report.");
        } finally { setWorking(false); }
    };

    const selectedMember = members.find((member) => String(member.member_id || member.memberId) === String(memberId));
    const selectedPeriod = periods.find((period) => String(period.periodId) === String(periodId));
    const memberName = (member) => member?.memberName || `${member?.first_name || ""} ${member?.last_name || ""}`.trim();
    const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(value || 0));
    const complianceText = (application) => {
        const status = application.compliance?.status;
        if (status === "missing_statements") return `${application.compliance.statementMonths}/3 statements`;
        if (status === "awaiting_review") return "Awaiting review";
        if (status === "review_outdated") return "Review outdated";
        if (status === "cleared") return "Cleared";
        if (status === "blocked") return "Blocked / referred";
        return "Not required";
    };

    const previewHistoricalWorkbook = async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setHistoricalFile(file); setStagedBatch(null);
        setWorking(true); setError(""); setHistoricalPreview(null);
        try {
            const body = new FormData(); body.append("workbook", file);
            const { data } = await api.post("/reports/historical-imports/preview", body, { headers: { "Content-Type": "multipart/form-data" } });
            setHistoricalPreview(data);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to inspect the historical workbook.");
        } finally { setWorking(false); event.target.value = ""; }
    };

    const stageHistoricalWorkbook = async () => {
        if (!historicalFile) return;
        setWorking(true); setError("");
        try {
            const body = new FormData(); body.append("workbook", historicalFile);
            const { data } = await api.post("/reports/historical-imports/stage", body, { headers: { "Content-Type": "multipart/form-data" } });
            setStagedBatch(data.batch);
            await loadHistoricalBatches();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to stage the historical workbook.");
        } finally { setWorking(false); }
    };

    const approveHistoricalBatch = async () => {
        if (!stagedBatch?.batchId || !stagedBatch.approvalReady) return;
        setWorking(true); setError("");
        try {
            await api.post(`/reports/historical-imports/batches/${stagedBatch.batchId}/approve`);
            setStagedBatch((current) => ({ ...current, status: "approved" }));
            await loadHistoricalBatches();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to approve the historical batch.");
        } finally { setWorking(false); }
    };

    const downloadMemberTemplate = async () => {
        setWorking(true); setError("");
        try {
            const response = await api.get("/members/imports/template", { responseType: "blob" });
            const url = URL.createObjectURL(response.data);
            const link = document.createElement("a");
            link.href = url; link.download = "existing-member-onboarding-template.xlsx"; link.click();
            setTimeout(() => URL.revokeObjectURL(url), 60000);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to download the member onboarding template.");
        } finally { setWorking(false); }
    };

    const previewMemberImport = async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        setMemberImportFile(file); setMemberStagedBatch(null);
        setWorking(true); setError(""); setMemberImportPreview(null);
        try {
            const body = new FormData(); body.append("workbook", file);
            const { data } = await api.post("/members/imports/preview", body, { headers: { "Content-Type": "multipart/form-data" } });
            setMemberImportPreview(data);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to preview the member onboarding workbook.");
        } finally { setWorking(false); event.target.value = ""; }
    };

    const stageMemberImport = async () => {
        if (!memberImportFile) return;
        setWorking(true); setError("");
        try {
            const body = new FormData(); body.append("workbook", memberImportFile);
            const { data } = await api.post("/members/imports/stage", body, { headers: { "Content-Type": "multipart/form-data" } });
            setMemberStagedBatch(data);
            await loadMemberOnboardingBatches();
        } catch (requestError) {
            const details = requestError.response?.data;
            setError(details?.migrationRequired ? `${details.message} Ask the database administrator to run ${details.migrationRequired}.` : details?.message || "Unable to stage the member onboarding workbook.");
        } finally { setWorking(false); }
    };

    const reviewMemberOnboardingBatch = async (batchId, status) => {
        const reviewNotes = String(memberReviewNotes[batchId] || "").trim();
        if (!reviewNotes) {
            setError("Enter review notes before approving or rejecting an onboarding batch.");
            return;
        }
        setWorking(true); setError("");
        try {
            await api.patch(`/members/imports/batches/${batchId}/review`, { status, reviewNotes });
            setMemberReviewNotes((current) => ({ ...current, [batchId]: "" }));
            await loadMemberOnboardingBatches();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to review the onboarding batch.");
        } finally { setWorking(false); }
    };

    const viewStagedOnboardingBatch = async (batchId) => {
        setWorking(true); setError("");
        try {
            const { data } = await api.get(`/members/imports/batches/${batchId}`);
            setSelectedOnboardingBatch(data.data);
            setMemberImportPreview(null);
        } catch (requestError) {
            const details = requestError.response?.data;
            setError(details?.migrationRequired ? `${details.message} Ask the database administrator to run ${details.migrationRequired}.` : details?.message || "Unable to load staged onboarding members.");
        } finally { setWorking(false); }
    };

    const toggleLatestStagedMembers = () => {
        if (selectedOnboardingBatch) {
            setSelectedOnboardingBatch(null);
            return;
        }
        const latestBatch = [...memberOnboardingBatches].sort((a, b) => Number(b.batch_id) - Number(a.batch_id))[0];
        if (!latestBatch) {
            setError("There are no staged member batches to view yet.");
            return;
        }
        viewStagedOnboardingBatch(latestBatch.batch_id);
    };

    const postMemberOnboardingBatch = async (batchId) => {
        setWorking(true); setError(""); setSuccessMessage("");
        try {
            const { data } = await api.post(`/members/imports/batches/${batchId}/post`);
            setSuccessMessage(data.message || "Approved member batch posted successfully.");
            await loadMemberOnboardingBatches();
            await Promise.all([api.get("/members"), api.get("/periods")]).then(([memberResponse, periodResponse]) => {
                setMembers(memberResponse.data.members || memberResponse.data.data || []);
                setPeriods(periodResponse.data.periods || []);
            });
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to post the approved member batch.");
        } finally { setWorking(false); }
    };

    return <DashboardLayout>
        <div className="page-header"><div><span className="section-eyebrow">Reporting</span><h2>Reports Center</h2><p>Generate cooperative statements, arrears schedules, account histories, and official PDFs.</p></div></div>
        {canViewMonthlyAccountBook(storedUser)&&<section className="dashboard-panel"><h3>Monthly Account Book</h3><p>Open the dedicated monthly book page to choose a period, view members’ allocations, and download PDF or Excel.</p><Link className="primary-button" to={periodId?`/monthly-account-book?period=${periodId}`:"/monthly-account-book"}>Open Monthly Account Book</Link></section>}
        {error && <div className="form-alert error">{error}</div>}
        {successMessage && <div className="form-alert loan-success">{successMessage}</div>}
        <div className="reports-filter dashboard-panel">
            <label className="payment-field"><span>Member</span><select value={memberId} onChange={(event) => setMemberId(event.target.value)} disabled={loading}><option value="">Select member</option>{members.map((member) => <option key={member.member_id || member.memberId} value={member.member_id || member.memberId}>{member.membership_no || member.membershipNo} — {memberName(member)}</option>)}</select></label>
            <label className="payment-field"><span>Cooperative period</span><select value={periodId} onChange={(event) => setPeriodId(event.target.value)} disabled={loading}><option value="">Select period</option>{periods.map((period) => <option key={period.periodId} value={period.periodId}>{period.periodName} ({period.startDate} to {period.endDate})</option>)}</select></label>
            <label className="payment-field"><span>Portfolio reports as at</span><input type="date" value={externalAsOf} onChange={(event) => setExternalAsOf(event.target.value)} /></label>
        </div>

        {canPostMembers && memberOnboardingBatches.some((batch) => batch.status === "approved") && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Approved onboarding</span><h3>Post member records</h3></div></div><p>Posting creates active member profiles and their standard accounts. It does not import savings, shares, balances, loans, or transaction history.</p>{memberOnboardingBatches.filter((batch) => batch.status === "approved").map((batch) => <div className="report-actions" key={batch.batch_id}><span>{batch.original_file_name} · {batch.member_record_count} members approved</span><button className="primary-button" disabled={working || Number(batch.invalid_count) > 0} onClick={() => postMemberOnboardingBatch(batch.batch_id)}>Post {batch.member_record_count} Members</button></div>)}</div>}


        <div className="report-card-grid">
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Member + period</span><h3>Member Period Report</h3><p>Collections, savings, shares, levies, loans, Internal Business, and outstanding obligations for one period.</p><button className="primary-button" disabled={working || !memberId || !periodId} onClick={() => loadJson(`${memberName(selectedMember)} — ${selectedPeriod?.periodName}`, `/reports/members/${memberId}/periods/${periodId}`)}>Generate report</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Statement</span><h3>Account Statement</h3><p>Detailed member account activity and ending balances for the selected cooperative period.</p><div className="report-actions"><button className="table-action-button" disabled={working || !memberId || !periodId} onClick={() => loadJson("Member account statement", `/reports/members/${memberId}/periods/${periodId}/account-statement`)}>View data</button><button className="primary-button" disabled={working || !memberId || !periodId} onClick={() => openPdf(`/reports/members/${memberId}/periods/${periodId}/account-statement/pdf`)}>Open PDF</button></div></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Personal ledger</span><h3>Member Personal Ledger</h3><p>Period-by-period contributions, Ordinary and Iléya or Ramadan Savings, shares, levies, loan and Internal Business repayments, balances, and obligations.</p><div className="report-actions"><button className="table-action-button" disabled={working || !memberId} onClick={() => loadJson("Member Personal Ledger", `/reports/members/${memberId}/account-history`, "personal_ledger")}>View ledger</button><button className="primary-button" disabled={working || !memberId} onClick={() => openPdf(`/reports/members/${memberId}/account-history/pdf`)}>Open PDF</button></div></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Recovery</span><h3>Member Arrears</h3><p>Outstanding member obligations as of the selected cooperative period, including cumulative levy arrears.</p><button className="primary-button" disabled={working || !periodId} onClick={() => loadJson(`${selectedPeriod?.periodName} member arrears`, `/reports/periods/${periodId}/member-arrears`)}>Generate arrears</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Official document</span><h3>Receipt PDF</h3><p>Open the verified official payment receipt using its numeric receipt ID.</p><label className="payment-field"><span>Receipt ID</span><input type="number" min="1" value={receiptId} onChange={(event) => setReceiptId(event.target.value)} placeholder="e.g. 125" /></label><button className="primary-button" disabled={working || !receiptId} onClick={() => openPdf(`/reports/receipts/${receiptId}/pdf`)}>Open receipt</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Period control</span><h3>Period Summary</h3><p>Levy accrual, receipts, allocations, bank receipts, reconciliation difference, and close readiness.</p><button className="primary-button" disabled={working || !periodId} onClick={() => loadJson(`${selectedPeriod?.periodName} summary`, `/periods/${periodId}/summary`)}>Generate summary</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Member loans</span><h3>Loan Portfolio</h3><p>Interest-free principal, repayments, outstanding balances, maturity, and combined salary commitments.</p><button className="primary-button" disabled={working || !externalAsOf} onClick={() => loadJson(`Member-loan portfolio as at ${externalAsOf}`, `/loans/reports/portfolio?asOf=${externalAsOf}`, "loan_portfolio")}>Generate portfolio</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Recovery</span><h3>Loan Arrears</h3><p>Past-due member-loan installments, overdue balances, maturity dates, and salary-cap context.</p><button className="primary-button" disabled={working || !externalAsOf} onClick={() => loadJson(`Member-loan arrears as at ${externalAsOf}`, `/loans/reports/portfolio?asOf=${externalAsOf}`, "loan_arrears")}>Generate arrears</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Internal business</span><h3>Internal Portfolio</h3><p>Standard, Ramadan Foodstuff, and Ileya Ram sales, profit, repayments, exposure, and salary commitments.</p><button className="primary-button" disabled={working || !externalAsOf} onClick={() => loadJson(`Internal Business portfolio as at ${externalAsOf}`, `/business/internal/reports/portfolio?asOf=${externalAsOf}`, "internal_portfolio")}>Generate portfolio</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Priority recovery</span><h3>Internal Business Arrears</h3><p>Past-due Internal Business installments presented ahead of member-loan recovery.</p><button className="primary-button" disabled={working || !externalAsOf} onClick={() => loadJson(`Internal Business arrears as at ${externalAsOf}`, `/business/internal/reports/portfolio?asOf=${externalAsOf}`, "internal_arrears")}>Generate arrears</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Loan compliance</span><h3>Salary-Statement Pipeline</h3><p>Normal-loan applications grouped by missing statements, pending or outdated review, clearance, and compliance blocks.</p><button className="primary-button" disabled={working} onClick={() => loadJson("Normal-loan salary-statement compliance", "/loans/applications")}>Generate compliance report</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">External business</span><h3>Portfolio Report</h3><p>Customer transactions, selling values, repayments, outstanding exposure, maturity dates, and conduct risk.</p><button className="primary-button" disabled={working || !externalAsOf} onClick={() => loadJson(`External business portfolio as at ${externalAsOf}`, `/external-business/reports/portfolio?asOf=${externalAsOf}`, "external_portfolio")}>Generate portfolio</button></div>
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Recovery</span><h3>External Arrears</h3><p>Customers with past-due installments, overdue amounts, outstanding exposure, and conduct-review evidence.</p><button className="primary-button" disabled={working || !externalAsOf} onClick={() => loadJson(`External business arrears as at ${externalAsOf}`, `/external-business/reports/portfolio?asOf=${externalAsOf}`, "external_arrears")}>Generate arrears</button></div>
            {canManageHistoricalBalances && <div className="dashboard-panel report-card"><span className="section-eyebrow">Historical migration</span><h3>Workbook Import & Reconciliation</h3><p>Restricted to the Financial Secretary and Super Administrator. Preview legacy MAB and cashbook sheets and reconcile balances before controlled posting.</p><label className="primary-button" style={{ display: "inline-flex", cursor: working ? "not-allowed" : "pointer" }}>Select workbook<input hidden type="file" accept=".xlsx,.xls" disabled={working} onChange={previewHistoricalWorkbook} /></label></div>}
            <div className="dashboard-panel report-card"><span className="section-eyebrow">Member onboarding</span><h3>Existing-Member Import</h3><p>Collect one current-information record per member: identity, contact, command, rank, salary, and next of kin. Occupation and Employer are optional. Financial and transaction history must come separately from official personal ledgers and accounting books.</p><div className="report-actions"><button type="button" className="table-action-button" disabled={working} onClick={downloadMemberTemplate}>Download template</button><label className="primary-button" style={{ display: "inline-flex", cursor: working ? "not-allowed" : "pointer" }}>Preview completed template<input hidden type="file" accept=".xlsx" disabled={working} onChange={previewMemberImport} /></label></div><button type="button" className="table-action-button" style={{ marginTop: 10 }} disabled={working || memberOnboardingBatches.length === 0} onClick={toggleLatestStagedMembers}>{selectedOnboardingBatch ? "Hide staged members" : "View staged members"}</button></div>
        </div>

        {selectedOnboardingBatch && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Previously staged workbook</span><h3>Batch #{selectedOnboardingBatch.batch.batch_id} · {selectedOnboardingBatch.batch.original_file_name}</h3></div><button className="refresh-button" type="button" onClick={() => setSelectedOnboardingBatch(null)}>Close</button></div><div className="form-alert loan-success">These are the saved rows and validation messages from staging. Viewing them does not create or change member records.</div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Row</th><th>Membership</th><th>Member</th><th>Phone</th><th>Command</th><th>Current rank</th><th>Current salary</th><th>Next of kin</th><th>Validation</th></tr></thead><tbody>{selectedOnboardingBatch.rows.filter((row) => row.row_type === "member").map((row) => { const item = row.payload || {}; const name = `${item.firstName || ""} ${item.middleName || ""} ${item.lastName || ""}`.replace(/\s+/g, " ").trim(); return <tr key={row.row_id}><td>{row.source_row}</td><td className="receipt-number">{item.membershipNo || row.membership_no || "—"}</td><td>{name || "—"}</td><td>{item.phone || "—"}</td><td>{item.command || item.branchCode || "—"}</td><td>{item.rankCode || "—"}</td><td>{item.actualMonthlySalary ? money(item.actualMonthlySalary) : "—"}</td><td>{item.nextOfKinName || "—"}<small>{item.nextOfKinRelationship || ""} {item.nextOfKinPhone ? `· ${item.nextOfKinPhone}` : ""}</small></td><td><span className={`status-badge ${row.validation_status === "valid" ? "active" : row.validation_status === "invalid" ? "defaulted" : "pending"}`}>{row.validation_status}</span>{(row.errors || []).map((message) => <small key={message}>{message}</small>)}{(row.warnings || []).map((message) => <small key={message}>{message}</small>)}</td></tr>; })}</tbody></table></div></div>}

        {memberImportPreview && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Member onboarding preview</span><h3>{memberImportPreview.fileName}</h3></div><span className={`status-badge ${memberImportPreview.summary.invalid === 0 ? "active" : "pending"}`}>{memberStagedBatch ? `staged #${memberStagedBatch.batchId}` : "preview only"}</span></div><div className="form-alert loan-success">Only current member information is accepted here. Historical promotions and all financial or transaction activity will be reconciled separately from Financial Secretary-controlled personal ledgers and accounting books. Nothing in this preview creates or updates live records.</div><div className="report-actions"><button className="primary-button" disabled={working || Boolean(memberStagedBatch)} onClick={stageMemberImport}>{memberStagedBatch ? "Preserved in controlled staging" : "Preserve staged evidence"}</button></div><div className="business-price-grid"><div><span>Member records</span><strong>{memberImportPreview.summary.records}</strong></div><div><span>Valid</span><strong>{memberImportPreview.summary.valid}</strong></div><div><span>Needs review</span><strong>{memberImportPreview.summary.review}</strong></div><div><span>Invalid</span><strong>{memberImportPreview.summary.invalid}</strong></div></div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Row</th><th>Membership</th><th>Member</th><th>Phone</th><th>Command</th><th>Current rank</th><th>Current salary</th><th>Next of kin</th><th>Validation</th></tr></thead><tbody>{memberImportPreview.rows.map((row) => <tr key={row.sourceRow}><td>{row.sourceRow}</td><td className="receipt-number">{row.data.membershipNo || "—"}</td><td>{`${row.data.firstName || ""} ${row.data.middleName || ""} ${row.data.lastName || ""}`.replace(/\s+/g, " ").trim() || "—"}</td><td>{row.data.phone || "—"}</td><td>{row.data.command || row.data.branchCode || "—"}</td><td>{row.data.rankCode || "—"}</td><td>{row.data.actualMonthlySalary ? money(row.data.actualMonthlySalary) : "—"}</td><td>{row.data.nextOfKinName || "—"}<small>{row.data.nextOfKinRelationship || ""} {row.data.nextOfKinPhone ? `· ${row.data.nextOfKinPhone}` : ""}</small></td><td><span className={`status-badge ${row.validationStatus === "valid" ? "active" : row.validationStatus === "invalid" ? "defaulted" : "pending"}`}>{row.validationStatus}</span>{row.errors.map((message) => <small key={message}>{message}</small>)}{row.warnings.map((message) => <small key={message}>{message}</small>)}</td></tr>)}</tbody></table></div></div>}

        {memberOnboardingBatches.length > 0 && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Member onboarding audit trail</span><h3>Staged current-information batches</h3></div></div><div className="form-alert loan-success">Approval confirms review of the submitted current member information only. It does not create members or post financial history.</div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Batch</th><th>File</th><th>Members</th><th>Valid</th><th>Review</th><th>Invalid</th><th>Status</th><th>Reviewer notes</th><th>Action</th></tr></thead><tbody>{memberOnboardingBatches.map((batch) => <tr key={batch.batch_id}><td className="receipt-number">#{batch.batch_id}</td><td><strong>{batch.original_file_name}</strong><small>{batch.created_by_name || "Unknown uploader"} · {batch.created_at ? String(batch.created_at).slice(0, 10) : "—"}</small></td><td>{batch.member_record_count}</td><td>{batch.valid_count}</td><td>{batch.review_count}</td><td>{batch.invalid_count}</td><td><span className={`status-badge ${batch.status === "approved" ? "active" : batch.status === "rejected" ? "defaulted" : "pending"}`}>{batch.status}</span></td><td>{batch.status === "staged" && canApproveHistorical ? <textarea value={memberReviewNotes[batch.batch_id] || ""} onChange={(event) => setMemberReviewNotes((current) => ({ ...current, [batch.batch_id]: event.target.value }))} placeholder="Mandatory review notes" rows="2" /> : <>{batch.review_notes || "—"}{batch.reviewed_by_name && <small>{batch.reviewed_by_name}</small>}</>}</td><td><div className="report-actions"><button className="table-action-button" disabled={working} onClick={() => viewStagedOnboardingBatch(batch.batch_id)}>View members</button>{batch.status === "staged" && canApproveHistorical && <><button className="primary-button" disabled={working || Number(batch.invalid_count) > 0} onClick={() => reviewMemberOnboardingBatch(batch.batch_id, "approved")}>Approve</button><button className="table-action-button" disabled={working} onClick={() => reviewMemberOnboardingBatch(batch.batch_id, "rejected")}>Reject</button></>}</div></td></tr>)}</tbody></table></div></div>}

        {historicalPreview && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Historical import preview</span><h3>{historicalPreview.fileName}</h3></div><span className={`status-badge ${historicalPreview.reconciliation.status === "balanced" ? "active" : "pending"}`}>{historicalPreview.reconciliation.status.replace("_", " ")}</span></div><p>{historicalPreview.sheetCount} sheets detected; {historicalPreview.mabSheets.length} MAB sheets mapped; {historicalPreview.reconciliation.records.toLocaleString()} member rows; {historicalPreview.reconciliation.exceptions.toLocaleString()} row-total exceptions; {historicalPreview.reconciliation.cashbookExceptions ?? 0} monthly cashbook-control exceptions. Preview only—nothing has been posted.</p><div className="form-alert loan-success">Historical member CBN-charge controls: <strong>{money(historicalPreview.reconciliation.historicalCbnMemberCharges)}</strong>. Actual cashbook bank charges: <strong>{money(historicalPreview.reconciliation.historicalActualBankCharges)}</strong>. Net historical expense after recorded recoveries: <strong>{money(historicalPreview.reconciliation.netHistoricalBankChargeExpense)}</strong>. No current receipt deduction is created.</div><div className="report-actions"><button className="primary-button" disabled={working || Boolean(stagedBatch)} onClick={stageHistoricalWorkbook}>{stagedBatch ? `Staged as batch #${stagedBatch.batchId}` : "Stage for reconciliation"}</button></div><div className="table-wrap"><table><thead><tr><th>Sheet</th><th>Period</th><th>Rows</th><th>Workbook total</th><th>Mapped total</th><th>Member CBN controls</th><th>Actual bank charges</th><th>Row difference</th><th>Row exceptions</th><th>Cashbook</th><th>Control difference</th></tr></thead><tbody>{historicalPreview.mabSheets.map((sheet) => <tr key={sheet.name}><td>{sheet.name}</td><td>{sheet.period ? `${sheet.period.year}-${String(sheet.period.month).padStart(2, "0")}` : "Review"}</td><td>{sheet.rowCount}</td><td>₦{sheet.totalSource.toLocaleString()}</td><td>₦{sheet.totalCalculated.toLocaleString()}</td><td>{money(sheet.mappedTotals?.bankCharges)}</td><td>{money(sheet.cashbookReconciliation?.actualBankCharges)}</td><td>₦{sheet.difference.toLocaleString()}</td><td>{sheet.exceptionCount}</td><td>{sheet.cashbookReconciliation?.sheetName || "Missing"}</td><td>{sheet.cashbookReconciliation?.difference === null || sheet.cashbookReconciliation?.difference === undefined ? "Review" : `₦${sheet.cashbookReconciliation.difference.toLocaleString()}`}</td></tr>)}</tbody></table></div></div>}

        {stagedBatch && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Staged reconciliation batch</span><h3>Batch #{stagedBatch.batchId}</h3></div><span className={`status-badge ${stagedBatch.approvalReady ? "active" : "pending"}`}>{stagedBatch.status}</span></div><div className="business-price-grid"><div><span>Member rows</span><strong>{stagedBatch.recordCount}</strong></div><div><span>Matched</span><strong>{stagedBatch.matched}</strong></div><div><span>Unmatched</span><strong>{stagedBatch.unmatched}</strong></div><div><span>Row exceptions</span><strong>{stagedBatch.rowExceptions}</strong></div><div><span>Cashbook exceptions</span><strong>{stagedBatch.cashbookExceptions}</strong></div><div><span>Difference</span><strong>{money(stagedBatch.difference)}</strong></div></div><div className={`form-alert ${stagedBatch.approvalReady ? "loan-success" : "error"}`}>{stagedBatch.approvalReady ? "This batch passed member matching, row-total, and cashbook-control gates. Approval will not post financial entries." : "Approval is blocked until every unmatched member, row exception, and cashbook-control exception is resolved in a corrected workbook and restaged."}</div>{canApproveHistorical && stagedBatch.status === "staged" && <button className="primary-button" disabled={working || !stagedBatch.approvalReady} onClick={approveHistoricalBatch}>Approve reconciled batch</button>}</div>}

        {historicalBatches.length > 0 && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Audit trail</span><h3>Recent historical batches</h3></div></div><div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Batch</th><th>File</th><th>Records</th><th>Matched</th><th>Unmatched</th><th>Exceptions</th><th>Difference</th><th>Status</th><th>Created</th></tr></thead><tbody>{historicalBatches.map((batch) => <tr key={batch.batchId}><td className="receipt-number">#{batch.batchId}</td><td>{batch.fileName}</td><td>{batch.recordCount}</td><td>{batch.matchedCount}</td><td>{batch.unmatchedCount}</td><td>{batch.exceptionCount}</td><td>{money(batch.reconciliationDifference)}</td><td><span className={`status-badge ${batch.status === "approved" ? "active" : "pending"}`}>{batch.status}</span></td><td>{batch.createdAt ? String(batch.createdAt).slice(0, 10) : "—"}</td></tr>)}</tbody></table></div></div>}

        {working && <div className="page-message">Generating report...</div>}
        {result && !working && <div className="dashboard-panel report-result"><div className="panel-header"><div><span className="section-eyebrow">Generated report</span><h3>{result.title}</h3></div><button className="refresh-button" type="button" onClick={() => setResult(null)}>Clear</button></div>
            {result.view === "personal_ledger" && result.data.history ? <>
                <div className="form-alert loan-success"><strong>{result.data.history.member.memberName}</strong> · {result.data.history.member.membershipNo} · {result.data.history.member.rankCode || "Rank not recorded"}. Ledger range: {result.data.history.range.fromPeriodName} to {result.data.history.range.toPeriodName}.</div>
                <div className="business-price-grid">
                    <div><span>Opening Ordinary Savings</span><strong>{money(result.data.history.openingBalances.ordinarySavings)}</strong></div>
                    <div><span>Opening Iléya or Ramadan Savings</span><strong>{money(result.data.history.openingBalances.targetSavings)}</strong></div>
                    <div><span>Opening Share Capital</span><strong>{money(result.data.history.openingBalances.shareCapital)}</strong></div>
                    <div><span>Total received</span><strong>{money(result.data.history.overallActivity.totalReceived)}</strong></div>
                    <div><span>Ordinary Savings contributions</span><strong>{money(result.data.history.overallActivity.ordinarySavings)}</strong></div>
                    <div><span>Iléya or Ramadan Savings contributions</span><strong>{money(result.data.history.overallActivity.targetSavings)}</strong></div>
                    <div><span>Share Capital contributions</span><strong>{money(result.data.history.overallActivity.shareCapital)}</strong></div>
                    <div><span>Normal-loan repayments</span><strong>{money(result.data.history.overallActivity.normalLoanRepayment)}</strong></div>
                    <div><span>Compassion repayments</span><strong>{money(result.data.history.overallActivity.compassionLoanRepayment)}</strong></div>
                    <div><span>Internal Business repayments</span><strong>{money(result.data.history.overallActivity.internalBusinessRepayment)}</strong></div>
                    <div><span>Closing Ordinary Savings</span><strong>{money(result.data.history.closingBalances.ordinarySavings)}</strong></div>
                    <div><span>Closing Iléya or Ramadan Savings</span><strong>{money(result.data.history.closingBalances.targetSavings)}</strong></div>
                    <div><span>Closing Share Capital</span><strong>{money(result.data.history.closingBalances.shareCapital)}</strong></div>
                    <div><span>Ending obligations</span><strong>{money(result.data.history.endingObligations.total)}</strong></div>
                </div>
                <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Period</th><th>Received</th><th>Ordinary Savings</th><th>Iléya or Ramadan Savings</th><th>Shares</th><th>Development Levy</th><th>Fisebililah/Fine</th><th>Normal Loan</th><th>Compassion Loan</th><th>Internal Business</th><th>Closing member funds</th><th>Outstanding obligations</th></tr></thead><tbody>
                    {result.data.history.periods.map((period) => <tr key={period.periodId}><td><strong>{period.periodName}</strong><small>{String(period.startDate).slice(0, 10)} to {String(period.endDate).slice(0, 10)}</small></td><td>{money(period.activity.totalReceived)}<small>{period.activity.receiptCount} receipt(s)</small></td><td>{money(period.activity.ordinarySavings)}</td><td>{money(period.activity.targetSavings)}</td><td>{money(period.activity.shareCapital)}</td><td>{money(period.activity.developmentLevy)}<small>{period.levies.development.status}</small></td><td>{money(period.activity.feasibilityLevy)}<small>{period.levies.feasibility.status.replaceAll("_", " ")}</small></td><td>{money(period.activity.normalLoanRepayment)}</td><td>{money(period.activity.compassionLoanRepayment)}</td><td>{money(period.activity.internalBusinessRepayment)}</td><td>Ord {money(period.closingBalances.ordinarySavings)}<small>Iléya or Ramadan Savings {money(period.closingBalances.targetSavings)} · Shares {money(period.closingBalances.shareCapital)}</small></td><td>{money(period.outstandingObligations.total)}<small>Business {money(period.outstandingObligations.internalBusiness)} · Loans {money(period.outstandingObligations.normalLoan + period.outstandingObligations.compassionLoan)} · Levy {money(period.outstandingObligations.developmentLevy)}</small></td></tr>)}
                </tbody></table>{result.data.history.periods.length === 0 && <div className="empty-state">No ledger periods found for this member.</div>}</div>
            </> : result.data.report === "member_loan_portfolio" ? <>
                <div className="business-price-grid">
                    <div><span>Accounts</span><strong>{result.data.summary.accountCount}</strong></div>
                    <div><span>Open accounts</span><strong>{result.data.summary.openAccountCount}</strong></div>
                    <div><span>Principal</span><strong>{money(result.data.summary.principalAmount)}</strong></div>
                    <div><span>Total repaid</span><strong>{money(result.data.summary.totalPaid)}</strong></div>
                    <div><span>Outstanding</span><strong>{money(result.data.summary.outstandingBalance)}</strong></div>
                    <div><span>Overdue</span><strong>{money(result.data.summary.overdueAmount)}</strong></div>
                    <div><span>Accounts in arrears</span><strong>{result.data.summary.accountsInArrears}</strong></div>
                </div>
                <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Loan</th><th>Member</th><th>Product</th><th>Principal</th><th>Repaid</th><th>Outstanding</th><th>Overdue</th><th>Monthly commitments</th><th>Salary usage</th><th>Maturity</th><th>Status</th></tr></thead><tbody>
                    {(result.view === "loan_arrears" ? result.data.arrears : result.data.loans).map((loan) => <tr key={loan.financingId}><td className="receipt-number">{loan.financingNo}</td><td><strong>{loan.memberName}</strong><small>{loan.membershipNo}</small></td><td>{loan.productName}</td><td>{money(loan.principalAmount)}</td><td>{money(loan.totalPaid)}</td><td className="amount-cell">{money(loan.outstandingBalance)}</td><td>{money(loan.overdueAmount)}<small>{loan.overdueInstallmentCount} installment(s)</small></td><td>{money(loan.combinedMonthlyCommitment)}<small>Loan {money(loan.installmentAmount)} + business {money(loan.internalBusinessInstallment)}</small></td><td>{loan.salaryCommitmentPercent === null ? "Salary missing" : `${loan.salaryCommitmentPercent}% of salary`}</td><td>{loan.maturityDate ? String(loan.maturityDate).slice(0, 10) : "—"}</td><td><span className={`status-badge ${loan.overdueAmount > 0 ? "defaulted" : loan.status}`}>{loan.status}</span></td></tr>)}
                </tbody></table>{(result.view === "loan_arrears" ? result.data.arrears : result.data.loans).length === 0 && <div className="empty-state">No matching member-loan accounts found.</div>}</div>
            </> : result.data.report === "internal_business_portfolio" ? <>
                <div className="form-alert loan-success">{result.data.recoveryOrder}</div>
                <div className="business-price-grid">
                    <div><span>Transactions</span><strong>{result.data.summary.transactionCount}</strong></div>
                    <div><span>Open transactions</span><strong>{result.data.summary.openTransactionCount}</strong></div>
                    <div><span>Standard</span><strong>{result.data.summary.standardCount}</strong></div>
                    <div><span>Ramadan Foodstuff</span><strong>{result.data.summary.ramadanCount}</strong></div>
                    <div><span>Ileya Ram</span><strong>{result.data.summary.ileyaCount}</strong></div>
                    <div><span>Cooperative cost</span><strong>{money(result.data.summary.costPrice)}</strong></div>
                    <div><span>Fixed profit</span><strong>{money(result.data.summary.profitAmount)}</strong></div>
                    <div><span>Total repaid</span><strong>{money(result.data.summary.totalPaid)}</strong></div>
                    <div><span>Outstanding</span><strong>{money(result.data.summary.outstandingBalance)}</strong></div>
                    <div><span>Overdue</span><strong>{money(result.data.summary.overdueAmount)}</strong></div>
                </div>
                <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Business</th><th>Member</th><th>Product</th><th>Item</th><th>Cost</th><th>Profit</th><th>Outstanding</th><th>Overdue</th><th>Monthly commitments</th><th>Salary usage</th><th>Maturity</th><th>Status</th></tr></thead><tbody>
                    {(result.view === "internal_arrears" ? result.data.arrears : result.data.businesses).map((business) => <tr key={business.businessId}><td className="receipt-number">{business.businessNo}</td><td><strong>{business.memberName}</strong><small>{business.membershipNo}</small></td><td>{business.productName}<small>{business.profitPercent}% fixed profit</small></td><td>{business.itemDescription}</td><td>{money(business.costPrice)}</td><td>{money(business.profitAmount)}</td><td className="amount-cell">{money(business.outstandingBalance)}</td><td>{money(business.overdueAmount)}<small>{business.overdueInstallmentCount} installment(s)</small></td><td>{money(business.combinedMonthlyCommitment)}<small>All Internal Business {money(business.totalInternalBusinessInstallment)} + loans {money(business.loanInstallment)}</small></td><td>{business.salaryCommitmentPercent === null ? "Salary missing" : `${business.salaryCommitmentPercent}% of salary`}</td><td>{business.maturityDate ? String(business.maturityDate).slice(0, 10) : "—"}</td><td><span className={`status-badge ${business.overdueAmount > 0 ? "defaulted" : business.status}`}>{business.status}</span></td></tr>)}
                </tbody></table>{(result.view === "internal_arrears" ? result.data.arrears : result.data.businesses).length === 0 && <div className="empty-state">No matching Internal Business transactions found.</div>}</div>
            </> : result.data.report === "external_business_portfolio" ? <>
                {!result.data.contactRefereeSchemaReady && <div className="form-alert error">External contact/referee migration 003 is pending database-administrator permission. Portfolio and conduct data remain available, but contact/referee columns are not yet populated.</div>}
                <div className="business-price-grid">
                    <div><span>Transactions</span><strong>{result.data.summary.transactionCount}</strong></div>
                    <div><span>Selling value</span><strong>{money(result.data.summary.sellingPrice)}</strong></div>
                    <div><span>Total repaid</span><strong>{money(result.data.summary.totalPaid)}</strong></div>
                    <div><span>Outstanding</span><strong>{money(result.data.summary.outstandingBalance)}</strong></div>
                    <div><span>Overdue</span><strong>{money(result.data.summary.overdueAmount)}</strong></div>
                    <div><span>Customers in arrears</span><strong>{result.data.summary.customersInArrears}</strong></div>
                    <div><span>High risk</span><strong>{result.data.summary.highRisk}</strong></div>
                    <div><span>Enhanced review</span><strong>{result.data.summary.enhancedReview}</strong></div>
                </div>
                <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Business</th><th>Customer</th><th>Contact / referee</th><th>Item</th><th>Selling value</th><th>Repaid</th><th>Outstanding</th><th>Overdue</th><th>Conduct</th><th>On-time rate</th><th>Maturity</th><th>Status</th></tr></thead><tbody>
                    {(result.view === "external_arrears" ? result.data.arrears : result.data.businesses).map((business) => <tr key={business.businessId}><td className="receipt-number">{business.businessNo}</td><td><strong>{business.customerName}</strong><small>{business.customerNo} · {business.phone}</small></td><td>{business.contactPersonName || "—"}<small>{business.contactPersonPhone || business.contactPersonEmail || "Contact pending"}</small><small>Referee: {business.refereeName || "—"} {business.refereePhone ? `· ${business.refereePhone}` : ""}</small></td><td>{business.itemDescription}</td><td>{money(business.sellingPrice)}</td><td>{money(business.totalPaid)}</td><td className="amount-cell">{money(business.outstandingBalance)}</td><td>{money(business.overdueAmount)}<small>{business.overdueInstallmentCount} installment(s)</small></td><td><span className={`status-badge ${business.riskProfile.reviewLevel === "high_risk_review" ? "defaulted" : business.riskProfile.reviewLevel === "satisfactory_returning_customer" ? "active" : "pending"}`}>{business.riskProfile.reviewLevel.replaceAll("_", " ")}</span><small>{business.riskProfile.recommendation}</small></td><td>{business.riskProfile.onTimePaymentRate === null ? "No paid history" : `${business.riskProfile.onTimePaymentRate}%`}</td><td>{business.maturityDate ? String(business.maturityDate).slice(0, 10) : "—"}</td><td><span className={`status-badge ${business.overdueAmount > 0 ? "defaulted" : business.status}`}>{business.status}</span></td></tr>)}
                </tbody></table>{(result.view === "external_arrears" ? result.data.arrears : result.data.businesses).length === 0 && <div className="empty-state">No matching External Business transactions found.</div>}</div>
            </> : result.data.complianceSummary ? <>
                <div className="business-price-grid">
                    <div><span>Normal applications</span><strong>{result.data.complianceSummary.total}</strong></div>
                    <div><span>Missing statements</span><strong>{result.data.complianceSummary.missing_statements}</strong></div>
                    <div><span>Awaiting review</span><strong>{result.data.complianceSummary.awaiting_review}</strong></div>
                    <div><span>Outdated reviews</span><strong>{result.data.complianceSummary.review_outdated}</strong></div>
                    <div><span>Cleared</span><strong>{result.data.complianceSummary.cleared}</strong></div>
                    <div><span>Blocked / referred</span><strong>{result.data.complianceSummary.blocked}</strong></div>
                </div>
                <div className="table-wrapper"><table className="dashboard-table"><thead><tr><th>Application</th><th>Member</th><th>Amount</th><th>Tenure</th><th>Evidence</th><th>Recommendation</th><th>Application status</th></tr></thead><tbody>
                    {result.data.applications.filter((application) => application.productCode === "QH-001").map((application) => <tr key={application.applicationId}><td className="receipt-number">{application.applicationNo}</td><td><strong>{application.memberName}</strong><small>{application.membershipNo}</small></td><td className="amount-cell">{money(application.requestedAmount)}</td><td>{application.requestedTenureMonths} months</td><td><span className={`status-badge ${application.compliance.status === "cleared" ? "active" : application.compliance.status === "blocked" ? "defaulted" : "pending"}`}>{complianceText(application)}</span></td><td>{application.compliance.recommendation?.replaceAll("_", " ") || "—"}</td><td><span className={`status-badge ${application.status}`}>{application.status}</span></td></tr>)}
                </tbody></table>{result.data.complianceSummary.total === 0 && <div className="empty-state">No normal-loan applications found.</div>}</div>
            </> : <pre>{JSON.stringify(result.data, null, 2)}</pre>}
        </div>}
    </DashboardLayout>;
}

export default Reports;
