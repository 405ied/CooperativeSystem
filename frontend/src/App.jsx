import { lazy, Suspense } from "react";
import {
    BrowserRouter,
    Routes,
    Route,
    Navigate,
} from "react-router-dom";

import Login from "./pages/Login";
import StaffChangePassword from "./pages/StaffChangePassword";
import Dashboard from "./pages/Dashboard";
import Members from "./pages/Members";
import MemberDetails from "./pages/MemberDetails";
import MemberCreate from "./pages/MemberCreate";
import MemberProfile from "./pages/MemberProfile";
import MemberOpeningBalances from "./pages/MemberOpeningBalances";
import Collections from "./pages/Collections";
import Loans from "./pages/Loans";
import LoanDetails from "./pages/LoanDetails";
import InternalBusiness from "./pages/InternalBusiness";
import InternalBusinessDetails from "./pages/InternalBusinessDetails";
import ExternalBusiness from "./pages/ExternalBusiness";
import ExternalBusinessDetails from "./pages/ExternalBusinessDetails";
import Reports from "./pages/Reports";
import MonthlyAccountBookPage from "./pages/MonthlyAccountBookPage";
import MemberPortalLogin from "./pages/MemberPortalLogin";
import MemberPortalDashboard from "./pages/MemberPortalDashboard";
import MemberChangePassword from "./pages/MemberChangePassword";
import MemberPortalAccess from "./pages/MemberPortalAccess";
import MemberLoanApplications from "./pages/MemberLoanApplications";
import MemberBusinessApplications from "./pages/MemberBusinessApplications";
import MemberContributionInstruction from "./pages/MemberContributionInstruction";
import MemberTransactions from "./pages/MemberTransactions";
import MemberSecurityPin from "./pages/MemberSecurityPin";
import MemberGuarantees from "./pages/MemberGuarantees";
import ForgotPassword from "./pages/ForgotPassword";
import ResetPassword from "./pages/ResetPassword";
import AdminSecurity from "./pages/AdminSecurity";
import MemberRequests from "./pages/MemberRequests";
import MemberPortalRequests from "./pages/MemberPortalRequests";

import {
    getStaffUser,
    canViewTreasury
} from "./utils/treasuryAccess.mjs";

const Periods = lazy(() => import("./pages/Periods"));
const Treasury = lazy(() => import("./pages/Treasury"));

function DeferredPage({ children }) {
    return (
        <Suspense fallback={<p role="status">Loading page...</p>}>
            {children}
        </Suspense>
    );
}

function ProtectedRoute({ children }) {
    const token = localStorage.getItem("token");

    return token
        ? children
        : <Navigate to="/login" replace />;
}

function MemberProtectedRoute({ children }) {
    const token = localStorage.getItem("memberToken");
    return token ? children : <Navigate to="/member/login" replace />;
}

function App() {
    return (
        <BrowserRouter>
            <Routes>
                <Route
                    path="/login"
                    element={<Login />}
                />
                <Route path="/forgot-password" element={<ForgotPassword accountType="staff" />} />
                <Route path="/member/forgot-password" element={<ForgotPassword accountType="member" />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/change-password" element={<ProtectedRoute><StaffChangePassword /></ProtectedRoute>} />
                <Route path="/member/login" element={<MemberPortalLogin />} />
                <Route
                    path="/member/change-password"
                    element={<MemberProtectedRoute><MemberChangePassword /></MemberProtectedRoute>}
                />
                <Route
                    path="/member/dashboard"
                    element={<MemberProtectedRoute><MemberPortalDashboard /></MemberProtectedRoute>}
                />
                <Route
                    path="/member/loans"
                    element={<MemberProtectedRoute><MemberLoanApplications /></MemberProtectedRoute>}
                />
                <Route
                    path="/member/business"
                    element={<MemberProtectedRoute><MemberBusinessApplications /></MemberProtectedRoute>}
                />
                <Route
                    path="/member/contribution"
                    element={<MemberProtectedRoute><MemberContributionInstruction /></MemberProtectedRoute>}
                />
                <Route
                    path="/member/transactions"
                    element={<MemberProtectedRoute><MemberTransactions /></MemberProtectedRoute>}
                />
                <Route path="/member/security-pin" element={<MemberProtectedRoute><MemberSecurityPin /></MemberProtectedRoute>} />
                <Route path="/member/guarantees" element={<MemberProtectedRoute><MemberGuarantees /></MemberProtectedRoute>} />
                <Route path="/member/requests" element={<MemberProtectedRoute><MemberPortalRequests /></MemberProtectedRoute>} />
                <Route
                    path="/member-access"
                    element={<ProtectedRoute><MemberPortalAccess /></ProtectedRoute>}
                />

                <Route
                    path="/dashboard"
                    element={
                        <ProtectedRoute>
                            <Dashboard />
                        </ProtectedRoute>
                    }
                />

                <Route
                    path="/"
                    element={
                        <Navigate
                            to="/login"
                            replace
                        />
                    }
                />
                <Route
    path="/members"
    element={
        <ProtectedRoute>
            <Members />
        </ProtectedRoute>
    }
/>

<Route
    path="/members/new"
    element={
        <ProtectedRoute>
            <MemberCreate />
        </ProtectedRoute>
    }
/>

<Route
    path="/members/:memberId"
    element={
        <ProtectedRoute>
            <MemberDetails />
        </ProtectedRoute>
    }
/>
<Route
    path="/collections"
    element={
        <ProtectedRoute>
            <Collections />
        </ProtectedRoute>
    }
/>
<Route path="/members/:memberId/profile" element={<ProtectedRoute><MemberProfile /></ProtectedRoute>} />
<Route path="/members/:memberId/opening-balances" element={<ProtectedRoute><MemberOpeningBalances /></ProtectedRoute>} />
<Route
    path="/loans"
    element={
        <ProtectedRoute>
            <Loans />
        </ProtectedRoute>
    }
/>
<Route
    path="/loans/:financingId"
    element={
        <ProtectedRoute>
            <LoanDetails />
        </ProtectedRoute>
    }
/>
<Route
    path="/business"
    element={
        <ProtectedRoute>
            <InternalBusiness />
        </ProtectedRoute>
    }
/>
<Route
    path="/business/:businessId"
    element={
        <ProtectedRoute>
            <InternalBusinessDetails />
        </ProtectedRoute>
    }
/>
<Route
    path="/external-business"
    element={
        <ProtectedRoute>
            <ExternalBusiness />
        </ProtectedRoute>
    }
/>
<Route
    path="/external-business/:businessId"
    element={
        <ProtectedRoute>
            <ExternalBusinessDetails />
        </ProtectedRoute>
    }
/>
<Route
    path="/periods"
    element={<ProtectedRoute><DeferredPage><Periods /></DeferredPage></ProtectedRoute>}
/>
<Route
    path="/reports"
    element={<ProtectedRoute><Reports /></ProtectedRoute>}
/>
<Route path="/monthly-account-book" element={<ProtectedRoute><MonthlyAccountBookPage /></ProtectedRoute>} />
<Route path="/admin-security" element={<ProtectedRoute><AdminSecurity /></ProtectedRoute>} />
<Route path="/member-requests" element={<ProtectedRoute><MemberRequests /></ProtectedRoute>} />
<Route
    path="/treasury"
    element={
        <ProtectedRoute>
            {canViewTreasury(getStaffUser())
                ? <DeferredPage><Treasury /></DeferredPage>
                : <Navigate to="/dashboard" replace />}
        </ProtectedRoute>
    }
/>
            </Routes>
        </BrowserRouter>
    );
}

export default App;
