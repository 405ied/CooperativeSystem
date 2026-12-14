const {kobo}=require('./shareCapital');
const {memberOrderBy}=require('./memberSorting');
const COLUMNS=[['cbn','CBN charges'],['normal','Normal loan'],['compassion','Compassion loan'],['savings','Ordinary savings'],['target','Ramadan / Ileya savings'],['shares','Shares / capital'],['development','Development levy'],['fis','FIS'],['commodity','Commodity'],['registration','Registration'],['bylaw','Bylaw'],['passbook','Passbook'],['foodstuff','Foodstuff'],['ram','Ileya ram'],['business','Other internal business'],['external','External business'],['social','Social levy'],['others','Others']];
const decimal=v=>v<0n?'-'+decimal(-v):`${v/100n}.${String(v%100n).padStart(2,'0')}`;
const empty=()=>Object.fromEntries(COLUMNS.map(([key])=>[key,0n]));
function fail(message){const e=new Error(message);e.status=409;e.code='MAB_RECONCILIATION';throw e;}
function buildBook({period,members,events,allocations,openingRepayments,pending}){
 const rows=new Map(members.map(m=>[Number(m.member_id),{memberId:Number(m.member_id),membershipNo:m.membership_no,name:m.member_name,...empty(),total:0n}]));
 const byReceipt=new Map(),opening=new Map(),warnings=new Set();
 for(const a of allocations){const id=Number(a.receipt_id);if(!byReceipt.has(id))byReceipt.set(id,[]);byReceipt.get(id).push(a);}
 for(const p of openingRepayments){const id=Number(p.receipt_id);if(!opening.has(id))opening.set(id,{normal:0n,compassion:0n});opening.get(id)[p.liability_type==='compassion_loan'?'compassion':'normal']+=kobo(p.amount);}
 const memberEvents=[];
 let receipts=0n,reversals=0n;
 for(const event of events){
  const amount=kobo(event.amount),sign=Number(event.sign)===-1?-1n:1n;
  if(kobo(event.debit)!==amount||kobo(event.credit)!==amount)fail(`Receipt ${event.receipt_id}: journal does not balance to the receipt.`);
  const entries=byReceipt.get(Number(event.receipt_id))||[];
  if(entries.reduce((s,a)=>s+kobo(a.amount),0n)!==amount)fail(`Receipt ${event.receipt_id}: allocations do not equal the receipt.`);
  // Validate journals and allocations before excluding cashbook-only events.
  if(event.member_id===null){
   if(amount>0n && entries.length && entries.every(a=>
    a.allocation_type==='external_business_repayment' && a.business_id &&
    a.business_type==='external' && kobo(a.amount)>0n))continue;
   fail('A receipt has no matching member.');
  }
  const row=rows.get(Number(event.member_id));if(!row)fail('A receipt has no matching member.');
  memberEvents.push(event);
  if(sign>0n)receipts+=amount;else reversals+=amount;
  let importedFinance=0n;
  for(const a of entries){
   const value=kobo(a.amount)*sign;let key;
   if(a.allocation_type==='financing_repayment'){
    if(a.product_code==='CL-001')key='compassion';else if(a.product_code==='QH-001')key='normal';
    else if(!a.financing_id){importedFinance+=kobo(a.amount);continue;}
   }else if(a.allocation_type==='internal_business_repayment'){
    // The same product definition is used when creating internal business.
    if(a.business_id&&Number(a.profit_percent)===5&&Number(a.tenure_months)===3)key='foodstuff';
    else if(a.business_id&&Number(a.profit_percent)===5&&Number(a.tenure_months)===4)key='ram';
    else key='business';
   }else key=({savings:'savings',ordinary_savings:'savings',target_savings:'target',shares:'shares',development_levy:'development',feasibility_levy:'fis',registration_fee:'registration',bylaw_fee:'bylaw',passbook_fee:'passbook',external_business_repayment:'external',bank_charges:'cbn',cbn_charge:'cbn',social_levy:'social',commodity_repayment:'commodity'})[a.allocation_type];
   if(!key){key='others';warnings.add(`Unmapped allocation type: ${a.allocation_type}. Included in Others; review classification.`);}
   row[key]+=value;
  }
  if(importedFinance){const split=opening.get(Number(event.receipt_id));if(!split||split.normal+split.compassion!==importedFinance)fail(`Receipt ${event.receipt_id}: imported normal/compassion split cannot be reconciled.`);row.normal+=split.normal*sign;row.compassion+=split.compassion*sign;}
  row.total+=amount*sign;
 }
 const totals={...empty(),total:0n};
 for(const row of rows.values()){
  if(COLUMNS.reduce((s,[key])=>s+row[key],0n)!==row.total)fail('A member row does not reconcile.');
  for(const key of Object.keys(totals))totals[key]+=row[key];
 }
 if(totals.total!==receipts-reversals)fail('Grand total does not reconcile.');
 const serialize=row=>Object.fromEntries(Object.entries(row).map(([key,v])=>[key,typeof v==='bigint'?decimal(v):v]));
 return {version:1,period,sourceEvents:memberEvents.map(e=>({receiptId:e.receipt_id,journalId:e.journal_id,sign:Number(e.sign),amount:String(e.amount)})),generatedAt:new Date().toISOString(),status:'draft',columns:COLUMNS,rows:[...rows.values()].map(serialize),totals:serialize(totals),controls:{receipts:decimal(receipts),reversals:decimal(reversals),net:decimal(receipts-reversals),pendingCount:Number(pending.count),pendingAmount:String(pending.amount),balanced:true},warnings:[...warnings],notes:['Period collections only; opening balances and new credit sales are not deposits.','Normal and compassion are separate here; their combined figure is the loan repayment total.','Legacy reversed originals are included only with a linked posted reversal; both dated events are preserved.','CBN, social levy and commodity columns show recorded allocations only; no new charge is created.','Imported business repayments with no product breakdown appear as Other internal business.']};
}
async function generateBook(c,periodId){
 const [[period]]=await c.query("SELECT period_id,period_name,status,DATE_FORMAT(start_date,'%Y-%m-%d') AS start_date,DATE_FORMAT(end_date,'%Y-%m-%d') AS end_date FROM cooperative_periods WHERE period_id=?",[periodId]);
 if(!period){const e=new Error('Period not found.');e.status=404;throw e;}
 const [invalid]=await c.query(`SELECT r.receipt_id AS invalid_receipt_id FROM receipts r LEFT JOIN journal_entries j ON j.journal_id=r.journal_id WHERE r.receipt_date >= ? AND r.receipt_date < DATE_ADD(?, INTERVAL 1 DAY) AND r.status IN ('posted','reversed') AND (j.journal_id IS NULL OR NOT (j.status='posted' OR (r.status='reversed' AND j.status='reversed' AND EXISTS (SELECT 1 FROM journal_entries paired WHERE paired.journal_id=r.reversal_journal_id AND paired.status='posted')))) LIMIT 1`,[period.start_date,period.end_date]);
 if(invalid.length)fail(`Receipt ${invalid[0].invalid_receipt_id}: a posted journal is missing. Review before preparing the MAB.`);
 const [members]=await c.query(`SELECT m.member_id,m.membership_no,CONCAT_WS(' ',m.first_name,m.middle_name,m.last_name) AS member_name FROM members m ORDER BY ${memberOrderBy()}`);
 const [events]=await c.query(`SELECT r.receipt_id,r.member_id,r.amount,1 AS sign,j.journal_id,COALESCE(SUM(li.debit),0) AS debit,COALESCE(SUM(li.credit),0) AS credit FROM receipts r JOIN journal_entries j ON j.journal_id=r.journal_id LEFT JOIN journal_line_items li ON li.journal_id=j.journal_id WHERE r.status IN ('posted','reversed') AND (j.status='posted' OR (r.status='reversed' AND j.status='reversed' AND EXISTS (SELECT 1 FROM journal_entries paired WHERE paired.journal_id=r.reversal_journal_id AND paired.status='posted'))) AND j.entry_date BETWEEN ? AND ? GROUP BY r.receipt_id,r.member_id,r.amount,j.journal_id
 UNION ALL SELECT r.receipt_id,r.member_id,r.amount,-1 AS sign,j.journal_id,COALESCE(SUM(li.debit),0),COALESCE(SUM(li.credit),0) FROM receipts r JOIN journal_entries j ON j.journal_id=r.reversal_journal_id LEFT JOIN journal_line_items li ON li.journal_id=j.journal_id WHERE r.status='reversed' AND j.status='posted' AND j.entry_date BETWEEN ? AND ? GROUP BY r.receipt_id,r.member_id,r.amount,j.journal_id`,[period.start_date,period.end_date,period.start_date,period.end_date]);
 const ids=[...new Set(events.map(x=>x.receipt_id))];let allocations=[],openingRepayments=[];
 if(ids.length){
  const businessType=events.some(e=>e.member_id===null)?',bt.business_type':'';
  [allocations]=await c.query(`SELECT ra.receipt_id,ra.allocation_type,ra.amount,ra.financing_id,ra.business_id,fp.product_code,bt.profit_percent,bt.tenure_months${businessType} FROM receipt_allocations ra LEFT JOIN financing_accounts fa ON fa.financing_id=ra.financing_id LEFT JOIN financing_products fp ON fp.product_id=fa.product_id LEFT JOIN business_transactions bt ON bt.business_id=ra.business_id WHERE ra.receipt_id IN (?)`,[ids]);
  // Include reversed repayment evidence: the reversal event applies its negative sign.
  [openingRepayments]=await c.query("SELECT receipt_id,liability_type,amount FROM member_opening_liability_repayments WHERE receipt_id IN (?) AND liability_type IN ('normal_loan','compassion_loan')",[ids]);
 }
 const [[pending]]=await c.query("SELECT COUNT(*) AS count,COALESCE(SUM(amount),0) AS amount FROM (SELECT amount FROM pending_member_deposits WHERE payment_date BETWEEN ? AND ? AND status IN ('awaiting_member','ready_to_post','processing') UNION ALL SELECT amount FROM receipts WHERE receipt_date >= ? AND receipt_date < DATE_ADD(?, INTERVAL 1 DAY) AND status IN ('pending','confirmed')) AS unposted",[period.start_date,period.end_date,period.start_date,period.end_date]);
 return buildBook({period,members,events,allocations,openingRepayments,pending});
}
async function freezeBook(c,periodId,actorId){
 const book=await generateBook(c,periodId);
 if(book.period.status!=='closed')fail('Close the period before issuing a final MAB.');
 if(book.controls.pendingCount)fail('Resolve every unposted receipt or deposit before issuing a final MAB.');
 if(book.warnings.length)fail('Review unmapped allocation types before issuing a final MAB.');
 book.status='final';
 await c.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,after_data) VALUES(?,'monthly_account_book_ready','cooperative_period',?,?)",[actorId,periodId,JSON.stringify(book)]);
 return book;
}
// Reconcile the stored report without consulting mutable members or receipts.
function validateFinalSnapshot(book,periodId){
 const invalid=()=>fail('The saved final MAB does not reconcile. Review its closure history.');
 const money=value=>{
  if(typeof value!=='string'||!/^-?\d+(?:\.\d{1,2})?$/.test(value))invalid();
  const [whole,fraction='']=value.replace(/^-/,'').split('.');
  const amount=BigInt(whole)*100n+BigInt(fraction.padEnd(2,'0'));
  return value.startsWith('-')?-amount:amount;
 };
 if(String(book.period?.period_id)!==String(periodId)||book.period?.status!=='closed'||
    !Array.isArray(book.rows)||!Array.isArray(book.sourceEvents)||!book.totals||
    book.controls?.balanced!==true||book.controls.pendingCount!==0)invalid();
 const sums=empty(),members=new Set();
 let total=0n,receipts=0n,reversals=0n;
 for(const row of book.rows){
  const id=String(row?.memberId);
  if(!/^[1-9]\d*$/.test(id)||members.has(id))invalid();
  members.add(id);
  let subtotal=0n;
  for(const [key] of COLUMNS){
   const amount=money(row[key]);
   sums[key]+=amount;
   subtotal+=amount;
  }
  if(subtotal!==money(row.total))invalid();
  total+=subtotal;
 }
 for(const [key] of COLUMNS)if(sums[key]!==money(book.totals[key]))invalid();
 for(const event of book.sourceEvents){
  const amount=money(event?.amount);
  if(amount<0n)invalid();
  if(event.sign===1)receipts+=amount;
  else if(event.sign===-1)reversals+=amount;
  else invalid();
 }
 const controls=book.controls;
 if(total!==money(book.totals.total)||total!==money(controls.net)||
    total!==receipts-reversals||receipts!==money(controls.receipts)||
    reversals!==money(controls.reversals))invalid();
}
async function getBook(c,periodId){
 const [[period]]=await c.query('SELECT status FROM cooperative_periods WHERE period_id=?',[periodId]);
 if(period?.status==='closed'){
  const [[saved]]=await c.query("SELECT after_data FROM audit_logs WHERE action='monthly_account_book_ready' AND entity_type='cooperative_period' AND entity_id=? ORDER BY audit_id DESC LIMIT 1",[periodId]);
  // Only period closure may issue a snapshot. Never rebuild closed history from live rows.
  if(saved?.after_data==null)fail('This closed period has no final MAB snapshot. Review its closure history.');
  let snapshot;
  try{snapshot=typeof saved.after_data==='string'?JSON.parse(saved.after_data):saved.after_data;}
  catch{fail('The saved MAB snapshot is invalid. Review its closure history.');}
  if(snapshot?.status!=='final')fail('The saved MAB snapshot is not final. Review its closure history.');
  validateFinalSnapshot(snapshot,periodId);
  return snapshot;
 }
 return generateBook(c,periodId);
}
module.exports={COLUMNS,decimal,buildBook,generateBook,freezeBook,getBook};

// Apply current display columns to both new reports and saved historical snapshots.
// Source records and the audited snapshot remain intact.
function presentBook(book){
 const signed=v=>{const text=String(v||'0');return text.startsWith('-')?-kobo(text.slice(1)):kobo(text);};
 const project=row=>{const {cbn,social,...rest}=row;return {...rest,others:decimal(signed(row.others)+signed(cbn)+signed(social))};};
 return {...book,columns:(book.columns||COLUMNS).filter(([key])=>!['cbn','social'].includes(key)),rows:book.rows.map(project),totals:project(book.totals),notes:(book.notes||[]).filter(note=>!note.startsWith('CBN, social levy'))};
}
module.exports.presentBook=presentBook;
