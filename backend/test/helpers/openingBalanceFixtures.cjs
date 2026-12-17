"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");

const SANDBOX = "coop_opening_test_sandbox";

const SCHEMA_HASH =
    "4CC934098D9C87B36B10B4014D8D266EF9D712CDEFBEE4C6D7B738BC8513675C";

async function assertSandbox(connection) {

    assert.equal(
        process.env.RUN_ISOLATED_MYSQL_TESTS,
        "1",
        "Explicit test authorization required."
    );

    const [[identity]] = await connection.query(`
        SELECT
            DATABASE() AS schema_name,
            CURRENT_USER() AS account_name,
            @@hostname AS hostname,
            @@port AS port
    `);

    assert.equal(identity.schema_name, SANDBOX);

    assert.equal(
        identity.account_name,
        "cooperative_test_user@localhost"
    );

    assert.equal(
        String(identity.hostname).toLowerCase(),
        "405ied"
    );

    assert.equal(Number(identity.port), 3306);
}

function readSchema() {

    const filename = path.resolve(
        __dirname,
        "../fixtures/openingBalanceSchema.sql.fixture"
    );

    const bytes = Buffer.from(fs.readFileSync(filename,"utf8").replace(/\r\n/g,"\n"));

    const fingerprint = crypto
        .createHash("sha256")
        .update(bytes)
        .digest("hex")
        .toUpperCase();

    assert.equal(fingerprint, SCHEMA_HASH);

    const statements = bytes.toString("utf8")
        .replace(/^\s*--.*$/gm, "")
        .split(";")
        .map(sql => sql.trim())
        .filter(Boolean);

    assert.equal(statements.length, 12);

    for (const statement of statements) {

        assert.match(
            statement,
            /^CREATE TABLE\s+`?[a-z_]+`?\s*\(/i
        );

        assert.match(statement, /ENGINE=InnoDB/i);
    }

    return statements;
}

async function installSchema(pool) {

    const connection = await pool.getConnection();

    try {

        await assertSandbox(connection);

        const [[existing]] = await connection.query(`
            SELECT COUNT(*) AS total
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE()
        `);

        assert.equal(Number(existing.total), 0);

        for (const statement of readSchema()) {
            await connection.query(statement);
        }

        const [[installed]] = await connection.query(`
            SELECT COUNT(*) AS total
            FROM information_schema.TABLES
            WHERE TABLE_SCHEMA = DATABASE()
        `);

        assert.equal(Number(installed.total), 12);

        console.log("PASS: Twelve financial tables installed.");

    } finally {
        connection.release();
    }
}

async function seedFixtures(pool) {

    const connection = await pool.getConnection();

    try {

        await assertSandbox(connection);
        await connection.beginTransaction();

        await connection.query(`
            INSERT INTO users (
                user_id,
                username,
                email,
                password_hash,
                full_name,
                status
            ) VALUES (
                1,
                'synthetic_admin',
                'admin@example.invalid',
                'NOT_A_LOGIN_CREDENTIAL',
                'Synthetic Test Administrator',
                'active'
            )
        `);

        for (let id = 1; id <= 8; id++) {

            await connection.query(`
                INSERT INTO members (
                    member_id,
                    membership_no,
                    first_name,
                    last_name,
                    phone,
                    joined_date,
                    status
                ) VALUES (?, ?, ?, ?, ?, CURDATE(), 'active')
            `, [
                id,
                "SYNTHETIC-" + id,
                "Test",
                "Member " + id,
                "TEST-PHONE-" + id
            ]);
        }

        await connection.query(`
            INSERT INTO member_account_types
                (account_type_id, code, name, category)
            VALUES
                (1, 'ORD_SAV', 'Ordinary Savings', 'savings'),
                (2, 'TGT_SAV', 'Target Savings', 'target_savings'),
                (3, 'SHARES', 'Share Capital', 'share_capital')
        `);

        for (let memberId = 1; memberId <= 8; memberId++) {

            for (let typeId = 1; typeId <= 3; typeId++) {

                await connection.query(`
                    INSERT INTO member_accounts (
                        member_id,
                        account_type_id,
                        account_no,
                        opened_date,
                        status
                    ) VALUES (?, ?, ?, CURDATE(), 'active')
                `, [
                    memberId,
                    typeId,
                    "TEST-" + memberId + "-" + typeId
                ]);
            }
        }

        const [[clock]] = await connection.query(`
            SELECT DATE_FORMAT(
                CURDATE(), '%Y-%m-%d'
            ) AS today
        `);

        const today = clock.today;

        const date = new Date(today + "T00:00:00Z");

        const year = date.getUTCFullYear();
        const month = date.getUTCMonth();

        const offset = date.getUTCDate() >= 21 ? 0 : -1;

        const iso = value =>
            value.toISOString().slice(0, 10);

        for (let index = 0; index < 18; index++) {

            const start = new Date(Date.UTC(
                year, month + offset + index, 21
            ));

            const end = new Date(Date.UTC(
                year, month + offset + index + 1, 20
            ));

            await connection.query(`
                INSERT INTO cooperative_periods (
                    period_id,
                    period_year,
                    period_month,
                    period_name,
                    start_date,
                    end_date,
                    status
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
            `, [
                index + 1,
                start.getUTCFullYear(),
                start.getUTCMonth() + 1,
                iso(start).slice(0, 7),
                iso(start),
                iso(end),
                index === 0 ? "open" : "closed"
            ]);
        }

        await connection.commit();

        console.log("PASS: Synthetic financial records committed.");

        return {
            userId: 1,
            memberId: 1,
            firstPeriodId: 1,
            effectiveDate: today
        };

    } catch (error) {

        await connection.rollback();
        throw error;

    } finally {
        connection.release();
    }
}

function openingPayload(fixture, expectedRevision = null) {

    const term = remainingMonths => ({
        remainingMonths,
        firstPeriodId: fixture.firstPeriodId,
        repaymentMode: "installments"
    });

    return {
        effectiveDate: fixture.effectiveDate,
        sourceReference: "SYNTHETIC-OPENING-TEST",
        notes: "Isolated financial integration test",
        ordinarySavings: 2000000,
        targetSavings: 150000,
        shareCapital: 20000,
        normalLoanOutstanding: 800000,
        compassionLoanOutstanding: 60000,
        internalBusinessOutstanding: 400000,
        externalBusinessOutstanding: 90000,
        otherMemberAsset: 0,
        developmentLevyArrears: 0,
        otherMemberLiability: 0,
        expectedRevision,
        repaymentTerms: {
            normal_loan: term(12),
            compassion_loan: term(3),
            internal_business: term(6),
            external_business: term(3)
        }
    };
}

module.exports = {
    assertSandbox,
    readSchema,
    installSchema,
    seedFixtures,
    openingPayload
};