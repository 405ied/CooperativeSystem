const mysql = require("mysql2/promise");
require("dotenv").config();

const sslEnabled = ["true", "1", "required"].includes(
    String(process.env.DB_SSL || "").trim().toLowerCase()
);

const ssl = sslEnabled
    ? {
        rejectUnauthorized: true,
        ...(process.env.DB_SSL_CA
            ? { ca: process.env.DB_SSL_CA.replace(/\\n/g, "\n") }
            : {})
    }
    : undefined;

const pool = mysql.createPool({
    host: process.env.DB_HOST,
    port: process.env.DB_PORT,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME,
    ssl,
    waitForConnections: true,
    connectionLimit: 10,
    queueLimit: 0
});

module.exports = pool;
