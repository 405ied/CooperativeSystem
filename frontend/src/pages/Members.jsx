import {
    useEffect,
    useMemo,
    useState,
} from "react";

import {
    useNavigate,
} from "react-router-dom";

import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";


function Members() {

    const navigate =
        useNavigate();

    const [members, setMembers] =
        useState([]);

    const [search, setSearch] =
        useState("");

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


    const loadMembers =
        async () => {

            setLoading(true);
            setError("");

            try {

                const response =
                    await api.get(
                        "/members"
                    );


                const data =
                    response.data;


                if (
                    !data.success
                ) {
                    throw new Error(
                        data.message ||
                        "Unable to load members."
                    );
                }


                /*
                 * Support either:
                 *
                 * {
                 *   success: true,
                 *   members: [...]
                 * }
                 *
                 * or:
                 *
                 * {
                 *   success: true,
                 *   data: [...]
                 * }
                 */

                setMembers(
                    data.members ||
                    data.data ||
                    []
                );

            } catch (error) {

                console.error(
                    "Members error:",
                    error
                );


                setError(
                    error.response
                        ?.data
                        ?.message ||
                    error.message ||
                    "Unable to load members."
                );

            } finally {

                setLoading(false);
            }
        };


    useEffect(
        () => {
            loadMembers();
        },
        []
    );


    const filteredMembers =
        useMemo(
            () => {

                const term =
                    search
                        .trim()
                        .toLowerCase();


                if (!term) {
                    return members;
                }


                return members.filter(
                    (member) => {

                        const text =
                            [
                                member.membership_no,
                                member.membershipNo,

                                member.first_name,
                                member.last_name,

                                member.firstName,
                                member.lastName,

                                member.rank_code,
                                member.rank_name,

                                member.rankCode,
                                member.rankName,
                            ]
                                .filter(Boolean)
                                .join(" ")
                                .toLowerCase();


                        return text.includes(
                            term
                        );
                    }
                );

            },
            [
                members,
                search,
            ]
        );


    const getMemberName =
        (member) => {

            if (
                member.memberName
            ) {
                return member.memberName;
            }


            return `${member.first_name || member.firstName || ""} ${member.last_name || member.lastName || ""}`.trim();
        };


    const getMembershipNo =
        (member) =>
            member.membership_no ||
            member.membershipNo ||
            "";


    const getMemberId =
        (member) =>
            member.member_id ||
            member.memberId;


    const getRank =
        (member) =>
            member.rank_name ||
            member.rankName ||
            member.rank_code ||
            member.rankCode ||
            "Not assigned";


    const getStatus =
        (member) =>
            member.status ||
            "active";


    return (
        <DashboardLayout>

            <div className="page-header">

                <div>
                    <span className="section-eyebrow">
                        Membership
                    </span>

                    <h2>
                        Members
                    </h2>

                    <p>
                        Search and review cooperative members.
                    </p>
                </div>


                <button
                    type="button"
                    className="primary-button"
                    onClick={() => navigate("/members/new")}
                >
                    + New Member
                </button>

            </div>


            <div className="dashboard-panel">

                <div className="members-toolbar">

                    <div className="search-box">

                        <input
                            type="search"
                            placeholder="Search by membership number, name or rank..."
                            value={search}
                            onChange={
                                (event) =>
                                    setSearch(
                                        event.target.value
                                    )
                            }
                        />

                    </div>


                    <button
                        type="button"
                        className="refresh-button"
                        onClick={
                            loadMembers
                        }
                    >
                        Refresh
                    </button>

                </div>


                {loading && (
                    <div className="page-message">
                        Loading members...
                    </div>
                )}


                {error && (
                    <div className="dashboard-error">
                        <p>{error}</p>

                        <button
                            type="button"
                            onClick={
                                loadMembers
                            }
                        >
                            Try Again
                        </button>
                    </div>
                )}


                {
                    !loading &&
                    !error &&
                    (
                        <div className="table-wrapper">

                            <table className="dashboard-table">

                                <thead>
                                    <tr>
                                        <th>
                                            Membership No.
                                        </th>

                                        <th>
                                            Member
                                        </th>

                                        <th>
                                            Rank
                                        </th>

                                        <th>
                                            Status
                                        </th>

                                        <th>
                                            Action
                                        </th>
                                    </tr>
                                </thead>


                                <tbody>

                                    {
                                        filteredMembers.map(
                                            (member) => (

                                                <tr
                                                    key={
                                                        getMemberId(
                                                            member
                                                        )
                                                    }
                                                >

                                                    <td className="receipt-number">
                                                        {
                                                            getMembershipNo(
                                                                member
                                                            )
                                                        }
                                                    </td>


                                                    <td>
                                                        <strong>
                                                            {
                                                                getMemberName(
                                                                    member
                                                                )
                                                            }
                                                        </strong>
                                                    </td>


                                                    <td>
                                                        {
                                                            getRank(
                                                                member
                                                            )
                                                        }
                                                    </td>


                                                    <td>

                                                        <span
                                                            className={
                                                                `status-badge ${
                                                                    getStatus(
                                                                        member
                                                                    )
                                                                }`
                                                            }
                                                        >
                                                            {
                                                                getStatus(
                                                                    member
                                                                )
                                                            }
                                                        </span>

                                                    </td>


                                                    <td>

                                                        <button
                                                            type="button"
                                                            className="table-action-button"
                                                            onClick={
                                                                () =>
                                                                    navigate(
                                                                        `/members/${getMemberId(
                                                                            member
                                                                        )}`
                                                                    )
                                                            }
                                                        >
                                                            View
                                                        </button>

                                                    </td>

                                                </tr>

                                            )
                                        )
                                    }

                                </tbody>

                            </table>


                            {
                                filteredMembers.length === 0 &&
                                (
                                    <div className="empty-state">
                                        No matching members found.
                                    </div>
                                )
                            }

                        </div>
                    )
                }

            </div>

        </DashboardLayout>
    );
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
                error.response
                    ?.data
                    ?.message ||
                "Unable to load NIS ranks."
            );
        }
    };
    const openEligibilityForm =
    async () => {

        setEligibilityMessage("");

        await loadRanks();

        setSelectedRankId(
            member.rankId || ""
        );

        setActualSalary(
            member.actualMonthlySalary ||
            ""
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
                                )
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
                error.response
                    ?.data
                    ?.message ||
                "Unable to update member configuration."
            );

        } finally {

            setSavingEligibility(false);
        }
    };
}


export default Members;
