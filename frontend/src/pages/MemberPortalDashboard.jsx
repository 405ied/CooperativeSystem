import { useCallback, useEffect, useMemo, useState } from "react";
import { useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

const money = (value) => `₦${Number(value || 0).toLocaleString("en-NG", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
})}`;

function MemberPortalDashboard() {
    const navigate = useNavigate();
    const [portal, setPortal] = useState(null);
    const [loanApplications, setLoanApplications] = useState([]);
    const [businessApplications, setBusinessApplications] = useState([]);
    const [pendingGuarantees, setPendingGuarantees] = useState(0);
    const [profilePhotoUrl, setProfilePhotoUrl] = useState("");
    const [photoBusy, setPhotoBusy] = useState(false);
    const [photoMessage, setPhotoMessage] = useState("");
    const [error, setError] = useState("");
    const [loading, setLoading] = useState(true);

    const load = useCallback(async () => {
        setLoading(true);
        setError("");
        try {
            const [portalResponse, loanResponse, businessResponse, guaranteesResponse] = await Promise.all([
                memberApi.get("/me"),
                memberApi.get("/loans/applications"),
                memberApi.get("/business/applications"),
                memberApi.get("/guarantees"),
            ]);
            setPortal(portalResponse.data.portal);
            setLoanApplications(loanResponse.data.applications || []);
            setBusinessApplications(businessResponse.data.applications || []);
            setPendingGuarantees((guaranteesResponse.data.guarantees || []).filter(item => item.status === "pending").length);
            if (portalResponse.data.portal.profile.hasProfilePhoto) {
                try {
                    const photoResponse = await memberApi.get("/profile/photo", { responseType: "blob" });
                    const nextUrl = URL.createObjectURL(photoResponse.data);
                    setProfilePhotoUrl((current) => { if (current) URL.revokeObjectURL(current); return nextUrl; });
                } catch { setProfilePhotoUrl(""); }
            } else setProfilePhotoUrl("");
        } catch (requestError) {
            if (requestError.response?.data?.code === "PASSWORD_CHANGE_REQUIRED") {
                navigate("/member/change-password", { replace: true });
                return;
            }
            if (requestError.response?.status === 401) {
                navigate("/member/login", { replace: true });
                return;
            }
            setError(requestError.response?.data?.message || "Unable to load your dashboard.");
        } finally {
            setLoading(false);
        }
    }, [navigate]);

    useEffect(() => { load(); }, [load]);

    const totals = useMemo(() => {
        const result = { savings: 0, target: 0, shares: 0 };
        for (const account of portal?.accounts || []) {
            if (account.category === "savings") result.savings += account.balance;
            if (account.category === "target_savings") result.target += account.balance;
            if (account.category === "share_capital") result.shares += account.balance;
        }
        const opening = portal?.openingBalances || {};
        if (opening.status === "draft") {
            result.savings += Number(opening.ordinarySavings || 0);
            result.target += Number(opening.targetSavings || 0);
            result.shares += Number(opening.shareCapital || 0);
        }
        const loans = Number(portal?.financing?.outstanding || 0)
            + Number(opening.normalLoanOutstanding || 0)
            + Number(opening.compassionLoanOutstanding || 0);
        const business = Number(portal?.internalBusiness?.outstanding || 0)
            + Number(opening.internalBusinessOutstanding || 0);
        const otherLiabilities = Number(opening.externalBusinessOutstanding || 0)
            + Number(opening.developmentLevyArrears || 0)
            + Number(opening.otherMemberLiability || 0);
        result.otherAssets = Number(opening.otherMemberAsset || 0);
        result.liabilities = loans + business + otherLiabilities;
        result.loans = loans;
        result.business = business;
        result.otherLiabilities = otherLiabilities;
        result.assets = result.savings + result.target + result.shares + result.otherAssets;
        return result;
    }, [portal]);

    const updates = useMemo(() => {
        const loanUpdates = loanApplications.map((application) => ({
            id: `loan-${application.applicationId}`,
            date: application.decisionDate || application.applicationDate,
            category: "Loan",
            title: application.status === "approved" ? "Loan approved" : application.status === "rejected" ? "Loan not approved" : application.status === "under_review" ? "Loan under review" : "Loan application received",
            detail: `${application.applicationNo} · ${money(application.approvedAmount ?? application.requestedAmount)}`,
            status: application.status,
            path: "/member/loans",
        }));
        const businessUpdates = businessApplications.map((application) => ({
            id: `business-${application.businessId}`,
            date: application.transactionDate,
            category: "Business",
            title: application.status === "active" ? "Business request activated" : application.status === "approved" ? "Business request approved" : application.status === "fully_paid" ? "Business account fully paid" : application.status === "pending" ? "Business request received" : "Business request updated",
            detail: `${application.businessNo} · ${money(application.sellingPrice)}`,
            status: application.status,
            path: "/member/business",
        }));
        return [...loanUpdates, ...businessUpdates]
            .sort((left, right) => String(right.date || "").localeCompare(String(left.date || "")))
            .slice(0, 6);
    }, [businessApplications, loanApplications]);

    const logout = () => {
        localStorage.removeItem("memberToken");
        localStorage.removeItem("memberProfile");
        navigate("/member/login", { replace: true });
    };

    const preparePassportPhoto = async (file) => {
        if (file.size <= 350 * 1024 || typeof createImageBitmap !== "function") return file;
        let bitmap;
        try {
            bitmap = await createImageBitmap(file);
            const maxDimension = 640;
            const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
            const canvas = document.createElement("canvas");
            canvas.width = Math.max(1, Math.round(bitmap.width * scale));
            canvas.height = Math.max(1, Math.round(bitmap.height * scale));
            const context = canvas.getContext("2d");
            if (!context) return file;
            context.fillStyle = "#fff";
            context.fillRect(0, 0, canvas.width, canvas.height);
            context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
            const compressed = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82));
            if (!compressed || compressed.size >= file.size) return file;
            const baseName = file.name.replace(/\.[^.]+$/, "") || "passport-photo";
            return new File([compressed], `${baseName}.jpg`, { type: "image/jpeg", lastModified: Date.now() });
        } catch {
            return file;
        } finally {
            bitmap?.close?.();
        }
    };

    const uploadProfilePhoto = async (file) => {
        if (!file) return;
        setPhotoBusy(true); setError(""); setPhotoMessage("");
        try {
            const body = new FormData();
            body.append("photo", await preparePassportPhoto(file));
            const { data } = await memberApi.post("/profile/photo", body);
            setPhotoMessage(data.message);
            await load();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to update your profile photo.");
        } finally { setPhotoBusy(false); }
    };

    if (loading) return <div className="member-page-state">Loading your cooperative account...</div>;
    if (error) return (
        <div className="member-page-state">
            <h1>We could not load your account</h1>
            <p>{error}</p>
            <button className="member-primary-button" onClick={load}>Try again</button>
        </div>
    );

    return (
        <div className="member-portal-shell">
            <header className="member-portal-header">
                <div>
                    <p className="member-eyebrow">My cooperative</p>
                    <h1>Hello, {portal.profile.fullName.split(" ")[0]}</h1>
                    <p>{portal.profile.membershipNo} · {portal.profile.status}</p>
                </div>
                <button className="member-logout-button" onClick={logout}>Sign out</button>
            </header>

            <main className="member-portal-main">
                <section className="member-panel member-profile-panel">
                    <div className="member-profile-heading">
                        <label className={`member-profile-photo member-profile-photo-control ${photoBusy ? "busy" : ""}`} title={profilePhotoUrl ? "Replace passport photograph" : "Upload passport photograph"}>
                            {profilePhotoUrl
                                ? <img src={profilePhotoUrl} alt={`${portal.profile.fullName} passport`} />
                                : <span>{portal.profile.fullName.split(" ").map((part) => part[0]).slice(0, 2).join("")}</span>}
                            <input type="file" accept="image/jpeg,image/png" disabled={photoBusy}
                                aria-label={profilePhotoUrl ? "Replace passport photograph" : "Upload passport photograph"}
                                onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; uploadProfilePhoto(file); }} />
                            <small>{photoBusy ? "Uploading..." : profilePhotoUrl ? "Change" : "Add photo"}</small>
                        </label>
                        <div><p className="member-eyebrow">Personal page</p><h2>My profile</h2><p>{portal.profile.membershipNo} · {portal.profile.rank || "Immigration officer"}</p></div>
                    </div>
                    {photoMessage && <div className="member-form-success">{photoMessage}</div>}
                    <dl>
                        <div><dt>Full name</dt><dd>{portal.profile.fullName}</dd></div>
                        <div><dt>Rank</dt><dd>{portal.profile.rank || "Not assigned"}</dd></div>
                        <div><dt>Phone</dt><dd>{portal.profile.phone}</dd></div>
                        <div><dt>Email</dt><dd>{portal.profile.email || "Not provided"}</dd></div>
                        <div><dt>Joined</dt><dd>{portal.profile.joinedDate?.slice(0, 10)}</dd></div>
                    </dl>
                </section>

                <section className="member-balance-hero">
                    <span>Total savings</span>
                    <strong>{money(totals.savings + totals.shares)}</strong>
                    <small>Ordinary savings and share capital</small>
                </section>

                <section className="member-summary-grid" aria-label="Account summary">
                    <article><span>Ordinary savings</span><strong>{money(totals.savings)}</strong></article>
                    <article><span>Iléya or Ramadan Savings</span><strong>{money(totals.target)}</strong></article>
                    <article><span>Share capital</span><strong>{money(totals.shares)}</strong></article>
                    <article><span>Total savings</span><strong>{money(totals.savings + totals.shares)}</strong><small>Ordinary savings and share capital</small></article>
                    <article><span>Total assets</span><strong>{money(totals.assets)}</strong><small>Includes other opening assets</small></article>
                    <article><span>Loan liabilities</span><strong>{money(totals.loans)}</strong><small>{portal.financing.count} active account(s) plus posted opening balances</small></article>
                    <article><span>Business liabilities</span><strong>{money(totals.business)}</strong><small>{portal.internalBusiness.count} active account(s) plus posted opening balance</small></article>
                    <article><span>Other liabilities</span><strong>{money(totals.otherLiabilities)}</strong><small>External business and other opening liabilities</small></article>
                    <article><span>Total liabilities</span><strong>{money(totals.liabilities)}</strong></article>
                </section>
                {portal.openingBalances.status === "draft" && <div className="member-opening-note" role="status">
                    Uploaded opening balances dated {String(portal.openingBalances.effectiveDate).slice(0, 10)} are pending cooperative verification. They are included in this summary as provisional amounts.
                </div>}

                <section className="member-action-panel">
                    <div><p className="member-eyebrow">Requests</p><h2>Self-service applications</h2></div>
                    <div className="member-action-grid">
                        <button type="button" onClick={() => navigate("/member/loans?type=additional")}><span>Apply for additional loan</span><small>Keep the original loan maturity date</small></button>
                        <button type="button" onClick={() => navigate("/member/loans")}><span>Apply for a loan</span><small>Submit and track your request</small></button>
                        <button type="button" onClick={() => navigate("/member/business")}><span>Request a business</span><small>Submit and track cooperative goods</small></button>
                        <button type="button" onClick={() => navigate("/member/contribution")}><span>Set contribution sharing</span><small>Authorize your monthly allocation</small></button>
                        <button type="button" onClick={() => navigate("/member/transactions")}><span>My transactions</span><small>View allocations and download receipts</small></button>
                        <button type="button" onClick={() => navigate("/member/requests")}><span>Savings and membership requests</span><small>Request seasonal savings or retirement/exit review</small></button>
                        <button type="button" onClick={() => navigate("/member/guarantees")}><span>Guarantee requests{pendingGuarantees ? ` (${pendingGuarantees} new)` : ""}</span><small>Accept or decline requests securely</small></button>
                        <button type="button" onClick={() => navigate("/member/security-pin")}><span>Transaction PIN</span><small>Set or change your authorization PIN</small></button>
                    </div>
                </section>

                <section className="member-panel">
                    <div className="member-section-heading"><div><p className="member-eyebrow">Updates</p><h2>Request activity</h2></div><button type="button" className="member-inline-button" onClick={load}>Refresh</button></div>
                    <div className="member-update-list">
                        {updates.length === 0 && <p className="member-empty-state">New loan and Business updates will appear here.</p>}
                        {updates.map((update) => <button type="button" key={update.id} onClick={() => navigate(update.path)}>
                            <span className={`member-update-icon ${update.status}`}>{update.category.slice(0, 1)}</span>
                            <span className="member-update-copy"><strong>{update.title}</strong><small>{update.detail}</small></span>
                            <span className="member-update-date">{update.date ? String(update.date).slice(0, 10) : "View"}</span>
                        </button>)}
                    </div>
                </section>

                <section className="member-panel">
                    <div className="member-section-heading"><div><p className="member-eyebrow">Transactions</p><h2>Recent receipts</h2></div></div>
                    <div className="member-receipt-list">
                        {portal.recentReceipts.length === 0 && <p className="member-empty-state">No receipts found.</p>}
                        {portal.recentReceipts.map((receipt) => (
                            <article key={receipt.receiptNo} className="member-receipt-link" onClick={() => navigate("/member/transactions")}>
                                <div><strong>{receipt.purpose}</strong><span>{receipt.receiptNo} · {receipt.receiptDate}</span></div>
                                <div className="member-receipt-amount"><strong>{money(receipt.amount)}</strong><span>{receipt.status}</span></div>
                            </article>
                        ))}
                    </div>
                </section>

            </main>
        </div>
    );
}

export default MemberPortalDashboard;
