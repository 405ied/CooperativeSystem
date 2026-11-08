const crypto=require('node:crypto');
const jwt=require('jsonwebtoken');
const {authenticateToken,requireRole}=require('./auth');
const issuer='https://token.actions.githubusercontent.com';
const audience='https://cooperative-system-api.vercel.app/api/collections/automatic-allocation/run';
const workflow='405ied/CooperativeSystem/.github/workflows/automatic-deposit-allocation.yml@refs/heads/main';
let cache={expires:0,keys:[]};
function validateClaims(claims) {
    if(claims.repository!=='405ied/CooperativeSystem'||String(claims.repository_id)!=='1344921230'||
        String(claims.repository_owner_id)!=='297980041'||claims.ref!=='refs/heads/main'||claims.workflow_ref!==workflow||
        !['schedule','workflow_dispatch'].includes(claims.event_name))throw new Error('Workflow is not authorized.');
}
async function automaticAllocatorAuth(req,res,next) {
    const token=String(req.headers.authorization||'').replace(/^Bearer /,'');
    const decoded=jwt.decode(token,{complete:true});
    if(decoded?.payload?.iss!==issuer)return authenticateToken(req,res,()=>requireRole('Super Administrator','Financial Secretary','Manager','Accountant','Cashier')(req,res,next));
    try{
        if(decoded.header.alg!=='RS256'||typeof decoded.header.kid!=='string')throw new Error('Invalid signing key.');
        if(cache.expires<Date.now()||!cache.keys.some(key=>key.kid===decoded.header.kid)){
            const response=await fetch(issuer+'/.well-known/jwks',{signal:AbortSignal.timeout(10000)});
            if(!response.ok)throw new Error('Signing keys unavailable.');
            const data=await response.json();cache={expires:Date.now()+600000,keys:data.keys||[]};
        }
        const jwk=cache.keys.find(key=>key.kid===decoded.header.kid);if(!jwk)throw new Error('Unknown signing key.');
        const claims=jwt.verify(token,crypto.createPublicKey({key:jwk,format:'jwk'}),{algorithms:['RS256'],issuer,audience,maxAge:'10m'});
        validateClaims(claims);
        req.user={userId:1,username:'Automatic deposit allocation',automation:true,workflowRunId:claims.run_id};next();
    }catch{res.status(401).json({success:false,message:'Automatic allocation authentication failed.'});}
}
module.exports={automaticAllocatorAuth,validateClaims,audience};
