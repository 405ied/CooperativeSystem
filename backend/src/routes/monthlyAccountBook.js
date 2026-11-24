const express=require('express'),pool=require('../db'),XLSX=require('xlsx'),PDFDocument=require('pdfkit');
const {authenticateToken,requireRole}=require('../middleware/auth');
const {getBook,freezeBook,COLUMNS,presentBook}=require('../services/monthlyAccountBook');
const router=express.Router();
router.use(authenticateToken,requireRole('Super Administrator','Financial Secretary','Manager','Accountant'));
router.get('/ready',async(req,res)=>{try{
 const [rows]=await pool.query("SELECT a.audit_id,a.entity_id AS period_id,cp.period_name,a.created_at FROM audit_logs a JOIN cooperative_periods cp ON cp.period_id=a.entity_id AND cp.status='closed' WHERE a.action='monthly_account_book_ready' AND a.entity_type='cooperative_period' AND a.audit_id=(SELECT MAX(b.audit_id) FROM audit_logs b WHERE b.action=a.action AND b.entity_type=a.entity_type AND b.entity_id=a.entity_id) ORDER BY a.audit_id DESC LIMIT 12");
 res.json({success:true,books:rows});
}catch(e){res.status(500).json({success:false,message:'Unable to check monthly account books.'});}});
router.post('/:periodId/finalize',async(req,res)=>{
 const c=await pool.getConnection();try{
  const id=Number(req.params.periodId);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({success:false,message:'Choose a valid period.'});
  await c.beginTransaction();const [[period]]=await c.query('SELECT status FROM cooperative_periods WHERE period_id=? FOR UPDATE',[id]);
  if(period?.status!=='closed'){const e=new Error('Close the period before issuing its final MAB.');e.status=409;throw e;}
  const existing=await getBook(c,id);const book=existing.status==='final'?existing:await freezeBook(c,id,req.user.userId);
  await c.commit();return res.json({success:true,book:presentBook(book)});
 }catch(e){await c.rollback();res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to finalize the monthly account book.'});}finally{c.release();}
});
async function load(req,res,next){const c=await pool.getConnection();try{
 const id=Number(req.params.periodId);if(!Number.isSafeInteger(id)||id<1)return res.status(400).json({success:false,message:'Choose a valid period.'});
 await c.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');await c.beginTransaction();req.book=presentBook(await getBook(c,id));await c.commit();next();
}catch(e){await c.rollback();res.status(e.status||500).json({success:false,message:e.status?e.message:'Unable to generate the monthly account book.'});}finally{c.release();}}
router.get('/:periodId',load,(req,res)=>res.json({success:true,book:req.book}));
function workbook(book){
 book=presentBook(book);const visibleColumns=book.columns;
 const wb=XLSX.utils.book_new(),headers=['S/N','Membership number','Member name',...visibleColumns.map(x=>x[1]),'Total'];
 const line=(r,index)=>[index,r.membershipNo||'',r.name||'',...visibleColumns.map(([key])=>Number(r[key])),Number(r.total)];
 const sheet=XLSX.utils.aoa_to_sheet([[`NIS Al-Ameen monthly account book - ${book.period.period_name}`],[`${book.period.start_date} to ${book.period.end_date} | ${book.status.toUpperCase()} | NGN`],headers,...book.rows.map((r,i)=>line(r,i+1)),line({...book.totals,name:'GRAND TOTAL'},'')]);
 sheet['!cols']=[{wch:6},{wch:18},{wch:28},...visibleColumns.map(()=>({wch:19})),{wch:20}];
 for(const [cell,value]of Object.entries(sheet))if(!cell.startsWith('!')&&value.t==='n'&&XLSX.utils.decode_cell(cell).c>=3)value.z='#,##0.00;[Red]-#,##0.00';
 XLSX.utils.book_append_sheet(wb,sheet,'MAB');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Period summary','NGN'],...visibleColumns.map(([key,label])=>[label,Number(book.totals[key])]),['Combined normal and compassion loans',Number(book.totals.normal)+Number(book.totals.compassion)],['Net member collections',Number(book.totals.total)]]),'Summary');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.aoa_to_sheet([['Control','Value'],...Object.entries(book.controls),['Generated at',book.generatedAt],['Status',book.status],...book.notes.map(x=>['Note',x]),...book.warnings.map(x=>['Review',x])]),'Controls');
 XLSX.utils.book_append_sheet(wb,XLSX.utils.json_to_sheet(book.sourceEvents||[]),'Receipt audit trail');
 return wb;
}
router.get('/:periodId/xlsx',load,(req,res)=>{res.setHeader('Content-Type','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');res.setHeader('Content-Disposition',`attachment; filename="MAB-period-${req.book.period.period_id}.xlsx"`);res.send(XLSX.write(workbook(req.book),{type:'buffer',bookType:'xlsx'}));});
function renderPdf(book,doc){
 book=presentBook(book);
 // The printed book omits the legacy CBN and social levy columns. Preserve any historical
 // amount in displayed Others so row and grand totals still reconcile.
 const printedColumns=COLUMNS.filter(([key])=>!['cbn','social'].includes(key));
 const displayValue=(r,key)=>Number(r[key]||0)+(key==='others'?Number(r.cbn||0)+Number(r.social||0):0);
 const columns=[['serial','S/N',23],['membershipNo','Member no.',78],['name','Member name',124],...printedColumns.map(([key,label])=>[key,label,53]),['total','TOTAL',62]];
 const num=x=>Number(x).toLocaleString('en-NG',{minimumFractionDigits:2,maximumFractionDigits:2});
 const chunks=[];for(let i=0;i<book.rows.length;i+=15)chunks.push(book.rows.slice(i,i+15));if(!chunks.length)chunks.push([]);
 function row(values,y,height=27,bold=false){let x=22;for(const [key,,width]of columns){const numeric=printedColumns.some(c=>c[0]===key)||key==='total';doc.font(bold||numeric?'Helvetica-Bold':'Helvetica').fontSize(bold?6.5:numeric?7:6.5);doc.rect(x,y,width,height).stroke('#777');let text=values[key]??'';text=String(text).normalize('NFD').replace(/[\u0300-\u036f]/g,'');doc.text(text,x+3,y+5,{width:width-6,height:height-7,align:COLUMNS.some(c=>c[0]===key)||key==='total'?'right':'left'});x+=width;}}
 chunks.forEach((items,page)=>{
  if(page)doc.addPage();doc.font('Helvetica-Bold').fontSize(13).text('NIS AL-AMEEN COOPERATIVE - MONTHLY ACCOUNT BOOK',22,25);
  doc.font('Helvetica').fontSize(9).text(`${book.period.period_name} | ${book.period.start_date} to ${book.period.end_date} | ${book.status.toUpperCase()} | NGN`,22,48);
  doc.fontSize(7).text('Net collections include dated reversals; negative figures are reversals/corrections. Loan columns combine into the accounting loan total.',22,65);
  row(Object.fromEntries(columns.map(([key,label])=>[key,label])),88,40,true);
  let y=128;items.forEach((r,i)=>{row({...Object.fromEntries(printedColumns.map(([key])=>[key,num(displayValue(r,key))])),serial:page*15+i+1,membershipNo:r.membershipNo,name:r.name,total:num(r.total)},y);y+=27;});
  const pageTotals=Object.fromEntries([...printedColumns,['total']].map(([key])=>[key,num(items.reduce((sum,r)=>sum+displayValue(r,key),0))]));
  row({...pageTotals,name:'PAGE TOTAL'},y,27,true);y+=27;
  if(page===chunks.length-1)row({...Object.fromEntries([...printedColumns,['total']].map(([key])=>[key,num(displayValue(book.totals,key))])),name:'GRAND TOTAL'},y,27,true);
  doc.font('Helvetica').fontSize(7).text(`Page ${page+1} of ${chunks.length} | Generated ${book.generatedAt} | Unposted items: ${book.controls.pendingCount}`,22,770);
  if(book.warnings.length)doc.text('DRAFT: classification review required. See workbook Controls sheet.',22,786);
 });doc.end();
}
router.get('/:periodId/pdf',load,(req,res)=>{res.setHeader('Content-Type','application/pdf');res.setHeader('Content-Disposition',`inline; filename="MAB-period-${req.book.period.period_id}.pdf"`);const doc=new PDFDocument({size:'A3',layout:'landscape',margin:22});doc.pipe(res);renderPdf(req.book,doc);});
module.exports=router;module.exports.workbook=workbook;module.exports.renderPdf=renderPdf;
