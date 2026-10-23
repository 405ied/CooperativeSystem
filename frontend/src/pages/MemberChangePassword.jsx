import { useState } from "react";
import { useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

function MemberChangePassword() {
    const navigate = useNavigate();
    const [currentPassword, setCurrentPassword] = useState("");
    const [newPassword, setNewPassword] = useState("");
    const [confirmPassword, setConfirmPassword] = useState("");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const submit = async (event) => {
        event.preventDefault();
        setError("");
        if (newPassword !== confirmPassword) {
            setError("The new passwords do not match.");
            return;
        }
        setSubmitting(true);
        try {
            await memberApi.post("/change-password", { currentPassword, newPassword });
            const profile = JSON.parse(localStorage.getItem("memberProfile") || "{}");
            localStorage.setItem("memberProfile", JSON.stringify({ ...profile, mustChangePassword: false }));
            navigate("/member/dashboard", { replace: true });
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to change password.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <main className="member-login-page">
            <section className="member-login-card">
                <div className="member-login-mark"><img src="/cooperative-logo.jpg" alt="NIS Al-Ameen Cooperative logo" /></div>
                <p className="member-eyebrow">Secure your account</p>
                <h1>Choose a private password</h1>
                <p className="member-login-intro">
                    Your surname is only your initial password. Replace it before viewing your financial information.
                </p>
                <form onSubmit={submit} className="member-login-form">
                    <label>
                        Current surname password
                        <input type="password" autoComplete="current-password" value={currentPassword}
                            onChange={(event) => setCurrentPassword(event.target.value)} required />
                    </label>
                    <label>
                        New password
                        <input type="password" autoComplete="new-password" minLength="8" value={newPassword}
                            onChange={(event) => setNewPassword(event.target.value)} required />
                    </label>
                    <label>
                        Confirm new password
                        <input type="password" autoComplete="new-password" minLength="8" value={confirmPassword}
                            onChange={(event) => setConfirmPassword(event.target.value)} required />
                    </label>
                    <p className="member-password-hint">Use at least 8 characters. Do not reuse your surname or membership number.</p>
                    {error && <div className="member-form-error" role="alert">{error}</div>}
                    <button className="member-primary-button" type="submit" disabled={submitting}>
                        {submitting ? "Saving..." : "Save password and continue"}
                    </button>
                </form>
            </section>
        </main>
    );
}

export default MemberChangePassword;
