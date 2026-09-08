import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import api from "../api/api";

function Login() {
    const navigate = useNavigate();

    const [username, setUsername] = useState("");
    const [password, setPassword] = useState("");
    const [error, setError] = useState("");

    const handleSubmit = async (event) => {
        event.preventDefault();
        setError("");

        try {
            const response = await api.post(
                "/auth/login",
                {
                    username,
                    password,
                }
            );

            const data = response.data;

            if (!data.success) {
                setError(
                    data.message || "Login failed."
                );
                return;
            }

            localStorage.setItem(
                "token",
                data.token
            );

            if (data.user) {
                localStorage.setItem(
                    "user",
                    JSON.stringify(data.user)
                );
            }

            navigate(data.user?.mustChangePassword ? "/change-password" : "/dashboard");

        } catch (error) {

    console.error(
        "LOGIN ERROR:",
        error
    );

    console.error(
        "SERVER RESPONSE:",
        error.response?.data
    );

    console.error(
        "STATUS:",
        error.response?.status
    );

    setError(
        error.response?.data?.message ||
        error.message ||
        "Unable to sign in."
    );
    }
    };

    return (
        <div style={{ padding: "40px" }}>
            <h1>NIS Al-Ameen Login</h1>

            <form onSubmit={handleSubmit}>
                <div>
                    <input
                        type="text"
                        placeholder="Username"
                        value={username}
                        onChange={(e) =>
                            setUsername(e.target.value)
                        }
                    />
                </div>

                <br />

                <div>
                    <input
                        type="password"
                        placeholder="Password"
                        value={password}
                        onChange={(e) =>
                            setPassword(e.target.value)
                        }
                    />
                </div>

                <br />

                <button type="submit">
                    Login
                </button>

                {error && (
                    <p style={{ color: "red" }}>
                        {error}
                    </p>
                )}
            </form>
            <p><Link to="/forgot-password">Forgot password?</Link></p>
        </div>
    );
}

export default Login;
