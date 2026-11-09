// Optional owner-run correction. --apply is required to commit this exact unpaid assessment change.
const path=require('node:path'),assert=require('node:assert/strict');
require('dotenv').config({path:path.join(__dirname,'.env'),quiet:true});const pool=require('./src/db');
const targets={registration_fee:['1000.00','3000.00'],bylaw_fee:['500.00','1000.00'],passbook_fee:['500.00','1000.00']};
(async()=>{let c;try{c=await pool.getConnection();await c.beginTransaction();
 const [[member]]=await c.query('SELECT member_id,membership_no FROM members WHERE member_id=128 FOR UPDATE');assert.equal(member.membership_no,'OS/A/26/125');
 const [before]=await c.query('SELECT * FROM member_onboarding_charges WHERE member_id=128 ORDER BY charge_type FOR UPDATE');assert.equal(before.length,3);
 if(before.every(row=>row.amount_due===targets[row.charge_type]?.[1])){await c.rollback();console.log('This member already has the reviewed assessment. Nothing changed.');return;}
 for(const row of before){assert.ok(targets[row.charge_type]);assert.equal(row.amount_due,targets[row.charge_type][0]);assert.equal(row.amount_paid,'0.00');assert.equal(row.status,'unpaid');}
 for(const [type,[oldAmount,newAmount]] of Object.entries(targets))await c.query("UPDATE member_onboarding_charges SET amount_due=? WHERE member_id=128 AND charge_type=? AND amount_due=? AND amount_paid=0 AND status='unpaid'",[newAmount,type,oldAmount]);
 const [after]=await c.query('SELECT * FROM member_onboarding_charges WHERE member_id=128 ORDER BY charge_type');
 await c.query("INSERT INTO audit_logs (user_id,action,entity_type,entity_id,before_data,after_data) VALUES (1,'correct_onboarding_fees','member',128,?,?)",[JSON.stringify(before),JSON.stringify({charges:after,reason:'Owner-approved onboarding policy effective 1 October 2026: registration 3000, bylaw 1000, passbook 1000. Previously unpaid assessment only.'})]);
 if(process.argv.includes('--apply')){await c.commit();console.log('Unpaid member assessment corrected from NGN 2,000 to NGN 5,000 with audit history.');}
 else{await c.rollback();console.log('Dry run rolled back. Planned unpaid assessment: registration 3000, bylaw 1000, passbook 1000; total NGN 5,000.');}
}catch(error){if(c)await c.rollback();console.log('No correction committed: '+(error.code||error.name));process.exitCode=1;}
finally{if(c)c.release();await pool.end();}})();
