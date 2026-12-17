import {
    useEffect,
    useState,
} from "react";

import api from "../api/api";

import DashboardLayout from "../layouts/DashboardLayout";
import StatCard from "../components/StatCard";
import RecentReceipts from "../components/RecentReceipts";


function Dashboard() {

    const [dashboard, setDashboard] =
        useState(null);

    const [loading, setLoading] =
        useState(true);

    const [error, setError] =
        useState("");


    const money = (value) =>
        `₦${Number(value || 0).toLocaleString(
            "en-NG",
            {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2,
            }
        )}`;


    const loadDashboard =
        async () => {

            setLoading(true);
            setError("");

            try {

                const response =
                    await api.get(
                        "/dashboard/summary"
                    );


                if (
                    !response.data.success
                ) {
                    throw new Error(
                        response.data.message ||
                        "Unable to load dashboard."
                    );
                }


                setDashboard(
                    response.data.dashboard
                );

            } catch (error) {

                console.error(
                    "Dashboard error:",
                    error
                );


                setError(
                    error.response
                        ?.data
                        ?.message ||
                    error.message ||
                    "Unable to load dashboard."
                );

            } finally {

                setLoading(false);
            }
        };


    useEffect(
        () => {
            loadDashboard();
        },
        []
    );


    if (
        loading
    ) {
        return (
            <DashboardLayout>
                <div className="page-message">
                    Loading dashboard...
                </div>
            </DashboardLayout>
        );
    }


    if (
        error
    ) {
        return (
            <DashboardLayout>

                <div className="dashboard-error">
                    <h3>
                        Unable to load dashboard
                    </h3>

                    <p>
                        {error}
                    </p>

                    <button
                        type="button"
                        onClick={
                            loadDashboard
                        }
                    >
                        Try Again
                    </button>
                </div>

            </DashboardLayout>
        );
    }


    const period =
        dashboard?.periods?.latest;


    return (
        <DashboardLayout>

            <section className="period-banner">

                <div>

                    <span className="section-eyebrow">
                        Latest Cooperative Period
                    </span>

                    <h2>
                        {
                            period?.periodName ||
                            "No cooperative period"
                        }
                    </h2>

                    {period && (
                        <p>
                            {period.startDate}
                            {" "}to{" "}
                            {period.endDate}
                        </p>
                    )}

                </div>


                {period && (
                    <span
                        className={
                            `period-status ${
                                period.status
                            }`
                        }
                    >
                        {period.status}
                    </span>
                )}

            </section>


            <section className="stats-grid">

                <StatCard
                    title="Active Members"
                    value={
                        dashboard
                            .membership
                            .active
                    }
                    subtitle={
                        `${dashboard.membership.total} total members`
                    }
                    icon="♙"
                />


                <StatCard
                    title="Total Savings"
                    value={
                        money(
                            dashboard
                                .memberFunds
                                .totalSavings
                        )
                    }
                    subtitle={
                        `Ordinary ${money(
                            dashboard
                                .memberFunds
                                .ordinarySavings
                        )}`
                    }
                    icon="₦"
                />


                <StatCard
                    title="Share Capital"
                    value={
                        money(
                            dashboard
                                .memberFunds
                                .shareCapital
                        )
                    }
                    subtitle="Member equity"
                    icon="◆"
                />


                <StatCard
                    title="Normal Loans Outstanding"
                    value={
                        money(
                            dashboard
                                .outstandingObligations
                                .normalLoan
                        )
                    }
                    subtitle="Interest-free member loans"
                    icon="◎"
                />


                <StatCard
                    title="Internal Business"
                    value={
                        money(
                            dashboard
                                .outstandingObligations
                                .internalBusiness
                        )
                    }
                    subtitle="Outstanding receivables"
                    icon="▣"
                />


                <StatCard
                    title="External Business"
                    value={dashboard.outstandingObligations.externalBusiness == null
                        ? "Unavailable"
                        : money(dashboard.outstandingObligations.externalBusiness)}
                    subtitle={dashboard.outstandingObligations.externalBusiness == null
                        ? "External breakdown unavailable"
                        : "Customers " + money(dashboard.outstandingObligations.externalCustomers)
                            + " · Member openings " + money(dashboard.outstandingObligations.externalMemberOpening)}
                    icon="▧"
                />

                <StatCard
                    title="Other Member Liabilities"
                    value={money(dashboard.outstandingObligations.otherMemberLiabilities)}
                    subtitle={dashboard.outstandingObligations.externalBusiness == null
                        ? "Includes member external opening balances"
                        : "Other opening liabilities"}
                    icon="◇"
                />


                <StatCard
                    title="Development Levy Arrears"
                    value={
                        money(
                            dashboard
                                .outstandingObligations
                                .developmentLevy
                        )
                    }
                    subtitle={
                        `Paid ${money(
                            dashboard
                                .developmentLevy
                                .paid
                        )}`
                    }
                    icon="!"
                />


                <StatCard
                    title="Period Receipts"
                    value={
                        money(
                            dashboard
                                .currentPeriodActivity
                                .receipts
                                .totalReceived
                        )
                    }
                    subtitle={
                        `${dashboard.currentPeriodActivity.receipts.count} posted receipts`
                    }
                    icon="▤"
                />


                <StatCard
                    title="Total Outstanding"
                    value={
                        money(
                            dashboard
                                .outstandingObligations
                                .total
                        )
                    }
                    subtitle="Loans, business, other member liabilities and levy arrears"
                    icon="Σ"
                />

            </section>


            <section className="dashboard-two-column">

                <div className="dashboard-panel">

                    <div className="panel-header">

                        <div>
                            <span className="section-eyebrow">
                                Current Period
                            </span>

                            <h3>
                                Allocation Summary
                            </h3>
                        </div>

                    </div>


                    <div className="allocation-list">

                        <AllocationRow
                            label="Development Levy"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .developmentLevy
                            }
                            money={money}
                        />


                        <AllocationRow
                            label="Fisebililah/Fine"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .feasibilityLevy
                            }
                            money={money}
                        />


                        <AllocationRow
                            label="Normal Loan"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .normalLoan
                            }
                            money={money}
                        />


                        <AllocationRow
                            label="Compassion Loan"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .compassionLoan
                            }
                            money={money}
                        />


                        <AllocationRow
                            label="External Business repayments"
                            value={dashboard.currentPeriodActivity.allocations.externalBusiness}
                            money={money}
                        />

                        <AllocationRow
                            label="Internal Business"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .internalBusiness
                            }
                            money={money}
                        />


                        <AllocationRow
                            label="Iléya or Ramadan Savings"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .targetSavings
                            }
                            money={money}
                        />


                        <AllocationRow
                            label="Ordinary Savings"
                            value={
                                dashboard
                                    .currentPeriodActivity
                                    .allocations
                                    .ordinarySavings
                            }
                            money={money}
                        />

                    </div>

                </div>


                <div className="dashboard-panel">

                    <div className="panel-header">

                        <div>
                            <span className="section-eyebrow">
                                Collections
                            </span>

                            <h3>
                                Bank Receipts
                            </h3>
                        </div>

                    </div>


                    {
                        dashboard
                            .currentPeriodActivity
                            .bankReceipts
                            .length === 0
                            ? (
                                <div className="empty-state">
                                    No bank receipts.
                                </div>
                            )
                            : (
                                <div className="bank-list">

                                    {
                                        dashboard
                                            .currentPeriodActivity
                                            .bankReceipts
                                            .map(
                                                (
                                                    bank
                                                ) => (

                                                    <div
                                                        className="bank-item"
                                                        key={
                                                            bank.bankAccountId
                                                        }
                                                    >

                                                        <div>

                                                            <strong>
                                                                {
                                                                    bank.bankName
                                                                }
                                                            </strong>

                                                            <span>
                                                                {
                                                                    bank.accountNumber
                                                                }
                                                            </span>

                                                            <small>
                                                                {
                                                                    bank.receiptCount
                                                                }
                                                                {" "}
                                                                receipts
                                                            </small>

                                                        </div>


                                                        <div className="bank-total">

                                                            {
                                                                money(
                                                                    bank.totalReceived
                                                                )
                                                            }

                                                        </div>

                                                    </div>

                                                )
                                            )
                                    }

                                </div>
                            )
                    }

                </div>

            </section>


            <section className="dashboard-panel recent-panel">

                <div className="panel-header">

                    <div>
                        <span className="section-eyebrow">
                            Transactions
                        </span>

                        <h3>
                            Recent Receipts
                        </h3>
                    </div>

                    <button
                        type="button"
                        className="refresh-button"
                        onClick={
                            loadDashboard
                        }
                    >
                        Refresh
                    </button>

                </div>


                <RecentReceipts
                    receipts={
                        dashboard.recentReceipts
                    }
                />

            </section>

        </DashboardLayout>
    );
}


function AllocationRow({
    label,
    value,
    money,
}) {

    return (
        <div className="allocation-row">

            <span>
                {label}
            </span>

            <strong>
                {money(value)}
            </strong>

        </div>
    );
}


export default Dashboard;
