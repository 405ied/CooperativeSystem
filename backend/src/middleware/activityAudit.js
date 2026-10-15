const jwt = require("jsonwebtoken");
const pool = require("../db");

function activityAudit(req, res, next) {
    if (!req.path.startsWith("/api/")) return next();
    let actor = null;
    try {
        const header = req.headers.authorization || "";
        if (header.startsWith("Bearer ")) actor = jwt.verify(header.slice(7), process.env.JWT_SECRET);
    } catch { /* Unauthenticated requests are not administrator activity. */ }
    if (!actor?.userId || actor.tokenType === "member") return next();
    const started = Date.now();
    res.on("finish", () => {
        const route = req.originalUrl.split("?")[0].slice(0, 255);
        pool.query(
            `INSERT INTO administrator_activity (user_id, username, method, route, response_status, ip_address)
             VALUES (?, ?, ?, ?, ?, ?)`,
            [actor.userId, String(actor.username || "unknown").slice(0, 100), req.method, route, res.statusCode, req.ip]
        ).catch(error => console.error("Activity audit insert failed:", error.message));
    });
    return next();
}

module.exports = activityAudit;
