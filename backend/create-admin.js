require("dotenv").config();

const bcrypt = require("bcrypt");
const pool = require("./src/db");

async function createAdmin() {
    const username = "admin";
    const email = "admin@cooperative.local";
    const fullName = "System Administrator";

    const password = process.argv[2];

    if (!password) {
        console.error("Usage: node create-admin.js YourStrongPassword");
        process.exit(1);
    }

    if (password.length < 12) {
        console.error("Password must be at least 12 characters long.");
        process.exit(1);
    }

    const connection = await pool.getConnection();

    try {
        await connection.beginTransaction();

        const [existingUsers] = await connection.query(
            `
            SELECT user_id
            FROM users
            WHERE username = ? OR email = ?
            LIMIT 1
            `,
            [username, email]
        );

        if (existingUsers.length > 0) {
            throw new Error("Administrator user already exists.");
        }

        const [roles] = await connection.query(
            `
            SELECT role_id
            FROM roles
            WHERE role_name = 'Super Administrator'
            LIMIT 1
            `
        );

        if (roles.length === 0) {
            throw new Error(
                "Super Administrator role does not exist. Seed roles first."
            );
        }

        const roleId = roles[0].role_id;

        const passwordHash = await bcrypt.hash(password, 12);

        const [userResult] = await connection.query(
            `
            INSERT INTO users
            (
                branch_id,
                username,
                email,
                password_hash,
                full_name,
                status
            )
            VALUES
            (
                NULL,
                ?,
                ?,
                ?,
                ?,
                'active'
            )
            `,
            [
                username,
                email,
                passwordHash,
                fullName
            ]
        );

        const userId = userResult.insertId;

        await connection.query(
            `
            INSERT INTO user_roles
            (
                user_id,
                role_id
            )
            VALUES (?, ?)
            `,
            [userId, roleId]
        );

        await connection.commit();

        console.log("Super Administrator created successfully!");
        console.log(`User ID: ${userId}`);
        console.log(`Username: ${username}`);
        console.log(`Email: ${email}`);
        console.log("Role: Super Administrator");

    } catch (error) {
        await connection.rollback();

        console.error("Failed to create administrator:");
        console.error(error.message);

    } finally {
        connection.release();
        await pool.end();
    }
}

createAdmin();