"use strict";
const assert = require("node:assert/strict");
const {test} = require("node:test");
const {withIsolatedDatabase} = require("./helpers/isolatedMysql.cjs");
const fixtures = require("./helpers/openingBalanceFixtures.cjs");

test("Opening correction with independent approval and rollback", async () => {
    await withIsolatedDatabase("opening", async pool => {
        await fixtures.installSchema(pool);
        const seed = await fixtures.seedFixtures(pool);
        const q = async (sql,args=[]) => (await pool.query(sql,args))[0];
        for (const table of ["receipts","pending_member_deposits","financing_accounts","financing_applications",
            "business_transactions","member_monthly_levies","member_opening_liability_repayments",
            "loan_application_guarantors","external_business_guarantees"]) {
            await q("CREATE TABLE "+table+" (member_id BIGINT, guarantor_member_id BIGINT, development_levy_paid DECIMAL(18,2), opening_balance_id BIGINT) ENGINE=InnoDB");
        }
        await q("CREATE TABLE roles(role_id INT PRIMARY KEY, role_name VARCHAR(64)) ENGINE=InnoDB");
        await q("CREATE TABLE user_roles(user_id BIGINT,role_id INT) ENGINE=InnoDB");
        await q("INSERT INTO roles VALUES(1,'Financial Secretary'),(2,'Super Administrator')");
        await q("INSERT INTO user_roles VALUES(1,1),(2,2),(3,2)");
        await q(`INSERT INTO users(user_id,username,email,password_hash,full_name,status)
            VALUES(2,'reviewer','r@example.invalid','disabled','Reviewer','active'),
                  (3,'second','s@example.invalid','disabled','Second','active')`);
        const db=require.resolve("../src/db");
        const auth=require.resolve("../src/middleware/auth");
        assert.ok(!require.cache[db]);
        require.cache[db]={exports:pool,loaded:true};
        require.cache[auth]={exports:{authenticateToken(){},requireRole:()=>()=>{}},loaded:true};
        const router=require("../src/routes/openingBalances");
        async function call(memberId, path="", body={}, actor=1, method="post") {
            const handler=router.stack.find(x=>x.route?.path==="/members/:memberId"+path &&
                x.route.methods[method]).route.stack.at(-1).handle;
            const res={code:200,status(n){this.code=n;return this},json(data){this.data=data}};
            await handler({params:{memberId},body,user:{userId:actor,roles:["Super Administrator"]}},res);
            return res;
        }
        const read=async id=>(await call(id,"",{},2,"get")).data;
        for (const id of [1,2]) {
            const saved=await call(id,"",fixtures.openingPayload(seed),1,"put");
            assert.ok(saved.data.success,saved.data.message);
            const draft=await read(id);
            const verified={expectedRevision:draft.draftRevision,membershipNo:draft.member.number,memberName:draft.member.name};
            assert.equal((await call(id,"/post",{...verified,membershipNo:"WRONG"})).code,409);
            assert.equal((await call(id,"/post",{...verified,expectedRevision:"stale"})).code,409);
            const posted=await call(id,"/post",verified);
            assert.ok(posted.data.success,posted.data.message);
        }

        // Exercise the exact production aggregates in the disposable sandbox.
        await q("ALTER TABLE business_transactions ADD business_id INT, ADD business_type VARCHAR(24), ADD status VARCHAR(24), ADD selling_price DECIMAL(18,2), ADD total_paid DECIMAL(18,2)");
        await q("CREATE TABLE business_installments(business_id INT,amount_due DECIMAL(18,2),amount_paid DECIMAL(18,2)) ENGINE=InnoDB");
        await q("ALTER TABLE member_opening_liability_repayments ADD liability_type VARCHAR(40), ADD amount DECIMAL(18,2), ADD reversed_at DATETIME, ADD payment_date DATE");
        await q("INSERT INTO business_transactions (business_id,business_type,status,selling_price,total_paid) VALUES (1,'external','active',100.01,50),(2,'external','defaulted',80,70),(3,'external','pending',60,0),(4,'external','cancelled',90,0),(5,'external','approved',60,0),(6,'internal','active',20,5)");
        await q("INSERT INTO business_installments VALUES (1,50,0),(1,50.01,50),(6,20,5)");
        const queries=require("node:fs").readFileSync(require.resolve("../src/routes/dashboard"),"utf8")
            .split(String.fromCharCode(96)).filter(s=>/^\s*SELECT/i.test(s));
        const business=queries.find(s=>s.includes("AS external_customers"));
        const openings=queries.find(s=>s.includes("AS other_liabilities") && s.includes("repayments."));
        const [totals]=await q(business);
        assert.equal(Number(totals.external_customers),60.01);
        assert.equal(Number(totals.outstanding),15);
        assert.equal(Number((await q(openings))[0].external_business),180000);
        const untouched=await read(2);
        const start=await read(1);
        assert.equal(start.balance.status,"posted");
        const payload={membershipNo:start.member.number,memberName:start.member.name,requestId:null,
            openingBalanceId:start.balance.openingBalanceId,expectedRevision:start.reversal.revision,
            reason:"Synthetic supporting reference"};
        const act=async (action,actor,extra={})=>call(1,"/reversal",{...payload,action,...extra},actor);
        const expectCode=async (promise,n)=>{
            const r=await promise;
            assert.equal(r.code,n,r.data.message);
        };
        await expectCode(act("request",1,{membershipNo:"SYNTHETIC-2"}),409);
        await expectCode(act("request",1,{reason:""}),400);
        await expectCode(act("request",1,{expectedRevision:"stale"}),409);
        await q("INSERT INTO member_opening_liability_repayments(member_id) VALUES(1)");
        await expectCode(act("request",1),409);
        await q("DELETE FROM member_opening_liability_repayments WHERE member_id=1");
        await q("UPDATE cooperative_periods SET status='closed' WHERE period_id=1");
        await expectCode(act("request",1),409);
        await q("UPDATE cooperative_periods SET status='open' WHERE period_id=1");
        await expectCode(act("request",2),200);
        payload.requestId=(await read(1)).reversal.last.id;
        await expectCode(act("approve",2),403);
        await expectCode(act("approve",1),403);
        await expectCode(act("reject",3),200);
        await expectCode(act("approve",3),409);
        payload.requestId=(await read(1)).reversal.last.id;
        await expectCode(act("request",1),200);
        await expectCode(act("request",1),409);
        payload.requestId=(await read(1)).reversal.last.id;
        await q("INSERT INTO receipts(member_id) VALUES(1)");
        await expectCode(act("approve",2),409);
        await q("DELETE FROM receipts WHERE member_id=1");
        const before=await q("SELECT * FROM member_ledger_entries ORDER BY member_ledger_id");
        const getConnection=pool.getConnection.bind(pool);
        pool.getConnection=async()=>{
            const c=await getConnection();
            const query=c.query.bind(c);
            c.query=(sql,...args)=>{
                if(sql.includes("INSERT INTO audit_logs"))throw Error("test audit failure");
                return query(sql,...args);
            };
            return c;
        };
        try {await expectCode(act("approve",2),500)} finally {pool.getConnection=getConnection}
        assert.equal((await read(1)).balance.status,"posted");
        assert.deepEqual(await q("SELECT * FROM member_ledger_entries ORDER BY member_ledger_id"),before);
        const results=await Promise.all([act("approve",2),act("approve",3)]);
        assert.deepEqual(results.map(r=>r.code).sort(),[200,409]);
        const end=await read(1);
        assert.equal(end.balance.status,"reversed");
        assert.equal(end.shareCapitalBalance,0);
        assert.equal(end.reversal.last.action,"approve");
        assert.deepEqual(end.repaymentTerms,start.repaymentTerms);
        assert.deepEqual(await read(2),untouched);
        const net=await q(`SELECT SUM(IF(direction='credit',amount,-amount)) net
            FROM member_ledger_entries JOIN member_accounts USING(member_account_id)
            WHERE member_id=1 GROUP BY member_account_id`);
        assert.deepEqual(net.map(r=>Number(r.net)),[0,0,0]);
        await expectCode(act("approve",2),409);
        const [after]=await q(openings);
        assert.equal(Number(after.external_business),90000);
        assert.equal(Number(after.other_liabilities),0);
        await q("INSERT INTO member_opening_liability_repayments(member_id,liability_type,amount,payment_date,reversed_at) VALUES (2,'external_business',100,CURDATE(),NULL),(2,'external_business',50,CURDATE(),NOW())");
        assert.equal(Number((await q(openings))[0].external_business),89900);
        console.log("PASS dashboard customer status, installments, member openings, repayment and reversal");

        // Upgrade a populated database after OB1. No changes to the original ledger or schedules.
        const migration=require("node:fs").readFileSync(require.resolve("../sql/047_corrected_openings.sql"),"utf8");
        await fixtures.assertSandbox(pool);
        await q(migration);
        const original=await read(1);
        const source=await q("SELECT * FROM member_opening_balances WHERE member_id=1");
        const terms=await q("SELECT * FROM opening_debt_schedules WHERE member_id=1 ORDER BY schedule_id");
        const correct={...payload,expectedRevision:original.reversal.revision,reversalId:original.reversal.last.id,
            requestId:null,effectiveDate:original.replacement.today,sourceReference:"NEW-REGISTER",
            amounts:{ordinarySavings:"735.19",targetSavings:"10.00",shareCapital:"50",
                normalLoanOutstanding:"1200",compassionLoanOutstanding:"0",internalBusinessOutstanding:"0",
                externalBusinessOutstanding:"0",otherMemberAsset:"0",otherMemberLiability:"20",developmentLevyArrears:"0"},
            repaymentTerms:{normal_loan:{remainingMonths:3,firstPeriodId:1}}};
        const replace=(action,actor,extra={})=>call(1,"/replacement",{...correct,action,...extra},actor);
        await expectCode(replace("request",2),403);
        await expectCode(replace("request",1,{membershipNo:"SYNTHETIC-2"}),409);
        await expectCode(replace("request",1,{reversalId:"0"}),409);
        await expectCode(replace("request",1,{amounts:{...correct.amounts,shareCapital:"20000.01"}}),409);
        await expectCode(replace("request",1,{repaymentTerms:{}}),409);
        await expectCode(replace("request",1,{amounts:{...correct.amounts,ordinarySavings:"1.123"}}),400);
        await expectCode(replace("request",1),200);
        const pending=await read(1);
        assert.equal(pending.balance.status,"reversed");
        assert.equal(pending.shareCapitalBalance,0);
        correct.requestId=pending.replacement.last.id;
        await expectCode(replace("request",1),409);
        await q("INSERT INTO user_roles VALUES(1,2)");
        await expectCode(replace("approve",1),403);
        await expectCode(replace("reject",3),200);
        await expectCode(replace("approve",2),409);
        correct.requestId=(await read(1)).replacement.last.id;
        await expectCode(replace("request",1),200);
        await expectCode(replace("approve",2),409);
        correct.requestId=(await read(1)).replacement.last.id;
        await q("INSERT INTO receipts(member_id) VALUES(1)");
        await expectCode(replace("approve",2),409);
        await q("DELETE FROM receipts WHERE member_id=1");
        await q("UPDATE cooperative_periods SET status='closed' WHERE period_id=1");
        await expectCode(replace("approve",2),409);
        await q("UPDATE cooperative_periods SET status='open' WHERE period_id=1");
        const prior=await q("SELECT * FROM member_ledger_entries ORDER BY member_ledger_id");
        pool.getConnection=async()=>{
            const c=await getConnection();
            const query=c.query.bind(c);
            c.query=(sql,...args)=>{
                if(sql.includes("INSERT INTO audit_logs") && sql.includes("opening_replacement"))throw Error("final audit failure");
                return query(sql,...args);
            };
            return c;
        };
        try{await expectCode(replace("approve",2),500)}finally{pool.getConnection=getConnection}
        assert.deepEqual(await q("SELECT * FROM member_ledger_entries ORDER BY member_ledger_id"),prior);
        assert.deepEqual(await q("SELECT * FROM member_opening_balances WHERE member_id=1"),source);
        assert.deepEqual(await q("SELECT * FROM opening_debt_schedules WHERE member_id=1 ORDER BY schedule_id"),terms);
        const decisions=await Promise.all([2,3].map(actor=>replace("approve",actor,{amounts:{ordinarySavings:"999"}})));
        assert.deepEqual(decisions.map(r=>r.code).sort(),[200,409],decisions.map(r=>r.data.message).join(" "));
        const posted=await read(1);
        assert.equal(posted.balance.status,"posted");
        assert.equal(posted.replacesOpeningId,original.balance.openingBalanceId);
        assert.equal(posted.balance.ordinarySavings,735.19);
        assert.equal(posted.shareCapitalBalance,50);
        const plans=await q("SELECT * FROM opening_debt_schedules WHERE opening_balance_id=?",[posted.balance.openingBalanceId]);
        assert.equal(plans.length,1);
        assert.equal(plans[0].remaining_months,3);
        assert.deepEqual(await q("SELECT * FROM member_opening_balances WHERE member_id=1 AND status='reversed'"),source);
        assert.deepEqual(await read(2),untouched);
        await expectCode(replace("approve",2),409);
        const position=await q(`SELECT code,SUM(IF(direction='credit',amount,-amount)) total
            FROM member_ledger_entries JOIN member_accounts USING(member_account_id)
            JOIN member_account_types USING(account_type_id) WHERE member_id=1 GROUP BY code`);
        assert.deepEqual(Object.fromEntries(position.map(r=>[r.code,Number(r.total)])),{ORD_SAV:735.19,TGT_SAV:10,SHARES:50});
        console.log("OB2 PASS migration, request, rejection, resubmission, rollback, concurrent approval, schedules, ledger and history");

        // OB3: two open historical periods immediately before the fixture's current one.
        await q("ALTER TABLE pending_member_deposits ADD pending_deposit_id BIGINT PRIMARY KEY AUTO_INCREMENT, ADD payment_date DATE, ADD status VARCHAR(30), ADD amount DECIMAL(18,2)");
        for(const n of [1,2]){
            await q(`INSERT INTO cooperative_periods(period_id,period_year,period_month,period_name,start_date,end_date,status)
                SELECT ?,YEAR(d),MONTH(d),?,d,DATE_SUB(DATE_ADD(d,INTERVAL 1 MONTH),INTERVAL 1 DAY),'open'
                FROM (SELECT DATE_SUB(start_date,INTERVAL ? MONTH) d FROM cooperative_periods WHERE period_id=1) x`,
                [100+n,"Prior "+n,n]);
        }
        const [{day}]=await q("SELECT DATE_FORMAT(end_date,'%Y-%m-%d') day FROM cooperative_periods WHERE period_id=102");
        await q("INSERT INTO pending_member_deposits(member_id,status,payment_date,amount) SELECT 1,'awaiting_member',end_date,10 FROM cooperative_periods WHERE period_id=101");
        // The prior mistaken credits predate their reversal.
        await q("UPDATE member_opening_balances SET effective_date=DATE_SUB(?,INTERVAL 1 DAY) WHERE opening_balance_id=?",[day,original.balance.openingBalanceId]);
        await q("UPDATE member_ledger_entries SET value_date=DATE_SUB(?,INTERVAL 1 DAY) WHERE source_id=? AND source_type='opening_balance'",[day,original.balance.openingBalanceId]);
        const baseline=await read(1);
        const req={...payload,openingBalanceId:baseline.balance.openingBalanceId,expectedRevision:baseline.reversal.revision,
            requestId:null,effectiveDate:day,firstPeriodId:101};
        const dateAction=(action,actor,extra={})=>call(1,"/effective-date",{...req,action,...extra},actor);
        await expectCode(dateAction("request",2),403);
        await expectCode(dateAction("request",1,{firstPeriodId:1}),409);
        await expectCode(dateAction("request",1,{effectiveDate:correct.effectiveDate}),409);
        await expectCode(dateAction("request",1,{membershipNo:"wrong"}),409);
        await expectCode(dateAction("request",1),200);
        req.requestId=(await read(1)).dateCorrection.last.id;
        await expectCode(dateAction("approve",1),403);
        await expectCode(dateAction("reject",2),200);
        await expectCode(dateAction("approve",2),409);
        req.requestId=(await read(1)).dateCorrection.last.id;
        await expectCode(dateAction("request",1),200);
        req.requestId=(await read(1)).dateCorrection.last.id;
        await q("UPDATE cooperative_periods SET status='closed' WHERE period_id=101");
        await expectCode(dateAction("approve",2),409);
        await q("UPDATE cooperative_periods SET status='open' WHERE period_id=101");
        await q("UPDATE pending_member_deposits SET amount=11");
        await expectCode(dateAction("approve",2),409);
        await q("UPDATE pending_member_deposits SET amount=10");
        await q("INSERT INTO member_opening_liability_repayments(member_id) VALUES(1)");
        await expectCode(dateAction("approve",2),409);
        await q("DELETE FROM member_opening_liability_repayments WHERE member_id=1");
        const ledger=()=>q("SELECT * FROM member_ledger_entries ORDER BY member_ledger_id");
        const initial=await ledger();
        pool.getConnection=async()=>{
            const c=await getConnection(),query=c.query.bind(c);
            c.query=(sql,...args)=>{
                if(sql.includes("INSERT INTO audit_logs") && sql.includes("opening_date"))throw Error("audit fault");
                return query(sql,...args);
            };
            return c;
        };
        try{await expectCode(dateAction("approve",2),500)}finally{pool.getConnection=getConnection}
        assert.deepEqual(await ledger(),initial);
        assert.deepEqual((await read(1)).balance,baseline.balance);
        assert.deepEqual((await read(1)).dateCorrection.loans,baseline.dateCorrection.loans);
        const approvals=await Promise.all([2,3].map(a=>dateAction("approve",a,{effectiveDate:"2001-01-01"})));
        assert.deepEqual(approvals.map(r=>r.code).sort(),[200,409],approvals.map(r=>r.data.message).join(" "));
        const final=await read(1);
        assert.deepEqual(final.balance,{...baseline.balance,effectiveDate:day});
        assert.equal(final.dateCorrection.last.action,"approve");
        assert.equal(final.dateCorrection.loans[0].first,"Prior 1");
        assert.equal(final.dateCorrection.loans[0].months,3);
        assert.deepEqual((await ledger()).slice(0,initial.length),initial);
        assert.equal((await q("SELECT status FROM pending_member_deposits"))[0].status,"awaiting_member");
        for(const cutoff of [day,correct.effectiveDate]){
            const totals=await q(`SELECT code,SUM(IF(direction='credit',amount,-amount)) total
                FROM member_ledger_entries JOIN member_accounts USING(member_account_id)
                JOIN member_account_types USING(account_type_id) WHERE member_id=1 AND value_date<=? GROUP BY code`,[cutoff]);
            assert.deepEqual(Object.fromEntries(totals.map(r=>[r.code,Number(r.total)])),{ORD_SAV:735.19,TGT_SAV:10,SHARES:50});
        }
        console.log("OB3 PASS date, period, pending deposit, independent approval, rollback, historical and current totals");

        const other=await read(2);
        const second={membershipNo:other.member.number,memberName:other.member.name,
            openingBalanceId:other.balance.openingBalanceId,expectedRevision:other.reversal.revision,
            reason:"Verified historical register",requestId:null,action:"request"};
        await expectCode(call(2,"/reversal",second,1),409);
        // Retire only the two synthetic dashboard payments before testing a pristine member.
        assert.equal((await q("DELETE FROM member_opening_liability_repayments WHERE member_id=2 AND opening_balance_id IS NULL")).affectedRows,2);
        await expectCode(call(2,"/reversal",second,1),200);
        await expectCode(call(2,"/reversal",{...second,action:"approve",requestId:(await read(2)).reversal.last.id},2),200);
        const reversed=await read(2);
        const historical={...correct,...second,effectiveDate:day,expectedRevision:reversed.reversal.revision,
            reversalId:reversed.reversal.last.id};
        await expectCode(call(2,"/replacement",historical,1),409);
        historical.repaymentTerms={normal_loan:{remainingMonths:3,firstPeriodId:101}};
        await expectCode(call(2,"/replacement",historical,1),200);
        const review=await read(2);
        await expectCode(call(2,"/replacement",{...historical,action:"approve",requestId:review.replacement.last.id},2),200);
        const updated=await read(2);
        assert.equal(updated.balance.effectiveDate,day);
        assert.equal(updated.dateCorrection.loans[0].first,"Prior 1");
        console.log("OB3 PASS historical replacement with next-period repayment");

        await q("ALTER TABLE financing_accounts ADD financing_id BIGINT, ADD product_id BIGINT, ADD status VARCHAR(20)");
        await q("CREATE TABLE financing_installments(financing_id BIGINT,total_due DECIMAL(18,2),amount_paid DECIMAL(18,2),due_date DATE)");
        await q("CREATE TABLE financing_products(product_id BIGINT,product_code VARCHAR(24))");
        await q("ALTER TABLE business_installments ADD due_date DATE");
        const {getMonthlyDebt}=require("../src/services/monthlyDebt");
        const [[deposit]]=await pool.query("SELECT DATE_FORMAT(payment_date,'%Y-%m-%d') depositDay FROM pending_member_deposits");
        for(const [paymentDate,due] of [[day,0],[deposit.depositDay,400],[correct.effectiveDate,800]]){
            const result=await getMonthlyDebt(pool,1,paymentDate);
            assert.deepEqual(result.issues,[]);
            assert.equal(result.minimums.normalLoan,due);
        }
        console.log("OB3 PASS no early installment, pending date eligible, two periods due without payment");
    });
});
