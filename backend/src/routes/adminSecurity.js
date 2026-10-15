const express = require("express");
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const pool = require("../db");
const { authenticateToken, requireRole } = require("../middleware/auth");
const router = express.Router();
const adminOnly = [authenticateToken, requireRole("Super Administrator")];

async function verifySuperPassword(req, res) {
    const password = String(req.body?.adminPassword || "");
    if (!password) { res.status(400).json({ success: false, message: "Enter your current administrator password to confirm this change." }); return false; }
    const [rows] = await pool.query(`SELECT u.password_hash FROM users u JOIN user_roles ur ON ur.user_id=u.user_id JOIN roles r ON r.role_id=ur.role_id WHERE u.user_id=? AND u.status='active' AND r.role_name='Super Administrator' LIMIT 1`, [req.user.userId]);
    if (!rows.length || !await bcrypt.compare(password, rows[0].password_hash)) { res.status(401).json({ success: false, message: "Administrator password is incorrect." }); return false; }
    return true;
}

router.get("/accounts", ...adminOnly, async (req, res) => {
    try {
        const [staff] = await pool.query(`SELECT u.user_id AS id,u.username,u.full_name AS fullName,u.email,u.status,u.last_login_at AS lastLoginAt,u.must_change_password AS mustChangePassword,GROUP_CONCAT(r.role_name ORDER BY r.role_name SEPARATOR ', ') AS roles FROM users u LEFT JOIN user_roles ur ON ur.user_id=u.user_id LEFT JOIN roles r ON r.role_id=ur.role_id GROUP BY u.user_id ORDER BY u.full_name`);
        const [members] = await pool.query(`SELECT mpa.member_portal_account_id AS id,m.member_id AS memberId,m.membership_no AS membershipNo,CONCAT_WS(' ',m.first_name,m.middle_name,m.last_name) AS fullName,mpa.username,mpa.status AS portalStatus,m.status AS memberStatus,mpa.last_login_at AS lastLoginAt,mpa.must_change_password AS mustChangePassword FROM member_portal_accounts mpa JOIN members m ON m.member_id=mpa.member_id ORDER BY m.last_name,m.first_name`);
        res.json({ success: true, staff, members });
    } catch (error) { console.error("Admin account list error:", error.message); res.status(500).json({ success: false, message: "Unable to load account security." }); }
});

router.get("/activity", ...adminOnly, async (req, res) => {
    try {
        const limit = Math.min(500, Math.max(1, Number.parseInt(req.query.limit, 10) || 200));
        const [activity] = await pool.query(`SELECT activity_id AS activityId,user_id AS userId,username,method,route,response_status AS responseStatus,ip_address AS ipAddress,occurred_at AS occurredAt FROM administrator_activity ORDER BY occurred_at DESC,activity_id DESC LIMIT ?`, [limit]);
        res.json({ success: true, activity });
    } catch (error) { console.error("Admin activity list error:", error.message); res.status(500).json({ success: false, message: "Unable to load administrator activity." }); }
});

router.post("/staff/:id/reset-password", ...adminOnly, async (req, res) => {
    try {
        if (!await verifySuperPassword(req, res)) return;
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id) || id === Number(req.user.userId)) return res.status(400).json({ success: false, message: "Choose another staff account." });
        const [target] = await pool.query("SELECT user_id FROM users WHERE user_id=? LIMIT 1", [id]);
        if (!target.length) return res.status(404).json({ success: false, message: "Staff account not found." });
        const temporaryPassword = crypto.randomBytes(15).toString("base64url");
        const hash = await bcrypt.hash(temporaryPassword, 12);
        await pool.query("UPDATE users SET password_hash=?,must_change_password=1,password_changed_at=NOW(),session_version=session_version+1 WHERE user_id=?", [hash, id]);
        await pool.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE account_type='staff' AND account_id=? AND used_at IS NULL", [id]);
        res.json({ success: true, temporaryPassword });
    } catch (error) { console.error("Staff password reset error:", error.message); res.status(500).json({ success: false, message: "Unable to reset staff password." }); }
});

router.patch("/staff/:id/status", ...adminOnly, async (req, res) => {
    try {
        if (!await verifySuperPassword(req, res)) return;
        const id = Number(req.params.id), status = req.body?.status;
        if (!Number.isSafeInteger(id) || id === Number(req.user.userId) || !["active", "disabled"].includes(status)) return res.status(400).json({ success: false, message: "Select another staff account and a valid status." });
        const [target] = await pool.query("SELECT user_id FROM users WHERE user_id=? LIMIT 1", [id]);
        if (!target.length) return res.status(404).json({ success: false, message: "Staff account not found." });
        if (status === "disabled") {
            const [[count]] = await pool.query(`SELECT COUNT(DISTINCT u.user_id) AS activeAdmins FROM users u JOIN user_roles ur ON ur.user_id=u.user_id JOIN roles r ON r.role_id=ur.role_id WHERE u.status='active' AND r.role_name='Super Administrator'`);
            const [[targetAdmin]] = await pool.query(`SELECT COUNT(*) AS isAdmin FROM user_roles ur JOIN roles r ON r.role_id=ur.role_id WHERE ur.user_id=? AND r.role_name='Super Administrator'`, [id]);
            if (targetAdmin.isAdmin && Number(count.activeAdmins) <= 1) return res.status(409).json({ success: false, message: "The last active Super Administrator cannot be suspended." });
        }
        await pool.query("UPDATE users SET status=?,session_version=session_version+1 WHERE user_id=?", [status, id]);
        if (status === "disabled") await pool.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE account_type='staff' AND account_id=? AND used_at IS NULL", [id]);
        res.json({ success: true, message: `Staff account ${status === "active" ? "reactivated" : "suspended"}.` });
    } catch (error) { console.error("Staff account status error:", error.message); res.status(500).json({ success: false, message: "Unable to update staff account." }); }
});

router.post("/members/:id/reset-password", ...adminOnly, async (req, res) => {
    try {
        if (!await verifySuperPassword(req, res)) return;
        const id = Number(req.params.id);
        if (!Number.isSafeInteger(id)) return res.status(400).json({ success: false, message: "Invalid member account." });
        const [target] = await pool.query("SELECT member_portal_account_id FROM member_portal_accounts WHERE member_portal_account_id=? LIMIT 1", [id]);
        if (!target.length) return res.status(404).json({ success: false, message: "Member portal account not found." });
        const temporaryPassword = crypto.randomBytes(12).toString("hex");
        const hash = await bcrypt.hash(temporaryPassword, 12);
        await pool.query("UPDATE member_portal_accounts SET password_hash=?,must_change_password=1,password_changed_at=NOW(),failed_login_attempts=0,locked_until=NULL,session_version=session_version+1 WHERE member_portal_account_id=?", [hash, id]);
        await pool.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE account_type='member' AND account_id=? AND used_at IS NULL", [id]);
        res.json({ success: true, temporaryPassword });
    } catch (error) { console.error("Member password reset error:", error.message); res.status(500).json({ success: false, message: "Unable to reset member password." }); }
});

router.patch("/members/:id/status", ...adminOnly, async (req, res) => {
    try {
        if (!await verifySuperPassword(req, res)) return;
        const id = Number(req.params.id), status = req.body?.status;
        if (!Number.isSafeInteger(id) || !["active", "disabled"].includes(status)) return res.status(400).json({ success: false, message: "Choose a valid member account status." });
        const [target] = await pool.query("SELECT member_portal_account_id FROM member_portal_accounts WHERE member_portal_account_id=? LIMIT 1", [id]);
        if (!target.length) return res.status(404).json({ success: false, message: "Member portal account not found." });
        await pool.query("UPDATE member_portal_accounts SET status=?,session_version=session_version+1 WHERE member_portal_account_id=?", [status, id]);
        if (status === "disabled") await pool.query("UPDATE password_reset_tokens SET used_at=NOW() WHERE account_type='member' AND account_id=? AND used_at IS NULL", [id]);
        res.json({ success: true, message: `Member portal account ${status === "active" ? "reactivated" : "suspended"}.` });
    } catch (error) { console.error("Member portal status error:", error.message); res.status(500).json({ success: false, message: "Unable to update member account." }); }
});

module.exports = router;
