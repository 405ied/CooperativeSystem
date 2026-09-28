const mysql = require("mysql2/promise");
const fs = require("fs");
const path = require("path");
require("dotenv").config();

const sslEnabled = ["true", "1", "required"].includes(
    String(process.env.DB_SSL || "")
        .trim()
        .toLowerCase()
);

let ssl;

if (sslEnabled) {
    let ca;

    /*
     * Production / Vercel:
     * CA certificate stored directly in DB_SSL_CA.
     */
    if (process.env.DB_SSL_CA) {
        ca = process.env.DB_SSL_CA.replace(/\\n/g, "\n");
    }

    /*
     * Local development:
     * Read Aiven CA certificate from certs/ca.pem.
     */
    if (!ca) {
        const localCaPath = path.resolve(
            __dirname,
            "../certs/ca.pem"
        );

        if (fs.existsSync(localCaPath)) {
            ca = fs.readFileSync(
                localCaPath,
                "utf8"
            );
        }
    }

    if (!ca) {
        throw new Error(
            "Database SSL is enabled but no CA certificate was provided."
        );
    }

    ssl = {
        ca,
        rejectUnauthorized: true
    };
}

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl,

    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0,

    connectTimeout: 20000
});

module.exports = pool;