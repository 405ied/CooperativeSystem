import { useState } from "react";
import { formatAllocationMoney } from "../../utils/allocationMoney";
import "./ReceiptExceptionRegister.css";

const PAGE_SIZE = 20;

const ISSUE_LABELS = {
    MISSING_ALLOCATIONS: "Missing allocations",
    UNDER_ALLOCATED: "Under-allocated",
    OVER_ALLOCATED: "Over-allocated",
};

export default function ReceiptExceptionRegister({ readiness }) {
    const [filter, setFilter] = useState("ALL");
    const [page, setPage] = useState(1);

    const exceptions = Array.isArray(readiness?.exceptions)
        ? readiness.exceptions
        : [];

    const filtered = filter === "ALL"
        ? exceptions
        : exceptions.filter((item) => item.issue === filter);

    const pageCount = Math.max(
        1,
        Math.ceil(filtered.length / PAGE_SIZE)
    );

    const currentPage = Math.min(page, pageCount);

    const visible = filtered.slice(
        (currentPage - 1) * PAGE_SIZE,
        currentPage * PAGE_SIZE
    );

    function changeFilter(event) {
        setFilter(event.target.value);
        setPage(1);
    }

    if (
        !readiness ||
        typeof readiness.ready !== "boolean" ||
        !Array.isArray(readiness.exceptions)
    ) {
        return (
            <section className="dashboard-panel receipt-exception-register">
                <h3>Receipt Exception Register</h3>
                <div className="allocation-notice warning">
                    Receipt exception information is unavailable.
                    Refresh the selected period.
                </div>
            </section>
        );
    }

    if (Number(readiness.unbalancedReceiptCount) !== exceptions.length) {
        return (
            <section className="dashboard-panel receipt-exception-register">
                <h3>Receipt Exception Register</h3>
                <div className="allocation-notice warning">
                    The exception register is incomplete.
                    Refresh the period before investigating discrepancies.
                </div>
            </section>
        );
    }

    return (
        <section className="dashboard-panel receipt-exception-register">
            <div className="panel-header">
                <div>
                    <span className="section-eyebrow">
                        Financial investigation
                    </span>
                    <h3>Receipt Exception Register</h3>
                </div>

                <span className={`period-readiness ${exceptions.length ? "blocked" : "ready"}`}>
                    {exceptions.length} unresolved
                </span>
            </div>

            <p className="allocation-explanation">
                Investigate the original receipt and its allocations.
                Differences must be resolved through authorized accounting
                procedures, not by editing this register.
            </p>

            {exceptions.length === 0 ? (
                <div className="allocation-notice success">
                    No individual receipt allocation exceptions were identified.
                </div>
            ) : (
                <>
                    <div className="receipt-exception-toolbar">
                        <label>
                            Exception type
                            <select value={filter} onChange={changeFilter}>
                                <option value="ALL">All exceptions</option>
                                <option value="UNDER_ALLOCATED">Under-allocated</option>
                                <option value="OVER_ALLOCATED">Over-allocated</option>
                                <option value="MISSING_ALLOCATIONS">Missing allocations</option>
                            </select>
                        </label>

                        <span>
                            Showing {visible.length} of {filtered.length} matching exceptions
                        </span>
                    </div>

                    <div className="receipt-exception-table-wrap">
                        <table className="receipt-exception-table">
                            <thead>
                                <tr>
                                    <th>Receipt reference</th>
                                    <th>Receipt date</th>
                                    <th>Received</th>
                                    <th>Allocated</th>
                                    <th>Difference</th>
                                    <th>Allocation entries</th>
                                    <th>Exception</th>
                                </tr>
                            </thead>

                            <tbody>
                                {visible.map((item) => (
                                    <tr key={item.receiptId}>
                                        <td>
                                            <strong>{item.receiptNo}</strong>
                                            <small>ID: {item.receiptId}</small>
                                        </td>
                                        <td>{item.receiptDate}</td>
                                        <td className="amount">
                                            {formatAllocationMoney(item.receivedAmount)}
                                        </td>
                                        <td className="amount">
                                            {formatAllocationMoney(item.allocatedAmount)}
                                        </td>
                                        <td className="amount discrepancy">
                                            {formatAllocationMoney(item.difference)}
                                        </td>
                                        <td>{item.allocationCount}</td>
                                        <td>
                                            <span className="receipt-exception-badge">
                                                {ISSUE_LABELS[item.issue] || "Unclassified exception"}
                                            </span>
                                        </td>
                                    </tr>
                                ))}

                                {visible.length === 0 && (
                                    <tr>
                                        <td colSpan={7}>
                                            No exceptions match the selected filter.
                                        </td>
                                    </tr>
                                )}
                            </tbody>
                        </table>
                    </div>

                    <div className="receipt-exception-pagination">
                        <button
                            type="button"
                            disabled={currentPage <= 1}
                            onClick={() => setPage(currentPage - 1)}
                        >
                            Previous
                        </button>

                        <span>
                            Page {currentPage} of {pageCount}
                        </span>

                        <button
                            type="button"
                            disabled={currentPage >= pageCount}
                            onClick={() => setPage(currentPage + 1)}
                        >
                            Next
                        </button>
                    </div>
                </>
            )}
        </section>
    );
}