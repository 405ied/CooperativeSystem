const historical={registration_fee:1000,bylaw_fee:500,passbook_fee:500,development_levy_monthly:300,feasibility_levy:50,share_capital_required:20000};
const reviewed={registration_fee:3000,bylaw_fee:1000,passbook_fee:1000,development_levy_monthly:1000,feasibility_levy:50,share_capital_required:20000};
const onboarding=['registration_fee','bylaw_fee','passbook_fee'];
const keys=[...Object.keys(historical),...Object.keys(historical).map(key=>key+'_next'),...onboarding.map(key=>key+'_previous'),
    'fee_schedule_effective_date','onboarding_fee_effective_date','development_levy_effective_date'];
function feeScheduleForDate(settings,date) {
    const onboardingDate=String(settings.onboarding_fee_effective_date||'2026-10-01').slice(0,10);
    const generalDate=String(settings.fee_schedule_effective_date||'2027-01-01').slice(0,10);
    const developmentDate=String(settings.development_levy_effective_date||'2027-01-21').slice(0,10);
    return Object.fromEntries(Object.keys(historical).map(key=>{
        let value;
        if(onboarding.includes(key)) {
            if(date<onboardingDate)value=settings[key+'_previous']??historical[key];
            else if(date>=generalDate)value=settings[key+'_next']??reviewed[key];
            else value=settings.onboarding_fee_effective_date?(settings[key]??reviewed[key]):reviewed[key];
        }else if(key==='development_levy_monthly')value=date>=developmentDate?(settings[key+'_next']??reviewed[key]):(settings[key]??historical[key]);
        else value=date>=generalDate?(settings[key+'_next']??reviewed[key]):historical[key];
        return [key,Number(value)];
    }));
}
async function getCooperativeFeeSettings(connection,effectiveDate=null) {
    const [rows]=await connection.query('SELECT setting_key,setting_value FROM system_settings WHERE setting_key IN (?)',[keys]);
    let date=effectiveDate?String(effectiveDate).slice(0,10):null;
    if(!date){const [[today]]=await connection.query("SELECT DATE_FORMAT(CURDATE(),'%Y-%m-%d') AS today");date=today.today;}
    return feeScheduleForDate(Object.fromEntries(rows.map(row=>[row.setting_key,row.setting_value])),date);
}
module.exports={getCooperativeFeeSettings,feeScheduleForDate};
