import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import memberApi from "../api/memberApi";

function MemberPortalLogin() {
    const navigate = useNavigate();
    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");
    const [submitting, setSubmitting] = useState(false);

    const submit = async (event) => {
        event.preventDefault();
        setError("");
        setSubmitting(true);
        try {
            const { data } = await memberApi.post("/login", { username, password });
            localStorage.setItem("memberToken", data.token);
            localStorage.setItem("memberProfile", JSON.stringify(data.member));
            navigate(data.member.mustChangePassword ? "/member/change-password" : "/member/dashboard");
        } catch (requestError) {
            setError(requestError.response?.data?.message || "Unable to sign in.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <main className="member-login-page">
            <section className="member-login-card">
                <div className="member-login-mark"><img src="/cooperative-logo.jpg" alt="NIS Al-Ameen Cooperative logo" /></div>
                <p className="member-eyebrow">NIS Al-Ameen Cooperative</p>
                <h1>Welcome, member</h1>
                <p className="member-login-intro">
                    Sign in to view your profile, balances, financing and receipts.
                </p>

                <form onSubmit={submit} className="member-login-form">
                    <label>
                        Membership number
                        <input
                            autoComplete="username"
                            inputMode="text"
                            placeholder="e.g. COOP-0001"
                            value={username}
                            onChange={(event) => setUsername(event.target.value)}
                            required
                        />
                    </label>
                    <label>
                        Password
                        <input
                            autoComplete="current-password"
                            type="password"
                            placeholder="Enter your password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            required
                        />
                    </label>

                    {error && <div className="member-form-error" role="alert">{error}</div>}

                    <button className="member-primary-button" type="submit" disabled={submitting}>
                        {submitting ? "Signing in..." : "Sign in securely"}
                    </button>
                </form>

                <p className="member-login-help">
                    <Link to="/member/forgot-password">Forgot password?</Link><br />
                    Need portal access? Contact the cooperative office.
                </p>
                <Link className="member-staff-link" to="/login">Staff sign in</Link>
            </section>
        </main>
    );
}

export default MemberPortalLogin;
