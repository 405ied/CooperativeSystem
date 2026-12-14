const { isDevelopment } = require("./environment");

const express = require("express");
const cors = require("cors");
const path = require("path");
const fs = require("fs");


const app = express();

const configuredFrontendOrigins = String(process.env.FRONTEND_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

function isAllowedFrontendOrigin(origin) {
    if (!origin) return true;
    if (configuredFrontendOrigins.includes(origin)) return true;
    try {
        const url = new URL(origin);
        if (url.protocol !== "http:" || !["5000", "5173"].includes(url.port)) return false;
        const host = url.hostname;
        if (["localhost", "127.0.0.1"].includes(host)) return true;
        if (/^10\./.test(host) || /^192\.168\./.test(host)) return true;
        const match = host.match(/^172\.(\d+)\./);
        return Boolean(match && Number(match[1]) >= 16 && Number(match[1]) <= 31);
    } catch {
        return false;
    }
}

app.use(
    cors({
        origin: (origin, callback) => callback(
            isAllowedFrontendOrigin(origin) ? null : new Error("Frontend origin is not allowed."),
            isAllowedFrontendOrigin(origin)
        ),
        credentials: true,
    })
);
app.use(express.json());
const activityAudit = require("./middleware/activityAudit");
app.use(activityAudit);
const pool = require("./db");
const ensureOpeningLiabilityRepaymentsSchema = require("./services/openingLiabilityRepaymentsSchema");

app.use("/api", async (req, res, next) => {
    try {
        await ensureOpeningLiabilityRepaymentsSchema(pool);
    } catch (error) {
        console.error("Opening liability repayment schema setup failed:", error.message);
    }
    next();
});

const authRoutes = require("./routes/auth");
const memberRoutes = require("./routes/members");
const loanRoutes = require("./routes/loans");
const businessRoutes = require("./routes/business");
const eligibilityRoutes = require("./routes/eligibility");
const levyRoutes = require("./routes/levies");
const collectionRoutes = require("./routes/collections");
const reportRoutes = require("./routes/reports");
const periodRoutes = require("./routes/periods");
const verificationRoutes = require("./routes/verification");
const dashboardRoutes = require("./routes/dashboard");
const historicalImportRoutes = require("./routes/historicalImports");
const externalBusinessRoutes = require("./routes/externalBusiness");
const memberPortalRoutes = require("./routes/memberPortal");
const openingBalanceRoutes = require("./routes/openingBalances");
const passwordRecoveryRoutes = require("./routes/passwordRecovery");
const adminSecurityRoutes = require("./routes/adminSecurity");
const memberRequestRoutes = require("./routes/memberRequests");
const treasuryRoutes = require("./routes/treasury");

app.get("/", (req, res) => {
    res.json({
        success: true,
        message: "Cooperative Management System API"
    });
});

app.get("/api/health", async (req, res) => {
    try {
        const [rows] = await pool.query(
            "SELECT DATABASE() AS database_name"
        );

        res.json({
            success: true,
            status: "healthy",
            database: rows[0].database_name
        });

    } catch (error) {
        console.error(error);

        res.status(500).json({
            success: false,
            status: "database unavailable"
        });
    }
});

app.use("/api/auth", authRoutes);
app.use("/api/members", memberRoutes);
app.use("/api/loans", loanRoutes);
app.use("/api/business",businessRoutes);
app.use("/api/eligibility",eligibilityRoutes);
app.use("/api/levies",levyRoutes);
app.use("/api/collections",collectionRoutes);
app.use("/api/reports",reportRoutes);
app.use("/api/monthly-account-books",require("./routes/monthlyAccountBook"));
app.use("/api/periods",periodRoutes);
app.use("/api/verify",verificationRoutes);
app.use("/api/dashboard",dashboardRoutes);
app.use("/api/reports/historical-imports", historicalImportRoutes);
app.use("/api/external-business", externalBusinessRoutes);
app.use("/api/member-portal", memberPortalRoutes);
app.use("/api/opening-balances", openingBalanceRoutes);
app.use("/api/password-recovery", passwordRecoveryRoutes);
app.use("/api/admin-security", adminSecurityRoutes);
app.use("/api/member-requests", memberRequestRoutes);
app.use("/api/treasury", treasuryRoutes);

const frontendDist = path.resolve(__dirname, "../../frontend/dist");
if (fs.existsSync(frontendDist)) {
    app.use(express.static(frontendDist));
    app.get(/^(?!\/api(?:\/|$)).*/, (req, res) => {
        res.sendFile(path.join(frontendDist, "index.html"));
    });
}


const PORT = process.env.PORT || 5000;

if (require.main === module) {
    app.listen(PORT, isDevelopment ? "127.0.0.1" : undefined, () => {
        console.log(`Cooperative API running at http://localhost:${PORT}`);
    });
}

module.exports = app;
