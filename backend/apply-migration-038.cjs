const path=require('node:path');require('dotenv').config({path:path.join(__dirname,'.env'),quiet:true});const pool=require('./src/db');
(async()=>{try{
 const apply=process.argv.includes('--apply');
 for(const table of ['pending_member_deposits','member_contribution_instructions']){
 const [[c]]=await pool.query("SELECT COUNT(*) n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME=? AND COLUMN_NAME='external_business_payment'",[table]);
 if(Number(c.n)){console.log('Present: '+table+'.external_business_payment');continue;}
 if(apply){await pool.query('ALTER TABLE '+table+' ADD COLUMN external_business_payment DECIMAL(15,2) NOT NULL DEFAULT 0');console.log('Added: '+table+'.external_business_payment');}else console.log('Required: '+table+'.external_business_payment');
 }
 if(apply){await pool.query("ALTER TABLE opening_debt_schedules MODIFY COLUMN liability_type ENUM('normal_loan','compassion_loan','internal_business','external_business') NOT NULL");console.log('External imported-debt schedule type enabled.');}
 else console.log('Inspection only. Run with --apply to install migration 038 before publishing.');
 console.log('No balances, repayment terms, pending plans or financial postings changed.');
}catch(e){console.log('Migration did not complete: '+(e.code||e.name));process.exitCode=1;}finally{await pool.end()}})();
