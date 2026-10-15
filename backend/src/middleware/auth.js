const jwt = require("jsonwebtoken");
const pool = require("../db");

async function authenticateToken(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader) {
        return res.status(401).json({
            success: false,
            message: "Authorization token is required."
        });
    }

    const parts = authHeader.split(" ");

    if (
        parts.length !== 2 ||
        parts[0] !== "Bearer"
    ) {
        return res.status(401).json({
            success: false,
            message: "Invalid authorization format."
        });
    }

    const token = parts[1];

    try {
        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        if (!decoded.userId) throw new Error("Invalid token.");
        const [users] = await pool.query("SELECT status, session_version FROM users WHERE user_id = ? LIMIT 1", [decoded.userId]);
        if (!users.length || users[0].status !== "active" || Number(users[0].session_version) !== Number(decoded.sessionVersion || 0)) {
            return res.status(401).json({ success: false, message: "This account is no longer active." });
        }
        req.user = decoded;

        next();

    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired token."
        });
    }
}

function requireRole(...allowedRoles) {
    return (req, res, next) => {

        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required."
            });
        }

        const userRoles = req.user.roles || [];

        const permitted = userRoles.some(
            role => allowedRoles.includes(role)
        );

        if (!permitted) {
            return res.status(403).json({
                success: false,
                message: "You do not have permission to perform this action."
            });
        }

        next();
    };
}

module.exports = {
    authenticateToken,
    requireRole
};
