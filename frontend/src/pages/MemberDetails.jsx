import {
    useEffect,
    useState,
} from "react";

import {
    useNavigate,
    useParams,
} from "react-router-dom";

import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";
import StatCard from "../components/StatCard";


function MemberDetails() {

    const {
        memberId,
    } =
        useParams();

    const navigate =
        useNavigate();


    const [history, setHistory] =
        useState(null);

    const [loading, setLoading] =
        useState(true);

    const [error, setError] =
        useState("");

    const [showEligibilityForm, setShowEligibilityForm] =
        useState(false);

    const [ranks, setRanks] =
        useState([]);

    const [selectedRankId, setSelectedRankId] =
        useState("");

    const [actualSalary, setActualSalary] =
        useState("");

    const [savingEligibility, setSavingEligibility] =
        useState(false);

    const [eligibilityMessage, setEligibilityMessage] =
        useState("");


    const money =
        (value) =>
            `₦${Number(
                value || 0
            ).toLocaleString(
                "en-NG",
                {
                    minimumFractionDigits: 2,
                    maximumFractionDigits: 2,
                }
            )}`;


    const loadMember =
        async () => {

            setLoading(true);
            setError("");

            try {

                const response =
                    await api.get(
                        `/reports/members/${memberId}/account-history`
                    );


                if (
                    !response.data.success
                ) {

                    throw new Error(
                        response.data.message ||
                        "Unable to load member."
                    );
                }


                setHistory(
                    response.data.history
                );

            } catch (error) {

                console.error(
                    "Member detail error:",
                    error
                );


                setError(
                    error.response
                        ?.data
                        ?.message ||
                    error.message ||
                    "Unable to load member."
                );

            } finally {

                setLoading(false);
            }
        };
const loadRanks =
    async () => {

        try {

            const response =
                await api.get(
                    "/members/options/ranks"
                );

            setRanks(
                response.data.ranks || []
            );

        } catch (error) {

            console.error(
                "Rank loading error:",
                error
            );

            setEligibilityMessage(
                error.response?.data?.message ||
                "Unable to load NIS ranks."
            );
        }
    };


const openEligibilityForm =
    async () => {

        setEligibilityMessage("");

        await loadRanks();

       setSelectedRankId(
            history?.member?.rankId || ""
            );

        setActualSalary(
            history?.member?.actualMonthlySalary || ""
        );

        setShowEligibilityForm(true);
    };


const saveEligibility =
    async (event) => {

        event.preventDefault();

        setSavingEligibility(true);
        setEligibilityMessage("");

        try {

            const response =
                await api.patch(
                    `/members/${memberId}/eligibility`,
                    {
                        rankId:
                            Number(
                                selectedRankId
                            ),

                        actualMonthlySalary:
                            actualSalary === ""
                                ? null
                                : Number(
                                    actualSalary
                                ),
                    }
                );

            setEligibilityMessage(
                response.data.message
            );

            setShowEligibilityForm(false);

            await loadMember();

        } catch (error) {

            console.error(
                "Eligibility save error:",
                error
            );

            setEligibilityMessage(
                error.response?.data?.message ||
                "Unable to update member configuration."
            );

        } finally {

            setSavingEligibility(false);
        }
    };

    useEffect(
        () => {
            loadMember();
        },
        [
            memberId,
        ]
    );


    if (
        loading
    ) {
        return (
            <DashboardLayout>
                <div className="page-message">
                    Loading member...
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
                        Unable to load member
                    </h3>

                    <p>
                        {error}
                    </p>

                    <button
                        type="button"
                        onClick={
                            loadMember
                        }
                    >
                        Try Again
                    </button>
                </div>

            </DashboardLayout>
        );
    }


    const member =
        history.member;

    const obligations =
        history.endingObligations;


    const pdfUrl =
        `http://localhost:5000/api/reports/members/${memberId}/account-history/pdf`;


    return (
        <DashboardLayout>

            <div className="page-header">

    <div>

        <button
            type="button"
            className="back-button"
            onClick={
                () =>
                    navigate(
                        "/members"
                    )
            }
        >
            ← Members
        </button>


        <span className="section-eyebrow">
            Member Profile
        </span>


        <h2>
            {member.memberName}
        </h2>


        <p>
            {member.membershipNo}
            {" · "}
            {
                member.rankName ||
                "Rank not assigned"
            }
        </p>

    </div>


    <div className="page-header-actions">

        <button
            type="button"
            className="table-action-button"
            onClick={openEligibilityForm}
        >
            Edit Rank / Salary
        </button>


        <button
            type="button"
            className="primary-button"
            onClick={
                async () => {

                    try {

                        const response =
                            await api.get(
                                `/reports/members/${memberId}/account-history/pdf`,
                                {
                                    responseType:
                                        "blob",
                                }
                            );


                        const url =
                            URL.createObjectURL(
                                response.data
                            );


                        window.open(
                            url,
                            "_blank"
                        );


                        setTimeout(
                            () =>
                                URL.revokeObjectURL(
                                    url
                                ),
                            60000
                        );

                    } catch (error) {

                        console.error(
                            "Account history PDF error:",
                            error
                        );

                        setEligibilityMessage(
                            "Unable to open account history PDF."
                        );
                    }
                }
            }
        >
            Account History PDF
        </button>

    </div>

</div>


{eligibilityMessage && (

    <div className="form-alert">
        {eligibilityMessage}
    </div>

)}


{showEligibilityForm && (

    <form
        className="dashboard-panel eligibility-form"
        onSubmit={saveEligibility}
    >

        <div className="panel-header">

            <div>

                <span className="section-eyebrow">
                    Eligibility Configuration
                </span>

                <h3>
                    Rank and Salary
                </h3>

            </div>

        </div>


        <div className="form-grid">

            <label className="payment-field">

                <span>
                    NIS Rank
                </span>

                <select
                    value={selectedRankId}
                    onChange={
                        event =>
                            setSelectedRankId(
                                event.target.value
                            )
                    }
                    required
                >

                    <option value="">
                        Select rank
                    </option>


                    {ranks.map(
                        rank => (

                            <option
                                key={rank.rankId}
                                value={rank.rankId}
                            >
                                {rank.rankCode}
                                {" · "}
                                {rank.rankName}
                                {" · "}
                                {money(
                                    rank.eligibilitySalary
                                )}
                            </option>

                        )
                    )}

                </select>

            </label>


            <label className="payment-field">

                <span>
                    Actual Monthly Salary
                </span>

                <input
                    type="number"
                    min="1"
                    step="0.01"
                    placeholder="Leave blank to use rank salary"
                    value={actualSalary}
                    onChange={
                        event =>
                            setActualSalary(
                                event.target.value
                            )
                    }
                />

            </label>

        </div>


        <div className="payment-form-actions">

            <button
                type="button"
                className="refresh-button"
                onClick={
                    () =>
                        setShowEligibilityForm(
                            false
                        )
                }
            >
                Cancel
            </button>


            <button
                type="submit"
                className="primary-button"
                disabled={savingEligibility}
            >
                {
                    savingEligibility
                        ? "Saving..."
                        : "Save Configuration"
                }
            </button>

        </div>

    </form>

)}
            <section className="stats-grid">

                <StatCard
                    title="Ordinary Savings"
                    value={
                        money(
                            history
                                .closingBalances
                                .ordinarySavings
                        )
                    }
                    subtitle="Current balance"
                    icon="₦"
                />


                <StatCard
                    title="Target Savings"
                    value={
                        money(
                            history
                                .closingBalances
                                .targetSavings
                        )
                    }
                    subtitle="Current balance"
                    icon="T"
                />


                <StatCard
                    title="Share Capital"
                    value={
                        money(
                            history
                                .closingBalances
                                .shareCapital
                        )
                    }
                    subtitle="Member equity"
                    icon="◆"
                />


                <StatCard
                    title="Total Outstanding"
                    value={
                        money(
                            obligations.total
                        )
                    }
                    subtitle="Loan and business obligations"
                    icon="Σ"
                />

            </section>


            <section className="dashboard-two-column">

                <div className="dashboard-panel">

                    <div className="panel-header">
                        <div>
                            <span className="section-eyebrow">
                                Obligations
                            </span>

                            <h3>
                                Current Outstanding
                            </h3>
                        </div>
                    </div>


                    <div className="allocation-list">

                        <DetailRow
                            label="Normal Loan"
                            value={
                                money(
                                    obligations.normalLoan
                                )
                            }
                        />

                        <DetailRow
                            label="Compassion Loan"
                            value={
                                money(
                                    obligations.compassionLoan
                                )
                            }
                        />

                        <DetailRow
                            label="Internal Business"
                            value={
                                money(
                                    obligations.internalBusiness
                                )
                            }
                        />

                        <DetailRow
                            label="Total Outstanding"
                            value={
                                money(
                                    obligations.total
                                )
                            }
                            strong
                        />

                    </div>

                </div>


                <div className="dashboard-panel">

                    <div className="panel-header">
                        <div>
                            <span className="section-eyebrow">
                                History
                            </span>

                            <h3>
                                Overall Activity
                            </h3>
                        </div>
                    </div>


                    <div className="allocation-list">

                        <DetailRow
                            label="Total Received"
                            value={
                                money(
                                    history
                                        .overallActivity
                                        .totalReceived
                                )
                            }
                        />

                        <DetailRow
                            label="Normal Loan Repaid"
                            value={
                                money(
                                    history
                                        .overallActivity
                                        .normalLoanRepayment
                                )
                            }
                        />

                        <DetailRow
                            label="Internal Business Repaid"
                            value={
                                money(
                                    history
                                        .overallActivity
                                        .internalBusinessRepayment
                                )
                            }
                        />

                        <DetailRow
                            label="Ordinary Savings"
                            value={
                                money(
                                    history
                                        .overallActivity
                                        .ordinarySavings
                                )
                            }
                        />

                        <DetailRow
                            label="Target Savings"
                            value={
                                money(
                                    history
                                        .overallActivity
                                        .targetSavings
                                )
                            }
                        />

                    </div>

                </div>

            </section>


            <section className="dashboard-panel">

                <div className="panel-header">

                    <div>
                        <span className="section-eyebrow">
                            Cooperative History
                        </span>

                        <h3>
                            Period Summary
                        </h3>
                    </div>

                </div>


                <div className="table-wrapper">

                    <table className="dashboard-table">

                        <thead>
                            <tr>
                                <th>Period</th>
                                <th>Status</th>
                                <th>Received</th>
                                <th>Loan Repaid</th>
                                <th>Business Repaid</th>
                                <th>Ordinary Savings</th>
                                <th>Closing Loan</th>
                            </tr>
                        </thead>


                        <tbody>

                            {
                                history.periods.map(
                                    (period) => (

                                        <tr
                                            key={
                                                period.periodId
                                            }
                                        >

                                            <td>
                                                <strong>
                                                    {
                                                        period.periodName
                                                    }
                                                </strong>

                                                <small>
                                                    {
                                                        period.startDate
                                                    }
                                                    {" → "}
                                                    {
                                                        period.endDate
                                                    }
                                                </small>
                                            </td>


                                            <td>
                                                <span
                                                    className={
                                                        `status-badge ${
                                                            period.status
                                                        }`
                                                    }
                                                >
                                                    {
                                                        period.status
                                                    }
                                                </span>
                                            </td>


                                            <td>
                                                {
                                                    money(
                                                        period
                                                            .activity
                                                            .totalReceived
                                                    )
                                                }
                                            </td>


                                            <td>
                                                {
                                                    money(
                                                        period
                                                            .activity
                                                            .normalLoanRepayment
                                                    )
                                                }
                                            </td>


                                            <td>
                                                {
                                                    money(
                                                        period
                                                            .activity
                                                            .internalBusinessRepayment
                                                    )
                                                }
                                            </td>


                                            <td>
                                                {
                                                    money(
                                                        period
                                                            .activity
                                                            .ordinarySavings
                                                    )
                                                }
                                            </td>


                                            <td>
                                                {
                                                    money(
                                                        period
                                                            .outstandingObligations
                                                            .normalLoan
                                                    )
                                                }
                                            </td>

                                        </tr>

                                    )
                                )
                            }

                        </tbody>

                    </table>

                </div>

            </section>

        </DashboardLayout>
    );
}


function DetailRow({
    label,
    value,
    strong = false,
}) {

    return (
        <div className="allocation-row">

            <span>
                {label}
            </span>

            {
                strong
                    ? (
                        <strong>
                            {value}
                        </strong>
                    )
                    : (
                        <span className="detail-value">
                            {value}
                        </span>
                    )
            }

        </div>
    );
}


export default MemberDetails;