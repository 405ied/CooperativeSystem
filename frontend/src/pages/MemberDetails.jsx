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

    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const canManageOpeningBalances = (storedUser?.roles || []).some((role) => ["Super Administrator", "Financial Secretary"].includes(role));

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

    const [profile, setProfile] = useState(null);
    const [profileForm, setProfileForm] = useState(null);
    const [editingProfile, setEditingProfile] = useState(false);
    const [savingProfile, setSavingProfile] = useState(false);
    const [profileMessage, setProfileMessage] = useState("");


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

                try {
                    const profileResponse = await api.get(`/members/${memberId}/profile`);
                    setProfile(profileResponse.data);
                    setProfileForm(profileResponse.data.member);
                } catch (profileError) {
                    if (profileError.response?.status !== 403) throw profileError;
                    setProfile(null);
                }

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

    const updateProfileField = ({ target: { name, value } }) =>
        setProfileForm((current) => ({ ...current, [name]: value }));

    const saveProfile = async (event) => {
        event.preventDefault();
        setSavingProfile(true);
        setProfileMessage("");
        try {
            const { data } = await api.patch(`/members/${memberId}/profile`, profileForm);
            setProfileMessage(data.message);
            const refreshed = await api.get(`/members/${memberId}/profile`);
            setProfile(refreshed.data);
            setProfileForm(refreshed.data.member);
            setEditingProfile(false);
            await loadMember();
        } catch (requestError) {
            setProfileMessage(requestError.response?.data?.message || "Unable to update the member record.");
        } finally {
            setSavingProfile(false);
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
    const currentBalances = history.currentBalances || history.closingBalances;
    const otherOpeningAssets = Number(history.uploadedOpeningBalance?.otherMemberAsset || 0);
    const totalAssets = currentBalances.ordinarySavings + currentBalances.targetSavings + currentBalances.shareCapital + otherOpeningAssets;
    const totalSavings = currentBalances.ordinarySavings + currentBalances.shareCapital;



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

        {canManageOpeningBalances && <button type="button" className="table-action-button" onClick={() => navigate(`/members/${memberId}/opening-balances`)}>
            Opening Balances
        </button>}

        <button type="button" className="primary-button" onClick={() => navigate(`/members/${memberId}/profile`)}>
            Member Profile
        </button>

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

{false && profile && !editingProfile && (
    <div className="dashboard-panel">
        <div className="panel-header">
            <div><span className="section-eyebrow">Official membership record</span><h3>Personal and contact information</h3></div>
            {profile.canEdit && <button type="button" className="table-action-button" onClick={() => setEditingProfile(true)}>Edit Member Information</button>}
        </div>
        {profileMessage && <div className="form-alert">{profileMessage}</div>}
        <div className="business-price-grid">
            <div><span>Membership Number</span><strong>{profile.member.membershipNo}</strong></div>
            <div><span>Service Number</span><strong>{profile.member.serviceNumber || "—"}</strong></div>
            <div><span>Phone / WhatsApp</span><strong>{profile.member.phone || "—"}</strong></div>
            <div><span>Email</span><strong>{profile.member.email || "—"}</strong></div>
            <div><span>Gender</span><strong>{profile.member.gender || "—"}</strong></div>
            <div><span>Date of Birth</span><strong>{profile.member.dateOfBirth || "—"}</strong></div>
            <div><span>First Appointment</span><strong>{profile.member.dateOfFirstAppointment || "—"}</strong></div>
            <div><span>Joined Cooperative</span><strong>{profile.member.joinedDate || "—"}</strong></div>
            <div><span>Command</span><strong>{profile.member.command || "—"}</strong></div>
            <div><span>Residential Address</span><strong>{profile.member.address || "—"}</strong></div>
        </div>
        <div className="panel-header"><div><span className="section-eyebrow">Emergency contact</span><h3>Next of kin</h3></div></div>
        <div className="business-price-grid">
            <div><span>Name</span><strong>{profile.member.nextOfKinName || "—"}</strong></div>
            <div><span>Relationship</span><strong>{profile.member.nextOfKinRelationship || "—"}</strong></div>
            <div><span>Phone</span><strong>{profile.member.nextOfKinPhone || "—"}</strong></div>
            <div><span>Email</span><strong>{profile.member.nextOfKinEmail || "—"}</strong></div>
            <div><span>Address</span><strong>{profile.member.nextOfKinAddress || "—"}</strong></div>
        </div>
    </div>
)}

{false && profile && editingProfile && profileForm && (
    <form className="dashboard-panel" onSubmit={saveProfile}>
        <div className="panel-header">
            <div><span className="section-eyebrow">Membership records</span><h3>Edit Member Information</h3><p>The membership number and financial balances cannot be changed here.</p></div>
        </div>
        {profileMessage && <div className="form-alert">{profileMessage}</div>}
        <div className="form-grid">
            <label className="payment-field"><span>Membership Number</span><input value={profileForm.membershipNo || ""} disabled /></label>
            <label className="payment-field"><span>Service Number *</span><input name="serviceNumber" required value={profileForm.serviceNumber || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>First Name *</span><input name="firstName" required value={profileForm.firstName || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Middle Name</span><input name="middleName" value={profileForm.middleName || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Last Name *</span><input name="lastName" required value={profileForm.lastName || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Phone / WhatsApp *</span><input name="phone" type="tel" required value={profileForm.phone || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Email</span><input name="email" type="email" value={profileForm.email || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Gender *</span><select name="gender" required value={profileForm.gender || ""} onChange={updateProfileField}><option value="">Select gender</option><option value="male">Male</option><option value="female">Female</option></select></label>
            <label className="payment-field"><span>Date of Birth *</span><input name="dateOfBirth" type="date" required value={profileForm.dateOfBirth || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Date of First Appointment *</span><input name="dateOfFirstAppointment" type="date" required value={profileForm.dateOfFirstAppointment || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Date Joined Cooperative</span><input name="joinedDate" type="date" value={profileForm.joinedDate || ""} disabled /><small>Locked because it determines the membership-number year.</small></label>
            <label className="payment-field"><span>Command *</span><input name="command" required value={profileForm.command || ""} onChange={updateProfileField} /></label>
            <label className="payment-field loan-field-full"><span>Residential Address *</span><textarea name="address" rows="3" required value={profileForm.address || ""} onChange={updateProfileField} /></label>
        </div>
        <div className="panel-header"><div><span className="section-eyebrow">Emergency contact</span><h3>Next of kin</h3></div></div>
        <div className="form-grid">
            <label className="payment-field"><span>Name *</span><input name="nextOfKinName" required value={profileForm.nextOfKinName || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Relationship *</span><input name="nextOfKinRelationship" required value={profileForm.nextOfKinRelationship || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Phone *</span><input name="nextOfKinPhone" type="tel" required value={profileForm.nextOfKinPhone || ""} onChange={updateProfileField} /></label>
            <label className="payment-field"><span>Email</span><input name="nextOfKinEmail" type="email" value={profileForm.nextOfKinEmail || ""} onChange={updateProfileField} /></label>
            <label className="payment-field loan-field-full"><span>Address *</span><textarea name="nextOfKinAddress" rows="3" required value={profileForm.nextOfKinAddress || ""} onChange={updateProfileField} /></label>
        </div>
        <div className="payment-form-actions">
            <button type="button" className="table-action-button" disabled={savingProfile} onClick={() => { setProfileForm(profile.member); setEditingProfile(false); setProfileMessage(""); }}>Cancel</button>
            <button type="submit" className="primary-button" disabled={savingProfile}>{savingProfile ? "Saving..." : "Save Member Information"}</button>
        </div>
    </form>
)}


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
                            currentBalances.ordinarySavings
                        )
                    }
                    subtitle="Current balance"
                    icon="₦"
                />

                <StatCard
                    title="Total Savings"
                    value={money(totalSavings)}
                    subtitle="Ordinary savings and share capital"
                    icon="Σ"
                />


                <StatCard
                    title="Iléya or Ramadan Savings"
                    value={
                        money(
                            currentBalances.targetSavings
                        )
                    }
                    subtitle="Current balance"
                    icon="T"
                />


                <StatCard
                    title="Share Capital"
                    value={
                        money(
                            currentBalances.shareCapital
                        )
                    }
                    subtitle="Member equity"
                    icon="◆"
                />


                <StatCard
                    title="Total Liabilities"
                    value={
                        money(
                            obligations.total
                        )
                    }
                    subtitle="Loans, business, levy arrears, and other liabilities"
                    icon="Σ"
                />

                <StatCard
                    title="Total Assets"
                    value={money(totalAssets)}
                    subtitle="Savings, shares, and other assets"
                    icon="A"
                />

            </section>

            {history.uploadedOpeningBalance?.status === "draft" && <div className="form-alert">
                Opening balances dated {history.uploadedOpeningBalance.effectiveDate} are uploaded but pending verification. They are included provisionally in this dashboard.
            </div>}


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
                            label="External Business"
                            value={money(obligations.externalBusiness || 0)}
                        />

                        <DetailRow
                            label="Other Opening Liability"
                            value={money(obligations.otherMemberLiability || 0)}
                        />

                        <DetailRow
                            label="Development Levy Arrears"
                            value={money(obligations.developmentLevy || 0)}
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
                            label="Iléya or Ramadan Savings"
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
