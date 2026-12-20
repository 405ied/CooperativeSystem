"use strict";
const { kobo, naira, validateOpeningShares, postLedgerEntries } = require("./shareCapital");
const { validateOpeningDebtTerms, verifyOpeningDebtPeriods } = require("./openingDebtTerms");
const { replaceDraftDebtSchedules } = require("./openingDebtDrafts");
const { verifyOpeningSchedulesForPosting } = require("./openingDebtPosting");
const { identity, confirmMember, latest, revision, inspect, check } = require("./openingReversal");

const {calendar,windowFor,timing}=require("./openingDate");
const {validateStoredOpeningSchedules}=require("./openingDebtPosting");
const ADMIN = "Super Administrator";
const SECRETARY = "Financial Secretary";

async function lastEvent(c, key, lock) {
    const [[event]] = await c.query(`SELECT audit_id,user_id,action,after_data
        FROM audit_logs WHERE entity_type='opening_replacement' AND entity_id=?
        ORDER BY audit_id DESC LIMIT 1` + (lock ? " FOR UPDATE" : ""),[key]);
    if (!event) return null;
    const data = typeof event.after_data === "string" ? JSON.parse(event.after_data) : event.after_data;
    return {id:String(event.audit_id),actor:event.user_id,action:event.action,data};
}

async function state(c, row, user) {
    if (!row || row.status !== "reversed" || !Object.hasOwn(row,"replaces_opening_id")) return null;
    const last = await lastEvent(c,row.opening_balance_id,false);
    const [periods] = await c.query(`SELECT period_id,period_name,
        DATE_FORMAT(start_date,'%Y-%m-%d') start_date, DATE_FORMAT(end_date,'%Y-%m-%d') end_date,
        DATE_FORMAT(DATE_ADD(UTC_TIMESTAMP(), INTERVAL 1 HOUR),'%Y-%m-%d') today
        FROM cooperative_periods WHERE status='open'
        ORDER BY start_date`);
    return {last,periods,today:periods[0]?.today,
        canRequest:!!user?.roles?.includes(SECRETARY),
        canDecide:!!user?.roles?.includes(ADMIN) && String(user.userId)!==String(last?.actor)};
}

function text(value,min,max) {
    check(typeof value==="string" && value.trim().length>=min && value.trim().length<=max,
        "Provide a valid source reference and review reason.",400);
    return value.trim();
}

function validate(input,columns) {
    const amounts={};
    for(const field of Object.keys(columns)){
        const value=input.amounts?.[field];
        check(typeof value==="string" && /^\d{1,16}(?:\.\d{1,2})?$/.test(value),
            "Enter every amount explicitly, including zeros, to the nearest kobo.",400);
        amounts[field]=naira(kobo(value));
    }
    const schedules=validateOpeningDebtTerms(amounts,input.repaymentTerms);
    const repaymentTerms=Object.fromEntries(schedules.map(s=>[s.liabilityType,{
        remainingMonths:s.remainingMonths, firstPeriodId:s.firstPeriodId, repaymentMode:s.repaymentMode
    }]));
    return {amounts,repaymentTerms,sourceReference:text(input.sourceReference,1,120),
        reason:text(input.reason,10,500),schedules};
}

async function post(c,old,proposal,actor,request,columns) {
    const names=Object.values(columns);
    const values=Object.keys(columns).map(field=>proposal.amounts[field]);
    const [insert]=await c.query(`INSERT INTO member_opening_balances
        (member_id,replaces_opening_id,effective_date,${names.join(",")},source_reference,status,created_by,updated_by)
        VALUES (?,?,?,? ,?,'draft',?,?)`,[old.member_id,old.opening_balance_id,proposal.effectiveDate,
            values,proposal.sourceReference,request.actor,actor]);
    const key=insert.insertId;
    const reference="OPEN-"+key;
    await replaceDraftDebtSchedules(c,key,old.member_id,proposal.schedules,actor);
    const [[saved]]=await c.query(`SELECT *,DATE_FORMAT(effective_date,'%Y-%m-%d') AS effective_date
        FROM member_opening_balances WHERE opening_balance_id=? FOR UPDATE`,[key]);
    check(names.every((name,i)=>kobo(saved[name])===kobo(values[i])),"Saved amounts differ from the approved request.");
    if(proposal.historical){
        const [stored]=await c.query("SELECT * FROM opening_debt_schedules WHERE opening_balance_id=? FOR UPDATE",[key]);
        validateStoredOpeningSchedules(saved,stored);
    }else await verifyOpeningSchedulesForPosting(c,saved);
    const credits=[];
    for(const [code,field] of [["ORD_SAV","ordinarySavings"],["TGT_SAV","targetSavings"],["SHARES","shareCapital"]]){
        if(!kobo(proposal.amounts[field]))continue;
        const [accounts]=await c.query(`SELECT a.member_account_id FROM member_accounts a
            JOIN member_account_types t USING(account_type_id)
            WHERE a.member_id=? AND t.code=? AND a.status='active' FOR UPDATE`,[old.member_id,code]);
        check(accounts.length===1,"Exactly one active "+code+" account is required.");
        credits.push({accountId:accounts[0].member_account_id,valueDate:proposal.effectiveDate,
            direction:"credit",amount:proposal.amounts[field],sourceType:"opening_balance",sourceId:key,
            reference,narration:"Corrected opening for OPEN-"+old.opening_balance_id+" / request "+request.id});
    }
    await postLedgerEntries(c,credits);
    const [result]=await c.query(`UPDATE member_opening_balances SET status='posted',posted_by=?,posted_at=NOW()
        WHERE opening_balance_id=? AND status='draft'`,[actor,key]);
    check(result.affectedRows===1,"Replacement could not be posted.");
    await c.query(`INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data)
        VALUES (?,'post','member_opening_balance',?,?,?)`,[actor,key,JSON.stringify(saved),
        JSON.stringify({status:"posted",reference,replacesOpeningId:old.opening_balance_id,
            requestId:request.id,repaymentSchedules:proposal.schedules})]);
    return {reference,openingBalanceId:key};
}

// Requests exist only in the audit trail. Even reports including drafts cannot see pending amounts.
function processReplacement(columns) {
    return async (c,id,actor,body)=>{
        const {action}=body;
        const requesting=action==="request";
        check(requesting||action==="approve"||action==="reject","Invalid replacement action.",400);
        const [roles]=await c.query(`SELECT r.role_name FROM user_roles ur JOIN roles r USING(role_id)
            JOIN users u USING(user_id) WHERE u.user_id=? AND u.status='active' FOR UPDATE`,[actor]);
        check(roles.some(r=>r.role_name===(requesting?SECRETARY:ADMIN)),"Insufficient authority.",403);
        const member=await identity(c,id,true);
        confirmMember(member,body);
        const [[old]]=await c.query(`SELECT *,DATE_FORMAT(effective_date,'%Y-%m-%d') AS effective_date
            FROM member_opening_balances WHERE member_id=? ORDER BY opening_balance_id DESC LIMIT 1 FOR UPDATE`,[id]);
        check(old?.status==="reversed" && Object.hasOwn(old,"replaces_opening_id") &&
            String(old.opening_balance_id)===String(body.openingBalanceId),"Reload the reversed opening.");
        const key=old.opening_balance_id;
        const reversal=await latest(c,key,true);
        check(reversal?.action==="approve" && reversal.reference==="OPEN-REV-"+key &&
            reversal.id===body.reversalId,"An approved matching reversal is required.");
        const last=await lastEvent(c,key,true);
        check(body.requestId===(last?.id??null),"The correction has changed. Reload and review.");
        if(requesting) check(!last||last.action==="reject","A replacement already exists.");
        else {
            check(last?.action==="request","No pending correction.");
            check(String(actor)!==String(last.actor),"A different administrator must decide.",403);
        }
        const data={member,reversalId:reversal.id,requestId:body.requestId};
        if(!requesting)data.decisionReason=text(body.reason,10,500);
        if(action!=="reject"){
            const [terms]=await c.query("SELECT * FROM opening_debt_schedules WHERE opening_balance_id=? ORDER BY schedule_id FOR UPDATE",[key]);
            data.revision=revision(member,old,terms);
            check(data.revision===body.expectedRevision && (requesting ||
                (last.data.revision===data.revision && last.data.reversalId===reversal.id)),
                "Original record changed. Reject stale requests and review again.");
            const {today,period_id,priorPairs}=await inspect(c,old);
            const input=requesting?body:last.data.proposal;
            const proposal=validate(input,columns);
            check(requesting || (last.data.periodId===period_id && (input.postingDay??input.effectiveDate)===today),
                "The posting day or period changed. Reject and resubmit for the current day.");
            proposal.postingDay=today;
            proposal.effectiveDate=input.effectiveDate;
            proposal.historical=input.effectiveDate!==today;
            await validateOpeningShares(c,id,proposal.amounts.shareCapital);
            if(proposal.historical){
                const start=priorPairs.reduce((d,p)=>p.credit.day<d?p.credit.day:d,proposal.effectiveDate);
                const {first,span}=windowFor(await calendar(c,true),proposal.effectiveDate,today,start);
                check(proposal.schedules.every(s=>s.firstPeriodId===Number(first.period_id)),
                    "Select the period immediately after the historical closing date for each debt.");
                proposal.calendarHash=revision(member,{span,priorPairs},[]);
                check(requesting || proposal.calendarHash===input.calendarHash,"Review the changed periods and resubmit.");
                data.lines=[];
                for(const {credit,debit} of priorPairs){
                    check(credit.day<=debit.day && debit.day<=today,"Invalid reversal dates.");
                    data.lines.push(...timing([credit],debit.day,key,"OPEN-DATE-REV-"+key));
                }
                if(!requesting)await postLedgerEntries(c,data.lines);
            }else await verifyOpeningDebtPeriods(c,proposal.schedules,today);
            Object.assign(data,{proposal,periodId:period_id});
            if(!requesting)Object.assign(data,await post(c,old,proposal,actor,last,columns));
        }
        const [audit]=await c.query(`INSERT INTO audit_logs
            (user_id,action,entity_type,entity_id,before_data,after_data)
            VALUES (?,?,'opening_replacement',?,?,?)`,[actor,action,key,JSON.stringify(old),JSON.stringify(data)]);
        check(audit.affectedRows===1,"Replacement audit failed.");
        return {success:true,action,reference:data.reference};
    };
}
module.exports={state,processReplacement};
