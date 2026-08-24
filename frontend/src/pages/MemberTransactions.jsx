import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

const money = (value) => new Intl.NumberFormat("en-NG", { style: "currency", currency: "NGN" }).format(Number(value || 0));

function MemberTransactions() {
    const navigate = useNavigate();
    const [transactions, setTransactions] = useState([]);
    const [selected, setSelected] = useState(null);
    const [loading, setLoading] = useState(true);
    const [detailLoading, setDetailLoading] = useState(false);
    const [error, setError] = useState("");

    const handleError = useCallback((requestError) => {
        if (requestError.response?.status === 401) { navigate("/member/login", { replace: true }); return; }
        setError(requestError.response?.data?.message || "Unable to load your transactions.");
    }, [navigate]);
    useEffect(() => {
        memberApi.get("/transactions").then(({ data }) => setTransactions(data.transactions || []))
            .catch(handleError).finally(() => setLoading(false));
    }, [handleError]);
    const totalReceived = useMemo(() => transactions.filter(item => item.status === "posted").reduce((sum, item) => sum + item.amount, 0), [transactions]);
    const viewReceipt = async (receiptId) => {
        setDetailLoading(true); setError("");
        try { const { data } = await memberApi.get(`/transactions/${receiptId}`); setSelected(data.receipt); }
        catch (requestError) { handleError(requestError); }
        finally { setDetailLoading(false); }
    };
    const download = async (receipt) => {
        try {
            const response = await memberApi.get(`/transactions/${receipt.receiptId}/receipt.pdf`, { responseType: "blob" });
            const url = URL.createObjectURL(response.data); const anchor = document.createElement("a");
            anchor.href = url; anchor.download = `${receipt.receiptNo}.pdf`; anchor.click(); URL.revokeObjectURL(url);
        } catch (requestError) { handleError(requestError); }
    };

    return <div className="member-portal-shell">
        <header className="member-portal-header"><div><p className="member-eyebrow">My account</p><h1>Transactions and receipts</h1><p>Review how every confirmed payment was allocated</p></div><Link className="member-header-link" to="/member/dashboard">Back to dashboard</Link></header>
        <main className="member-portal-main">
            {error && <div className="member-form-error">{error}</div>}
            <section className="member-balance-hero"><span>Total posted receipts</span><strong>{money(totalReceived)}</strong><small>{transactions.filter(item => item.status === "posted").length} receipt(s)</small></section>
            <section className="member-transaction-layout">
                <div className="member-panel"><div><p className="member-eyebrow">History</p><h2>My receipts</h2></div>
                    {loading && <p className="member-empty-state">Loading transactions...</p>}
                    {!loading && !transactions.length && <p className="member-empty-state">No transactions found.</p>}
                    <div className="member-transaction-list">{transactions.map(item => <button type="button" key={item.receiptId} className={selected?.receiptId === item.receiptId ? "selected" : ""} onClick={() => viewReceipt(item.receiptId)}>
                        <span><strong>{item.purpose}</strong><small>{item.receiptNo} · {item.receiptDate}</small></span><span><strong>{money(item.amount)}</strong><small>{item.status}</small></span>
                    </button>)}</div>
                </div>
                <aside className="member-panel member-transaction-detail">
                    {!selected && <p className="member-empty-state">Select a receipt to see its allocation.</p>}
                    {detailLoading && <p className="member-empty-state">Loading receipt...</p>}
                    {selected && !detailLoading && <><div><p className="member-eyebrow">Receipt detail</p><h2>{selected.receiptNo}</h2><p className="member-rule-note">{selected.receiptDate} · {selected.paymentMethod}{selected.externalReference ? ` · ${selected.externalReference}` : ""}</p></div>
                        <div className="member-allocation-list">{selected.allocations.map(item => <div key={item.type}><span>{item.label}</span><strong>{money(item.amount)}</strong></div>)}</div>
                        <div className="member-loan-estimate"><span>Total received</span><strong>{money(selected.amount)}</strong></div>
                        <button type="button" className="member-primary-button" onClick={() => download(selected)}>Download PDF receipt</button></>}
                </aside>
            </section>
        </main>
    </div>;
}

export default MemberTransactions;
