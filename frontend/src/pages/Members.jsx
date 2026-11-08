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
import { MEMBER_SORT_OPTIONS, sortMembers } from "../utils/memberSorting.mjs";


function Members() {

    const storedUser = JSON.parse(localStorage.getItem("user") || "null");
    const canHarmonizeNumbers = (storedUser?.roles || []).includes("Super Administrator");

    const navigate =
        useNavigate();

    const [sortOrder, setSortOrder] = useState(() => {
        try {
            const saved = localStorage.getItem("memberListSort");
            return MEMBER_SORT_OPTIONS.some(([value]) => value === saved) ? saved : "membership_asc";
        } catch { return "membership_asc"; }
    });
    useEffect(() => { try { localStorage.setItem("memberListSort", sortOrder); } catch { /* Sorting still works when storage is unavailable. */ } }, [sortOrder]);

    const [members, setMembers] =
        useState([]);

    const [search, setSearch] =
        useState("");

    const [searchInput, setSearchInput] =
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

    const [numberingPreview, setNumberingPreview] =
        useState(null);

    const [loadingNumberingPreview, setLoadingNumberingPreview] =
        useState(false);

    const [applyingNumbering, setApplyingNumbering] = useState(false);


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


    const sortedMembers = useMemo(() => sortMembers(members, sortOrder), [members, sortOrder]);

    const filteredMembers =
        useMemo(
            () => {

                const term =
                    search
                        .trim()
                        .toLowerCase();


                if (!term) {
                    return sortedMembers;
                }


                return sortedMembers.filter(
                    (member) => {

                        const text =
                            [
                                member.membership_no,
                                member.membershipNo,

                                member.first_name,
                                member.middle_name,
                                member.last_name,

                                member.firstName,
                                member.middleName,
                                member.lastName,
                                member.memberName,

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
                sortedMembers,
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

    const loadNumberingPreview = async () => {
        setLoadingNumberingPreview(true);
        setError("");
        try {
            const response = await api.get("/members/numbering-preview");
            setNumberingPreview(response.data);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to prepare the membership-number preview.");
        } finally {
            setLoadingNumberingPreview(false);
        }
    };

    const applyNumberingHarmonization = async () => {
        if (!window.confirm("Apply every ready membership-number change? Member portal usernames and linked account numbers will be updated together.")) return;
        setApplyingNumbering(true); setError("");
        try {
            const { data } = await api.post("/members/numbering-harmonization/apply", { confirmation: "HARMONIZE" });
            await loadMembers(); await loadNumberingPreview();
            window.alert(data.message);
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to apply membership-number harmonization.");
        } finally { setApplyingNumbering(false); }
    };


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

                    <form className="members-search-form" onSubmit={(event) => { event.preventDefault(); setSearch(searchInput); }}>
                        <div className="search-box">
                            <input
                                type="search"
                                aria-label="Search members by name or membership number"
                                placeholder="Enter member name or membership number..."
                                value={searchInput}
                                onChange={(event) => setSearchInput(event.target.value)}
                            />
                        </div>
                        <button type="submit" className="primary-button">Search</button>
                        {(search || searchInput) && <button type="button" className="table-action-button" onClick={() => { setSearchInput(""); setSearch(""); }}>Clear</button>}
                    </form>
                    <label className="members-sort-control">
                        <span>Sort members</span>
                        <select aria-label="Sort members" value={sortOrder} onChange={event => setSortOrder(event.target.value)}>
                            {MEMBER_SORT_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                        </select>
                    </label>


                    <button
                        type="button"
                        className="refresh-button"
                        onClick={
                            loadMembers
                        }
                    >
                        Refresh
                    </button>

                    <button
                        type="button"
                        className="table-action-button"
                        onClick={loadNumberingPreview}
                        disabled={loadingNumberingPreview}
                    >
                        {loadingNumberingPreview ? "Preparing..." : "Preview Number Harmonization"}
                    </button>

                </div>

                {numberingPreview && (
                    <div className="dashboard-panel">
                        <div className="panel-header">
                            <div>
                                <span className="section-eyebrow">Preview only</span>
                                <h3>Membership-number harmonization</h3>
                                <p>{numberingPreview.message}</p>
                            </div>
                            <button type="button" className="table-action-button" onClick={() => setNumberingPreview(null)}>Close</button>
                        </div>
                        {canHarmonizeNumbers && numberingPreview.summary.review === 0 && numberingPreview.summary.ready > 0 && (
                            <div className="report-actions"><button type="button" className="primary-button" disabled={applyingNumbering} onClick={applyNumberingHarmonization}>{applyingNumbering ? "Applying..." : "Apply Harmonization"}</button></div>
                        )}
                        <p>
                            Total: {numberingPreview.summary.total} · Ready: {numberingPreview.summary.ready} ·
                            Unchanged: {numberingPreview.summary.unchanged} · Needs review: {numberingPreview.summary.review}
                        </p>
                        <div className="table-wrapper">
                            <table className="dashboard-table">
                                <thead><tr><th>Member</th><th>Joined</th><th>Current</th><th>Proposed</th><th>Status</th></tr></thead>
                                <tbody>{numberingPreview.data.map((row) => (
                                    <tr key={row.memberId}>
                                        <td>{row.memberName}</td><td>{row.joinedDate || "Missing"}</td>
                                        <td>{row.currentMembershipNo}</td><td>{row.proposedMembershipNo || "Review required"}</td>
                                        <td>{row.status}{row.issues.length ? ` — ${row.issues.join(" ")}` : ""}</td>
                                    </tr>
                                ))}</tbody>
                            </table>
                        </div>
                    </div>
                )}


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

                {!loading && !error && <p className="member-search-count" aria-live="polite">
                    {search ? `${filteredMembers.length} member${filteredMembers.length === 1 ? "" : "s"} found for “${search}”` : `${members.length} member${members.length === 1 ? "" : "s"} in the register`}
                </p>}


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
