import { NavLink } from "react-router-dom";
import {canViewMonthlyAccountBook} from "../utils/monthlyAccountBookAccess.mjs";
import {
    canViewTreasury
} from "../utils/treasuryAccess.mjs";

function Sidebar({ mobileOpen = false, onNavigate = () => {} }) {
    let user = {};
    try { user = JSON.parse(localStorage.getItem("user") || "{}"); } catch { user = {}; }
    const roles = user.roles || (user.role ? [user.role] : []);
    const isSuperAdmin = roles.includes("Super Administrator");
    const canReviewMemberRequests = roles.some(role => ["Super Administrator", "Manager", "General Secretary", "Financial Secretary"].includes(role));
    const linkClass = ({ isActive }) =>
        isActive
            ? "sidebar-link active"
            : "sidebar-link";

    return (
        <aside id="admin-navigation" className={`sidebar${mobileOpen ? " mobile-open" : ""}`} aria-label="Main navigation">

            <div className="sidebar-brand">
                <img className="sidebar-logo" src="/cooperative-logo.jpg" alt="NIS Al-Ameen Cooperative Society logo" />

                <div>
                    <h2>NIS Al-Ameen</h2>
                    <p>Cooperative System</p>
                </div>
                <button type="button" className="mobile-nav-close" aria-label="Close navigation menu" onClick={onNavigate}>×</button>
            </div>

            <nav className="sidebar-nav">

                <NavLink
                    to="/dashboard"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>▦</span>
                    Dashboard
                </NavLink>

                <NavLink
                    to="/members"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>♙</span>
                    Members
                </NavLink>

                <NavLink
                    to="/collections"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>₦</span>
                    Collections
                </NavLink>

                {canReviewMemberRequests && <NavLink to="/member-requests" className={linkClass} onClick={onNavigate}>
                    <span>↗</span>
                    Member Requests
                </NavLink>}

                <NavLink
                    to="/loans"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>◎</span>
                    Loans
                </NavLink>

                <NavLink
                    to="/member-access"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>▣</span>
                    Member Portal Access
                </NavLink>

                <NavLink
                    to="/business"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>▣</span>
                    Internal Business
                </NavLink>

                <NavLink
                    to="/external-business"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>▧</span>
                    External Business
                </NavLink>

                <NavLink
                    to="/periods"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>◫</span>
                    Cooperative Periods
                </NavLink>

                <NavLink
                    to="/reports"
                    className={linkClass}
                    onClick={onNavigate}
                >
                    <span>▤</span>
                    Reports
                </NavLink>

                {canViewMonthlyAccountBook(user)&&<NavLink to="/monthly-account-book" className={linkClass} onClick={onNavigate}><span aria-hidden="true">▤</span>Monthly Account Book</NavLink>}

                {isSuperAdmin && <NavLink to="/admin-security" className={linkClass} onClick={onNavigate}>
                    <span>⚙</span>
                    Admin Security
                </NavLink>}

{canViewTreasury(user) && (
    <NavLink
        to="/treasury"
        className={linkClass}
        onClick={onNavigate}
    >
        <span aria-hidden="true">{"\u20A6"}</span>
        Treasury Management
    </NavLink>
)}

            </nav>

            <div className="sidebar-footer">
                Interest-Free Cooperative
            </div>

        </aside>
    );
}

export default Sidebar;
