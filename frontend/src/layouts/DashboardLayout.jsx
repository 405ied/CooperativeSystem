import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";

function DashboardLayout({
    children,
}) {
    return (
        <div className="dashboard-shell">

            <Sidebar />

            <div className="dashboard-main">

                <Topbar />

                <main className="dashboard-content">
                    {children}
                </main>

            </div>

        </div>
    );
}

export default DashboardLayout;