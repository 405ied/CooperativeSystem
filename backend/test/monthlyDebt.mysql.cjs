const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),assert=require('node:assert/strict');
if(process.env.RUN_ISOLATED_MYSQL_TESTS!=='1'){console.log('Set RUN_ISOLATED_MYSQL_TESTS=1.');process.exit(0);}
const base=path.resolve(__dirname,'..');require(base+'/node_modules/dotenv').config({path:base+'/.env',quiet:true});const mysql=require(base+'/node_modules/mysql2/promise'),appPool=require(base+'/src/db');
const {getMonthlyDebt,allocationIssues}=require('../src/services/monthlyDebt');
const schema='coop_monthly_test_'+crypto.randomBytes(8).toString('hex'),config=appPool.pool.config.connectionConfig;let pool,created=false;
(async()=>{try{
 await appPool.query('CREATE DATABASE `'+schema+'`');created=true;pool=mysql.createPool({host:config.host,port:config.port,user:config.user,password:config.password,ssl:config.ssl,database:schema,connectionLimit:4});
 for(const sql of [
 'CREATE TABLE members(member_id BIGINT PRIMARY KEY) ENGINE=InnoDB',
 "INSERT INTO members VALUES(1),(2)",
 'CREATE TABLE cooperative_periods(period_id BIGINT PRIMARY KEY,period_year INT,period_month INT,period_name VARCHAR(50),start_date DATE,end_date DATE,status VARCHAR(20)) ENGINE=InnoDB',
 "INSERT INTO cooperative_periods VALUES(1,2026,10,'Synthetic October',DATE_SUB(CURDATE(),INTERVAL 1 DAY),DATE_ADD(CURDATE(),INTERVAL 5 DAY),'open')",
 'CREATE TABLE financing_products(product_id BIGINT PRIMARY KEY,product_code VARCHAR(20)) ENGINE=InnoDB',
 "INSERT INTO financing_products VALUES(1,'QH-001'),(2,'CL-001')",
 'CREATE TABLE financing_accounts(financing_id BIGINT PRIMARY KEY,member_id BIGINT,product_id BIGINT,status VARCHAR(20)) ENGINE=InnoDB',
 'CREATE TABLE financing_installments(installment_id BIGINT PRIMARY KEY,financing_id BIGINT,total_due DECIMAL(15,2),amount_paid DECIMAL(15,2),due_date DATE) ENGINE=InnoDB',
 'CREATE TABLE business_transactions(business_id BIGINT PRIMARY KEY,member_id BIGINT,business_type VARCHAR(20),status VARCHAR(20)) ENGINE=InnoDB',
 'CREATE TABLE business_installments(installment_id BIGINT PRIMARY KEY,business_id BIGINT,amount_due DECIMAL(15,2),amount_paid DECIMAL(15,2),due_date DATE) ENGINE=InnoDB',
 'CREATE TABLE member_opening_balances(opening_balance_id BIGINT PRIMARY KEY,member_id BIGINT,status VARCHAR(20),effective_date DATE,normal_loan_outstanding DECIMAL(15,2),compassion_loan_outstanding DECIMAL(15,2),internal_business_outstanding DECIMAL(15,2)) ENGINE=InnoDB',
 "INSERT INTO member_opening_balances VALUES(1,1,'posted',DATE_SUB(CURDATE(),INTERVAL 2 DAY),600,300,300)",
 'CREATE TABLE member_opening_liability_repayments(repayment_id BIGINT PRIMARY KEY,opening_balance_id BIGINT,member_id BIGINT,liability_type VARCHAR(30),amount DECIMAL(15,2),payment_date DATE,reversed_at DATETIME) ENGINE=InnoDB',
 'CREATE TABLE audit_logs(audit_id BIGINT PRIMARY KEY AUTO_INCREMENT,user_id BIGINT,action VARCHAR(100),entity_type VARCHAR(100),entity_id BIGINT,before_data JSON,after_data JSON) ENGINE=InnoDB',
 'CREATE TABLE receipts(receipt_id BIGINT PRIMARY KEY,status VARCHAR(20)) ENGINE=InnoDB',
 `CREATE TABLE pending_member_deposits(pending_deposit_id BIGINT PRIMARY KEY,member_id BIGINT,payment_date DATE,amount DECIMAL(15,2),distributable_amount DECIMAL(15,2),compulsory_allocations JSON,status VARCHAR(30),receipt_id BIGINT,loan_payment DECIMAL(15,2) DEFAULT 0,compassion_loan_payment DECIMAL(15,2) DEFAULT 0,loan_allocation_mode VARCHAR(20),business_payment DECIMAL(15,2) DEFAULT 0,target_savings DECIMAL(15,2) DEFAULT 0,ordinary_savings DECIMAL(15,2) DEFAULT 0,member_authorized_at DATETIME) ENGINE=InnoDB`,
 "INSERT INTO pending_member_deposits(pending_deposit_id,member_id,payment_date,amount,distributable_amount,compulsory_allocations,status) VALUES(1,1,CURDATE(),1000,1000,JSON_OBJECT(),'awaiting_member')"
 ])await pool.query(sql);
 const [[clock]]=await pool.query("SELECT DATE_FORMAT(CURDATE(),'%Y-%m-%d') AS today");const today=clock.today;
 let r=await getMonthlyDebt(pool,1,today);assert.ok(r.issues.length);console.log('PASS missing schedule fails closed before migration.');
 const migration=fs.readFileSync(base+'/sql/037_opening_debt_schedules.sql','utf8');await pool.query(migration);await pool.query(migration);
 await pool.query('ALTER TABLE member_opening_balances ADD COLUMN external_business_outstanding DECIMAL(15,2) DEFAULT 0');
 await pool.query('CREATE TABLE member_contribution_instructions(instruction_id BIGINT PRIMARY KEY) ENGINE=InnoDB');
 for(const statement of fs.readFileSync(base+'/sql/038_external_opening_repayments.sql','utf8').split(';').map(x=>x.trim()).filter(Boolean))await pool.query(statement);
 const Module=require('node:module'),original=Module._load,paths=['../src/routes/memberPortal','../src/routes/openingBalances'].map(x=>require.resolve(x));let member,staff;
 try{Module._load=function(request,parent,isMain){if(paths.includes(parent?.filename)&&request==='../db')return pool;return original.call(this,request,parent,isMain);};member=require(paths[0]);staff=require(paths[1]);}finally{Module._load=original;}
 async function invoke(router,method,route,body={},params={}){let code=200,data;await router.stack.find(x=>x.route?.path===route&&x.route.methods[method]).route.stack.at(-1).handle({member:{memberId:1},user:{userId:1},body,params},{status(n){code=n;return this},json(x){data=x;return this}});return {code,data};}
 const save=(type,body)=>invoke(staff,'put','/members/:memberId/repayment-schedules/:type',{remainingMonths:3,firstPeriodId:1,reason:'Verified synthetic term',version:0,...body},{memberId:1,type});
 assert.equal((await save('normal_loan',{remainingMonths:0})).code,400);
 for(const type of ['normal_loan','compassion_loan','internal_business'])assert.equal((await save(type)).code,200);
 assert.equal((await save('normal_loan')).code,409);console.log('PASS schedule setup is validated, audited and version protected.');
 r=await getMonthlyDebt(pool,1,today);assert.deepEqual(r.minimums,{normalLoan:200,compassionLoan:100,internalBusiness:100,externalBusiness:0});assert.deepEqual(r.issues,[]);
 const authorize=body=>invoke(member,'put','/pending-deposits/:pendingDepositId/allocation',{loanAllocationMode:'separate',...body},{pendingDepositId:1});
 assert.equal((await authorize({ordinarySavings:1000})).code,422);
 assert.equal((await authorize({loanPayment:300,businessPayment:100,ordinarySavings:600})).code,422);console.log('PASS savings-only and omitted-compassion allocations are rejected.');
 const good={loanPayment:200,compassionLoanPayment:100,businessPayment:100,ordinarySavings:600};
 const pair=await Promise.all([authorize(good),authorize(good)]);assert.deepEqual(pair.map(x=>x.code).sort(),[200,409]);console.log('PASS concurrent authorization serializes and commits only once.');
 await pool.query("UPDATE pending_member_deposits SET status='awaiting_member',amount=200,distributable_amount=200,member_authorized_at=NULL");
 assert.equal((await authorize({loanPayment:100,compassionLoanPayment:50,businessPayment:40,ordinarySavings:10})).code,422);
 assert.equal((await authorize({loanPayment:0,compassionLoanPayment:100,businessPayment:100})).code,200);console.log('PASS insufficient funds allow a business-first debt-only partial allocation.');
 await pool.query("INSERT INTO member_opening_liability_repayments VALUES(1,1,1,'normal_loan',100,CURDATE(),NULL)");
 r=await getMonthlyDebt(pool,1,today);assert.equal(r.minimums.normalLoan,100);assert.equal(r.outstanding.normalLoan,500);console.log('PASS prior posted repayments reduce the same-period minimum.');
 assert.equal((await save('normal_loan',{remainingMonths:2,version:1})).code,200);r=await getMonthlyDebt(pool,1,today);assert.equal(r.minimums.normalLoan,250);assert.ok(allocationIssues(r,{normalLoan:200,compassionLoan:100,internalBusiness:100,ordinarySavings:600},1000).length);console.log('PASS changed terms invalidate an insufficient stale authorization at posting validation.');
 await pool.query('UPDATE member_opening_liability_repayments SET reversed_at=NOW()');r=await getMonthlyDebt(pool,1,today);assert.ok(r.issues.some(x=>x.includes('repayment history changed')));console.log('PASS reversal of pre-schedule repayments requires schedule review.');
 await pool.query("INSERT INTO financing_accounts VALUES(2,2,1,'active')");await pool.query('INSERT INTO financing_installments VALUES(2,2,500,50,CURDATE())');await pool.query("INSERT INTO business_transactions VALUES(2,2,'internal','active')");await pool.query('INSERT INTO business_installments VALUES(2,2,100,20,CURDATE())');
 r=await getMonthlyDebt(pool,2,today);assert.equal(r.minimums.normalLoan,450);assert.equal(r.minimums.internalBusiness,80);assert.deepEqual(r.issues,[]);console.log('PASS native installment schedules enforce their remaining amounts.');
 await pool.query('INSERT INTO business_installments VALUES(3,2,100,0,DATE_ADD(CURDATE(),INTERVAL 5 DAY))');
 r=await getMonthlyDebt(pool,2,today);assert.equal(r.minimums.internalBusiness,80);assert.equal(r.outstanding.internalBusiness,180);
 const [[future]]=await pool.query("SELECT DATE_FORMAT(DATE_ADD(CURDATE(),INTERVAL 5 DAY),'%Y-%m-%d') AS day");r=await getMonthlyDebt(pool,2,future.day);assert.equal(r.minimums.internalBusiness,180);
 console.log('PASS future business installment stays optional until its due date, while full balance remains outstanding.');
 await pool.query('UPDATE member_opening_balances SET effective_date=DATE_ADD(CURDATE(),INTERVAL 1 DAY)');r=await getMonthlyDebt(pool,1,today);assert.ok(r.issues.some(x=>x.includes('dated after this deposit')));console.log('PASS a later-dated opening balance cannot silently receive an earlier deposit.');
 await pool.query('UPDATE member_opening_balances SET effective_date=DATE_SUB(CURDATE(),INTERVAL 2 DAY),normal_loan_outstanding=0,compassion_loan_outstanding=0,internal_business_outstanding=0,external_business_outstanding=469900');
 r=await getMonthlyDebt(pool,1,today);assert.ok(r.issues.some(x=>x.includes('External')));
 assert.equal((await save('external_business',{remainingMonths:12})).code,200);
 r=await getMonthlyDebt(pool,1,today);assert.equal(r.minimums.externalBusiness,39158);assert.equal(r.outstanding.externalBusiness,469900);
 await pool.query("UPDATE pending_member_deposits SET amount=9650,distributable_amount=9650,status='awaiting_member',member_authorized_at=NULL");
 assert.equal((await authorize({ordinarySavings:9650})).code,422);assert.equal((await authorize({externalBusinessPayment:9650})).code,200);
 console.log('PASS external debt is scheduled and requires the available partial payment instead of savings.');
 await pool.query("INSERT INTO member_opening_liability_repayments VALUES(2,1,1,'external_business',9650,CURDATE(),NULL)");
 r=await getMonthlyDebt(pool,1,today);assert.equal(r.outstanding.externalBusiness,460250);assert.equal(r.minimums.externalBusiness,29508);
 await pool.query('UPDATE member_opening_liability_repayments SET reversed_at=NOW() WHERE repayment_id=2');r=await getMonthlyDebt(pool,1,today);assert.equal(r.outstanding.externalBusiness,469900);
 console.log('PASS external repayments reduce the remaining debt and reversal restores it.');
 assert.equal((await save('external_business',{remainingMonths:0,version:1})).code,400);
 assert.equal((await save('normal_loan',{repaymentMode:'overdue',version:2})).code,400);
 assert.equal((await save('external_business',{repaymentMode:'invalid',version:1})).code,400);
 const overdue=await save('external_business',{repaymentMode:'overdue',remainingMonths:0,version:1,reason:'Expired five month external business, verified for recovery'});
 assert.equal(overdue.code,200);assert.equal(overdue.data.schedule.remaining_months,0);assert.equal(overdue.data.monthlyMinimum,469900);
 r=await getMonthlyDebt(pool,1,today);assert.deepEqual(r.issues,[]);assert.equal(r.minimums.externalBusiness,469900);
 await pool.query("UPDATE pending_member_deposits SET amount=9650,distributable_amount=9650,status='awaiting_member',member_authorized_at=NULL");
 assert.equal((await authorize({ordinarySavings:9650})).code,422);assert.equal((await authorize({externalBusinessPayment:9650})).code,200);
 await pool.query("INSERT INTO member_opening_liability_repayments VALUES(3,1,1,'external_business',9650,CURDATE(),NULL)");
 r=await getMonthlyDebt(pool,1,today);assert.equal(r.minimums.externalBusiness,460250);assert.equal(r.outstanding.externalBusiness,460250);
 const [[savedAudit]]=await pool.query("SELECT after_data FROM audit_logs WHERE action='set_opening_debt_schedule' ORDER BY audit_id DESC LIMIT 1");
 const auditData=typeof savedAudit.after_data==='string'?JSON.parse(savedAudit.after_data):savedAudit.after_data;assert.equal(auditData.repaymentMode,'overdue');assert.match(auditData.reason,/Expired/);
 console.log('PASS verified overdue recovery is explicit, audited and requires all available external-debt payment.');
 const [[audit]]=await pool.query("SELECT COUNT(*) n FROM audit_logs WHERE action='set_opening_debt_schedule'");assert.equal(Number(audit.n),6);console.log('15 isolated monthly-debt integration checks passed.');
}catch(e){console.log(JSON.stringify({error:e.code||e.name,message:e.name==='AssertionError'?e.message:'Isolated synthetic test failed.'}));process.exitCode=1;}
finally{if(pool)await pool.end();if(created&&/^coop_monthly_test_[a-f0-9]{16}$/.test(schema)){await appPool.query('DROP DATABASE `'+schema+'`');console.log('Synthetic database removed.');}await appPool.end();}})();
