require("dotenv").config();
const bcrypt = require("bcrypt");
const crypto = require("crypto");
const pool = require("./src/db");

const officials = [
    { office: "President", name: "Lawal Tajudeen Babatunde", username: "TB_Lawal", email: "Tsquare1209@gmail.com", roles: ["President", "Manager"] },
    { office: "Vice President", name: "Jimoh Waheed Oluwatoyin", username: "Yitametu", email: "jwaheedoluwatoyin@gmail.com", roles: ["Vice President", "Manager"] },
    { office: "General Secretary", name: "Mukaila Isiaka Adegenga", username: "Majic", email: "Mukailaisiaka11@gmail.com", roles: ["General Secretary", "Member Officer"] },
    { office: "Treasurer", name: "Lamidi Mutairu Adesina", username: "Lam_Adesina", email: "Lamidiadesina8@gmail.com", roles: ["Treasurer", "Manager", "Accountant"] },
    { office: "Financial Secretary", name: "Muideen Mayowa Rasaq", username: "Muideen_Fin", email: "Muideenmayowa84@gmail.com", roles: ["Financial Secretary", "Accountant"] },
    { office: "Assistant Financial Secretary", name: "Akeem Lasisi Kolawole", username: "Akeem_Afin", email: "Akeemlasisi407@gmail.com", roles: ["Assistant Financial Secretary", "Cashier"] },
    { office: "Assistant General Secretary", name: "Ibrahim Ismaila Abiola", username: "Biolis", email: "Ibrahimbnismaila@gmail.com", roles: ["Assistant General Secretary"] },
    { office: "Ex Officio", name: "Ajao Wasiu Adebayo", username: "Ajao_bayo", email: "Ajaomodel16@gmail.com", roles: ["Ex Officio", "Auditor"] },
    { office: "PRO", name: "Sanni Abdulkabir Adedayo", username: "Aregbe_Sanni", email: "Sanniabdulkabir121@gmail.com", roles: ["PRO"] }
];

function temporaryPassword() {
    return `Nis!${crypto.randomBytes(9).toString("base64url")}9a`;
}

async function run() {
    const connection = await pool.getConnection();
    const created = [];
    try {
        await connection.beginTransaction();
        for (const official of officials) {
            const [existing] = await connection.query("SELECT user_id, username, email FROM users WHERE username = ? OR email = ? LIMIT 1", [official.username, official.email]);
            if (existing.length) throw new Error(`Account conflict for ${official.office}: ${existing[0].username} / ${existing[0].email}`);
            const password = temporaryPassword();
            const passwordHash = await bcrypt.hash(password, 12);
            const [result] = await connection.query(`INSERT INTO users
                (branch_id, username, email, password_hash, must_change_password, full_name, office_title, status)
                VALUES (NULL, ?, ?, ?, 1, ?, ?, 'active')`,
            [official.username, official.email.toLowerCase(), passwordHash, official.name, official.office]);
            for (const roleName of official.roles) {
                const [roles] = await connection.query("SELECT role_id FROM roles WHERE role_name = ? LIMIT 1", [roleName]);
                if (!roles.length) throw new Error(`Missing role: ${roleName}`);
                await connection.query("INSERT INTO user_roles (user_id, role_id) VALUES (?, ?)", [result.insertId, roles[0].role_id]);
            }
            created.push({ office: official.office, name: official.name, username: official.username, email: official.email.toLowerCase(), temporaryPassword: password, roles: official.roles.join(", ") });
        }
        await connection.commit();
        console.log("OFFICIAL ACCOUNTS CREATED. COPY THIS ONCE AND STORE IT SECURELY:");
        console.table(created);
    } catch (error) {
        await connection.rollback();
        console.error(`No accounts were created: ${error.message}`);
        process.exitCode = 1;
    } finally { connection.release(); await pool.end(); }
}
run();
