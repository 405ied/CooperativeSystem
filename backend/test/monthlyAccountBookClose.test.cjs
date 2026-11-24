const {test}=require('node:test'),assert=require('node:assert/strict'),Module=require('node:module');
let active;
const routePath=require.resolve('../src/routes/periods'),original=Module._load;
let router;
try{Module._load=function(name,parent,isMain){if(parent?.filename===routePath&&name==='../db')return {getConnection:async()=>active.c};if(parent?.filename===routePath&&name==='../services/monthlyAccountBook')return {freezeBook:async()=>{active.events.push('freeze');if(active.fail)throw Object.assign(new Error('Report does not reconcile'),{status:409});}};return original.call(this,name,parent,isMain);};router=require(routePath);}finally{Module._load=original;}
async function close({fail=false,pending=false}={}){
 const events=[];
 const c={beginTransaction:async()=>events.push('begin'),rollback:async()=>events.push('rollback'),commit:async()=>events.push('commit'),release:()=>events.push('release'),query:async sql=>{
  if(sql.includes('FROM cooperative_periods'))return [[{period_id:1,period_name:'October',start_date:'2026-10-21',end_date:'2026-11-20',status:'open'}]];
  if(sql.includes('FROM pending_member_deposits'))return [pending?[{pending_deposit_id:1,amount:100}]:[]];
  if(sql.includes('FROM receipts'))return [[{pending_count:0}]];
  events.push(sql.includes('UPDATE cooperative_periods')?'close-update':'history');return [{affectedRows:1}];
 }};active={events,c,fail};let status=200,body;
 const logger=console.error;console.error=()=>{};
 try{await router.stack.find(x=>x.route?.path==='/:periodId/close').route.stack.at(-1).handle({params:{periodId:1},body:{reason:'Reviewed final period accounts'},user:{userId:6}},{status(n){status=n;return this;},json(v){body=v;return this;}});}finally{console.error=logger;}
 return {events,status,body};
}
test('close saves final MAB before committing the period and its history',async()=>{const r=await close();assert.equal(r.status,200);assert.ok(r.events.indexOf('close-update')<r.events.indexOf('freeze'));assert.ok(r.events.indexOf('freeze')<r.events.indexOf('commit'));assert.ok(!r.events.includes('rollback'));});
test('MAB failure rolls back period closure and emits no committed readiness',async()=>{const r=await close({fail:true});assert.equal(r.status,409);assert.ok(r.events.includes('rollback'));assert.ok(!r.events.includes('commit'));});
test('pending deposits stop closure before any final MAB is issued',async()=>{const r=await close({pending:true});assert.equal(r.status,409);assert.ok(!r.events.includes('freeze'));assert.ok(!r.events.includes('commit'));});
