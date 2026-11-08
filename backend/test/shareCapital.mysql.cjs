// Uses synthetic data only in a newly created, isolated test schema.
// Does not execute any INSERT/UPDATE/DELETE in the configured application schema.
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const base = require('node:path').resolve(__dirname, '..');
if (process.env.RUN_ISOLATED_MYSQL_TESTS !== '1') { console.log('Set RUN_ISOLATED_MYSQL_TESTS=1 to create and remove a synthetic test schema.'); process.exit(0); }
require(base + '/node_modules/dotenv').config({path: base + '/.env', quiet: true});
const mysql = require(base + '/node_modules/mysql2/promise');
const applicationPool = require(base + '/src/db');
const {postLedgerEntries, validateOpeningShares} = require('../src/services/shareCapital');
const schema = 'coop_cap_test_' + crypto.randomBytes(8).toString('hex');
const settings = applicationPool.pool.config.connectionConfig;
let testPool, server, created = false;
const row = (amount, accountId = 1, direction = 'credit') => ({amount, accountId, direction, reference: 'SYNTHETIC', sourceType: 'regression_test', sourceId: 1, narration: 'Isolated test data'});
async function tx(action) {
    const c = await testPool.getConnection();
    try { await c.beginTransaction(); const result = await action(c); await c.commit(); return result; }
    catch (e) { await c.rollback(); throw e; } finally { c.release(); }
}
async function reset(amount = '0') {
    await testPool.query('DELETE FROM member_ledger_entries');
    if (Number(amount)) await tx(c => postLedgerEntries(c, [row(amount)]));
}
async function balance() {
    const [[r]] = await testPool.query("SELECT COALESCE(SUM(CASE WHEN direction='credit' THEN amount ELSE -amount END),0) AS balance FROM member_ledger_entries WHERE member_account_id IN (1,2)");
    return r.balance;
}
(async () => {
    try {
        await applicationPool.query('CREATE DATABASE `' + schema + '`'); created = true;
        testPool = mysql.createPool({host:settings.host, port:settings.port, user:settings.user, password:settings.password, ssl:settings.ssl, database:schema, connectionLimit:4});
        for (const sql of [
            'CREATE TABLE members (member_id BIGINT PRIMARY KEY) ENGINE=InnoDB',
            'CREATE TABLE member_account_types (account_type_id INT PRIMARY KEY, code VARCHAR(30), category VARCHAR(30)) ENGINE=InnoDB',
            'CREATE TABLE member_accounts (member_account_id BIGINT PRIMARY KEY, member_id BIGINT NOT NULL, account_type_id INT NOT NULL, status VARCHAR(20), KEY(member_id), FOREIGN KEY(member_id) REFERENCES members(member_id), FOREIGN KEY(account_type_id) REFERENCES member_account_types(account_type_id)) ENGINE=InnoDB',
            "CREATE TABLE member_ledger_entries (member_ledger_id BIGINT PRIMARY KEY AUTO_INCREMENT, member_account_id BIGINT NOT NULL, transaction_date DATETIME, value_date DATE, direction ENUM('debit','credit'), amount DECIMAL(18,2), reference_no VARCHAR(60), source_type VARCHAR(40), source_id BIGINT, narration VARCHAR(255), KEY(member_account_id), FOREIGN KEY(member_account_id) REFERENCES member_accounts(member_account_id), CHECK(amount>0)) ENGINE=InnoDB",
            'INSERT INTO members VALUES (1),(2)',
            "INSERT INTO member_account_types VALUES (1,'SHARES','share_capital'),(2,'SHARE','share_capital'),(3,'ORD_SAV','savings')",
            "INSERT INTO member_accounts VALUES (1,1,1,'active'),(2,1,2,'closed'),(3,2,1,'active'),(4,1,3,'active')",
            `CREATE TABLE member_opening_balances (
                opening_balance_id BIGINT PRIMARY KEY AUTO_INCREMENT,member_id BIGINT UNIQUE,effective_date DATE,
                ordinary_savings DECIMAL(18,2),target_savings DECIMAL(18,2),share_capital DECIMAL(18,2),
                normal_loan_outstanding DECIMAL(18,2),compassion_loan_outstanding DECIMAL(18,2),internal_business_outstanding DECIMAL(18,2),
                external_business_outstanding DECIMAL(18,2),other_member_asset DECIMAL(18,2),development_levy_arrears DECIMAL(18,2),other_member_liability DECIMAL(18,2),
                source_reference VARCHAR(120),notes VARCHAR(500),status ENUM('draft','posted','reversed') DEFAULT 'draft',
                created_by BIGINT,updated_by BIGINT,posted_by BIGINT,posted_at DATETIME) ENGINE=InnoDB`,
            `CREATE TABLE audit_logs (audit_id BIGINT PRIMARY KEY AUTO_INCREMENT,user_id BIGINT,action VARCHAR(50),entity_type VARCHAR(60),entity_id BIGINT,before_data JSON,after_data JSON) ENGINE=InnoDB`
        ]) await testPool.query(sql);
        const tests = [
            ['per-entry import rejection', async () => { await reset(); await assert.rejects(tx(c => validateOpeningShares(c,1,'200000')), {code:'SHARE_CAPITAL_LIMIT'}); }],
            ['cumulative opening import rejection', async () => { await reset('18000'); await assert.rejects(tx(c => validateOpeningShares(c,1,'5000')), {code:'SHARE_CAPITAL_LIMIT'}); }],
            ['exact cap and final kobo', async () => { await reset('19999.99'); await tx(c => postLedgerEntries(c,[row('0.01')])); await assert.rejects(tx(c => postLedgerEntries(c,[row('0.01')]))); assert.equal(await balance(),'20000.00'); }],
            ['legacy closed account included', async () => { await reset('15000'); await tx(c => postLedgerEntries(c,[row('4000',2)])); await assert.rejects(tx(c => postLedgerEntries(c,[row('1000.01')]))); }],
            ['transfer validates destination atomically', async () => { await reset('19000'); await tx(c => postLedgerEntries(c,[row('5000',3)])); await assert.rejects(tx(c => postLedgerEntries(c,[row('2000',3,'debit'),row('2000')]))); assert.equal(await balance(),'19000.00'); }],
            ['later failure rolls back ledger rows', async () => { await reset('5000'); await assert.rejects(tx(async c => { await postLedgerEntries(c,[row('1000',1,'debit'),row('1000',3)]); throw new Error('synthetic failure after ledger writes'); })); assert.equal(await balance(),'5000.00'); }],
            ['two concurrent first postings', async () => { await reset(); const results=await Promise.allSettled([1,2].map(()=>tx(c=>postLedgerEntries(c,[row('15000')])))); assert.equal(results.filter(r=>r.status==='fulfilled').length,1); assert.equal(results.find(r=>r.status==='rejected').reason.code,'SHARE_CAPITAL_LIMIT'); assert.equal(await balance(),'15000.00'); }],
            ['stale snapshot cannot bypass locking read', async () => {
                await reset('18000');
                const c=await testPool.getConnection();
                try { await c.beginTransaction(); await c.query('SELECT * FROM member_ledger_entries');
                    await tx(other=>postLedgerEntries(other,[row('1500')]));
                    await assert.rejects(postLedgerEntries(c,[row('1500')]), {code:'SHARE_CAPITAL_LIMIT'});
                } finally { await c.rollback(); c.release(); }
                assert.equal(await balance(),'19500.00');
            }],
            ['opening post races receipt', async () => { await reset(); const results=await Promise.allSettled([tx(async c=>{await validateOpeningShares(c,1,'15000');await postLedgerEntries(c,[row('15000')]);}),tx(c=>postLedgerEntries(c,[row('15000')]))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1); assert.equal(await balance(),'15000.00'); }]
        ];
        for (const [name,run] of tests) { await run(); console.log('PASS: '+name); }
        // Exercise the actual opening-balance router and transaction handling.
        const Module = require('node:module');
        const express = require(base+'/node_modules/express');
        const routerPath = require.resolve('../src/routes/openingBalances');
        const originalLoad = Module._load;
        let router;
        try {
            Module._load = function(request, parent, main) {
                if (parent?.filename === routerPath) {
                    if (request === 'express') return express;
                    if (request === '../db') return testPool;
                    if (request === '../middleware/auth') return {
                        authenticateToken: (req,res,next) => {req.user={userId:1};next();},
                        requireRole: () => (req,res,next) => next()
                    };
                }
                return originalLoad.call(this,request,parent,main);
            };
            router = require(routerPath);
        } finally { Module._load=originalLoad; }
        const app=express();app.use(express.json());app.use(router);
        server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));});
        const url='http://127.0.0.1:'+server.address().port+'/members/1';
        async function request(method,body,suffix='') {
            const response=await fetch(url+suffix,{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
            return {status:response.status,body:await response.json()};
        }
        const draft=shareCapital=>({effectiveDate:'2026-09-30',sourceReference:'SYNTHETIC',shareCapital});
        const clear=async()=>{await reset();await testPool.query('DELETE FROM member_opening_balances');await testPool.query('DELETE FROM audit_logs');};
        const routeTests=[
            ['opening save rejects 200,000 and malformed money',async()=>{await clear();for(const amount of ['200000','1.001','200,000'])assert.ok((await request('PUT',draft(amount))).status>=400);const [[r]]=await testPool.query('SELECT COUNT(*) n FROM member_opening_balances');assert.equal(r.n,0);}],
            ['opening save enforces posted cumulative balance',async()=>{await clear();await reset('18000');assert.equal((await request('PUT',draft('5000'))).status,409);}],
            ['draft save records before and after audit',async()=>{await clear();assert.equal((await request('PUT',draft('1000'))).status,200);assert.equal((await request('PUT',draft('2000'))).status,200);const [audit]=await testPool.query("SELECT before_data,after_data FROM audit_logs WHERE action='save_draft' ORDER BY audit_id");assert.equal(audit.length,2);assert.equal(audit[0].before_data,null);assert.equal(String(audit[1].before_data.share_capital),'1000.00');assert.equal(String(audit[1].after_data.share_capital),'2000.00');}],
            ['post revalidates capacity consumed after save',async()=>{await clear();assert.equal((await request('PUT',draft('15000'))).status,200);await tx(c=>postLedgerEntries(c,[row('10000')]));assert.equal((await request('POST',{},'/post')).status,409);assert.equal(await balance(),'10000.00');}],
            ['concurrent posting produces one ledger entry',async()=>{await clear();assert.equal((await request('PUT',draft('20000'))).status,200);const r=await Promise.all([request('POST',{},'/post'),request('POST',{},'/post')]);assert.deepEqual(r.map(x=>x.status).sort(),[200,409]);assert.equal(await balance(),'20000.00');const [[count]]=await testPool.query('SELECT COUNT(*) n FROM member_ledger_entries');assert.equal(count.n,1);}],
            ['save racing post cannot overwrite a posted opening',async()=>{await clear();assert.equal((await request('PUT',draft('1000'))).status,200);const r=await Promise.all([request('PUT',draft('2000')),request('POST',{},'/post')]);assert.equal(r[1].status,200);assert.ok([200,409].includes(r[0].status));const [[opening]]=await testPool.query('SELECT share_capital,status FROM member_opening_balances');assert.equal(opening.status,'posted');assert.equal(opening.share_capital,await balance());assert.equal((await request('PUT',draft('3000'))).status,409);}]
        ];
        for(const [name,run] of routeTests){await run();console.log('PASS: '+name);}
        console.log('MySQL integration: '+(tests.length+routeTests.length)+' passed; application records untouched.');
    } catch(e) { console.log('MySQL integration failed: '+(e.code || e.name)); process.exitCode=1; }
    finally {
        if(server) await new Promise(resolve=>server.close(resolve));
        if(testPool) await testPool.end();
        // Drop only this run's freshly created, random test schema.
        if(created && /^coop_cap_test_[a-f0-9]{16}$/.test(schema)) {
            try { await applicationPool.query('DROP DATABASE `' + schema + '`'); console.log('Isolated test schema removed.'); }
            catch(e) { console.log('Test-schema cleanup failed: '+e.code);process.exitCode=1; }
        }
        await applicationPool.end();
    }
})();
