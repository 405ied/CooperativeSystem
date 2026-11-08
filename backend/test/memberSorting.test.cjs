const {test} = require('node:test');
const assert = require('node:assert/strict');
const {memberOrderBy} = require('../src/services/memberSorting');
const load = () => import('../../frontend/src/utils/memberSorting.mjs');
const members = [
    {member_id: 50, membership_no: 'OS/A/16/026', first_name: 'Zainab'},
    {member_id: 40, membership_no: 'OS/A/20/001', first_name: 'Amina'},
    {member_id: 30, membership_no: 'OS/A/15/010', first_name: 'Bala'},
    {member_id: 20, membership_no: 'OS/AS/18/002', first_name: 'Fatima'},
];
const numbers = rows => rows.map(m => m.membership_no.split('/').pop());
test('default puts member 001 first regardless of joining year or list input order',async()=>{
    const {sortMembers}=await load();
    assert.deepEqual(numbers(sortMembers(members)),['001','002','010','026']);
});
test('highest member number first uses numeric sequence',async()=>{
    const {sortMembers}=await load();
    assert.deepEqual(numbers(sortMembers(members,'membership_desc')),['026','010','002','001']);
});
test('natural number ordering handles unpadded values',async()=>{
    const {sortMembers}=await load();
    assert.deepEqual(numbers(sortMembers([{membership_no:'OS/A/16/10'},{membership_no:'OS/A/16/2'}])),['2','10']);
});
test('name ordering works both ways',async()=>{
    const {sortMembers}=await load();
    assert.deepEqual(sortMembers(members,'name_asc').map(m=>m.first_name),['Amina','Bala','Fatima','Zainab']);
    assert.deepEqual(sortMembers(members,'name_desc').map(m=>m.first_name),['Zainab','Fatima','Bala','Amina']);
});
test('newest and oldest added order use registration IDs',async()=>{
    const {sortMembers}=await load();
    assert.deepEqual(sortMembers(members,'newest').map(m=>m.member_id),[50,40,30,20]);
    assert.deepEqual(sortMembers(members,'oldest').map(m=>m.member_id),[20,30,40,50]);
});
test('search subsets retain the chosen order and original array is untouched',async()=>{
    const {sortMembers}=await load();const original=[...members];
    const sorted=sortMembers(members,'membership_asc');
    assert.deepEqual(numbers(sorted.filter(m=>m.membership_no.includes('/16/')||m.first_name==='Amina')),['001','026']);
    assert.deepEqual(members,original);
});
test('missing numbers are last in either direction and ties are deterministic',async()=>{
    const {sortMembers}=await load();const rows=[{member_id:5},{member_id:2,membership_no:'OS/A/16/001'},{member_id:1,membership_no:'OS/A/16/001'}];
    for(const sort of ['membership_asc','membership_desc'])assert.deepEqual(sortMembers(rows,sort).map(m=>m.member_id),[1,2,5]);
});
test('server ordering is allowlisted; input cannot become SQL',()=>{
    assert.match(memberOrderBy(),/SUBSTRING_INDEX/);
    for(const sort of ['membership_asc','membership_desc','name_asc','name_desc','newest','oldest'])assert.ok(memberOrderBy(sort));
    for(const sort of ['__proto__','constructor','m.member_id; DROP TABLE members','invalid'])assert.equal(memberOrderBy(sort),null);
});
