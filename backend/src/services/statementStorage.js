const crypto=require('node:crypto');
const MAX=10*1024*1024;
function prepareStatement(file){
 if(!file?.buffer)return;
 const b=file.buffer;let mime,ext;
 if(b.subarray(0,5).toString()==='%PDF-'){mime='application/pdf';ext='.pdf';}
 else if(b.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))){mime='image/png';ext='.png';}
 else if(b.length>=3&&b[0]===255&&b[1]===216&&b[2]===255){mime='image/jpeg';ext='.jpg';}
 else throw Object.assign(new Error('The uploaded file is not a readable PDF, JPG or PNG. Please choose the original statement file.'),{code:'STATEMENT_FILE_TYPE'});
 file.mimetype=mime;file.filename=crypto.randomBytes(16).toString('hex')+ext;
}
async function saveStatement(c,id,file){
 if(!file?.buffer||!file.buffer.length||file.buffer.length>MAX)throw Object.assign(new Error('A valid salary-statement file up to 10 MB is required.'),{status:400});
 try{await c.query('INSERT INTO private_document_files(document_id,file_data) VALUES(?,?)',[id,file.buffer]);}
 catch(e){if(e.code==='ER_NO_SUCH_TABLE')throw Object.assign(new Error('Statement storage needs migration 039. Please contact the cooperative administrator before retrying.'),{status:503,code:'STATEMENT_STORAGE_MIGRATION_REQUIRED'});throw e;}
}
async function readStatement(c,id){try{const [[row]]=await c.query('SELECT file_data FROM private_document_files WHERE document_id=?',[id]);return row?.file_data||null;}catch(e){if(e.code==='ER_NO_SUCH_TABLE')return null;throw e;}}
module.exports={prepareStatement,saveStatement,readStatement};
