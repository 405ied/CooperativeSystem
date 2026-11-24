const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
if(process.env.RUN_ISOLATED_MYSQL_TESTS!=='1'){console.log('Set RUN_ISOLATED_MYSQL_TESTS=1.');process.exit(0);}
const base=path.resolve(__dirname,'..');require(base+'/node_modules/dotenv').config({path:base+'/.env',quiet:true});const mysql=require(base+'/node_modules/mysql2/promise'),appPool=require('../src/db');
const {loadAutomaticContext,planAutomaticAllocation}=require('../src/services/automaticPriority');
const schema='coop_priority_test_'+crypto.randomBytes(8).toString('hex');let pool,created=false;
(async()=>{try{
 const conf=appPool.pool.config.connectionConfig;await appPool.query('CREATE DATABASE `'+schema+'`');created=true;pool=mysql.createPool({host:conf.host,port:conf.port,user:conf.user,password:conf.password,ssl:conf.ssl,database:schema,connectionLimit:3});
 for(const sql of [
 'CREATE TABLE cooperative_periods(period_id BIGINT PRIMARY KEY,start_date DATE,end_date DATE)',
 "INSERT INTO cooperative_periods VALUES(1,'2026-10-21','2026-11-20')",
 'CREATE TABLE members(member_id BIGINT PRIMARY KEY)',
 'INSERT INTO members VALUES(1)',
 'CREATE TABLE member_contribution_instructions(instruction_id BIGINT PRIMARY KEY,member_id BIGINT UNIQUE,loan_payment DECIMAL(15,2),compassion_loan_payment DECIMAL(15,2),business_payment DECIMAL(15,2),external_business_payment DECIMAL(15,2),target_savings DECIMAL(15,2),ordinary_savings DECIMAL(15,2),loan_allocation_mode VARCHAR(20),status VARCHAR(20),authorized_at DATETIME)',
 "INSERT INTO member_contribution_instructions VALUES(33,1,89650,0,55000,0,0,0,'separate','active',NOW())",
 'CREATE TABLE receipts(receipt_id BIGINT PRIMARY KEY,member_id BIGINT,receipt_date DATE,status VARCHAR(20))',
 "INSERT INTO receipts VALUES(1,1,'2026-10-30','posted')",
 'CREATE TABLE receipt_allocations(receipt_allocation_id BIGINT PRIMARY KEY,receipt_id BIGINT,allocation_type VARCHAR(50),amount DECIMAL(15,2),financing_id BIGINT)',
 "INSERT INTO receipt_allocations VALUES(1,1,'financing_repayment',89650,NULL),(2,1,'internal_business_repayment',55000,NULL)",
 'CREATE TABLE financing_accounts(financing_id BIGINT PRIMARY KEY,product_id BIGINT)',
 'CREATE TABLE financing_products(product_id BIGINT PRIMARY KEY,product_code VARCHAR(20))',
 'CREATE TABLE member_opening_liability_repayments(repayment_id BIGINT PRIMARY KEY,member_id BIGINT,receipt_id BIGINT,liability_type VARCHAR(30),amount DECIMAL(15,2),payment_date DATE,reversed_at DATETIME)',
 "INSERT INTO member_opening_liability_repayments VALUES(1,1,1,'normal_loan',89650,'2026-10-30',NULL),(2,1,1,'internal_business',55000,'2026-10-30',NULL)",
 'CREATE TABLE business_transactions(business_id BIGINT PRIMARY KEY,member_id BIGINT,business_no VARCHAR(30),business_type VARCHAR(20),status VARCHAR(20),profit_percent DECIMAL(15,2),tenure_months INT)',
 'CREATE TABLE business_installments(business_installment_id BIGINT PRIMARY KEY,business_id BIGINT,installment_no INT,due_date DATE,amount_due DECIMAL(15,2),amount_paid DECIMAL(15,2),status VARCHAR(30))'
 ])await pool.query(sql);
 const q={issues:[],minimums:{normalLoan:0,compassionLoan:0,internalBusiness:0,externalBusiness:0},outstanding:{normalLoan:1135200,compassionLoan:0,internalBusiness:55000,externalBusiness:0}};
 let ctx=await loadAutomaticContext(pool,1,'2026-11-20',{locking:false});assert.equal(ctx.paid.normalLoan,'89650.00');assert.equal(ctx.paid.internalBusiness,'55000.00');let p=planAutomaticAllocation(q,5500000n,ctx);assert.equal(p.businessPayment,5500000n);assert.equal(p.normalLoanPayment,0n);console.log('PASS saved monthly instructions and prior opening repayments produce Waheed business clearance.');
 await pool.query("UPDATE member_contribution_instructions SET target_savings=20000,loan_payment=0,business_payment=0");await pool.query("INSERT INTO receipts VALUES(2,1,'2026-11-01','posted')");await pool.query("INSERT INTO receipt_allocations VALUES(3,2,'target_savings',10000,NULL)");
 ctx=await loadAutomaticContext(pool,1,'2026-11-20',{locking:false});p=planAutomaticAllocation({...q,outstanding:{}},2000000n,ctx);assert.equal(p.targetSavings,1000000n);assert.equal(p.ordinarySavings,1000000n);console.log('PASS previously posted target savings reduce the standing monthly request.');
 await pool.query("UPDATE member_contribution_instructions SET status='paused'");ctx=await loadAutomaticContext(pool,1,'2026-11-20',{locking:false});assert.equal(ctx.standing,null);p=planAutomaticAllocation({...q,outstanding:{}},2000000n,ctx);assert.equal(p.targetSavings,0n);console.log('PASS paused instructions do not redirect automatic savings.');
 await pool.query("UPDATE receipts SET status='reversed' WHERE receipt_id=1");await pool.query("UPDATE member_opening_liability_repayments SET reversed_at=NOW() WHERE receipt_id=1");ctx=await loadAutomaticContext(pool,1,'2026-11-20',{locking:false});assert.equal(ctx.paid.normalLoan,'0.00');assert.equal(ctx.paid.internalBusiness,'0.00');console.log('PASS reversed receipts and repayments no longer satisfy monthly standing instructions.');
 await pool.query("INSERT INTO business_transactions VALUES(1,1,'COMMODITY','internal','active',10,10),(2,1,'RAM','internal','active',5,4),(3,1,'FOOD','internal','active',5,3)");
 await pool.query("INSERT INTO business_installments VALUES(1,1,1,'2026-10-21',10000,0,'pending'),(2,2,1,'2026-10-29',10000,0,'pending'),(3,3,1,'2026-11-15',10000,0,'pending')");
 ctx=await loadAutomaticContext(pool,1,'2026-11-20',{locking:false});assert.deepEqual(ctx.businesses.map(x=>Number(x.priority)).sort((a,b)=>a-b),[3,4,10]);
 const source=fs.readFileSync(base+'/src/routes/collections.js','utf8');const block=source.slice(source.indexOf('const [futureBusinessInstallments]'));const template=block.match(/`([\s\S]*?)`/)[1];const query=new Function('execution','return `'+template+'`;')({automaticAllocation:true});const [ordered]=await pool.query(query,[1]);assert.deepEqual(ordered.map(x=>Number(x.business_id)),[3,2,1]);console.log('PASS actual posting query selects foodstuff, then Ileya ram, then commodity despite opposite due dates.');
 const c=await pool.getConnection();try{await c.beginTransaction();await c.query('SELECT member_id FROM members WHERE member_id=1 FOR UPDATE');const locked=await loadAutomaticContext(c,1,'2026-11-20');assert.equal(locked.standing,null);await c.rollback();}finally{c.release();}console.log('PASS automatic context supports the posting member-lock transaction.');
 console.log('6 isolated automatic-priority database checks passed.');
}catch(e){console.log(JSON.stringify({error:e.code||e.name,message:e.name==='AssertionError'?e.message:e.sqlMessage||e.message}));process.exitCode=1;}
finally{if(pool)await pool.end();if(created&&/^coop_priority_test_[a-f0-9]{16}$/.test(schema)){await appPool.query('DROP DATABASE `'+schema+'`');console.log('Synthetic database removed.');}await appPool.end();}})();
