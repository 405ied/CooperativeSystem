// Owner-run migration. Default is inspection only; --apply explicitly changes schema/policy.
const path=require('node:path'),fs=require('node:fs');
require('dotenv').config({path:path.join(__dirname,'.env'),quiet:true});
const pool=require('./src/db');
const changes=[
 ['member_contribution_instructions','compassion_loan_payment','DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER loan_payment'],
 ['member_contribution_instructions','loan_allocation_mode',"ENUM('combined','separate') NOT NULL DEFAULT 'combined' AFTER compassion_loan_payment"],
 ['pending_member_deposits','compassion_loan_payment','DECIMAL(15,2) NOT NULL DEFAULT 0 AFTER loan_payment'],
 ['pending_member_deposits','loan_allocation_mode',"ENUM('combined','separate') NOT NULL DEFAULT 'combined' AFTER compassion_loan_payment"]
];
(async()=>{let c;try{
 c=await pool.getConnection();const apply=process.argv.includes('--apply');
 for(const [table,column,definition] of changes){
  const [[row]]=await c.query('SELECT COUNT(*) AS present FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME=?',[table,column]);
  if(row.present){console.log('Present: '+table+'.'+column);continue;}
  if(apply){await c.query(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);console.log('Added: '+table+'.'+column);}
  else console.log('Required: '+table+'.'+column);
 }
 if(apply){
  await c.beginTransaction();
  const sql=fs.readFileSync(path.join(__dirname,'sql/036_independent_onboarding_fee_dates.sql'),'utf8').replace(/^--.*$/gm,'');
  for(const statement of sql.split(';').map(s=>s.trim()).filter(Boolean))await c.query(statement);
  await c.commit();console.log('Fee policy applied: onboarding 2026-10-01; development levy 2027-01-21.');
 }else console.log('Inspection only. Run this script yourself with --apply before deploying the new allocation fields.');
 console.log('No member fees, receipts, repayments or allocations were rewritten.');
}catch(error){if(c)await c.rollback();console.log('Migration did not complete: '+(error.code||error.name));process.exitCode=1;}
finally{if(c)c.release();await pool.end();}})();
