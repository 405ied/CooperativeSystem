const { test } = require('node:test');
const assert = require('node:assert/strict');
const { kobo, checkLimit, validateOpeningShares, postLedgerEntries } = require('../src/services/shareCapital');

// Transactional store with parent-row mutexes, committed reads and rollback.
// Real-MySQL tests are separate; this exercises service behavior deterministically.
function database(balance = '0.00', accountOverrides = []) {
    const accounts = [
        {member_account_id: 1, member_id: 1, code: 'SHARES', category: 'share_capital'},
        {member_account_id: 2, member_id: 1, code: 'SHARE', category: 'share_capital', status: 'closed'},
        {member_account_id: 3, member_id: 2, code: 'SHARES', category: 'share_capital'},
        {member_account_id: 4, member_id: 1, code: 'ORD_SAV', category: 'savings'},
        ...accountOverrides
    ];
    const ledger = kobo(balance) ? [{accountId: 1, direction: 'credit', amount: balance}] : [];
    const locks = new Map();
    const connection = () => {
        const pending = [], releases = new Map(), trace = [];
        let count = 0;
        return {
            trace, failInsert: 0,
            async query(sql, params) {
                trace.push(sql);
                if (sql.startsWith('SELECT member_id FROM members')) {
                    const id = params[0];
                    if (!releases.has(id)) {
                        const prior = locks.get(id) || Promise.resolve();
                        let release;
                        const next = new Promise(resolve => { release = resolve; });
                        locks.set(id, next);
                        await prior;
                        releases.set(id, release);
                    }
                    return [[{member_id: id}]];
                }
                if (sql.startsWith('SELECT ma.member_account_id')) {
                    if (sql.includes('WHERE ma.member_id = ?')) return [accounts.filter(a => a.member_id === params[0] && (a.category === 'share_capital' || ['SHARE','SHARES'].includes(a.code)))];
                    return [accounts.filter(a => params[0].includes(a.member_account_id))];
                }
                if (sql.startsWith('SELECT mle.direction')) {
                    assert.match(sql, /FOR UPDATE/);
                    const ids = params[0];
                    for (const id of ids) assert.ok(releases.has(accounts.find(a => a.member_account_id === id).member_id), 'must lock parent before reading current balance');
                    return [[...ledger, ...pending].filter(row => ids.includes(row.accountId))];
                }
                if (sql.startsWith('INSERT INTO member_ledger_entries')) {
                    if (++count === this.failInsert) throw new Error('simulated insert failure');
                    pending.push({accountId: params[0], direction: params[3], amount: params[4]});
                    return [{affectedRows: 1}];
                }
                throw new Error('Unexpected SQL: ' + sql);
            },
            async commit() { ledger.push(...pending); pending.length = 0; for (const release of releases.values()) release(); releases.clear(); },
            async rollback() { pending.length = 0; for (const release of releases.values()) release(); releases.clear(); }
        };
    };
    return {accounts, ledger, connection};
}
const entry = (amount, accountId = 1, direction = 'credit') => ({amount, accountId, direction, reference: 'TEST', sourceType: 'test', sourceId: 1, narration: 'Synthetic test'});
async function transaction(c, action) { try { await action(c); await c.commit(); } catch (e) { await c.rollback(); throw e; } }
test('exact money parsing rejects invalid and rounded input', () => {
    assert.equal(kobo('0.29'), 29n);
    for (const amount of ['200,000', '1e4', '0.001', '-1', 'NaN', 'Infinity', true, ' 1 ']) assert.throws(() => kobo(amount));
});
test('maximum is cumulative, including the last kobo', () => {
    checkLimit(1999999n, 1n);
    assert.throws(() => checkLimit(1999999n, 2n), {code: 'SHARE_CAPITAL_LIMIT'});
    assert.throws(() => checkLimit(1800000n, 500000n));
});
test('opening import of 200,000 is rejected', async () => {
    const db = database();
    await assert.rejects(transaction(db.connection(), c => validateOpeningShares(c, 1, '200000.00')));
    assert.equal(db.ledger.length, 0);
});
test('opening import also includes existing contributions', async () => {
    const db = database('18000');
    await assert.rejects(transaction(db.connection(), c => validateOpeningShares(c, 1, '5000')));
});
test('exactly 20,000 succeeds and further credits fail', async () => {
    const db = database();
    await transaction(db.connection(), c => postLedgerEntries(c, [entry('20000')]));
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [entry('0.01')])));
});
test('manual adjustment cannot bypass cumulative cap', async () => {
    const db = database('18000');
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [{...entry('5000'), sourceType: 'manual_adjustment'}])));
    assert.equal(db.ledger.length, 1);
});
test('legacy and closed share accounts count toward the cap', async () => {
    const db = database('15000');
    db.ledger.push({accountId: 2, direction: 'credit', amount: '4000'});
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [entry('1000.01')])));
});
test('category also recognizes noncanonical share codes', async () => {
    const db = database('19000', [{member_account_id: 5, member_id: 1, code: 'LEGACY', category: 'share_capital'}]);
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [entry('1000.01', 5)])));
});
test('multiple rows for the same member are summed before posting', async () => {
    const db = database('18000');
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [entry('1500'), entry('1500', 2)])));
    assert.equal(db.ledger.length, 1);
});
test('transfer checks destination before writing either side', async () => {
    const db = database('19000');
    db.ledger.push({accountId: 3, direction: 'credit', amount: '5000'});
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [entry('2000', 3, 'debit'), entry('2000')])));
    assert.equal(db.ledger.length, 2);
});
test('transfer database failure rolls back both sides', async () => {
    const db = database('5000'); const c = db.connection(); c.failInsert = 2;
    await assert.rejects(transaction(c, c => postLedgerEntries(c, [entry('1000', 1, 'debit'), entry('1000', 3)])));
    assert.equal(db.ledger.length, 1);
});
test('debit reversal frees capacity for a balanced replacement', async () => {
    const db = database('20000');
    await transaction(db.connection(), c => postLedgerEntries(c, [entry('20000', 1, 'debit'), entry('18000')]));
    await transaction(db.connection(), c => postLedgerEntries(c, [entry('2000')]));
});
test('legacy over-cap balance can be reduced but cannot receive credits', async () => {
    const db = database('200000');
    await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [entry('1')])));
    await transaction(db.connection(), c => postLedgerEntries(c, [entry('180000', 1, 'debit')]));
});
test('ordinary savings is not subject to the shares cap', async () => {
    const db = database();
    await transaction(db.connection(), c => postLedgerEntries(c, [entry('200000', 4)]));
});
test('invalid direction, zero amount and unknown account fail closed', async () => {
    for (const row of [entry('0'), entry('1', 999), entry('1', 1, 'other')]) {
        const db = database();
        await assert.rejects(transaction(db.connection(), c => postLedgerEntries(c, [row])));
        assert.equal(db.ledger.length, 0);
    }
});
for (const initial of ['0', '18000']) test(`concurrent postings serialize from ${initial}`, async () => {
    const db = database(initial); const amount = initial === '0' ? '15000' : '1500';
    const results = await Promise.allSettled([1,2].map(() => transaction(db.connection(), c => postLedgerEntries(c, [entry(amount)]))));
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
    assert.equal(results.filter(r => r.status === 'rejected')[0].reason.code, 'SHARE_CAPITAL_LIMIT');
});
test('concurrent opening post and receipt cannot both consume capacity', async () => {
    const db = database();
    const results = await Promise.allSettled([
        transaction(db.connection(), async c => { await validateOpeningShares(c, 1, '15000'); await postLedgerEntries(c, [entry('15000')]); }),
        transaction(db.connection(), c => postLedgerEntries(c, [entry('15000')]))
    ]);
    assert.equal(results.filter(r => r.status === 'fulfilled').length, 1);
});
test('frontend reports cumulative capacity and malformed amounts', async () => {
    const { openingSharesError } = await import('../../frontend/src/utils/shareCapital.mjs');
    assert.equal(openingSharesError('20000', 20000), '');
    assert.ok(openingSharesError('200000'));
    assert.ok(openingSharesError('5000', 2000));
    assert.ok(openingSharesError('1.001'));
    assert.equal(openingSharesError('', 0), '');
});



test('all existing application ledger writers use the shared service', () => {
    const fs = require('node:fs');
    const path = require('node:path');
    for (const name of fs.readdirSync(path.join(__dirname, '../src/routes'))) {
        if (!name.endsWith('.js')) continue;
        const source = fs.readFileSync(path.join(__dirname, '../src/routes', name), 'utf8');
        assert.doesNotMatch(source, /(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+member_ledger_entries/i, name);
    }
});
