const express = require("express");
const bcrypt = require("bcrypt");
const jwt = require("jsonwebtoken");

const pool = require("../db");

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
                full_name,
                status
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
                roles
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

module.exports = router;