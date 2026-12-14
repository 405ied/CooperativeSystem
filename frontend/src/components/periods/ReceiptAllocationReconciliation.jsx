import { isReceiptClosureReady } from "../../utils/receiptClosureReadiness";
import "./ReceiptAllocationReconciliation.css";

import { formatAllocationMoney } from "../../utils/allocationMoney";

function Metric({ label, value, warning = false }) {
    return (
        <div className={warning ? "allocation-metric warning" : "allocation-metric"}>
            <span>{label}</span>
            <strong>{value ?? "Unavailable"}</strong>
        </div>
    );
}

export default function ReceiptAllocationReconciliation({ readiness }) {
    if (!readiness || typeof readiness.ready !== "boolean") {
        return (
            <section className="dashboard-panel receipt-reconciliation">
                <h3>Receipt Allocation Reconciliation</h3>
                <div className="allocation-notice warning">
                    Individual receipt reconciliation data is unavailable.
                    Refresh the period details before relying on closure readiness.
                </div>
            </section>
        );
    }

    const balanced = isReceiptClosureReady(readiness);
    const hasExceptions = Number(readiness.unbalancedReceiptCount) > 0;
    const inconsistent = readiness.ready === true && !balanced;

    return (
        <section className="dashboard-panel receipt-reconciliation">
            <div className="panel-header">
                <div>
                    <span className="section-eyebrow">Accounting control</span>
                    <h3>Receipt Allocation Reconciliation</h3>
                </div>
                <span className={`period-readiness ${balanced ? "ready" : "blocked"}`}>
                    {balanced ? "Balanced" : "Unbalanced"}
                </span>
            </div>

            <p className="allocation-explanation">
                Each posted receipt must be fully allocated.
                A zero net difference alone does not establish reconciliation.
            </p>

            <div className="allocation-section-label">Receipt verification</div>

            <div className="allocation-metrics-grid">
                <Metric label="Posted receipts" value={readiness.postedReceiptCount} />
                <Metric label="Balanced receipts" value={readiness.balancedReceiptCount} />
                <Metric label="Unbalanced receipts" value={readiness.unbalancedReceiptCount} warning={hasExceptions} />
                <Metric label="Under-allocated" value={readiness.underAllocatedCount} warning={Number(readiness.underAllocatedCount) > 0} />
                <Metric label="Over-allocated" value={readiness.overAllocatedCount} warning={Number(readiness.overAllocatedCount) > 0} />
                <Metric label="Missing allocations" value={readiness.missingAllocationCount} warning={Number(readiness.missingAllocationCount) > 0} />
            </div>

            <div className="allocation-section-label">Financial reconciliation</div>

            <div className="allocation-metrics-grid">
                <Metric label="Total received" value={formatAllocationMoney(readiness.totalReceived)} />
                <Metric label="Total allocated" value={formatAllocationMoney(readiness.totalAllocated)} />
                <Metric label="Net difference" value={formatAllocationMoney(readiness.netDifference)} />
                <Metric label="Total under-allocation" value={formatAllocationMoney(readiness.totalUnderAllocation)} warning={Number(readiness.underAllocatedCount) > 0} />
                <Metric label="Total over-allocation" value={formatAllocationMoney(readiness.totalOverAllocation)} warning={Number(readiness.overAllocatedCount) > 0} />
                <Metric label="Absolute discrepancy" value={formatAllocationMoney(readiness.absoluteDifference)} warning={!balanced} />
            </div>

            <div className={`allocation-notice ${balanced ? "success" : "warning"}`} role="status">
                {balanced
                    ? Number(readiness.postedReceiptCount) === 0
                        ? "No posted receipts require reconciliation in this period."
                        : "All posted receipts are individually balanced."
                    : inconsistent
                        ? "Receipt readiness information is inconsistent. Refresh the selected period before proceeding."
                        : "Unresolved receipt allocation discrepancies prevent period closure."}
            </div>

            <p className="allocation-explanation">
                Missing allocations are included in the under-allocated count.
                This control covers posted receipts only and does not replace
                Treasury reconciliation or other closure requirements.
            </p>
        </section>
    );
}