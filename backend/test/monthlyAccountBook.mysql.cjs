const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
if(process.env.RUN_ISOLATED_MYSQL_TESTS!=='1'){console.log('Set RUN_ISOLATED_MYSQL_TESTS=1.');process.exit(0);}
const base=path.resolve(__dirname,'..');require(base+'/node_modules/dotenv').config({path:base+'/.env',quiet:true});
const mysql=require(base+'/node_modules/mysql2/promise'),appPool=require('../src/db');
const {generateBook,freezeBook,getBook}=require('../src/services/monthlyAccountBook');
const schema='coop_mab_test_'+crypto.randomBytes(8).toString('hex');let pool,created=false;
(async()=>{try{
 const config=appPool.pool.config.connectionConfig;await appPool.query('CREATE DATABASE `'+schema+'`');created=true;
 pool=mysql.createPool({host:config.host,port:config.port,user:config.user,password:config.password,ssl:config.ssl,database:schema,connectionLimit:2});
 for(const sql of [
 'CREATE TABLE cooperative_periods(period_id BIGINT PRIMARY KEY,period_name VARCHAR(50),start_date DATE,end_date DATE,status VARCHAR(20))',
 "INSERT INTO cooperative_periods VALUES(1,'October 2026','2026-10-21','2026-11-20','open'),(2,'September 2026','2026-09-21','2026-10-20','closed')",
 'CREATE TABLE members(member_id BIGINT PRIMARY KEY,membership_no VARCHAR(40),first_name VARCHAR(50),middle_name VARCHAR(50),last_name VARCHAR(50))',
 "INSERT INTO members VALUES(2,'OS/A/13/002','Second','','Member'),(1,'OS/A/13/001','First','','Member')",
 'CREATE TABLE receipts(receipt_id BIGINT PRIMARY KEY,member_id BIGINT,receipt_date DATE,amount DECIMAL(15,2),status VARCHAR(20),journal_id BIGINT,reversal_journal_id BIGINT)',
 "INSERT INTO receipts VALUES(1,1,'2026-10-29',100,'reversed',1,2),(2,1,'2026-10-30',100,'posted',3,NULL),(3,2,'2026-09-30',50,'reversed',4,5)",
 'CREATE TABLE journal_entries(journal_id BIGINT PRIMARY KEY,entry_date DATE,status VARCHAR(20))',
 "INSERT INTO journal_entries VALUES(1,'2026-10-29','reversed'),(2,'2026-11-01','posted'),(3,'2026-10-30','posted'),(4,'2026-09-30','posted'),(5,'2026-10-30','posted')",
 'CREATE TABLE journal_line_items(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,journal_id BIGINT,debit DECIMAL(15,2),credit DECIMAL(15,2))',
 'INSERT INTO journal_line_items(journal_id,debit,credit) VALUES(1,100,0),(1,0,100),(2,100,0),(2,0,100),(3,100,0),(3,0,100),(4,50,0),(4,0,50),(5,50,0),(5,0,50)',
 'CREATE TABLE receipt_allocations(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,receipt_id BIGINT,allocation_type VARCHAR(50),amount DECIMAL(15,2),financing_id BIGINT,business_id BIGINT)',
 "INSERT INTO receipt_allocations(receipt_id,allocation_type,amount,financing_id,business_id) VALUES(1,'savings',100,NULL,NULL),(2,'savings',100,NULL,NULL),(3,'savings',50,NULL,NULL)",
 'CREATE TABLE financing_accounts(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,financing_id BIGINT,product_id BIGINT)',
 'CREATE TABLE financing_products(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,product_id BIGINT,product_code VARCHAR(50))',
 'CREATE TABLE business_transactions(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,business_id BIGINT,profit_percent DECIMAL(10,2),tenure_months INT)',
 'CREATE TABLE member_opening_liability_repayments(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,receipt_id BIGINT,liability_type VARCHAR(50),amount DECIMAL(15,2))',
 'CREATE TABLE pending_member_deposits(synthetic_id BIGINT AUTO_INCREMENT PRIMARY KEY,payment_date DATE,amount DECIMAL(15,2),status VARCHAR(30))',
 'CREATE TABLE audit_logs(audit_id BIGINT AUTO_INCREMENT PRIMARY KEY,user_id BIGINT,action VARCHAR(50),entity_type VARCHAR(50),entity_id BIGINT,after_data JSON)'
 ])await pool.query(sql);
 let b=await generateBook(pool,1);assert.equal(b.controls.receipts,'200.00');assert.equal(b.controls.reversals,'150.00');assert.equal(b.totals.total,'50.00');assert.equal(b.rows[0].membershipNo,'OS/A/13/001');assert.equal(b.rows[1].total,'-50.00');console.log('PASS actual SQL pairs legacy originals with reversals and includes cross-period reversal events.');
 await pool.query("INSERT INTO receipts VALUES(4,1,'2026-11-01',10,'posted',999,NULL)");await assert.rejects(generateBook(pool,1),/journal is missing/);await pool.query('DELETE FROM receipts WHERE receipt_id=4');console.log('PASS missing posted journal blocks report completeness.');
 await pool.query("INSERT INTO receipts VALUES(4,1,'2026-11-01',10,'pending',NULL,NULL)");b=await generateBook(pool,1);assert.equal(b.controls.pendingCount,1);assert.equal(b.totals.total,'50.00');console.log('PASS pending receipts are counted for readiness but excluded from collections.');
 await pool.query("UPDATE cooperative_periods SET status='closed' WHERE period_id=1");await assert.rejects(freezeBook(pool,1,6),/unposted/);await pool.query('DELETE FROM receipts WHERE receipt_id=4');
 const c=await pool.getConnection();try{await c.beginTransaction();await freezeBook(c,1,6);await c.rollback();}finally{c.release();}
 const [[none]]=await pool.query('SELECT COUNT(*) AS count FROM audit_logs');assert.equal(Number(none.count),0);console.log('PASS rolled-back close does not leave a ready notification or snapshot.');
 await freezeBook(pool,1,6);await pool.query("UPDATE receipt_allocations SET amount=999 WHERE receipt_id=2");b=await getBook(pool,1);assert.equal(b.status,'final');assert.equal(b.totals.total,'50.00');console.log('PASS final downloads use the immutable audited snapshot.');
 await pool.query("UPDATE cooperative_periods SET status='open' WHERE period_id=1");await assert.rejects(getBook(pool,1),/allocations/);console.log('PASS reopened periods use a fresh draft and expose changed source inconsistencies.');
 console.log('6 isolated MAB database checks passed.');
}catch(e){console.log(JSON.stringify({error:e.code||e.name,message:e.name==='AssertionError'?e.message:'Isolated MAB check failed.'}));process.exitCode=1;}
finally{if(pool)await pool.end();if(created&&/^coop_mab_test_[a-f0-9]{16}$/.test(schema)){await appPool.query('DROP DATABASE `'+schema+'`');console.log('Synthetic database removed.');}await appPool.end();}})();
