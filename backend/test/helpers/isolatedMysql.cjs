"use strict";

const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const dotenv = require("dotenv");
const mysql = require("mysql2/promise");

const DATABASES = Object.freeze({
    topup: "coop_topup_test_sandbox",
    statement: "coop_statement_test_sandbox", opening: "coop_opening_test_sandbox"
});

const EXPECTED_HOST = "405ied";
const EXPECTED_ACCOUNT =
    "cooperative_test_user@localhost";

function loadConfiguration() {

    assert.equal(
        process.env.RUN_ISOLATED_MYSQL_TESTS,
        "1",
        "Explicit integration test authorization required."
    );

    const file = path.resolve(
        __dirname,
        "../../.env.test"
    );

    const cfg = dotenv.parse(
        fs.readFileSync(file)
    );

    assert.equal(cfg.DB_HOST, "localhost");
    assert.equal(cfg.DB_PORT, "3306");
    assert.equal(cfg.DB_USER, "cooperative_test_user");
    assert.equal(cfg.DB_SSL, "false");
    assert.equal(cfg.EMAIL_DISABLED, "true");

    assert.ok(
        cfg.DB_PASSWORD &&
        cfg.DB_PASSWORD.length >= 32,
        "Invalid dedicated testing credentials."
    );

    assert.equal(
        cfg.TOPUP_TEST_DATABASE,
        DATABASES.topup
    );

    assert.equal(
        cfg.STATEMENT_TEST_DATABASE,
        DATABASES.statement
    );

    assert.equal(
        cfg.OPENING_TEST_DATABASE,
        DATABASES.opening
    );

    return {
        host: "127.0.0.1",
        port: 3306,
        user: "cooperative_test_user",
        password: cfg.DB_PASSWORD,
        connectTimeout: 5000,
        multipleStatements: false
    };
}

function databaseName(kind) {

    assert.ok(
        Object.hasOwn(DATABASES, kind),
        "Unauthorized integration test database type."
    );

    return DATABASES[kind];
}

async function verifyIdentity(connection) {

    const [[server]] = await connection.query(`
        SELECT
            @@hostname AS hostname,
            @@port AS port,
            CURRENT_USER() AS account
    `);

    assert.equal(
        String(server.hostname).toLowerCase(),
        EXPECTED_HOST,
        "Unexpected MySQL server."
    );

    assert.equal(
        Number(server.port),
        3306,
        "Unexpected MySQL port."
    );

    assert.equal(
        server.account,
        EXPECTED_ACCOUNT,
        "Unexpected MySQL account."
    );
}

async function withIsolatedDatabase(kind, run) {

    const schema = databaseName(kind);

    assert.equal(
        typeof run,
        "function",
        "Integration test callback required."
    );

    const configuration = loadConfiguration();

    const lockName =
        "cooperative:integration:" + kind;

    let control;
    let pool;
    let locked = false;
    let created = false;

    try {

        control = await mysql.createConnection(
            configuration
        );

        await verifyIdentity(control);

        console.log(
            "PASS: Dedicated local MySQL identity verified."
        );

        const [[lock]] = await control.query(
            "SELECT GET_LOCK(?, 0) AS acquired",
            [lockName]
        );

        assert.equal(
            Number(lock.acquired),
            1,
            "Another integration test owns this sandbox."
        );

        locked = true;

        const [existing] = await control.query(`
            SELECT SCHEMA_NAME
            FROM information_schema.SCHEMATA
            WHERE SCHEMA_NAME = ?
        `, [schema]);

        assert.equal(
            existing.length,
            0,
            "Existing sandbox detected. Refusing modification."
        );

        await control.query(
            "CREATE DATABASE `" + schema + "`"
        );

        created = true;

        console.log(
            "PASS: Created isolated database " + schema
        );

        pool = mysql.createPool({
            ...configuration,
            database: schema,
            connectionLimit: 4,
            waitForConnections: true
        });

        const [[selected]] = await pool.query(
            "SELECT DATABASE() AS name"
        );

        assert.equal(
            selected.name,
            schema,
            "Unexpected integration database selected."
        );

        await verifyIdentity(pool);

        return await run(pool, schema);

    } finally {

        try {

            if (pool) {
                await pool.end();
            }

        } finally {

            if (control) {

                try {

                    if (created && locked) {

                        assert.equal(
                            schema,
                            databaseName(kind)
                        );

                        await verifyIdentity(control);

                        const [[ownership]] =
                            await control.query(`
                                SELECT
                                    IS_USED_LOCK(?) AS owner,
                                    CONNECTION_ID() AS current
                            `, [lockName]);

                        assert.ok(
                            ownership.owner !== null &&
                            String(ownership.owner) ===
                            String(ownership.current),
                            "Sandbox lock ownership lost."
                        );

                        await control.query(
                            "DROP DATABASE `" + schema + "`"
                        );

                        const [remaining] =
                            await control.query(`
                                SELECT SCHEMA_NAME
                                FROM information_schema.SCHEMATA
                                WHERE SCHEMA_NAME = ?
                            `, [schema]);

                        assert.equal(
                            remaining.length,
                            0,
                            "Sandbox cleanup incomplete."
                        );

                        console.log(
                            "PASS: Removed isolated database " +
                            schema
                        );
                    }

                } finally {

                    try {

                        if (locked) {
                            await control.query(
                                "SELECT RELEASE_LOCK(?)",
                                [lockName]
                            );
                        }

                    } finally {
                        await control.end();
                    }
                }
            }
        }
    }
}

module.exports = {
    withIsolatedDatabase,
    databaseName
};