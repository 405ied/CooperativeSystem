const {prepareStatement}=require('./statementStorage');
const LIMIT=10*1024*1024;
function statementUpload(upload){const single=upload.single('statement');return(req,res,next)=>single(req,res,error=>{
 if(!error){try{prepareStatement(req.file);return next();}catch(e){error=e;}}
 let status=500,code='STATEMENT_UPLOAD_FAILED',message='The statement could not be uploaded. Please try again or contact the cooperative.';
 if(error.code==='LIMIT_FILE_SIZE'){status=413;code='STATEMENT_TOO_LARGE';message='The salary statement exceeds 10 MB. Upload one smaller PDF, JPG or PNG containing the required three months.';}
 else if(error.code==='STATEMENT_FILE_TYPE'){status=415;code=error.code;message='Only PDF, JPG and PNG salary statements are accepted. Please choose one of these formats.';}
 else if(error.name==='MulterError'){status=400;code='INVALID_STATEMENT_UPLOAD';message='Upload one salary-statement file using the statement field.';}
 else if(['ENOSPC','EACCES','EROFS','ENOENT'].includes(error.code)){code='STATEMENT_STORAGE_UNAVAILABLE';message='Statement storage is temporarily unavailable. Please contact the cooperative; your application has not been submitted.';}
 return res.status(status).json({success:false,code,message});
});}
module.exports={statementUpload,LIMIT};
