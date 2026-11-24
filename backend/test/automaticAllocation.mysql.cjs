// Opt-in integration checks use a fresh random schema and synthetic data only.
const path=require('node:path'),crypto=require('node:crypto'),assert=require('node:assert/strict');
const base=path.resolve(__dirname,'..');
if(process.env.RUN_ISOLATED_MYSQL_TESTS!=='1'){console.log('Set RUN_ISOLATED_MYSQL_TESTS=1 to run isolated database tests.');process.exit(0);}
require(base+'/node_modules/dotenv').config({path:base+'/.env',quiet:true});
const mysql=require(base+'/node_modules/mysql2/promise'),appPool=require(base+'/src/db');
const {finalizePendingDeposit,prepareAutomaticAllocation,runAutomaticBatch}=require(base+'/src/services/depositAutoAllocation');
const {kobo,naira}=require(base+'/src/services/shareCapital');
const schema='coop_auto_test_'+crypto.randomBytes(8).toString('hex');let pool,created=false;
const config=appPool.pool.config.connectionConfig;
async function reset({status='awaiting_member',dueHours=12,authorized=false,loan='600',business='400'}={}){
 await Promise.all(['audit_logs','receipt_allocations','journal_line_items','receipts','pending_member_deposits','member_opening_liability_repayments','member_opening_balances','financing_installments','business_installments'].map(table=>pool.query('DELETE FROM '+table)));
 await pool.query("UPDATE cooperative_periods SET status='open',end_date=DATE_ADD(CURDATE(),INTERVAL ? DAY)",[dueHours>=24?3:1]);
 await pool.query(`INSERT INTO pending_member_deposits (pending_deposit_id,member_id,payment_method_id,payment_date,amount,status,allocation_due_at,member_authorized_at)
 VALUES(1,1,1,CURDATE(),100,?,DATE_ADD(NOW(),INTERVAL ? HOUR),${authorized?'NOW()':'NULL'})`,[status,dueHours]);
 if(Number(loan))await pool.query("INSERT INTO financing_installments VALUES(1,1,?,0,'pending')",[loan]);
 if(Number(business))await pool.query("INSERT INTO business_installments VALUES(1,1,?,0,'pending')",[business]);
}
async function poster(req,res,execution){
 const c=execution.connection;
 const instruction=execution.planInstructions?await execution.planInstructions({availableKobo:9000n}):{loanPayment:0,businessPayment:0,ordinarySavings:90,targetSavings:0};
 const [receipt]=await c.query("INSERT INTO receipts (amount,status) VALUES(100,'posted')");const id=receipt.insertId;
 await c.query('INSERT INTO journal_line_items (journal_id,debit,credit) VALUES(?,100,0),(?,0,100)',[id,id]);
 for(const amount of [10,instruction.loanPayment,instruction.businessPayment,instruction.ordinarySavings])if(amount)await c.query('INSERT INTO receipt_allocations (receipt_id,amount) VALUES(?,?)',[id,amount]);
 if(instruction.loanPayment)await c.query('UPDATE financing_installments SET amount_paid=amount_paid+? WHERE installment_id=1',[instruction.loanPayment]);
 if(instruction.businessPayment)await c.query('UPDATE business_installments SET amount_paid=amount_paid+? WHERE business_installment_id=1',[instruction.businessPayment]);
 return res.status(201).json({success:true,receipt:{receiptId:id,journalId:id,allocations:{normalLoan:instruction.loanPayment,compassionLoan:0,internalBusiness:instruction.businessPayment,ordinarySavings:instruction.ordinarySavings,targetSavings:0,feasibilityLevy:10}}});
}
async function reviewPoster(req,res,execution){
 const c=execution.connection;
 if(req.body.previewOnly){
  const requirements={minimums:{normalLoan:10,compassionLoan:0,internalBusiness:20},outstanding:{normalLoan:600,compassionLoan:0,internalBusiness:400},issues:[]};
  const plan=await execution.planInstructions({availableKobo:BigInt(Math.round(Number(req.body.totalAmount)*100))-1000n,monthlyRequirements:requirements,automaticContext:{standing:null,paid:{},businesses:[]}});
  // Deliberately write temporary records: preparation must undo all of them.
  await c.query("INSERT INTO receipts(amount,status) VALUES(?,'posted')",[req.body.totalAmount]);
  await c.query('INSERT INTO journal_line_items(journal_id,debit,credit) VALUES(99,100,0),(99,0,100)');
  await c.query('UPDATE financing_installments SET amount_paid=amount_paid+1 WHERE installment_id=1');
  await c.query('ROLLBACK TO SAVEPOINT auto_plan_preview');
  return res.json({success:true,preview:{monthlyDebtIssues:[],allocations:{feasibilityLevy:10,normalLoan:plan.loanPayment,compassionLoan:plan.compassionLoanPayment,internalBusiness:plan.businessPayment,externalBusiness:plan.externalBusinessPayment||0,targetSavings:plan.targetSavings||0,ordinarySavings:plan.ordinarySavings}}});
 }
 const plan=execution.planInstructions?await execution.planInstructions({availableKobo:BigInt(Math.round(Number(req.body.totalAmount)*100))-1000n,monthlyRequirements:{minimums:{normalLoan:10,compassionLoan:0,internalBusiness:20},outstanding:{normalLoan:600,compassionLoan:0,internalBusiness:400},issues:[]},automaticContext:{standing:null,paid:{},businesses:[]}}):req.body.instructions;
 const [receipt]=await c.query("INSERT INTO receipts(amount,status) VALUES(?,'posted')",[req.body.totalAmount]);const id=receipt.insertId;
 await c.query('INSERT INTO journal_line_items(journal_id,debit,credit) VALUES(?,?,0),(?,0,?)',[id,req.body.totalAmount,id,req.body.totalAmount]);
 for(const amount of [10,plan.loanPayment,plan.compassionLoanPayment,plan.businessPayment,plan.externalBusinessPayment,plan.targetSavings,plan.ordinarySavings])if(amount)await c.query('INSERT INTO receipt_allocations(receipt_id,amount) VALUES(?,?)',[id,amount]);
 return res.json({success:true,receipt:{receiptId:id,journalId:id,allocations:{normalLoan:plan.loanPayment,compassionLoan:plan.compassionLoanPayment,internalBusiness:plan.businessPayment,externalBusiness:plan.externalBusinessPayment||0,ordinarySavings:plan.ordinarySavings,targetSavings:plan.targetSavings||0,feasibilityLevy:10}}});
}
async function externalReviewPoster(req,res,execution){
 const original=execution.planInstructions;
 execution.planInstructions=opts=>original({...opts,monthlyRequirements:{minimums:{externalBusiness:100},outstanding:{externalBusiness:469900},issues:[]}});
 return reviewPoster(req,res,execution);
}
const prepare=options=>prepareAutomaticAllocation({pool,id:1,postPayment:reviewPoster,...options});
const finalize=options=>finalizePendingDeposit({pool,id:1,automatic:true,postPayment:poster,...options});
async function count(table){const [[r]]=await pool.query('SELECT COUNT(*) AS n FROM '+table);return r.n;}
(async()=>{try{
 await appPool.query('CREATE DATABASE `'+schema+'`');created=true;
 pool=mysql.createPool({host:config.host,port:config.port,user:config.user,password:config.password,ssl:config.ssl,database:schema,connectionLimit:4});
 const definitions=[
  'CREATE TABLE members(member_id BIGINT PRIMARY KEY) ENGINE=InnoDB',
  'CREATE TABLE cooperative_periods(period_id INT PRIMARY KEY,start_date DATE,end_date DATE,status VARCHAR(20)) ENGINE=InnoDB',
  "INSERT INTO cooperative_periods VALUES(1,DATE_SUB(CURDATE(),INTERVAL 1 YEAR),DATE_ADD(CURDATE(),INTERVAL 1 YEAR),'open')",
  `CREATE TABLE pending_member_deposits(pending_deposit_id BIGINT PRIMARY KEY,member_id BIGINT,payment_method_id INT,bank_account_id INT,payment_date DATE,amount DECIMAL(15,2),status VARCHAR(30),allocation_due_at DATETIME,member_authorized_at DATETIME,compulsory_allocations JSON,loan_payment DECIMAL(15,2) DEFAULT 0,business_payment DECIMAL(15,2) DEFAULT 0,target_savings DECIMAL(15,2) DEFAULT 0,ordinary_savings DECIMAL(15,2) DEFAULT 0,external_reference VARCHAR(100),receipt_id BIGINT,posted_at DATETIME) ENGINE=InnoDB`,
  'CREATE TABLE receipts(receipt_id BIGINT PRIMARY KEY AUTO_INCREMENT,amount DECIMAL(15,2),status VARCHAR(30),purpose VARCHAR(255)) ENGINE=InnoDB',
  'CREATE TABLE journal_line_items(line_id BIGINT PRIMARY KEY AUTO_INCREMENT,journal_id BIGINT,debit DECIMAL(15,2),credit DECIMAL(15,2)) ENGINE=InnoDB',
  'CREATE TABLE receipt_allocations(allocation_id BIGINT PRIMARY KEY AUTO_INCREMENT,receipt_id BIGINT,amount DECIMAL(15,2)) ENGINE=InnoDB',
  'CREATE TABLE audit_logs(audit_id BIGINT PRIMARY KEY AUTO_INCREMENT,user_id BIGINT,action VARCHAR(50),entity_type VARCHAR(60),entity_id BIGINT,before_data JSON,after_data JSON,created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP) ENGINE=InnoDB',
  'CREATE TABLE financing_products(product_id INT PRIMARY KEY,product_code VARCHAR(20)) ENGINE=InnoDB',
  'CREATE TABLE financing_accounts(financing_id BIGINT PRIMARY KEY,member_id BIGINT,product_id INT,status VARCHAR(30)) ENGINE=InnoDB',
  'CREATE TABLE financing_installments(installment_id BIGINT PRIMARY KEY,financing_id BIGINT,total_due DECIMAL(18,2),amount_paid DECIMAL(18,2),status VARCHAR(30)) ENGINE=InnoDB',
  'CREATE TABLE business_transactions(business_id BIGINT PRIMARY KEY,member_id BIGINT,business_type VARCHAR(30),status VARCHAR(30)) ENGINE=InnoDB',
  'CREATE TABLE business_installments(business_installment_id BIGINT PRIMARY KEY,business_id BIGINT,amount_due DECIMAL(18,2),amount_paid DECIMAL(18,2),status VARCHAR(30)) ENGINE=InnoDB',
  'CREATE TABLE member_opening_balances(opening_balance_id BIGINT PRIMARY KEY,member_id BIGINT,effective_date DATE,status VARCHAR(30),normal_loan_outstanding DECIMAL(18,2),compassion_loan_outstanding DECIMAL(18,2),internal_business_outstanding DECIMAL(18,2)) ENGINE=InnoDB',
  'CREATE TABLE member_opening_liability_repayments(repayment_id BIGINT PRIMARY KEY AUTO_INCREMENT,opening_balance_id BIGINT,member_id BIGINT,liability_type VARCHAR(40),amount DECIMAL(18,2),reversed_at DATETIME) ENGINE=InnoDB',
  'INSERT INTO members VALUES(1)',"INSERT INTO financing_products VALUES(1,'QH-001')","INSERT INTO financing_accounts VALUES(1,1,1,'active')","INSERT INTO business_transactions VALUES(1,1,'internal','active')"
 ];for(const sql of definitions)await pool.query(sql);
 await pool.query("ALTER TABLE pending_member_deposits ADD COLUMN compassion_loan_payment DECIMAL(15,2) DEFAULT 0,ADD COLUMN loan_allocation_mode VARCHAR(20) DEFAULT 'combined',ADD COLUMN external_business_payment DECIMAL(15,2) DEFAULT 0,ADD COLUMN protected_amount DECIMAL(15,2) DEFAULT 10,ADD COLUMN distributable_amount DECIMAL(15,2) DEFAULT 90");
 const checks=[
  ['business-first allocation and balanced journal commit with pending state',async()=>{await reset();const r=await finalize();assert.equal(r.allocation.normalLoan,0);assert.equal(r.allocation.internalBusiness,90);assert.equal(r.allocation.ordinarySavings,0);const [[pd]]=await pool.query('SELECT status,receipt_id,member_authorized_at FROM pending_member_deposits');assert.equal(pd.status,'posted');assert.equal(pd.receipt_id,r.receiptId);assert.equal(pd.member_authorized_at,null);assert.equal(await count('audit_logs'),1);}],
  ['closed periods reject posting before any financial write',async()=>{await reset();await pool.query("UPDATE cooperative_periods SET status='closed'");await assert.rejects(finalize(),{code:'ALLOCATION_PERIOD_CLOSED'});assert.equal(await count('receipts'),0);}],
  ['unposted deposits remain period-close blockers until committed',async()=>{await reset();const {pendingPeriodDeposits}=require(base+'/src/services/pendingDepositControls');assert.deepEqual(await pendingPeriodDeposits(pool,'2000-01-01','2100-01-01'),{count:1,amount:100});await finalize();assert.deepEqual(await pendingPeriodDeposits(pool,'2000-01-01','2100-01-01'),{count:0,amount:0});}],
  ['not yet due is left untouched',async()=>{await reset({dueHours:48});assert.ok((await finalize()).skipped);assert.equal(await count('receipts'),0);}],
  ['member-authorized allocation is never overridden',async()=>{await reset({status:'ready_to_post',authorized:true});assert.ok((await finalize()).skipped);assert.equal(await count('receipts'),0);}],
  ['concurrent workers post the same deposit exactly once',async()=>{await reset();const r=await Promise.all([finalize(),finalize()]);assert.equal(r.filter(x=>x.success).length,1);assert.equal(r.filter(x=>x.skipped).length,1);assert.equal(await count('receipts'),1);}],
  ['retry after success cannot create another receipt',async()=>{await reset();await finalize();assert.ok((await finalize()).skipped);assert.equal(await count('receipts'),1);}],
  ['dry-run rolls back debt payments, receipt, journal, audit and pending status',async()=>{await reset();await finalize({dryRun:true});assert.equal(await count('receipts'),0);assert.equal(await count('audit_logs'),0);const [[fi]]=await pool.query('SELECT amount_paid FROM financing_installments');assert.equal(fi.amount_paid,'0.00');const [[pd]]=await pool.query('SELECT status FROM pending_member_deposits');assert.equal(pd.status,'awaiting_member');}],
  ['audit failure rolls back a completed posting',async()=>{await reset();await pool.query("CREATE TRIGGER reject_test_audit BEFORE INSERT ON audit_logs FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT='Synthetic audit failure'");try{await assert.rejects(finalize());assert.equal(await count('receipts'),0);const [[pd]]=await pool.query('SELECT status FROM pending_member_deposits');assert.equal(pd.status,'awaiting_member');}finally{await pool.query('DROP TRIGGER reject_test_audit');}}],
  ['member-authorized finalization still uses the same atomic transaction',async()=>{await reset({status:'ready_to_post',authorized:true,loan:'0',business:'0'});const r=await finalize({automatic:false});assert.equal(r.allocation.ordinarySavings,90);const [[pd]]=await pool.query('SELECT status,member_authorized_at FROM pending_member_deposits');assert.equal(pd.status,'posted');assert.ok(pd.member_authorized_at);const [[audit]]=await pool.query('SELECT action FROM audit_logs');assert.equal(audit.action,'finalize_member_deposit');}],
  ['no debt routes the remainder to ordinary savings',async()=>{await reset({loan:'0',business:'0'});const r=await finalize();assert.equal(r.allocation.ordinarySavings,90);}],
  ['surplus cannot overpay either debt',async()=>{await reset({loan:'20',business:'10'});const r=await finalize();assert.equal(r.allocation.normalLoan,20);assert.equal(r.allocation.internalBusiness,10);assert.equal(r.allocation.ordinarySavings,60);}],
  ['unposted opening debt requires staff review, not savings',async()=>{await reset({loan:'0',business:'0'});await pool.query("INSERT INTO member_opening_balances VALUES(1,1,CURDATE(),'draft',100,0,0)");await assert.rejects(finalize(),{code:'UNPOSTED_OPENING_DEBT'});assert.equal(await count('receipts'),0);}],
  ['opening liabilities subtract repayments and exclude reversed repayments',async()=>{await reset({loan:'0',business:'0'});await pool.query("INSERT INTO member_opening_balances VALUES(1,1,CURDATE(),'posted',100,0,50)");await pool.query("INSERT INTO member_opening_liability_repayments (opening_balance_id,member_id,liability_type,amount,reversed_at) VALUES(1,1,'normal_loan',50,NULL),(1,1,'internal_business',50,NOW())");const r=await finalize();assert.equal(r.allocation.normalLoan,40);assert.equal(r.allocation.internalBusiness,50);}],
  ['failed deposit does not starve the remaining queue',async()=>{await reset();await pool.query("INSERT INTO pending_member_deposits(pending_deposit_id,member_id,payment_method_id,bank_account_id,payment_date,amount,status,allocation_due_at,member_authorized_at,compulsory_allocations,loan_payment,business_payment,target_savings,ordinary_savings,external_reference,receipt_id,posted_at) SELECT 2,member_id,payment_method_id,bank_account_id,payment_date,amount,status,allocation_due_at,member_authorized_at,compulsory_allocations,loan_payment,business_payment,target_savings,ordinary_savings,external_reference,receipt_id,posted_at FROM pending_member_deposits WHERE pending_deposit_id=1");const failed=async()=>{throw new Error('Synthetic posting failure');};let r=await runAutomaticBatch({pool,postPayment:failed,limit:1});assert.equal(r.failed,1);r=await runAutomaticBatch({pool,postPayment:reviewPoster,limit:1});assert.equal(r.posted,0);assert.equal(r.prepared,1);assert.equal(r.results[0].id,2);}]

 ,['automatic preparation saves a plan and audit but no receipt or journal',async()=>{await reset();const r=await prepare();assert.equal(r.prepared,true);assert.equal(await count('receipts'),0);assert.equal(await count('journal_line_items'),0);const [[loan]]=await pool.query('SELECT amount_paid FROM financing_installments WHERE installment_id=1');assert.equal(Number(loan.amount_paid),0);const [[d]]=await pool.query('SELECT status,member_authorized_at,receipt_id FROM pending_member_deposits');assert.equal(d.status,'ready_to_post');assert.equal(d.member_authorized_at,null);assert.equal(d.receipt_id,null);}]
 ,['preparation preserves existing member authorizations',async()=>{await reset({status:'ready_to_post',authorized:true});assert.ok((await prepare()).skipped);assert.equal(await count('audit_logs'),0);}]
 ,['preparation before cutoff is rejected without durable writes',async()=>{await reset({dueHours:48});assert.ok((await prepare()).skipped);assert.equal(await count('receipts'),0);assert.equal(await count('audit_logs'),0);}]
 ,['concurrent preparation produces one pending plan and one audit',async()=>{await reset();const r=await Promise.all([prepare(),prepare()]);assert.equal(r.filter(x=>x.prepared).length,1);assert.equal(r.filter(x=>x.skipped).length,1);assert.equal(await count('receipts'),0);assert.equal(await count('audit_logs'),1);}]
 ,['preparation dry-run leaves no saved allocation or financial event',async()=>{await reset();await prepare({dryRun:true});assert.equal(await count('audit_logs'),0);assert.equal(await count('receipts'),0);const [[d]]=await pool.query('SELECT status FROM pending_member_deposits');assert.equal(d.status,'awaiting_member');}]
 ,['reviewed automatic plan can be posted once by staff',async()=>{await reset();await prepare();const result=await finalizePendingDeposit({pool,id:1,postPayment:reviewPoster,automatic:false});assert.equal(result.source,'staff_approved_automatic');assert.equal(await count('receipts'),1);assert.ok((await finalizePendingDeposit({pool,id:1,postPayment:reviewPoster,automatic:false})).skipped);}]
 ,['tampered automatic plan cannot pass final posting',async()=>{await reset();await prepare();await pool.query('UPDATE pending_member_deposits SET loan_payment=1');await assert.rejects(finalizePendingDeposit({pool,id:1,postPayment:reviewPoster,automatic:false}),{code:'AUTO_REVIEW_REQUIRED'});assert.equal(await count('receipts'),0);}]
 ,['missing terms do not create a ready plan or financial writes',async()=>{await reset();const fail=async(req,res,execution)=>execution.planInstructions({availableKobo:9000n,monthlyRequirements:{issues:['Repayment schedule required']}});await assert.rejects(prepare({postPayment:fail}));const [[d]]=await pool.query('SELECT status FROM pending_member_deposits');assert.equal(d.status,'awaiting_member');assert.equal(await count('receipts'),0);}]

 ,['changed balances require automatic preparation again before final posting',async()=>{await reset();await prepare();const changed=async(req,res,execution)=>{const original=execution.planInstructions;execution.planInstructions=opts=>original({...opts,monthlyRequirements:{minimums:{normalLoan:10,compassionLoan:0,internalBusiness:20},outstanding:{normalLoan:600,compassionLoan:0,internalBusiness:40},issues:[]}});return reviewPoster(req,res,execution);};await assert.rejects(finalizePendingDeposit({pool,id:1,postPayment:changed,automatic:false}),{code:'AUTO_ALLOCATION_CHANGED'});assert.equal(await count('receipts'),0);}]
 ,['automatic preparation audit failure rolls back the pending allocation',async()=>{await reset();await pool.query('RENAME TABLE audit_logs TO audit_logs_hold');try{await assert.rejects(prepare());}finally{await pool.query('RENAME TABLE audit_logs_hold TO audit_logs');}const [[d]]=await pool.query('SELECT status FROM pending_member_deposits');assert.equal(d.status,'awaiting_member');assert.equal(await count('receipts'),0);assert.equal(await count('journal_line_items'),0);}]

 ,['external debt prepares the available balance as external repayment, not savings',async()=>{await reset();await prepare({postPayment:externalReviewPoster});const [[d]]=await pool.query('SELECT external_business_payment,ordinary_savings FROM pending_member_deposits');assert.equal(Number(d.external_business_payment),90);assert.equal(Number(d.ordinary_savings),0);assert.equal(await count('receipts'),0);}]
 ,['external prepared repayment remains intact through staff final posting',async()=>{await reset();await prepare({postPayment:externalReviewPoster});const result=await finalizePendingDeposit({pool,id:1,postPayment:externalReviewPoster,automatic:false});assert.equal(result.allocation.externalBusiness,90);assert.equal(result.allocation.ordinarySavings,0);assert.equal(result.source,'staff_approved_automatic');assert.equal(await count('receipts'),1);}]

 ,['fractional cash is preserved while automatic debt allocations remain whole',async()=>{await reset();await pool.query('UPDATE pending_member_deposits SET amount=100.51');await prepare();const [[d]]=await pool.query('SELECT loan_payment,business_payment,ordinary_savings FROM pending_member_deposits');assert.equal(Number(d.loan_payment)%1,0);assert.equal(Number(d.business_payment)%1,0);assert.equal(Number(d.ordinary_savings),0.51);assert.equal(await count('receipts'),0);}]
 ,['fractional cash remains balanced through reviewed staff final posting',async()=>{await reset();await pool.query('UPDATE pending_member_deposits SET amount=100.51');await prepare();const r=await finalizePendingDeposit({pool,id:1,postPayment:reviewPoster,automatic:false});assert.equal(r.allocation.ordinarySavings,0.51);assert.equal(r.allocation.normalLoan%1,0);assert.equal(r.allocation.internalBusiness%1,0);const [[j]]=await pool.query('SELECT SUM(debit) d,SUM(credit) c FROM journal_line_items');assert.equal(Number(j.d),100.51);assert.equal(Number(j.c),100.51);}]
 ];checks.push(['standing target savings survives preparation and balanced staff final posting',async()=>{
 await reset();
 const withStanding=async(req,res,execution)=>{const original=execution.planInstructions;execution.planInstructions=opts=>original({...opts,monthlyRequirements:{minimums:{normalLoan:10,compassionLoan:0,internalBusiness:20},outstanding:{normalLoan:600,compassionLoan:0,internalBusiness:400},issues:[]},automaticContext:{standing:{status:'active',loan_allocation_mode:'separate',target_savings:20},paid:{},businesses:[]}});return reviewPoster(req,res,execution);};
 await prepare({postPayment:withStanding});const [[d]]=await pool.query('SELECT target_savings FROM pending_member_deposits');assert.equal(Number(d.target_savings),20);assert.equal(await count('receipts'),0);
 const final=await finalizePendingDeposit({pool,id:1,postPayment:withStanding,automatic:false});assert.equal(final.allocation.targetSavings,20);assert.equal(await count('receipts'),1);
}]);
const selected=process.env.AUTO_TEST_FILTER?checks.filter(([name])=>name.includes(process.env.AUTO_TEST_FILTER)):checks;for(const [name,check]of selected){await check();console.log('PASS: '+name);}console.log(selected.length+' isolated MySQL checks passed.');
}catch(error){console.log(JSON.stringify({error:error.code||error.name,message:error.message.slice(0,300)}));process.exitCode=1;}
finally{if(pool)await pool.end();if(created&&/^coop_auto_test_[a-f0-9]{16}$/.test(schema)){await appPool.query('DROP DATABASE `'+schema+'`');console.log('Synthetic schema removed.');}await appPool.end();}})();
