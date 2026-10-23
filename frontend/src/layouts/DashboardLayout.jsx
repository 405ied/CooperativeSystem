import { useState } from "react";
import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";

function DashboardLayout({
    children,
}) {
    const [mobileNavOpen, setMobileNavOpen] = useState(false);

    return (
        <div className={`dashboard-shell${mobileNavOpen ? " mobile-nav-open" : ""}`}>

            <Sidebar mobileOpen={mobileNavOpen} onNavigate={() => setMobileNavOpen(false)} />
            {mobileNavOpen && <button type="button" className="mobile-nav-backdrop" aria-label="Close navigation menu" onClick={() => setMobileNavOpen(false)} />}

            <div className="dashboard-main">

                <Topbar mobileNavOpen={mobileNavOpen} onMenuClick={() => setMobileNavOpen((open) => !open)} />

                <main className="dashboard-content">
                    {children}
                </main>

            </div>

        </div>
    );
}

export default DashboardLayout;
