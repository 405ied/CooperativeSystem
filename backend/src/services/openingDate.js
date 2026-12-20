"use strict";
const {check,identity,confirmMember,latest,revision,inspect}=require("./openingReversal");
const {postLedgerEntries}=require("./shareCapital");
const {validateStoredOpeningSchedules}=require("./openingDebtPosting");
const secretary="Financial Secretary", admin="Super Administrator";
const loans=new Set(["normal_loan","compassion_loan"]);

async function calendar(c,lock=false){
    const [rows]=await c.query(`SELECT period_id,period_name,status,period_year,period_month,
        DATE_FORMAT(start_date,'%Y-%m-%d') start_date,DATE_FORMAT(end_date,'%Y-%m-%d') end_date,
        DATE_FORMAT(DATE_ADD(end_date,INTERVAL 1 DAY),'%Y-%m-%d') next_day
        FROM cooperative_periods ORDER BY start_date,period_id`+(lock?" FOR UPDATE":""));
    return rows;
}

function windowFor(periods,date,today,earliest=date){
    check(typeof date==="string" && /^\d{4}-\d\d-\d\d$/.test(date) && date<today,
        "Select a past cooperative closing date.");
    const start=earliest<date?earliest:date;
    const span=periods.filter(p=>p.end_date>=start && p.start_date<=today);
    const i=span.findIndex(p=>p.end_date===date);
    const index=p=>Number(p.period_year)*12+Number(p.period_month);
    check(i>=0 && span[i+1] && span[0].start_date<=start && span.at(-1).end_date>=today &&
        span.every((p,j)=>p.status==="open" && p.start_date<=p.end_date &&
            (!j || (span[j-1].next_day===p.start_date && index(p)===index(span[j-1])+1))),
        "Every affected period must be open, consecutive and unambiguous.");
    return {span,first:span[i+1]};
}

async function event(c,key,lock=false){
    const [[e]]=await c.query(`SELECT audit_id,user_id,action,after_data FROM audit_logs
        WHERE entity_type='opening_date' AND entity_id=? ORDER BY audit_id DESC LIMIT 1`+
        (lock?" FOR UPDATE":""),[key]);
    if(!e)return null;
    const d=typeof e.after_data==="string"?JSON.parse(e.after_data):e.after_data;
    return {id:String(e.audit_id),actor:e.user_id,action:e.action,proposal:d.proposal,decision:d.decision};
}

async function state(c,row,user,terms){
    const last=await event(c,row.opening_balance_id);
    const periods=await calendar(c);
    const options=periods.filter(p=>p.status==="open" && p.end_date<row.effective_date)
        .flatMap(p=>{
            const first=periods.find(n=>n.start_date===p.next_day && n.status==="open");
            return first?[{date:p.end_date,label:p.period_name,first:first.period_name,id:first.period_id}]:[];
        });
    return {last,options,loans:terms.filter(t=>loans.has(t.liability_type)).map(t=>({
        type:t.liability_type,months:t.remaining_months,
        first:periods.find(p=>String(p.period_id)===String(t.first_period_id))?.period_name})),
        canRequest:user.roles?.includes(secretary),
        canDecide:user.roles?.includes(admin) && String(user.userId)!==String(last?.actor)};
}

// Keep original ledger entries immutable. Neutralize the old timing on each
// account, including any interval between a mistaken credit and its reversal.
function timing(entries,day,key,reference){
    return entries.flatMap(e=>{
        if(e.day===day)return [];
        const base={accountId:e.member_account_id,amount:e.amount,sourceType:"opening_date",
            sourceId:key,reference,narration:"Value date correction of "+e.reference_no};
        return [{...base,valueDate:e.day,direction:"debit"},{...base,valueDate:day,direction:"credit"}];
    });
}

async function processDate(c,id,actor,body){
    const {action,requestId}=body;
    const requesting=action==="request";
    check(requesting||action==="approve"||action==="reject","Invalid date action.",400);
    const reason=typeof body.reason==="string"?body.reason.trim():"";
    check(reason.length>=10 && reason.length<=500,"Give a supporting reason of 10-500 characters.",400);
    const [roles]=await c.query(`SELECT r.role_name FROM user_roles ur JOIN roles r USING(role_id)
        JOIN users u USING(user_id) WHERE u.user_id=? AND u.status='active' FOR UPDATE`,[actor]);
    check(roles.some(r=>r.role_name===(requesting?secretary:admin)),"Insufficient authority.",403);
    const member=await identity(c,id,true);
    confirmMember(member,body);
    const [[row]]=await c.query(`SELECT *,DATE_FORMAT(effective_date,'%Y-%m-%d') effective_date
        FROM member_opening_balances WHERE member_id=? ORDER BY opening_balance_id DESC LIMIT 1 FOR UPDATE`,[id]);
    check(row?.status==="posted" && row.posted_at && row.posted_by &&
        String(row.opening_balance_id)===String(body.openingBalanceId),"Reload the posted opening.");
    const key=row.opening_balance_id;
    const last=await event(c,key,true);
    check(requestId===(last?.id??null) && (requesting?(!last||last.action==="reject"):last?.action==="request"),
        "Reload the latest date decision.");
    check(requesting||String(actor)!==String(last.actor),"Independent approval required.",403);
    const data={member,requestId,proposal:last?.proposal,decision:requesting?undefined:reason};
    if(action!=="reject"){
        check((await latest(c,key,true))?.action!=="request","Resolve the pending reversal first.");
        const [terms]=await c.query("SELECT * FROM opening_debt_schedules WHERE opening_balance_id=? ORDER BY schedule_id FOR UPDATE",[key]);
        const hash=revision(member,row,terms);
        check(hash===body.expectedRevision && (requesting||hash===last.proposal.hash),"Opening or schedule changed. Review again.");
        validateStoredOpeningSchedules({...row,status:"draft"},terms);
        const date=requesting?body.effectiveDate:last.proposal.date;
        check(typeof date==="string" && date<row.effective_date,"Select an earlier closing date.");
        const {today,entries,priorPairs,pending}=await inspect(c,row,{date});
        const earliest=priorPairs.reduce((a,p)=>a<p.credit.day?a:p.credit.day,date);
        const {first,span}=windowFor(await calendar(c,true),date,today,earliest);
        check(String(first.period_id)===String(requesting?body.firstPeriodId:last.proposal.firstId),
            "Confirm the first repayment period.");
        const plan=terms.filter(t=>loans.has(t.liability_type));
        const details={hash,date,firstId:first.period_id,firstName:first.period_name,
            before:row.effective_date,reason:requesting?reason:last.proposal.reason,
            digest:revision(member,{span,entries,priorPairs,pending},terms)};
        check(requesting||details.digest===last.proposal.digest,"Calendar or ledger changed. Reject and resubmit.");
        data.proposal=details;
        data.previousTerms=terms;
        if(!requesting){
            data.reference="OPEN-DATE-"+key;
            const lines=timing(entries,date,key,data.reference);
            for(const {credit,debit} of priorPairs){
                check(credit.day<=debit.day && debit.day<=today,"Invalid reversal dates.");
                lines.push(...timing([credit],debit.day,key,data.reference));
            }
            await postLedgerEntries(c,lines);
            data.lines=lines;
            for(const t of plan){
                const [update]=await c.query(`UPDATE opening_debt_schedules SET first_period_id=?,version=version+1,updated_by=?
                    WHERE schedule_id=? AND opening_balance_id=? AND member_id=? AND version=?`,
                    [first.period_id,actor,t.schedule_id,key,id,t.version]);
                check(update.affectedRows===1,"Repayment schedule changed.");
            }
            const [update]=await c.query(`UPDATE member_opening_balances SET effective_date=?,updated_by=?
                WHERE opening_balance_id=? AND member_id=? AND status='posted' AND effective_date=?`,
                [date,actor,key,id,row.effective_date]);
            check(update.affectedRows===1,"Opening changed.");
        }
    }
    const [audit]=await c.query(`INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data)
        VALUES (?,?,'opening_date',?,?,?)`,[actor,action,key,JSON.stringify(row),JSON.stringify(data)]);
    check(audit.affectedRows===1,"Date audit failed.");
    return {success:true,action,reference:data.reference};
}
module.exports={state,processDate,calendar,windowFor,timing};
