import {useEffect,useState} from 'react';
import {useSearchParams} from 'react-router-dom';
import api from '../api/api';
import DashboardLayout from '../layouts/DashboardLayout';
import MonthlyAccountBook from '../components/MonthlyAccountBook';
import {canViewMonthlyAccountBook,chooseMabPeriod} from '../utils/monthlyAccountBookAccess.mjs';
function nigeriaDate(){const values=Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:'Africa/Lagos',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date()).map(x=>[x.type,x.value]));return `${values.year}-${values.month}-${values.day}`;}
export default function MonthlyAccountBookPage(){
 const [params]=useSearchParams(),requested=params.get('period');
 const [periods,setPeriods]=useState([]),[periodId,setPeriodId]=useState(''),[loading,setLoading]=useState(true),[error,setError]=useState(''),[retry,setRetry]=useState(0);
 let user;try{user=JSON.parse(localStorage.getItem('user')||'null');}catch{user=null;}
 const allowed=canViewMonthlyAccountBook(user);
 useEffect(()=>{if(!allowed){setLoading(false);return;}let active=true;setLoading(true);setError('');
  api.get('/periods').then(({data})=>{if(!active)return;const list=data.periods||[];setPeriods(list);setPeriodId(String(chooseMabPeriod(list,requested,nigeriaDate())?.periodId||''));})
  .catch(e=>{if(active)setError(e.response?.data?.message||'Unable to load cooperative periods. Please try again.');})
  .finally(()=>{if(active)setLoading(false);});return ()=>{active=false;};
 },[allowed,requested,retry]);
 const period=periods.find(p=>String(p.periodId)===periodId);
 return <DashboardLayout><div className="page-header"><div><span className="section-eyebrow">Monthly accounts</span><h2>Monthly Account Book</h2><p>Select a cooperative period to view the book or download its PDF and Excel versions. No member selection is required.</p></div></div>
 {!allowed?<p className="form-alert" role="alert">Monthly account books are available to the Financial Secretary, Super Administrator, Manager and Accountant. Sign in with an authorized staff account.</p>:<>
 {error&&<div className="form-alert" role="alert">{error} <button type="button" className="table-action-button" onClick={()=>setRetry(x=>x+1)}>Try again</button></div>}
 <section className="dashboard-panel"><label className="payment-field"><span>Cooperative period</span><select aria-label="Monthly account book period" value={periodId} disabled={loading||Boolean(error)} onChange={e=>setPeriodId(e.target.value)}><option value="">{loading?'Loading periods…':'Select a period'}</option>{periods.map(p=><option key={p.periodId} value={p.periodId}>{p.periodName} · {String(p.startDate).slice(0,10)} to {String(p.endDate).slice(0,10)} · {p.status==='closed'?'Closed':'Open'}</option>)}</select></label>{period&&<p>{period.status==='closed'?'A saved final book is used when available. Previously closed periods can have their final book prepared below.':'This period is open. You can view and download a draft; final preparation requires period closure.'}</p>}{!loading&&!error&&!periods.length&&<p>No cooperative periods are available yet.</p>}</section>
 <MonthlyAccountBook periodId={periodId}/>
 </>}
 </DashboardLayout>;
}
