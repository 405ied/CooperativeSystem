const {test}=require('node:test');
const assert=require('node:assert/strict');
const {lockDepositPeriod}=require('../src/services/pendingDepositControls');
const date='2025-11-22';
const connection=rows=>({query:async(sql,params)=>{
 assert.deepEqual(params,[date]);
 assert.match(sql,/BETWEEN start_date AND end_date FOR UPDATE/);
 assert.doesNotMatch(sql,/LIMIT/i);
 return [rows];
}});
test('one open deposit period retains its allocation deadline',async()=>{
 const row={period_id:1,status:'open',end_date:'2025-12-20',allocation_deadline:'2025-12-21 00:00:00'};
 assert.deepEqual(await lockDepositPeriod(connection([row]),date),row);
});
for(const statuses of [[],['closed'],['open','open'],['open','closed'],['closed','open'],['closed','closed']]){
 test('deposit guard rejects '+(statuses.join('/')||'gap'),async()=>{
  const rows=statuses.map((status,i)=>({period_id:i+1,status}));
  await assert.rejects(lockDepositPeriod(connection(rows),date),{status:409,code:'ALLOCATION_PERIOD_CLOSED'});
 });
}
