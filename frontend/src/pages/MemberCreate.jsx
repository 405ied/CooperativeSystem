import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";

import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const today = new Date().toISOString().slice(0, 10);
const initialForm = {
    registrationMode: "new", existingMembershipNo: "",
    serviceNumber: "", firstName: "", middleName: "", lastName: "",
    phone: "", email: "", gender: "", dateOfBirth: "", dateOfFirstAppointment: "",
    joinedDate: today, command: "", address: "", rankId: "", actualMonthlySalary: "", specialMember: false,
    nextOfKinName: "", nextOfKinRelationship: "", nextOfKinPhone: "",
    nextOfKinEmail: "", nextOfKinAddress: "",
};

function MemberCreate() {
    const navigate = useNavigate();
    const [form, setForm] = useState(initialForm);
    const [ranks, setRanks] = useState([]);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");
    const joinedYear = /^\d{4}-/.test(form.joinedDate) ? form.joinedDate.slice(2, 4) : "YY";
    const isExistingMember = form.registrationMode === "existing";

    useEffect(() => {
        api.get("/members/options/ranks")
            .then(({ data }) => setRanks(data.ranks || []))
            .catch((requestError) => setError(requestError.response?.data?.message || "Unable to load ranks."));
    }, []);

    const update = ({ target: { name, value } }) => setForm((current) => ({ ...current, [name]: value }));

    const submit = async (event) => {
        event.preventDefault();
        setError("");
        setSubmitting(true);
        try {
            const payload = Object.fromEntries(Object.entries(form).map(([key, value]) => [key, typeof value === "string" ? value.trim() : value]));
            payload.middleName ||= null;
            payload.email ||= null;
            payload.dateOfBirth ||= null;
            payload.nextOfKinEmail ||= null;
            payload.rankId = payload.specialMember ? null : Number(payload.rankId);
            payload.actualMonthlySalary = payload.specialMember ? null : Number(payload.actualMonthlySalary);
            const { data } = await api.post("/members", payload);
            navigate(`/members/${data.memberId}`);
        } catch (requestError) {
            setError(requestError.response?.data?.message || requestError.message || "Unable to register member.");
        } finally {
            setSubmitting(false);
        }
    };

    const field = (label, name, options = {}) => (
        <label className={`payment-field ${options.full ? "loan-field-full" : ""}`}>
            <span>{label}{options.required !== false ? " *" : ""}</span>
            {options.textarea ? (
                <textarea name={name} rows="3" required={options.required !== false} value={form[name]} onChange={update} />
            ) : (
                <input name={name} type={options.type || "text"} required={options.required !== false}
                    min={options.min} step={options.step} placeholder={options.placeholder} value={form[name]} onChange={update} />
            )}
        </label>
    );

    return (
        <DashboardLayout>
            <div className="page-header">
                <div><span className="section-eyebrow">Membership</span><h2>{isExistingMember ? "Register Existing Member" : "Register New Member"}</h2><p>Create the personal, service and next-of-kin record.</p></div>
                <button type="button" className="back-button" onClick={() => navigate("/members")}>← Back to Members</button>
            </div>

            <form className="dashboard-panel" onSubmit={submit}>
                {error && <div className="dashboard-error" role="alert"><p>{error}</p></div>}

                <div className="panel-header"><div><span className="section-eyebrow">Identity</span><h3>Membership and personal details</h3></div></div>
                <div className="form-grid">
                    <label className="payment-field"><span>Registration Type *</span><select name="registrationMode" value={form.registrationMode} onChange={update}><option value="new">New member — generate number</option><option value="existing">Existing member — retain verified number</option></select></label>
                    {isExistingMember ? field("Existing Membership Number", "existingMembershipNo", { placeholder: form.specialMember ? "OS/AS/15/001" : "OS/A/15/015" }) : <div className="payment-field">
                        <span>Membership Number</span>
                        <strong>OS/A/{joinedYear}/NNN</strong>
                        <small>Generated automatically from the joining year and the next continuous cooperative serial.</small>
                    </div>}
                    {isExistingMember && <div className="form-alert loan-field-full">Enter the verified official number. Its YY must match Date Joined. No new joining charges will be created.</div>}
                    {isExistingMember && <label className="payment-field loan-field-full"><span>Membership classification</span><select name="specialMember" value={form.specialMember ? "yes" : "no"} onChange={(event) => setForm((current) => ({ ...current, specialMember: event.target.value === "yes" }))}><option value="no">Standard existing member</option><option value="yes">Special retired member (DSI eligibility cap)</option></select><small>For an executive-approved retired NIS member with a verified outside business. Uses the configured DSI salary for loan eligibility without recording a personal rank or salary.</small></label>}
                    {!form.specialMember && field("Service Number", "serviceNumber")}
                    {field("First Name", "firstName")}
                    {field("Middle Name", "middleName", { required: false })}
                    {field("Last Name", "lastName")}
                    {field("Phone Number (WhatsApp)", "phone", { type: "tel" })}
                    {field("Email Address", "email", { type: "email" })}
                    <label className="payment-field"><span>Gender *</span><select name="gender" required value={form.gender} onChange={update}><option value="">Select gender</option><option value="male">Male</option><option value="female">Female</option></select></label>
                    {field("Date of Birth", "dateOfBirth", { type: "date" })}
                    {!form.specialMember && field("Date of First Appointment", "dateOfFirstAppointment", { type: "date" })}
                    {field("Date Joined Cooperative", "joinedDate", { type: "date" })}
                    {field("Command", "command")}
                    {field("Residential Address", "address", { textarea: true, full: true })}
                </div>

                <div className="panel-header"><div><span className="section-eyebrow">Service configuration</span><h3>Rank and salary</h3></div></div>
                <div className="form-grid">
                    {!form.specialMember && <><label className="payment-field"><span>Rank *</span><select name="rankId" required value={form.rankId} onChange={update}><option value="">Select rank</option>{ranks.map((rank) => <option key={rank.rankId} value={rank.rankId}>{rank.rankCode} · {rank.rankName}</option>)}</select></label>
                    {field("Actual Monthly Salary", "actualMonthlySalary", { type: "number", min: "1", step: "0.01" })}</>}
                    {form.specialMember && <div className="form-alert loan-field-full">Personal rank and salary remain blank. The system applies the configured DSI eligibility salary only when calculating the loan repayment cap.</div>}
                </div>

                <div className="panel-header"><div><span className="section-eyebrow">Emergency contact</span><h3>Next of kin</h3></div></div>
                <div className="form-grid">
                    {field("Next of Kin Name", "nextOfKinName")}
                    {field("Relationship with Next of Kin", "nextOfKinRelationship")}
                    {field("Phone Number of Next of Kin", "nextOfKinPhone", { type: "tel" })}
                    {field("Email Address of Next of Kin", "nextOfKinEmail", { type: "email" })}
                    {field("Address of Next of Kin", "nextOfKinAddress", { textarea: true, full: true })}
                </div>

                <div className="payment-form-actions">
                    <button type="button" className="table-action-button" onClick={() => navigate("/members")} disabled={submitting}>Cancel</button>
                    <button type="submit" className="primary-button large" disabled={submitting}>{submitting ? "Registering..." : "Register Member"}</button>
                </div>
            </form>
        </DashboardLayout>
    );
}

export default MemberCreate;
