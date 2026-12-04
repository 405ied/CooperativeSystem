export function statementFileIssue(file){
 if(!file)return 'Please select one combined PDF, JPG or PNG statement file before submitting.';
 if(file.size>10*1024*1024)return 'The salary statement exceeds 10 MB. Please choose a smaller PDF, JPG or PNG.';
 const generic=!file.type||file.type==='application/octet-stream';
 if(!['application/pdf','image/jpeg','image/png'].includes(file.type)&&!(generic&&/\.(pdf|jpe?g|png)$/i.test(file.name||'')))return 'Only PDF, JPG and PNG statements are accepted. Convert other files to PDF before uploading.';
 return '';
}
export function loanSubmissionMessage(error){
 const message=error.response?.data?.message;if(typeof message==='string'&&message.trim())return message;
 if(error.response?.status===413)return 'The server rejected the upload as too large. Try a smaller PDF or image.';
 if(error.response?.status===415)return 'The statement format was rejected. Please use PDF, JPG or PNG.';
 if(!error.response)return 'The application service could not be reached. Check your connection, then refresh My applications before retrying to avoid submitting twice.';
 return `The application service returned an error (${error.response.status}). Please report this number to the cooperative. Refresh My applications before retrying.`;
}
