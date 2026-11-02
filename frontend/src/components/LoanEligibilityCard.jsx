const money = (value) =>
    new Intl.NumberFormat("en-NG", {
        style: "currency",
        currency: "NGN",
        minimumFractionDigits: 2,
    }).format(Number(value || 0));

function LoanEligibilityCard({ eligibility, loading }) {
    if (loading) {
        return <div className="dashboard-panel page-message">Loading eligibility...</div>;
    }

    if (!eligibility) {
        return (
            <div className="dashboard-panel loan-empty-card">
                Select a member to review savings and salary affordability before applying.
            </div>
        );
    }

    return (
        <div className="dashboard-panel">
            <div className="panel-header">
                <div>
                    <span className="section-eyebrow">Eligibility</span>
                    <h3>{eligibility.memberName}</h3>
                </div>
                <span className="status-badge active">Active</span>
            </div>

            <div className="loan-metric-list">
                {eligibility.retirementEligibility && <>
                    <div><span>Estimated mandatory retirement</span><strong>{eligibility.retirementEligibility.retirementDate || "Date details required"}</strong></div>
                    {!eligibility.retirementEligibility.canApplyForLoans && <div className="form-alert error loan-field-full">{eligibility.retirementEligibility.message || "New loans are unavailable within 18 months of mandatory retirement."}</div>}
                </>}
                <div><span>{eligibility.salary?.isSpecialMember ? "DSI eligibility salary cap" : "Applicable monthly salary"}</span><strong>{money(eligibility.salary?.salaryUsedForEligibility)}</strong></div>
                <div><span>{eligibility.salaryCapPercent}% deduction ceiling</span><strong>{money(eligibility.monthlyRepaymentCap)}</strong></div>
                <div><span>Current loan deductions</span><strong>{money(eligibility.obligations?.loanMonthly)}</strong></div>
                <div><span>Current business deductions</span><strong>{money(eligibility.obligations?.internalBusinessMonthly)}</strong></div>
                <div className="loan-metric-highlight"><span>Available monthly capacity</span><strong>{money(eligibility.availableMonthlyCapacity)}</strong></div>
                <div><span>Ordinary savings</span><strong>{money(eligibility.ordinarySavings)}</strong></div>
                <div><span>Shares and capital</span><strong>{money(eligibility.shareCapital)}</strong></div>
                <div><span>Qualifying savings + shares</span><strong>{money(eligibility.qualifyingSavingsAndShares)}</strong></div>
                <div><span>Normal loan cap (2× savings + shares)</span><strong>{money(eligibility.maximumNormalLoanBySavings)}</strong></div>
                <div><span>Existing normal-loan principal</span><strong>{money(eligibility.existingNormalLoanOutstanding)}</strong></div>
                <div className="loan-metric-highlight"><span>Maximum additional normal loan</span><strong>{money(eligibility.maximumAdditionalNormalLoan ?? eligibility.maximumNormalLoanBySavings)}</strong></div>
                {eligibility.initialNormalLoan && (
                    <div><span>Additional-loan maturity deadline</span><strong>{String(eligibility.initialNormalLoan.maturityDate).slice(0, 10)}</strong></div>
                )}
            </div>
        </div>
    );
}

export default LoanEligibilityCard;
