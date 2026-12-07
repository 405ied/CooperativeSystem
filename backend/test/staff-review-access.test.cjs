const {test,after}=require('node:test'),assert=require('node:assert/strict');
const {STAFF_ROLES}=require('../src/services/staffAccess'),pool=require('../src/db');
const dashboard=require('../src/routes/dashboard'),loans=require('../src/routes/loans');
const route=(router,path,method)=>router.stack.find(x=>x.route?.path===path&&x.route.methods[method]).route.stack.map(x=>x.handle);
function gate(fn,roles){let allowed=false,status;fn({user:{userId:9,roles}},{status(n){status=n;return this;},json(){}},()=>{allowed=true;});return {allowed,status};}
test('all named staff roles can access dashboard and staff loan reviews',()=>{
 for(const role of STAFF_ROLES)for(const [r,path,method]of [[dashboard,'/summary','get'],[loans,'/applications/:applicationId/staff-reviews','get'],[loans,'/applications/:applicationId/staff-reviews','post']]){const stack=route(r,path,method);assert.equal(stack[0].name,'authenticateToken');assert.equal(gate(stack[1],[role]).allowed,true,role);}
});
test('members and roleless accounts cannot use staff dashboard or review permissions',()=>{
 for(const roles of [[],['Member']])for(const [r,path]of [[dashboard,'/summary'],[loans,'/applications/:applicationId/staff-reviews']])assert.equal(gate(route(r,path,'get')[1],roles).status,403);
});
test('expanded review access does not grant salary-document or final financial authority',()=>{
 const restricted=[['/applications/:applicationId/compliance','get'],['/applications/:applicationId/statements/:documentId','get'],['/applications/:applicationId/statements','post'],['/applications/:applicationId/compliance-review','post'],['/applications/:applicationId/approve','post'],['/:financingId/disburse','post']];
 for(const [path,method]of restricted){const middleware=route(loans,path,method)[1];assert.equal(gate(middleware,['PRO']).status,403,path);assert.equal(gate(middleware,['Manager']).allowed,true,path);}
});
const res=()=>({statusCode:200,status(n){this.statusCode=n;return this;},json(body){this.body=body;return this;}});
test('staff review saves an attributed audit without changing application or balances',async()=>{
 const old=pool.getConnection,queries=[];let committed=false,rolled=false,released=false;
 pool.getConnection=async()=>({beginTransaction:async()=>{},query:async(sql,args)=>{queries.push([sql,args]);return sql.startsWith('SELECT')?[[{application_id:3,status:'submitted'}]]:[{insertId:100}];},commit:async()=>{committed=true;},rollback:async()=>{rolled=true;},release(){released=true;}});
 try{const response=res();await route(loans,'/applications/:applicationId/staff-reviews','post').at(-1)({params:{applicationId:3},body:{findings:'Reviewed payment capacity',recommendation:'support'},user:{userId:9},ip:'test',get:()=>null},response);assert.equal(response.statusCode,201);assert.ok(committed&&released&&!rolled);assert.equal(queries.length,2);assert.ok(queries[1][0].includes("'staff_loan_review'"));assert.equal(queries[1][1][0],9);assert.equal(JSON.parse(queries[1][1][2]).findings,'Reviewed payment capacity');assert.ok(!queries.some(([sql])=>/^UPDATE|journal|disbursement|salary_statement_compliance_review/.test(sql)));}finally{pool.getConnection=old;}
});
test('invalid review fails before connecting and closed application rolls back',async()=>{
 const handler=route(loans,'/applications/:applicationId/staff-reviews','post').at(-1);const response=res();await handler({body:{findings:'',recommendation:'support'}},response);assert.equal(response.statusCode,400);
 const old=pool.getConnection;let writes=0,rolled=false;pool.getConnection=async()=>({beginTransaction:async()=>{},query:async sql=>{if(sql.startsWith('INSERT'))writes++;return [[{application_id:3,status:'approved'}]];},rollback:async()=>{rolled=true;},release(){}});
 try{const r=res();await handler({params:{applicationId:3},body:{findings:'Review',recommendation:'support'}},r);assert.equal(r.statusCode,409);assert.ok(rolled);assert.equal(writes,0);}finally{pool.getConnection=old;}
});
after(async()=>{await pool.end();});
