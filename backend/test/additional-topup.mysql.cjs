const assert=require('node:assert/strict'),crypto=require('node:crypto'),fs=require('node:fs');
const base='C:/CooperativeSystem/backend';
if(process.env.RUN_ISOLATED_MYSQL_TESTS!=='1'){console.log('Set RUN_ISOLATED_MYSQL_TESTS=1 to run synthetic database tests.');process.exit(0);}
require(base+'/node_modules/dotenv').config({path:base+'/.env',quiet:true});
const app=require(base+'/src/db'),mysql=require(base+'/node_modules/mysql2/promise');
const topups=require(base+'/src/services/depositTopups'),additional=require(base+'/src/services/additionalLoan');
const schema='coop_topup_test_'+crypto.randomBytes(8).toString('hex');let pool,created=false;
(async()=>{try{
 await app.query('CREATE DATABASE `'+schema+'`');created=true;const cfg=app.pool.config.connectionConfig;
 pool=mysql.createPool({host:cfg.host,port:cfg.port,user:cfg.user,password:cfg.password,ssl:cfg.ssl,database:schema,connectionLimit:4});
 const ddl=[
 'CREATE TABLE members(member_id BIGINT PRIMARY KEY)',
 "CREATE TABLE cooperative_periods(period_id INT PRIMARY KEY,period_year INT,period_month INT,start_date DATE,end_date DATE,status VARCHAR(30))",
 "INSERT INTO cooperative_periods VALUES(1,YEAR(CURDATE()),MONTH(CURDATE()),DATE_SUB(CURDATE(),INTERVAL 10 DAY),DATE_ADD(CURDATE(),INTERVAL 20 DAY),'open')",
 `CREATE TABLE pending_member_deposits(pending_deposit_id BIGINT PRIMARY KEY,member_id BIGINT,payment_date DATE,amount DECIMAL(15,2),payment_method_id INT,bank_account_id INT,status VARCHAR(30),receipt_id BIGINT,member_authorized_at DATETIME,protected_amount DECIMAL(15,2),distributable_amount DECIMAL(15,2),compulsory_allocations JSON,loan_payment DECIMAL(15,2),compassion_loan_payment DECIMAL(15,2),business_payment DECIMAL(15,2),external_business_payment DECIMAL(15,2),target_savings DECIMAL(15,2),ordinary_savings DECIMAL(15,2),loan_allocation_mode VARCHAR(30))`,
 'CREATE TABLE audit_logs(audit_id BIGINT PRIMARY KEY AUTO_INCREMENT,user_id BIGINT,action VARCHAR(60),entity_type VARCHAR(60),entity_id BIGINT,before_data JSON,after_data JSON)',
 'CREATE TABLE financing_products(product_id INT PRIMARY KEY,product_code VARCHAR(30))',
 'CREATE TABLE financing_accounts(financing_id BIGINT PRIMARY KEY,member_id BIGINT,product_id INT,status VARCHAR(30),maturity_date DATE)',
 'CREATE TABLE financing_installments(installment_id BIGINT PRIMARY KEY,financing_id BIGINT,total_due DECIMAL(15,2),amount_paid DECIMAL(15,2),due_date DATE)',
 'CREATE TABLE business_transactions(business_id BIGINT PRIMARY KEY,member_id BIGINT,business_type VARCHAR(30),status VARCHAR(30))',
 'CREATE TABLE business_installments(business_installment_id BIGINT PRIMARY KEY,business_id BIGINT,amount_due DECIMAL(15,2),amount_paid DECIMAL(15,2),due_date DATE)',
 'CREATE TABLE member_opening_balances(opening_balance_id BIGINT PRIMARY KEY,member_id BIGINT,status VARCHAR(30),effective_date DATE,normal_loan_outstanding DECIMAL(15,2),compassion_loan_outstanding DECIMAL(15,2),internal_business_outstanding DECIMAL(15,2),external_business_outstanding DECIMAL(15,2))',
 'CREATE TABLE member_opening_liability_repayments(repayment_id BIGINT PRIMARY KEY AUTO_INCREMENT,opening_balance_id BIGINT,member_id BIGINT,liability_type VARCHAR(40),amount DECIMAL(15,2),payment_date DATE,reversed_at DATETIME)',
 'CREATE TABLE opening_debt_schedules(schedule_id BIGINT PRIMARY KEY AUTO_INCREMENT,opening_balance_id BIGINT,liability_type VARCHAR(40),remaining_months INT,first_period_id INT,principal_at_start DECIMAL(15,2))',
 'CREATE TABLE receipts(receipt_id BIGINT PRIMARY KEY AUTO_INCREMENT,amount DECIMAL(15,2))',
 'INSERT INTO members VALUES(1)',"INSERT INTO financing_products VALUES(1,'QH-001')",
 "INSERT INTO financing_accounts VALUES(1,1,1,'active',DATE_ADD(CURDATE(),INTERVAL 5 MONTH))",
 'INSERT INTO financing_installments VALUES(1,1,1000,0,CURDATE())'
 ];for(const sql of ddl)await pool.query(sql);
 for(let i=0;i<2;i++)for(const sql of fs.readFileSync(base+'/sql/040_additional_and_topups.sql','utf8').split(';').map(x=>x.trim()).filter(Boolean))await pool.query(sql);
 console.log('PASS migration 040 installs twice safely in isolated schema');
 await pool.query("INSERT INTO pending_member_deposits(pending_deposit_id,member_id,payment_date,amount,payment_method_id,bank_account_id,status,protected_amount,distributable_amount,compulsory_allocations) VALUES(1,1,CURDATE(),900,2,3,'awaiting_member',350,550,JSON_OBJECT('developmentLevy',300,'feasibilityLevy',50)),(2,1,CURDATE(),100,2,3,'awaiting_member',0,100,JSON_OBJECT())");
 await pool.query('INSERT INTO pending_deposit_topups(pending_deposit_id,parent_deposit_id,linked_by) VALUES(2,1,1)');
 let c=await pool.getConnection();await c.beginTransaction();
 async function poster(req,res,execution){await execution.connection.query('INSERT INTO receipts(amount) VALUES(?)',[req.body.totalAmount]);
  if(req.body.previewOnly){await execution.connection.query('ROLLBACK TO SAVEPOINT auto_plan_preview');return res.json({success:true,preview:{protectedAmount:0,distributableAmount:100,allocations:{}}});}
  return res.json({success:true,receipt:{allocations:{developmentLevy:300,feasibilityLevy:50}}});}
 const preview=await topups.previewTopup(c,1,{totalAmount:100,paymentDate:new Date().toISOString().slice(0,10)},poster,1);
 assert.equal(preview.preview.protectedAmount,0);const [[count]]=await c.query('SELECT COUNT(*) n FROM receipts');assert.equal(count.n,0);await c.rollback();c.release();
 console.log('PASS deduction simulation rolls back every temporary receipt');
 async function authorize(){const c=await pool.getConnection();try{await c.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');await c.beginTransaction();const r=await topups.authorizeGroup(c,1,1,{loanPayment:650},[1,2]);await c.commit();return r;}catch(e){await c.rollback();throw e;}finally{c.release();}}
 const attempts=await Promise.allSettled([authorize(),authorize()]);assert.equal(attempts.filter(x=>x.status==='fulfilled').length,1);
 const [payments]=await pool.query('SELECT pending_deposit_id,loan_payment,status,payment_method_id,bank_account_id FROM pending_member_deposits ORDER BY pending_deposit_id');assert.deepEqual(payments.map(x=>Number(x.loan_payment)),[550,100]);assert.ok(payments.every(x=>x.status==='ready_to_post'&&x.payment_method_id===2&&x.bank_account_id===3));
 console.log('PASS concurrent combined authorization commits once and preserves payment sources');
 c=await pool.getConnection();await c.beginTransaction();await assert.rejects(topups.checkPostingOrder(c,{pending_deposit_id:2,member_id:1}),{code:'TOPUP_REVIEW_REQUIRED'});await assert.rejects(topups.assertIndependentRecalculation(c,1),{code:'TOPUP_REVIEW_REQUIRED'});await c.query("UPDATE pending_member_deposits SET status='posted' WHERE pending_deposit_id=1");assert.equal(await topups.checkPostingOrder(c,{pending_deposit_id:2,member_id:1}),true);await c.rollback();c.release();
 console.log('PASS linked top-ups cannot post before parent or recalculate shared charges separately');
 const context=await additional.additionalContext(pool,1);assert.equal(context.available,true);await additional.saveAdditional(pool,1,context);await additional.checkAdditionalApproval(pool,1,1,context.firstDueDate,context.remainingPayments);await assert.rejects(additional.checkAdditionalApproval(pool,1,1,context.firstDueDate,18),{code:'ADDITIONAL_LOAN_TERM_CHANGED'});
 console.log('PASS additional-loan metadata persists original maturity and rejects extensions');
}catch(e){console.log('FAILED '+(e.code||e.name)+': '+e.message);process.exitCode=1;}finally{if(pool)await pool.end();if(created)await app.query('DROP DATABASE `'+schema+'`');await app.end();}})();
