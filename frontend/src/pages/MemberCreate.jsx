import { useState } from "react";
import { useNavigate } from "react-router-dom";

import api from "../api/api";
import DashboardLayout from "../layouts/DashboardLayout";

const today = new Date().toISOString().slice(0, 10);

const initialForm = {
    membershipNo: "",
    firstName: "",
    middleName: "",
    lastName: "",
    phone: "",
    email: "",
    gender: "",
    dateOfBirth: "",
    address: "",
    occupation: "",
    employer: "",
    joinedDate: today,
};

function MemberCreate() {
    const navigate = useNavigate();
    const [form, setForm] = useState(initialForm);
    const [submitting, setSubmitting] = useState(false);
    const [error, setError] = useState("");

    const update = (event) => {
        const { name, value } = event.target;
        setForm((current) => ({ ...current, [name]: value }));
    };

    const submit = async (event) => {
        event.preventDefault();
        setError("");
        setSubmitting(true);

        try {
            const { data } = await api.post("/members", {
                ...form,
                membershipNo: form.membershipNo.trim(),
                firstName: form.firstName.trim(),
                middleName: form.middleName.trim() || null,
                lastName: form.lastName.trim(),
                phone: form.phone.trim(),
                email: form.email.trim() || null,
                dateOfBirth: form.dateOfBirth || null,
                address: form.address.trim() || null,
                occupation: form.occupation.trim() || null,
                employer: form.employer.trim() || null,
            });

            navigate(`/members/${data.memberId}`);
        } catch (requestError) {
            setError(
                requestError.response?.data?.message ||
                requestError.message ||
                "Unable to register member."
            );
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <DashboardLayout>
            <div className="page-header">
                <div>
                    <span className="section-eyebrow">Membership</span>
                    <h2>Register New Member</h2>
                    <p>Create the member profile and the three standard savings accounts.</p>
                </div>
                <button type="button" className="back-button" onClick={() => navigate("/members")}>← Back to Members</button>
            </div>

            <form className="dashboard-panel" onSubmit={submit}>
                <div className="panel-header">
                    <div>
                        <span className="section-eyebrow">Personal details</span>
                        <h3>Member information</h3>
                    </div>
                </div>

                {error && <div className="dashboard-error" role="alert"><p>{error}</p></div>}

                <div className="form-grid">
                    <label className="payment-field">
                        <span>Membership number *</span>
                        <input name="membershipNo" required value={form.membershipNo} onChange={update} placeholder="e.g. COOP-0046" />
                    </label>
                    <label className="payment-field">
                        <span>Joined date *</span>
                        <input name="joinedDate" type="date" required value={form.joinedDate} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>First name *</span>
                        <input name="firstName" required value={form.firstName} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Middle name</span>
                        <input name="middleName" value={form.middleName} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Surname *</span>
                        <input name="lastName" required value={form.lastName} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Phone number *</span>
                        <input name="phone" type="tel" required value={form.phone} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Email</span>
                        <input name="email" type="email" value={form.email} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Gender</span>
                        <select name="gender" value={form.gender} onChange={update}>
                            <option value="">Not specified</option>
                            <option value="male">Male</option>
                            <option value="female">Female</option>
                            <option value="other">Other</option>
                        </select>
                    </label>
                    <label className="payment-field">
                        <span>Date of birth</span>
                        <input name="dateOfBirth" type="date" value={form.dateOfBirth} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Occupation</span>
                        <input name="occupation" value={form.occupation} onChange={update} />
                    </label>
                    <label className="payment-field">
                        <span>Employer (optional)</span>
                        <input name="employer" value={form.employer} onChange={update} />
                    </label>
                    <label className="payment-field loan-field-full">
                        <span>Residential address</span>
                        <textarea name="address" rows="3" value={form.address} onChange={update} />
                    </label>
                </div>

                <div className="payment-form-actions">
                    <button type="button" className="table-action-button" onClick={() => navigate("/members")} disabled={submitting}>Cancel</button>
                    <button type="submit" className="primary-button large" disabled={submitting}>
                        {submitting ? "Registering..." : "Register Member"}
                    </button>
                </div>
            </form>
        </DashboardLayout>
    );
}

export default MemberCreate;
