const allowedRoles=['Super Administrator','Financial Secretary','Manager','Accountant'];
export function staffRoles(user){
 const roles=Array.isArray(user?.roles)?user.roles:typeof user?.roles==='string'?[user.roles]:[];
 const fallback=typeof user?.role==='string'?[user.role]:[];
 return [...new Set([...roles,...fallback].filter(x=>typeof x==='string').map(x=>x.trim()))];
}
export const canViewMonthlyAccountBook=user=>staffRoles(user).some(role=>allowedRoles.includes(role));
export function chooseMabPeriod(periods,requested,today){
 const sorted=[...periods].sort((a,b)=>String(b.endDate||'').localeCompare(String(a.endDate||''))||Number(b.periodId)-Number(a.periodId));
 return sorted.find(p=>requested&&String(p.periodId)===String(requested))||sorted.find(p=>p.status==='closed')||sorted.find(p=>today&&String(p.startDate).slice(0,10)<=today&&String(p.endDate).slice(0,10)>=today)||sorted[0]||null;
}
