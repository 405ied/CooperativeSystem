const jwt = require("jsonwebtoken");
const pool = require("../db");

async function authenticateMember(req, res, next) {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith("Bearer ")) {
        return res.status(401).json({
            success: false,
            message: "Member authorization token is required."
        });
    }

    try {
        const decoded = jwt.verify(
            authHeader.slice(7),
            process.env.JWT_SECRET
        );

        if (decoded.tokenType !== "member" || !decoded.memberId) {
            throw new Error("Invalid member token.");
        }

        const [accounts] = await pool.query(
            `
            SELECT mpa.member_id, mpa.must_change_password, mpa.session_version
            FROM member_portal_accounts mpa
            JOIN members m ON m.member_id = mpa.member_id
            WHERE mpa.member_portal_account_id = ?
              AND mpa.member_id = ?
              AND mpa.status = 'active'
              AND mpa.session_version = ?
              AND m.status = 'active'
            LIMIT 1
            `,
            [decoded.portalAccountId, decoded.memberId, Number(decoded.sessionVersion || 0)]
        );

        if (!accounts.length) {
            return res.status(401).json({
                success: false,
                message: "Member account is no longer active."
            });
        }

        req.member = {
            memberId: Number(decoded.memberId),
            portalAccountId: Number(decoded.portalAccountId),
            mustChangePassword: Boolean(accounts[0].must_change_password)
        };
        next();
    } catch (error) {
        return res.status(401).json({
            success: false,
            message: "Invalid or expired member token."
        });
    }
}

module.exports = { authenticateMember };
