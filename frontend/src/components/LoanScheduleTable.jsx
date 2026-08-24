const money = (value) =>
    new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        minimumFractionDigits: 2,
    }).format(Number(value || 0));

function LoanScheduleTable({ amount, tenureMonths }) {
    const principal = Number(amount || 0);
    const tenure = Number(tenureMonths || 0);

    if (principal <= 0 || tenure <= 0) return null;

    const regular = Math.floor((principal / tenure) * 100) / 100;
    const rows = Array.from({ length: tenure }, (_, index) => ({
        installmentNo: index + 1,
        amount: index === tenure - 1
            ? Number((principal - regular * (tenure - 1)).toFixed(2))
            : regular,
    }));

    return (
        <div className="loan-preview">
            <div className="panel-header">
                <div>
                    <span className="section-eyebrow">Preview</span>
                    <h3>Interest-free repayment schedule</h3>
                </div>
                <strong>{money(principal)}</strong>
            </div>
            <div className="table-wrapper loan-schedule-scroll">
                <table className="dashboard-table">
                    <thead><tr><th>Installment</th><th>Principal due</th><th>Interest</th></tr></thead>
                    <tbody>
                        {rows.map((row) => (
                            <tr key={row.installmentNo}>
                                <td>Month {row.installmentNo}</td>
                                <td className="amount-cell">{money(row.amount)}</td>
                                <td>{money(0)}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}

export default LoanScheduleTable;
