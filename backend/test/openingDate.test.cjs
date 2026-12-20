const {test}=require("node:test");
const assert=require("node:assert/strict");
const {windowFor}=require("../src/services/openingDate");
const periods=[9,10,11].map((month,i)=>({
    period_year:2026,period_month:month,status:"open",period_id:i+3,
    start_date:"2026-"+String(month).padStart(2,"0")+"-21",
    end_date:"2026-"+(month+1)+"-20",next_day:"2026-"+(month+1)+"-21"
}));
const evaluate=rows=>windowFor(rows,"2026-10-20","2026-12-18","2026-10-19");
test("September close starts October repayments and includes November 19",()=>{
    const {first}=evaluate(periods);
    assert.equal(first.period_month,10);
    assert.ok(first.start_date<="2026-11-19" && first.end_date>="2026-11-19");
});
for(const [name,override] of Object.entries({gap:{start_date:"2026-10-22"},overlap:{start_date:"2026-10-20"},
    closed:{status:"closed"},mislabelled:{period_month:11}})){
    test("reject "+name,()=>assert.throws(()=>evaluate([periods[0],{...periods[1],...override},periods[2]]),{publicStatus:409}));
}
test("reject calendar month end",()=>assert.throws(()=>windowFor(periods,"2026-09-30","2026-12-18"),{publicStatus:409}));
