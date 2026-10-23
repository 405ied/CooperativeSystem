import { useNavigate } from "react-router-dom";

function Topbar({ mobileNavOpen = false, onMenuClick = () => {} }) {
    const navigate =
        useNavigate();

    let user = null;

    try {
        user = JSON.parse(
            localStorage.getItem("user")
        );
    } catch {
        user = null;
    }


    const handleLogout = () => {
        localStorage.removeItem("token");
        localStorage.removeItem("user");

        navigate("/login");
    };


    return (
        <header className="topbar">

            <div className="topbar-start">
                <button type="button" className="mobile-menu-button" aria-label={mobileNavOpen ? "Close navigation menu" : "Open navigation menu"} aria-expanded={mobileNavOpen} aria-controls="admin-navigation" onClick={onMenuClick}>
                    <span aria-hidden="true">☰</span>
                </button>
                <img className="topbar-brand-mark" src="/cooperative-logo.jpg" alt="" />
                <div className="topbar-heading">
                <h1>
                    Management Dashboard
                </h1>

                <p>
                    Cooperative financial overview
                </p>
                </div>
            </div>


            <div className="topbar-user">

                <div className="user-avatar">
                    {
                        user?.username
                            ?.charAt(0)
                            ?.toUpperCase() ||
                        "A"
                    }
                </div>

                <div className="user-details">
                    <strong>
                        {
                            user?.username ||
                            "Administrator"
                        }
                    </strong>

                    <span>
                        {
                            user?.role ||
                            user?.roleName ||
                            "Authorized User"
                        }
                    </span>
                </div>

                <button
                    type="button"
                    className="logout-button"
                    onClick={handleLogout}
                >
                    Logout
                </button>

            </div>

        </header>
    );
}

export default Topbar;
