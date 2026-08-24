function RecentReceipts({
    receipts = [],
}) {

    const money = (value) =>
        `₦${Number(value || 0).toLocaleString(
            "en-NG",
            {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            }
        )}`;


    if (
        receipts.length === 0
    ) {
        return (
            <div className="empty-state">
                No recent receipts.
            </div>
        );
    }


    return (
        <div className="table-wrapper">

            <table className="dashboard-table">

                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Receipt</th>
                        <th>Member</th>
                        <th>Method</th>
                        <th>Amount</th>
                        <th>Status</th>
                    </tr>
                </thead>

                <tbody>

                    {receipts.map(
                        (receipt) => (

                            <tr
                                key={
                                    receipt.receiptId
                                }
                            >

                                <td>
                                    {
                                        receipt.receiptDate
                                    }
                                </td>

                                <td className="receipt-number">
                                    {
                                        receipt.receiptNo
                                    }
                                </td>

                                <td>
                                    <strong>
                                        {
                                            receipt.memberName
                                        }
                                    </strong>

                                    <small>
                                        {
                                            receipt.memberNo
                                        }
                                    </small>
                                </td>

                                <td>
                                    {
                                        receipt.paymentMethod
                                    }
                                </td>

                                <td className="amount-cell">
                                    {
                                        money(
                                            receipt.amount
                                        )
                                    }
                                </td>

                                <td>
                                    <span
                                        className={
                                            `status-badge ${
                                                receipt.status
                                            }`
                                        }
                                    >
                                        {
                                            receipt.status
                                        }
                                    </span>
                                </td>

                            </tr>

                        )
                    )}

                </tbody>

            </table>

        </div>
    );
}

export default RecentReceipts;