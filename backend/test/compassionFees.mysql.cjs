const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base=path.resolve(__dirname,'..');if(process.env.RUN_ISOLATED_MYSQL_TESTS!=='1'){console.log('Set RUN_ISOLATED_MYSQL_TESTS=1 to run the isolated test.');process.exit(0);}
require(base+'/node_modules/dotenv').config({path:base+'/.env',quiet:true});const mysql=require(base+'/node_modules/mysql2/promise'),appPool=require(base+'/src/db');
const schema='coop_comp_test_'+crypto.randomBytes(8).toString('hex'),settings=appPool.pool.config.connectionConfig;let pool,created=false;
async function applyFile(name){const text=fs.readFileSync(path.join(base,'sql',name),'utf8').replace(/^--.*$/gm,'');for(const statement of text.split(';').map(s=>s.trim()).filter(Boolean))await pool.query(statement);}
(async()=>{try{
 await appPool.query('CREATE DATABASE `'+schema+'`');created=true;
 pool=mysql.createPool({host:settings.host,port:settings.port,user:settings.user,password:settings.password,ssl:settings.ssl,database:schema,connectionLimit:3});
 for(const sql of [
  `CREATE TABLE member_contribution_instructions(instruction_id BIGINT PRIMARY KEY AUTO_INCREMENT,member_id BIGINT UNIQUE,loan_payment DECIMAL(15,2) DEFAULT 0,business_payment DECIMAL(15,2) DEFAULT 0,target_savings DECIMAL(15,2) DEFAULT 0,ordinary_savings DECIMAL(15,2) DEFAULT 0,status VARCHAR(20) DEFAULT 'active',authorized_at DATETIME DEFAULT CURRENT_TIMESTAMP,updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`,
  `CREATE TABLE pending_member_deposits(pending_deposit_id BIGINT PRIMARY KEY,member_id BIGINT,payment_date DATE,amount DECIMAL(15,2),distributable_amount DECIMAL(15,2),protected_amount DECIMAL(15,2) DEFAULT 0,compulsory_allocations JSON,external_reference VARCHAR(100),loan_payment DECIMAL(15,2) DEFAULT 0,business_payment DECIMAL(15,2) DEFAULT 0,target_savings DECIMAL(15,2) DEFAULT 0,ordinary_savings DECIMAL(15,2) DEFAULT 0,status VARCHAR(30) DEFAULT 'awaiting_member',allocation_due_at DATETIME,member_authorized_at DATETIME,receipt_id BIGINT,confirmed_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB`,
  `CREATE TABLE cooperative_periods(period_id INT PRIMARY KEY,start_date DATE,end_date DATE,status VARCHAR(20)) ENGINE=InnoDB`,
  `CREATE TABLE receipts(receipt_id BIGINT PRIMARY KEY,status VARCHAR(20)) ENGINE=InnoDB`,
  `CREATE TABLE system_settings(setting_key VARCHAR(100) PRIMARY KEY,setting_value TEXT,data_type VARCHAR(20),description VARCHAR(255)) ENGINE=InnoDB`,
  `CREATE TABLE member_onboarding_charges(onboarding_charge_id BIGINT PRIMARY KEY,member_id BIGINT,charge_type VARCHAR(40),amount_due DECIMAL(15,2),amount_paid DECIMAL(15,2),status VARCHAR(20)) ENGINE=InnoDB`,
  "INSERT INTO member_contribution_instructions(member_id,loan_payment,business_payment) VALUES(1,100,50)",
  "INSERT INTO pending_member_deposits(pending_deposit_id,member_id,payment_date,amount,distributable_amount,loan_payment,allocation_due_at) VALUES(1,1,CURDATE(),500,500,70,DATE_ADD(NOW(),INTERVAL 72 HOUR))",
  "INSERT INTO cooperative_periods VALUES(1,DATE_SUB(CURDATE(),INTERVAL 1 DAY),DATE_ADD(CURDATE(),INTERVAL 4 DAY),'open')",
  "INSERT INTO member_onboarding_charges VALUES(1,1,'registration_fee',1000,1000,'paid')"
 ])await pool.query(sql);
 for(const sql of [
 'CREATE TABLE members(member_id BIGINT PRIMARY KEY) ENGINE=InnoDB','INSERT INTO members VALUES(1)',
 'ALTER TABLE cooperative_periods ADD COLUMN period_year INT DEFAULT 2026, ADD COLUMN period_month INT DEFAULT 10',
 'CREATE TABLE financing_products(product_id BIGINT PRIMARY KEY,product_code VARCHAR(20)) ENGINE=InnoDB',
 'CREATE TABLE financing_accounts(financing_id BIGINT PRIMARY KEY,member_id BIGINT,product_id BIGINT,status VARCHAR(20)) ENGINE=InnoDB',
 'CREATE TABLE financing_installments(installment_id BIGINT PRIMARY KEY,financing_id BIGINT,total_due DECIMAL(15,2),amount_paid DECIMAL(15,2),due_date DATE) ENGINE=InnoDB',
 'CREATE TABLE business_transactions(business_id BIGINT PRIMARY KEY,member_id BIGINT,business_type VARCHAR(20),status VARCHAR(20)) ENGINE=InnoDB',
 'CREATE TABLE business_installments(installment_id BIGINT PRIMARY KEY,business_id BIGINT,amount_due DECIMAL(15,2),amount_paid DECIMAL(15,2),due_date DATE) ENGINE=InnoDB',
 'CREATE TABLE member_opening_balances(opening_balance_id BIGINT PRIMARY KEY,member_id BIGINT,status VARCHAR(20),effective_date DATE,normal_loan_outstanding DECIMAL(15,2),compassion_loan_outstanding DECIMAL(15,2),internal_business_outstanding DECIMAL(15,2),external_business_outstanding DECIMAL(15,2)) ENGINE=InnoDB'
 ])await pool.query(sql);
 const {pendingLoanResetSql}=require(base+'/src/services/loanAllocations');
 async function checkReset(){
  const c=await pool.getConnection();
  try{await c.beginTransaction();
   await c.query(`UPDATE pending_member_deposits SET loan_payment=0, ${await pendingLoanResetSql(c)}business_payment=0 WHERE pending_deposit_id=1`);
   const [[row]]=await c.query('SELECT * FROM pending_member_deposits WHERE pending_deposit_id=1');
   assert.equal(row.loan_payment,'0.00');
   if('compassion_loan_payment' in row)assert.equal(row.compassion_loan_payment,'0.00');
   if('loan_allocation_mode' in row)assert.equal(row.loan_allocation_mode,'combined');
  }finally{await c.rollback();c.release();}
 }
 await checkReset();console.log('PASS: reversal reset SQL works before migration without changing stored test amounts.');
 const Module=require('node:module'),routerPath=require.resolve(base+'/src/routes/memberPortal'),originalLoad=Module._load;let router;
 try{Module._load=function(request,parent,isMain){if(parent?.filename===routerPath&&request==='../db')return pool;return originalLoad.call(this,request,parent,isMain);};router=require(routerPath);}finally{Module._load=originalLoad;}
 async function invoke(method,route,body={},params={}){const layer=router.stack.find(x=>x.route?.path===route&&x.route.methods[method]);assert.ok(layer);let status=200,data;await layer.route.stack.at(-1).handle({member:{memberId:1},body,params},{status(code){status=code;return this;},json(value){data=value;return this;}});return {status,data};}
 let r=await invoke('get','/contribution-instruction');assert.equal(r.data.supportsSeparateLoanAllocation,false);console.log('PASS: feature reports unavailable before the schema migration.');
 await applyFile('035_separate_compassion_allocations.sql');
 await applyFile('037_opening_debt_schedules.sql');
 await applyFile('038_external_opening_repayments.sql');
 await checkReset();console.log('PASS: reversal reset SQL works after migration.');
 let [[legacy]]=await pool.query('SELECT loan_payment,compassion_loan_payment,loan_allocation_mode FROM member_contribution_instructions WHERE member_id=1');assert.equal(legacy.loan_payment,'100.00');assert.equal(legacy.compassion_loan_payment,'0.00');assert.equal(legacy.loan_allocation_mode,'combined');
 let [[pending]]=await pool.query('SELECT loan_payment,compassion_loan_payment,loan_allocation_mode FROM pending_member_deposits');assert.equal(pending.loan_payment,'70.00');assert.equal(pending.loan_allocation_mode,'combined');console.log('PASS: migration preserves legacy amounts and combined semantics.');
 r=await invoke('put','/contribution-instruction',{loanPayment:100,compassionLoanPayment:75,businessPayment:50,loanAllocationMode:'separate'});assert.equal(r.status,200);assert.equal(r.data.instruction.total,225);
 r=await invoke('get','/contribution-instruction');assert.equal(r.data.supportsSeparateLoanAllocation,true);assert.equal(r.data.instruction.loanPayment,100);assert.equal(r.data.instruction.compassionLoanPayment,75);assert.equal(r.data.instruction.loanAllocationMode,'separate');console.log('PASS: separate standing instruction saves and reloads through the real handlers.');
 r=await invoke('put','/pending-deposits/:pendingDepositId/allocation',{loanPayment:0,compassionLoanPayment:125,businessPayment:0,targetSavings:0,ordinarySavings:0,loanAllocationMode:'separate'},{pendingDepositId:1});assert.equal(r.status,200);
 r=await invoke('get','/pending-deposits');const deposit=r.data.deposits[0];assert.equal(deposit.compassionLoanPayment,125);assert.equal(deposit.loanPayment,0);assert.equal(deposit.loanAllocationMode,'separate');assert.equal(deposit.status,'ready_to_post');console.log('PASS: deposit authorization preserves the compassion amount separately.');
 r=await invoke('put','/contribution-instruction',{loanPayment:0,compassionLoanPayment:'1.001'});assert.equal(r.status,409);const [[unchanged]]=await pool.query('SELECT compassion_loan_payment FROM member_contribution_instructions WHERE member_id=1');assert.equal(unchanged.compassion_loan_payment,'75.00');console.log('PASS: invalid precision cannot overwrite a saved allocation.');
 r=await invoke('put','/contribution-instruction',{loanPayment:90,businessPayment:10});assert.equal(r.status,200);const [[oldClient]]=await pool.query('SELECT loan_allocation_mode FROM member_contribution_instructions WHERE member_id=1');assert.equal(oldClient.loan_allocation_mode,'combined');console.log('PASS: an older client retains combined-loan behavior.');
 const [before]=await pool.query('SELECT * FROM member_onboarding_charges');await applyFile('036_independent_onboarding_fee_dates.sql');const [after]=await pool.query('SELECT * FROM member_onboarding_charges');assert.deepEqual(after,before);console.log('PASS: fee-policy migration does not rewrite assessed or paid member fees.');
 const {getCooperativeFeeSettings}=require(base+'/src/services/feeSettings');let f=await getCooperativeFeeSettings(pool,'2026-11-08');assert.deepEqual([f.registration_fee,f.bylaw_fee,f.passbook_fee,f.development_levy_monthly],[3000,1000,1000,300]);f=await getCooperativeFeeSettings(pool,'2027-01-01');assert.equal(f.development_levy_monthly,300);f=await getCooperativeFeeSettings(pool,'2027-01-20');assert.equal(f.development_levy_monthly,300);f=await getCooperativeFeeSettings(pool,'2027-01-21');assert.equal(f.development_levy_monthly,1000);f=await getCooperativeFeeSettings(pool,'2026-09-30');assert.equal(f.registration_fee,1000);console.log('PASS: migrated settings enforce October onboarding rates and January-only development increase.');
 await applyFile('036_independent_onboarding_fee_dates.sql');console.log('PASS: fee-policy migration can be safely repeated.');console.log('11 isolated MySQL/API checks passed.');
}catch(error){console.log(JSON.stringify({error:error.code||error.name,message:error.name==='AssertionError'?error.message:'Isolated test failed.'}));process.exitCode=1;}
finally{if(pool)await pool.end();if(created&&/^coop_comp_test_[a-f0-9]{16}$/.test(schema)){await appPool.query('DROP DATABASE `'+schema+'`');console.log('Synthetic database removed.');}await appPool.end();}})();
