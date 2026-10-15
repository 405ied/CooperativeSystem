const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const pool = require("../db");
const { authenticateToken } = require("../middleware/auth");

const router = express.Router();

router.post("/login", async (req, res) => {
    try {
        const { username, password } = req.body;

        if (!username || !password) {
            return res.status(400).json({
                success: false,
                message: "Username and password are required."
            });
        }

        const [users] = await pool.query(
            `
            SELECT
                user_id,
                username,
                email,
                password_hash,
                must_change_password,
                full_name,
                office_title,
                status,
                session_version
            FROM users
            WHERE username = ?
            LIMIT 1
            `,
            [username]
        );

        if (users.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password."
            });
        }

        const user = users[0];

        if (user.status !== "active") {
            return res.status(403).json({
                success: false,
                message: "User account is not active."
            });
        }

        const validPassword = await bcrypt.compare(
            password,
            user.password_hash
        );

        if (!validPassword) {
            return res.status(401).json({
                success: false,
                message: "Invalid username or password."
            });
        }

        const [roleRows] = await pool.query(
            `
            SELECT r.role_name
            FROM user_roles ur
            JOIN roles r
                ON r.role_id = ur.role_id
            WHERE ur.user_id = ?
            `,
            [user.user_id]
        );

        const roles = roleRows.map(row => row.role_name);

        const token = jwt.sign(
            {
                userId: user.user_id,
                username: user.username,
                roles,
                sessionVersion: user.session_version
            },
            process.env.JWT_SECRET,
            {
                expiresIn: process.env.JWT_EXPIRES_IN || "8h"
            }
        );

        await pool.query(
            `
            UPDATE users
            SET last_login_at = NOW()
            WHERE user_id = ?
            `,
            [user.user_id]
        );

        return res.json({
            success: true,
            message: "Login successful.",
            token,
            user: {
                userId: user.user_id,
                username: user.username,
                email: user.email,
                fullName: user.full_name,
                officeTitle: user.office_title,
                mustChangePassword: Boolean(user.must_change_password),
                roles
            }
        });

    } catch (error) {
        console.error("Login error:", error);

        return res.status(500).json({
            success: false,
            message: "Internal server error."
        });
    }
});

router.post("/change-password", authenticateToken, async (req, res) => {
    try {
        const currentPassword = String(req.body.currentPassword || "");
        const newPassword = String(req.body.newPassword || "");
        if (!currentPassword || newPassword.length < 12) return res.status(400).json({ success: false, message: "Current password and a new password of at least 12 characters are required." });
        const [rows] = await pool.query("SELECT username, email, password_hash FROM users WHERE user_id = ? AND status = 'active' LIMIT 1", [req.user.userId]);
        if (!rows.length || !await bcrypt.compare(currentPassword, rows[0].password_hash)) return res.status(401).json({ success: false, message: "Current password is incorrect." });
        const lowered = newPassword.trim().toLowerCase();
        if ([rows[0].username, rows[0].email].map((value) => String(value).toLowerCase()).includes(lowered)) return res.status(400).json({ success: false, message: "The new password cannot be your username or email address." });
        const hash = await bcrypt.hash(newPassword, 12);
        await pool.query("UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = NOW() WHERE user_id = ?", [hash, req.user.userId]);
        return res.json({ success: true, message: "Password changed successfully." });
    } catch (error) {
        console.error("Staff password change error:", error);
        return res.status(500).json({ success: false, message: "Unable to change password." });
    }
});

module.exports = router;
