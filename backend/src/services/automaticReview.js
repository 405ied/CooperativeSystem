const crypto=require('node:crypto');
const {kobo}=require('./shareCapital');
function allocationDigest(d){
 const amounts=['amount','protected_amount','distributable_amount','loan_payment','compassion_loan_payment','business_payment','target_savings','ordinary_savings'];
 const values=Object.fromEntries(amounts.map(key=>[key,kobo(d[key]||0).toString()]));
 if(kobo(d.external_business_payment||0)>0n)values.external_business_payment=kobo(d.external_business_payment).toString();
 const c=typeof d.compulsory_allocations==='string'?JSON.parse(d.compulsory_allocations):d.compulsory_allocations||{};
 const compulsory=Object.fromEntries(Object.keys(c).sort().map(key=>[key,kobo(c[key]||0).toString()]));
 return crypto.createHash('sha256').update(JSON.stringify({id:Number(d.pending_deposit_id),member:Number(d.member_id),method:Number(d.payment_method_id),bank:Number(d.bank_account_id||0),date:new Date(d.payment_date).toISOString(),reference:d.external_reference||'',mode:d.loan_allocation_mode||'combined',values,compulsory})).digest('hex');
}
async function isAutomaticPrepared(c,d){
 if(d.status!=='ready_to_post'||d.member_authorized_at)return false;
 const [rows]=await c.query("SELECT after_data FROM audit_logs WHERE entity_type='pending_member_deposit' AND entity_id=? AND action='prepare_auto_allocation' ORDER BY audit_id DESC LIMIT 1",[d.pending_deposit_id]);
 if(!rows.length)return false;
 const after=typeof rows[0].after_data==='string'?JSON.parse(rows[0].after_data):rows[0].after_data;
 return after?.stateDigest===allocationDigest(d);
}
module.exports={allocationDigest,isAutomaticPrepared};
