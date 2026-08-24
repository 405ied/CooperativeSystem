import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const money = (value) => new Intl.NumberFormat("en-NG", {
    style: "currency",
    currency: "NGN",
    minimumFractionDigits: 2,
}).format(Number(value || 0));

const date = (value) => value
    ? new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" }).format(new Date(value))
    : "—";

function LoanDetails() {
    const { financingId } = useParams();
    const navigate = useNavigate();
    const [loan, setLoan] = useState(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [message, setMessage] = useState("");
    const [paymentOptions, setPaymentOptions] = useState({ paymentMethods: [], bankAccounts: [] });
    const [disbursing, setDisbursing] = useState(false);
    const [disbursement, setDisbursement] = useState({
        paymentMethodId: "",
        bankAccountId: "",
        disbursementDate: "",
        paymentReference: "",
    });

    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const canDisburse = (storedUser?.roles || []).some((role) =>
        ["Super Administrator", "Manager", "Accountant"].includes(role)
    );

    const loadLoan = () => api.get(`/loans/${financingId}`)
        .then(({ data }) => setLoan(data.loan));

    useEffect(() => {
        api.get(`/loans/${financingId}`)
            .then(({ data }) => setLoan(data.loan))
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load loan details."))
            .finally(() => setLoading(false));
    }, [financingId]);

    useEffect(() => {
        if (!canDisburse) return;
        api.get("/collections/payment-options")
            .then(({ data }) => setPaymentOptions(data.paymentOptions || { paymentMethods: [], bankAccounts: [] }))
            .catch(() => {});
    }, [canDisburse]);

    const selectedMethod = paymentOptions.paymentMethods.find((method) =>
        String(method.paymentMethodId) === String(disbursement.paymentMethodId)
    );

    const submitDisbursement = async (event) => {
        event.preventDefault();
        setDisbursing(true);
        setError("");
        setMessage("");
        try {
            const { data } = await api.post(`/loans/${financingId}/disburse`, {
                paymentMethodId: Number(disbursement.paymentMethodId),
                bankAccountId: disbursement.bankAccountId ? Number(disbursement.bankAccountId) : null,
                disbursementDate: disbursement.disbursementDate,
                paymentReference: disbursement.paymentReference.trim() || null,
            });
            setMessage(data.message);
            await loadLoan();
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to disburse the loan.");
        } finally {
            setDisbursing(false);
        }
    };

    return (
        <DashboardLayout>
            <button className="back-button" type="button" onClick={() => navigate("/loans")}>← Back to loans</button>
            {loading && <div className="page-message">Loading loan account...</div>}
            {error && <div className="dashboard-error"><p>{error}</p></div>}
            {message && <div className="form-alert loan-success">{message}</div>}
            {loan && (
                <>
                    <div className="page-header">
                        <div>
                            <span className="section-eyebrow">{loan.productName}</span>
                            <h2>{loan.financingNo}</h2>
                            <p>{loan.membershipNo} — {loan.memberName}</p>
                        </div>
                        <span className={`status-badge ${loan.status}`}>{loan.status}</span>
                    </div>

                    <div className="loan-detail-grid">
                        <div className="stat-card"><p className="stat-title">Principal</p><h3 className="stat-value">{money(loan.principalAmount)}</h3></div>
                        <div className="stat-card"><p className="stat-title">Interest charged</p><h3 className="stat-value">{money(0)}</h3></div>
                        <div className="stat-card"><p className="stat-title">Total paid</p><h3 className="stat-value">{money(loan.totalPaid)}</h3></div>
                        <div className="stat-card"><p className="stat-title">Outstanding</p><h3 className="stat-value">{money(loan.outstandingBalance)}</h3></div>
                    </div>

                    <div className="dashboard-panel loan-account-summary">
                        <div><span>Application</span><strong>{loan.applicationNo}</strong></div>
                        <div><span>Purpose</span><strong>{loan.purpose}</strong></div>
                        <div><span>Monthly installment</span><strong>{money(loan.installmentAmount)}</strong></div>
                        <div><span>Tenure</span><strong>{loan.tenureMonths} months</strong></div>
                        <div><span>First due date</span><strong>{date(loan.firstDueDate)}</strong></div>
                        <div><span>Maturity date</span><strong>{date(loan.maturityDate)}</strong></div>
                    </div>

                    {loan.status === "approved" && canDisburse && (
                        <form className="dashboard-panel loan-disbursement-form" onSubmit={submitDisbursement}>
                            <div className="panel-header">
                                <div><span className="section-eyebrow">Controlled posting</span><h3>Disburse approved principal</h3></div>
                            </div>
                            <p className="loan-form-note">This posts the loan receivable and the matching cash/bank credit. Eligibility is checked again before posting.</p>
                            <div className="form-grid">
                                <label className="payment-field"><span>Payment method</span><select required value={disbursement.paymentMethodId} onChange={(event) => setDisbursement((current) => ({ ...current, paymentMethodId: event.target.value, bankAccountId: "" }))}><option value="">Select method</option>{paymentOptions.paymentMethods.map((method) => <option key={method.paymentMethodId} value={method.paymentMethodId}>{method.name}</option>)}</select></label>
                                <label className="payment-field"><span>Disbursement date</span><input type="date" required value={disbursement.disbursementDate} onChange={(event) => setDisbursement((current) => ({ ...current, disbursementDate: event.target.value }))} /></label>
                                {selectedMethod?.code !== "CASH" && disbursement.paymentMethodId && <label className="payment-field"><span>Cooperative bank account</span><select required value={disbursement.bankAccountId} onChange={(event) => setDisbursement((current) => ({ ...current, bankAccountId: event.target.value }))}><option value="">Select bank</option>{paymentOptions.bankAccounts.map((bank) => <option key={bank.bankAccountId} value={bank.bankAccountId}>{bank.bankName} — {bank.accountNumber}</option>)}</select></label>}
                                <label className="payment-field"><span>{selectedMethod?.code === "CHEQUE" ? "Cheque number" : "Payment reference"}</span><input required={selectedMethod?.code === "CHEQUE"} value={disbursement.paymentReference} onChange={(event) => setDisbursement((current) => ({ ...current, paymentReference: event.target.value }))} /></label>
                            </div>
                            <div className="payment-form-actions"><button className="primary-button large" disabled={disbursing}>{disbursing ? "Posting..." : `Disburse ${money(loan.principalAmount)}`}</button></div>
                        </form>
                    )}

                    <div className="dashboard-panel">
                        <div className="panel-header">
                            <div><span className="section-eyebrow">Repayment</span><h3>Principal-only schedule</h3></div>
                        </div>
                        <div className="table-wrapper">
                            <table className="dashboard-table">
                                <thead><tr><th>No.</th><th>Due date</th><th>Principal</th><th>Interest</th><th>Paid</th><th>Outstanding</th><th>Status</th></tr></thead>
                                <tbody>{loan.installments.map((installment) => (
                                    <tr key={installment.installmentId}>
                                        <td>{installment.installmentNo}</td>
                                        <td>{date(installment.dueDate)}</td>
                                        <td className="amount-cell">{money(installment.principalDue)}</td>
                                        <td>{money(0)}</td>
                                        <td>{money(installment.amountPaid)}</td>
                                        <td className="amount-cell">{money(installment.outstanding)}</td>
                                        <td><span className={`status-badge ${installment.status}`}>{installment.status}</span></td>
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    </div>
                </>
            )}
        </DashboardLayout>
    );
}

export default LoanDetails;
