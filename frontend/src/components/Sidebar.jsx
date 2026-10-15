import { NavLink } from "react-router-dom";

function Sidebar() {
    let user = {};
    try { user = JSON.parse(localStorage.getItem("user") || "{}"); } catch { user = {}; }
    const roles = user.roles || (user.role ? [user.role] : []);
    const isSuperAdmin = roles.includes("Super Administrator");
    const linkClass = ({ isActive }) =>
        isActive
            ? "sidebar-link active"
            : "sidebar-link";

    return (
        <aside className="sidebar">

            <div className="sidebar-brand">
                <div className="sidebar-logo">
                    NA
                </div>

                <div>
                    <h2>NIS Al-Ameen</h2>
                    <p>Cooperative System</p>
                </div>
            </div>

            <nav className="sidebar-nav">

                <NavLink
                    to="/dashboard"
                    className={linkClass}
                >
                    <span>▦</span>
                    Dashboard
                </NavLink>

                <NavLink
                    to="/members"
                    className={linkClass}
                >
                    <span>♙</span>
                    Members
                </NavLink>

                <NavLink
                    to="/collections"
                    className={linkClass}
                >
                    <span>₦</span>
                    Collections
                </NavLink>

                <NavLink
                    to="/loans"
                    className={linkClass}
                >
                    <span>◎</span>
                    Loans
                </NavLink>

                <NavLink
                    to="/member-access"
                    className={linkClass}
                >
                    <span>▣</span>
                    Member Portal Access
                </NavLink>

                <NavLink
                    to="/business"
                    className={linkClass}
                >
                    <span>▣</span>
                    Internal Business
                </NavLink>

                <NavLink
                    to="/external-business"
                    className={linkClass}
                >
                    <span>▧</span>
                    External Business
                </NavLink>

                <NavLink
                    to="/periods"
                    className={linkClass}
                >
                    <span>◫</span>
                    Cooperative Periods
                </NavLink>

                <NavLink
                    to="/reports"
                    className={linkClass}
                >
                    <span>▤</span>
                    Reports
                </NavLink>

                {isSuperAdmin && <NavLink to="/admin-security" className={linkClass}>
                    <span>⚙</span>
                    Admin Security
                </NavLink>}

            </nav>

            <div className="sidebar-footer">
                Interest-Free Cooperative
            </div>

        </aside>
    );
}

export default Sidebar;
