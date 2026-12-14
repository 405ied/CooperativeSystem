const {test}=require('node:test'),assert=require('node:assert/strict');
const {buildBook,freezeBook,getBook,decimal}=require('../src/services/monthlyAccountBook');
const fixture=()=>({period:{period_id:1,period_name:'October 2026',start_date:'2026-10-21',end_date:'2026-11-20',status:'open'},members:[{member_id:1,membership_no:'OS/A/13/001',member_name:'Member One'},{member_id:2,membership_no:'OS/A/13/002',member_name:'Member Two'}],events:[{receipt_id:10,member_id:1,amount:'100000',sign:1,debit:'100000',credit:'100000'}],allocations:[{receipt_id:10,allocation_type:'savings',amount:'90000'},{receipt_id:10,allocation_type:'development_levy',amount:'10000'}],openingRepayments:[],pending:{count:0,amount:'0.00'}});
test('member collections reconcile with all columns and zero-contribution members remain',()=>{const b=buildBook(fixture());assert.equal(b.rows.length,2);assert.equal(b.totals.savings,'90000.00');assert.equal(b.totals.total,'100000.00');assert.equal(b.rows[1].total,'0.00');assert.equal(b.status,'draft');});
test('same-period reversal offsets all original allocations exactly',()=>{const f=fixture();f.events.push({...f.events[0],sign:-1});const b=buildBook(f);assert.equal(b.totals.total,'0.00');assert.equal(b.totals.savings,'0.00');assert.equal(b.controls.reversals,'100000.00');});
test('cross-period reversal is negative in reversal period without rewriting original',()=>{const f=fixture();f.events[0].sign=-1;const b=buildBook(f);assert.equal(b.totals.total,'-100000.00');assert.equal(b.totals.development,'-10000.00');assert.equal(b.controls.receipts,'0.00');assert.equal(decimal(-1n),'-0.01');});
test('normal and compassion opening repayments split without counting them twice',()=>{const f=fixture();f.allocations=[{receipt_id:10,allocation_type:'financing_repayment',amount:'100000'}];f.openingRepayments=[{receipt_id:10,liability_type:'normal_loan',amount:'80000'},{receipt_id:10,liability_type:'compassion_loan',amount:'20000'}];const b=buildBook(f);assert.equal(b.totals.normal,'80000.00');assert.equal(b.totals.compassion,'20000.00');assert.equal(b.totals.total,'100000.00');});
test('native loan product separates compassion and unknown product requires classification',()=>{const f=fixture();f.allocations=[{receipt_id:10,allocation_type:'financing_repayment',amount:'100000',financing_id:8,product_code:'CL-001'}];assert.equal(buildBook(f).totals.compassion,'100000.00');f.allocations[0].product_code='unknown';assert.ok(buildBook(f).warnings.length);});
test('unresolved imported loan split blocks a misleading MAB',()=>{const f=fixture();f.allocations=[{receipt_id:10,allocation_type:'financing_repayment',amount:'100000'}];assert.throws(()=>buildBook(f),/split cannot be reconciled/);});
test('foodstuff, ram, other imported business and external collections are separate',()=>{const f=fixture();f.allocations=[{receipt_id:10,allocation_type:'internal_business_repayment',amount:'20000',business_id:1,profit_percent:5,tenure_months:3},{receipt_id:10,allocation_type:'internal_business_repayment',amount:'20000',business_id:2,profit_percent:5,tenure_months:4},{receipt_id:10,allocation_type:'internal_business_repayment',amount:'30000'},{receipt_id:10,allocation_type:'external_business_repayment',amount:'30000'}];const b=buildBook(f);assert.equal(b.totals.foodstuff,'20000.00');assert.equal(b.totals.ram,'20000.00');assert.equal(b.totals.business,'30000.00');assert.equal(b.totals.external,'30000.00');});
test('fractional historical amounts are preserved without imposing new repayment rounding',()=>{const f=fixture();f.events[0]={...f.events[0],amount:'0.51',debit:'0.51',credit:'0.51'};f.allocations=[{receipt_id:10,allocation_type:'savings',amount:'0.51'}];assert.equal(buildBook(f).totals.total,'0.51');});
test('unbalanced journals or allocations stop report generation',()=>{const f=fixture();f.events[0].credit='1';assert.throws(()=>buildBook(f),/journal/);f.events[0].credit='100000';f.allocations.pop();assert.throws(()=>buildBook(f),/allocations/);});
function mock(f){const writes=[];return {writes,query:async(sql,params)=>{if(sql.startsWith('SELECT period_id'))return [[f.period]];if(sql.startsWith('SELECT r.receipt_id AS invalid_receipt_id'))return [[]];if(sql.startsWith('SELECT m.member_id'))return [f.members];if(sql.startsWith('SELECT r.receipt_id'))return [f.events];if(sql.startsWith('SELECT ra.receipt_id'))return [f.allocations];if(sql.startsWith('SELECT receipt_id'))return [f.openingRepayments];if(sql.startsWith('SELECT COUNT'))return [[f.pending]];if(sql.startsWith('INSERT INTO audit_logs')){writes.push({sql,params});return [{insertId:1}];}throw new Error(sql);}};}
test('final snapshot is audited only after period closes and all deposits are posted',async()=>{const f=fixture(),c=mock(f);await assert.rejects(freezeBook(c,1,6),/Close/);f.period.status='closed';f.pending.count=1;await assert.rejects(freezeBook(c,1,6),/unposted/);assert.equal(c.writes.length,0);f.pending.count=0;const b=await freezeBook(c,1,6);assert.equal(b.status,'final');assert.equal(c.writes[0].params[0],6);assert.equal(JSON.parse(c.writes[0].params[2]).totals.total,'100000.00');});
test('unknown classifications are visible in drafts and block final readiness',async()=>{const f=fixture();f.period.status='closed';f.allocations=[{receipt_id:10,allocation_type:'unmapped',amount:'100000'}];assert.equal(buildBook(f).totals.others,'100000.00');const c=mock(f);await assert.rejects(freezeBook(c,1,1),/unmapped/);assert.equal(c.writes.length,0);});
test('closed-period download returns the saved snapshot instead of mutable current balances',async()=>{const final=historical();const c={query:async sql=>sql.startsWith('SELECT status')?[[{status:'closed'}]]:[[{after_data:JSON.stringify(final)}]]};assert.deepEqual(await getBook(c,1),final);});

test('current MAB presentation removes CBN/social columns while preserving signed historical totals',()=>{
 const {presentBook}=require('../src/services/monthlyAccountBook');const source=buildBook(fixture());
 source.rows[0].cbn='10.50';source.rows[0].social='-2.00';source.rows[0].others='1.00';source.totals.cbn='10.50';source.totals.social='-2.00';source.totals.others='1.00';
 const view=presentBook(source);assert.ok(!view.columns.some(([key])=>['cbn','social'].includes(key)));assert.equal(view.rows[0].others,'9.50');assert.equal(view.totals.others,'9.50');assert.equal(view.totals.total,source.totals.total);assert.equal(source.rows[0].cbn,'10.50');assert.deepEqual(presentBook(view),view);
});

const historical=()=>{
 const f=fixture();f.period.status='closed';f.events[0].journal_id=11;
 return JSON.parse(JSON.stringify({...buildBook(f),status:'final'}));
};
const readHistorical=book=>getBook({query:async sql=>{
 if(sql.startsWith('SELECT status'))return [[{status:'closed'}]];
 assert.match(sql,/^SELECT after_data/);return [[{after_data:book}]];
}},1);
test('valid signed historical reversal remains unchanged',async()=>{
 const f=fixture();f.period.status='closed';f.events[0].sign=-1;
 const b={...buildBook(f),status:'final'};
 assert.equal((await readHistorical(b)).totals.total,'-100000.00');
});
for(const [name,mutate] of [
 ['wrong period',b=>b.period.period_id=2],['missing rows',b=>delete b.rows],
 ['row total',b=>b.rows[0].total='1.00'],['column total',b=>b.totals.savings='2.00'],
 ['grand total',b=>b.totals.total='0.00'],['net',b=>b.controls.net='0.00'],
 ['balance flag',b=>b.controls.balanced=false],['draft',b=>b.status='draft'],
 ['duplicate member',b=>b.rows.push(b.rows[1])],['event amount',b=>b.sourceEvents[0].amount='20.00'],
 ['invalid money',b=>b.rows[0].others='0.001'],['missing events',b=>delete b.sourceEvents]
])test('reject inconsistent final snapshot: '+name,async()=>{
 const b=historical();mutate(b);
 await assert.rejects(readHistorical(b),{status:409,code:'MAB_RECONCILIATION'});
});
