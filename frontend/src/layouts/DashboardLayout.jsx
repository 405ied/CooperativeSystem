import { useEffect, useState } from "react";
import {Link} from "react-router-dom";
import api from "../api/api";
import Sidebar from "../components/Sidebar";
import Topbar from "../components/Topbar";

function DashboardLayout({
    children,
}) {
    const [mobileNavOpen, setMobileNavOpen] = useState(false);
    const [readyBooks,setReadyBooks]=useState([]);
    useEffect(()=>{
        let user;try{user=JSON.parse(localStorage.getItem('user')||'null');}catch{return;}
        if(!(user?.roles||[]).some(role=>['Super Administrator','Financial Secretary','Manager','Accountant'].includes(role)))return;
        let active=true;
        api.get('/monthly-account-books/ready').then(({data})=>{if(active)setReadyBooks(data.books||[]);}).catch(()=>{});
        return ()=>{active=false;};
    },[]);

    return (
        <div className={`dashboard-shell${mobileNavOpen ? " mobile-nav-open" : ""}`}>

            <Sidebar mobileOpen={mobileNavOpen} onNavigate={() => setMobileNavOpen(false)} />
            {mobileNavOpen && <button type="button" className="mobile-nav-backdrop" aria-label="Close navigation menu" onClick={() => setMobileNavOpen(false)} />}

            <div className="dashboard-main">

                <Topbar mobileNavOpen={mobileNavOpen} onMenuClick={() => setMobileNavOpen((open) => !open)} />

                <main className="dashboard-content">
                    {readyBooks.length>0&&<div className="form-alert" role="status">Monthly account book ready: {readyBooks[0].period_name}. <Link to="/reports">Open Reports to review and download</Link>.</div>}
                    {children}
                </main>

            </div>

        </div>
    );
}

export default DashboardLayout;
