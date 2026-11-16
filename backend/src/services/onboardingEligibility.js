// Eligibility is explicit and survives missing opening balances or changing admission dates.
async function onboardingFulfilled(connection,memberId) {
    const [rows]=await connection.query("SELECT 1 FROM audit_logs WHERE entity_type='member' AND entity_id=? AND action='onboarding_fulfilled' LIMIT 1",[memberId]);
    return rows.length>0;
}
async function markOnboardingFulfilled(connection,memberId,userId,reason) {
    // Caller holds the member lock (new members are owned by the creation transaction).
    if(await onboardingFulfilled(connection,memberId))return;
    await connection.query("INSERT INTO audit_logs(user_id,action,entity_type,entity_id,before_data,after_data) VALUES(?,'onboarding_fulfilled','member',?,NULL,?)",[userId,memberId,JSON.stringify({fulfilled:true,reason})]);
}
module.exports={onboardingFulfilled,markOnboardingFulfilled};
