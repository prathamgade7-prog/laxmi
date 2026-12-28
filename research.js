import {analyse,dashboard,experiment} from './reports.mjs'
let range='Today'
import {capture,forward,rank,replayChains,replayHistory,dayOf} from './lab.mjs'
import {label} from './strategies.mjs'
const key='laxmi.lab.1'
const book=JSON.parse(localStorage.getItem(key)||'[]')
let baskets=[]
export function setBaskets(names){if(Array.isArray(names))baskets=names}
const synced=new Map()
let state='Local storage',syncing=false,retry=0,lastFrame=0,storeWarning='',tab='Reports',report=null,period='',busy=false
const esc=x=>String(x??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';')
const money=x=>Number.isFinite(x)?'₹'+x.toLocaleString('en-IN',{maximumFractionDigits:2}):'—'
const date=t=>new Date(t).toLocaleString('en-IN',{timeZone:'Asia/Kolkata'})
const btn=(id,title)=>'<button type="button" class="soft" data-lab="'+id+'">'+title+'</button>'
const db=typeof indexedDB!=='undefined'?new Promise(resolve=>{
 const req=indexedDB.open('laxmi-replay',1)
 req.onupgradeneeded=()=>req.result.createObjectStore('frames',{keyPath:'time'})
 req.onsuccess=()=>resolve(req.result)
 req.onerror=()=>resolve(null)
}):Promise.resolve(null)
async function archive(items,t){
 const base=await db
 if(!base||!items.some(x=>x.kind==='Option'))return
 const bucket=Math.floor(t/60000)
 if(bucket===lastFrame)return
 lastFrame=bucket
 const tx=base.transaction('frames','readwrite')
 tx.onabort=()=>{storeWarning='Chain archive full or unavailable.'}
 const table=tx.objectStore('frames')
 table.put(capture(items,t))
 table.delete(IDBKeyRange.upperBound(t-14*86400000))
}
function frames(base,day){
 const start=Date.parse(day+'T00:00:00+05:30')
 return new Promise((resolve,reject)=>{
 const q=base.transaction('frames').objectStore('frames').getAll(IDBKeyRange.bound(start,start+86400000,true,true))
 q.onsuccess=()=>resolve(q.result)
 q.onerror=()=>reject(Error('Archive unavailable'))
 })
}
export const extraCodes=()=>[...new Set(book.filter(r=>!r.end).map(r=>r.asset.split('_').slice(0,2).join('_')))]
async function call(route,body){
 const response=await fetch('/api/'+route,{method:'POST',headers:{'Content-Type':'application/json','X-Laxmi':'1'},body:JSON.stringify(body),signal:AbortSignal.timeout(22000)})
 const data=await response.json()
 if(!response.ok)throw Error(data.error||'Request failed')
 return data
}
export async function sync(account){
 if(syncing||Date.now()<retry)return
 syncing=true
 try{
 const records=[...book.map(r=>({event_id:'auto:'+r.id,occurred:r.start,payload:r})),...account.fills.map(f=>({event_id:'manual:'+f.time+':'+f.id+':'+f.side,occurred:f.time,payload:{...f,name:account.meta[f.id]?.name||f.id}}))]
 const pending=records.filter(r=>synced.get(r.event_id)!==(r.payload.end||1))
 for(let i=0;i<pending.length;i+=100){
 const rows=structuredClone(pending.slice(i,i+100))
 await call('journal',{rows})
 for(const r of rows)synced.set(r.event_id,r.payload.end||1)
 state='Redis synced'
 }
 }catch(e){state='Local only · '+e.message;retry=Date.now()+60000}
 finally{syncing=false}
}
export function record(account,items,eligible,t){
 const before=book.length,opened=book.filter(r=>!r.end).length
 if(!serverMode)forward(book,items,eligible,t,account.lock)
 for(const a of eligible)if(book.some(r=>!r.end&&r.asset===a.id))account.meta[a.id]={code:a.code,kind:a.kind,name:a.name,expiry:a.expiry,lot:a.lot}
 if(opened||before!==book.length||opened!==book.filter(r=>!r.end).length){
 try{localStorage.setItem(key,JSON.stringify(book))}catch{storeWarning='Browser storage full. Local history is not saving.'}
 }
 archive(items,t).catch(()=>{storeWarning='Recording unavailable'})
 sync(account)
}
function table(records,historical=false,chains=false,rows=null){
 let n=0
 return (rows||rank(records.filter(r=>r.version==='2.0'))).map(r=>{
 const option=['S10','S11','S12','S13'].includes(r.source)
 const missing=historical&&option&&!chains
 const eligible=r.qualified&&!historical
 const name=(eligible?'#'+(++n)+' · ':'')+label(r.source)
 return '<article><div class="row"><b>'+name+'</b><strong class="'+(r.net<0?'red':'green')+'">'+(missing?'No archive':money(r.net))+'</strong></div>'+
 '<small>'+(missing?'Needs recorded chain data':(historical?(option?'Recorded chains':'Equity candles'):eligible?'Ranked':'Provisional')+' · '+r.signals+' signals · '+r.open+' open · '+r.missing+' unresolved')+'</small>'+
 (r.count?'<div class="metrics"><div><small>Closed</small>'+r.count+'</div><div><small>Wins / losses</small>'+r.wins+' / '+r.losses+'</div><div><small>Win rate</small>'+Math.round(r.wins*100/r.count)+'%</div><div><small>Drawdown</small>'+money(r.dd)+'</div></div><p>Profit '+money(r.profit)+' · Loss '+money(r.loss)+' · Average '+money(r.net/r.count)+'</p><small>Positive days '+r.positive+' / '+r.days+' · Score '+r.score+' · Profit factor '+(r.pf??'—')+' · Costs '+money(r.fees)+' · '+r.gaps+' gaps</small>':'')+'</article>'
 }).join('')
}
function entry(r){
 if(r.source==='Day Trader')return '<article><b>Day Trader · '+esc(r.name)+'</b><small>'+esc(date(r.start))+' IST</small><p>'+esc(r.unresolved?'Unresolved; capital reserved':r.end?r.reason:'Open paper position')+'</p>Entry '+dayMoney(r.entry)+' · Stop '+dayMoney(r.stop)+' · Target '+dayMoney(r.target)+'<br>Exit '+dayMoney(r.exit)+' · Net '+dayMoney(r.pnl)+'</article>'
 return '<article><b>'+esc(r.source||'Manual')+' '+esc(r.version||'legacy')+' '+esc(r.sources?.join(', '))+' · '+esc(r.name)+'</b><small>'+esc(date(r.time||r.start))+' IST</small>'+
 (r.side?esc(r.side)+' × '+esc(r.q)+' at '+money(r.price)+' · '+money(r.profit):
 '<p>'+esc(r.reason?'Watch only · '+r.reason:'Auto paper')+' · '+esc(r.outcome||'Open')+'</p>Entry '+money(r.entry)+' · Stop '+money(r.stop)+' · Target '+money(r.target)+'<br>Exit '+money(r.exit)+' · P&L '+money(r.pnl)+' · Charges '+money(r.fees))+'</article>'
}
let limit=30
export function panel(manual){
 const tabs=['Reports','Ranking','Signals','Backtest','Manual']
 const controls='<div class="chips">'+tabs.map(t=>btn(t,t).replace('class="soft"','class="'+(tab===t?'on':'')+'"')).join('')+'</div>'
 const history=serverMode?(remote?.records||[]):book
 const header='<section class="stats">'+controls+'<small>'+esc(state)+' '+esc(storeWarning)+'</small><p>'+esc(workerText())+'</p>'
 if(tab==='Reports')return header+dashboard(serverMode?remote?.insights:analyse(history),range,btn,remote?.briefings)+'</section>'
 if(tab==='Manual')return header+'</section>'+manual
 if(tab==='Signals')return header+'<h2>Signal outcomes</h2><p>Watch-only signals are measured separately and excluded from rankings.</p>'+(serverMode?history.slice(0,limit):history.slice(-limit).reverse()).map(entry).join('')+(history.length>limit?btn('more','More'):'')+'</section>'
 if(tab==='Backtest')return header+'<h2>Historical replay</h2><p>Choose the end of a seven-day period. Choose an equity group. Recorded options are evaluated separately. Separate from forward results.</p>'+btn('run','Choose dates')+(report?'<p>'+esc(period)+'</p>'+experiment(report.equities,report.trial)+(report.chains?'<h3>Options only</h3>'+experiment(report.options,report.optionTrial):'')+table(report.trades,true,report.chains):'')+'</section>'
 return header+'<h2>Auto paper rankings</h2><p>₹1 lakh per strategy · Independent of your manual portfolio. '+(serverMode?'Server results · 90 days.':'Keep this page visible.')+' New entries stop at 3:25 pm IST.</p><details><summary>How ranking works</summary>Weighted score using expectancy (25%), drawdown (20%), profit factor and positive days (15% each), return relative to drawdown and recent 30% net (10% each), and trading costs (5%). v2 results only. A rank requires 30 closed trades across 10 sessions and no detected gaps or unresolved closes. This is a screening threshold, not proof of profitability. Open P&L is excluded.</details>'+table(history.filter(r=>dayOf(r.start)>=dayOf(Date.now()-89*86400000)),false,false,serverMode?remote?.ranking:null)+'</section>'
}
let remote=null,remoteProblem='',nextCheck=0,serverMode=false
const dayMoney=x=>Number.isFinite(x)?'₹'+x.toLocaleString('en-IN',{maximumFractionDigits:2}):'—'
export function dayPanel(){
 const d=remote?.dayTrader,enabled=d?.enabled&&!remote?.paused
 const ist=new Date(Date.now()+19800000),minute=ist.getUTCHours()*60+ist.getUTCMinutes()
 const market=ist.getUTCDay()>0&&ist.getUTCDay()<6&&minute>=555&&minute<930
 const stale=market&&(!d?.last||Date.now()-d.last.time>150000)
 const status=remoteProblem?'Connection issue':!remote?'Connecting':!d?.enabled?'Schedule unavailable':remote.paused?'Global pause':!market?'Market closed':stale?'Waiting for scan':'Auto running'
 const pnl=d?.net??0
 return '<section class="day-trader"><div class="row"><h2>Day Trader</h2><small class="'+(enabled&&market&&!stale&&!remoteProblem?'green':'')+'">'+status+'</small></div><small>Independent paper bot · Live INDmoney</small><div class="day-metrics"><div><small>Starting capital</small><b>₹1,00,000</b></div><div><small>Cash available</small><b>'+dayMoney(d?.cash)+'</b></div><div><small>Realised P&L</small><b class="'+(pnl<0?'red':pnl>0?'green':'')+'">'+dayMoney(d?.net)+'</b></div><div><small>Unrealised P&L</small><b>'+dayMoney(d?.unrealized)+'</b></div><div><small>Closed trades</small><b>'+(d?.count??'—')+'</b></div><div><small>Open / unresolved</small><b>'+(d?.positions?.length??'—')+'</b></div></div><p>'+esc(remoteProblem||(!serverMode?'Background connection unavailable.':d?.last?(Date.now()-d.last.time>150000?'Last scan: ':'')+d.last.status+' · '+date(d.last.time):'Awaiting first scan'))+'</p><div class="day-actions">'+btn('day-details','View details')+'</div></section>'
}
function dayDetails(){
 const d=remote?.dayTrader||{},last=d.last,ctx=d.context||{}
 const review=d.review
 const reviewStatus={disabled:'Set GEMINI_API_KEY in Vercel Production and redeploy, or add it to .env.local for local use.',waiting:'Gemini reviews appear after a new paper trade is recorded.',credentials:'Gemini rejected the API key or its permissions. Check the key in Google AI Studio and your server settings.',model:'The configured Gemini model is unavailable. Check GEMINI_MODEL and the project’s model access.',quota:'Gemini quota or rate limit reached.',unavailable:'The Gemini review is unavailable.'}
 const gemini=review?'<h3>Gemini paper trade review</h3>'+(review.status==='ready'
 ?'<article><b>'+esc(review.name)+'</b><small>'+esc(date(review.time))+' IST</small><p>'+esc(review.setup)+'</p><p><b>Risk</b> '+esc(review.risk)+'</p></article>'
 :'<p>'+esc(reviewStatus[review.status]||reviewStatus.unavailable)+'</p>'):''
 const skills=[['Scanner',last?last.scanned+' instruments · '+last.setups+' setups':'Awaiting scan'],['Entry','Completed bar, volume, trend and spread confirmation'],['Exit','Stop, target and 15:25 IST session exit'],['Time Machine','10,000 seeded resampled paths per eligible order; same-session bars, not calibrated odds'],['Budget','Separate ₹1 lakh virtual account; ₹20k equity / ₹10k option position cap'],['Risk','₹500 planned per trade, 5 entries/day, 3 positions, daily/weekly locks'],['Broker','INDmoney quotes; simulated orders only'],['Alerts','Persistent paper fills, stop, target and unresolved exit alerts'],['News','NSE corporate announcements'],['Analyst','NSE financial-results filings (not automated EPS analysis)'],['Pelosi','US congressional PTR index and Indian insider filings; context only']]
 if(d.momentumFlagEnabled===false)skills[1][1]+=' · Momentum Flag paused for new entries'
 const trades=(xs,closed=false)=>xs?.map(p=>'<article><b>'+esc(p.name)+' · '+esc(p.setup)+'</b><p>'+p.q+' @ '+dayMoney(p.entry)+' · stop '+dayMoney(p.stop)+' · target '+dayMoney(p.target)+'</p><small>'+(p.unresolved?'Unresolved exit; cash reserved':closed?esc(p.reason)+' · '+dayMoney(p.pnl):'Open paper position')+'</small>'+(p.replay?'<small>Replay: '+p.replay.target+' target / '+p.replay.stop+' stop / '+p.replay.open+' neither of '+p.replay.runs+' paths · '+p.replay.observedTrades+' observed matching trades</small>':'')+'</article>').join('')||'<p>None yet.</p>'
 const feed=(k,title,url)=>'<h3>'+title+'</h3><small>'+esc(ctx[k]?.status||'Awaiting scheduled data')+(ctx[k]?.time?' · '+date(ctx[k].time):'')+'</small><a href="'+url+'" target="_blank" rel="noopener noreferrer">Official source</a>'+(ctx[k]?.items||[]).slice(0,8).map(x=>'<article><b>'+esc(x.title)+'</b><small>'+esc(x.date)+'</small><p>'+esc(x.description)+'</p></article>').join('')
 return '<p>Virtual account only. No real orders. News and disclosures are informational, not entry signals. Quote snapshots and gaps can miss exits.</p><div class="day-metrics"><div><small>Closed trades</small><b>'+(d.count??0)+'</b></div><div><small>Winning trades</small><b>'+(d.wins??0)+'</b></div><div><small>Estimated fees</small><b>'+dayMoney(d.fees)+'</b></div><div><small>Planned open risk</small><b>'+dayMoney(last?.risk)+'</b></div></div>'+gemini+'<h3>All 11 skills</h3>'+skills.map(([name,desc])=>'<article><b>Trader '+name+'</b><small>'+esc(desc)+'</small></article>').join('')+'<h3>Positions</h3>'+trades(d.positions)+'<h3>Recent closed trades</h3>'+trades(d.history,true)+'<h3>Alerts</h3>'+((d.alerts||[]).map(x=>'<article>'+esc(x.msg)+'<small>'+date(x.time)+'</small></article>').join('')||'<p>None yet.</p>')+feed('news','Corporate news','https://www.nseindia.in/static/rss-feed')+feed('analyst','Financial filings','https://www.nseindia.in/companies-listing/corporate-filings-financial-results')+feed('india','Indian insider disclosures','https://www.nseindia.in/static/rss-feed')+feed('us','US congressional disclosures (including Pelosi)','https://disclosures-clerk.house.gov/FinancialDisclosure')
}
export function workerText(){
 if(remoteProblem)return remoteProblem
 if(!serverMode)return 'Browser only · Enable background scans in Settings'
 if(!remote?.enabled)return 'Automatic scans paused · Enable background scans in Settings'
 const last=remote.last
 const ist=new Date(Date.now()+19800000)
 const minute=ist.getUTCHours()*60+ist.getUTCMinutes()
 const expected=ist.getUTCDay()>=1&&ist.getUTCDay()<=5&&minute>=556&&minute<930
 const stale=expected&&(!last||Date.now()-last.time>150000)
 return (remote.paused?'Auto entries paused':'Background schedule enabled')+(stale?' · Scan overdue':'')+
 (last?' · '+last.phase+' · '+date(last.time)+' IST'+(last.warnings?' · Partial data':''):' · Waiting for first market scan')
}
export async function pollWorker(configured){
 serverMode=!!configured
 if(!serverMode||Date.now()<nextCheck)return
 nextCheck=Date.now()+45000
 try{remote=await call('runner',{op:'status'});remoteProblem=''}catch(e){remoteProblem=e.message}
}
function workerControls(){
 return '<h3>Background paper trading</h3><p>'+esc(workerText())+'</p>'+
 '<p>All 17 strategies · Every minute during regular hours. Manual orders and custom alerts still need this tab.</p>'+
 btn('worker-enable',remote?.enabled?'Repair schedule':'Enable background scans')+
 btn('worker-status','Check last scan')+
 (remote?.enabled?btn(remote.paused?'worker-resume':'worker-pause',remote.paused?'Resume auto entries':'Pause auto entries'):'')+'<hr>'
}

export function controls(){
 return '<hr>'+workerControls()+'<h3>Connections</h3><p>'+esc(state)+'</p>'+btn('verify','Check INDmoney endpoints')+btn('cloud','Check Redis & view history')+btn('cloudrank','Cloud rankings')+'<small>Automatic entries use separate virtual accounts. Use the background controls to pause server entries.</small>'
}
let offset=0
export async function action(id,modal,redraw){
 if(id.startsWith('period-')){range=id.slice(7);redraw();return}
 if(id==='more'){limit+=30;redraw();return}
 if(['Reports','Ranking','Signals','Backtest','Manual'].includes(id)){tab=id;redraw();return}
 const show=(title,body)=>{modal.innerHTML='<div class="row"><h2>'+title+'</h2><button data-live="dismiss">Close</button></div>'+body;if(!modal.open)modal.showModal()}
 if(id==='day-details'){
 if(busy)return
 busy=true
 try{
 show('Day Trader','Checking server…')
 remote=await call('runner',{op:'status'});serverMode=true;remoteProblem='';redraw();show('Day Trader',dayDetails())
 }catch(e){show('Day Trader','<p>'+esc(e.message)+'</p>'+dayDetails())}finally{busy=false}
 return
 }
 if(id.startsWith('worker-')){
 const op=id.slice(7)
 try{
 show('Background scans','Checking the server…')
 remote=await call('runner',{op});serverMode=true;remoteProblem=''
 redraw()
 show('Background scans','<p>'+esc(workerText())+'</p>')
 }catch(e){show('Background scans','<p>'+esc(e.message)+'</p>')}
 return
 }
 if(id==='run'){
 show('Backtest','<label>Equity group<select id="group">'+Array.from({length:Math.max(1,Math.ceil(baskets.length/4))},(_,i)=>'<option value="'+i+'">'+esc(baskets.slice(i*4,i*4+4).join(', ')||'Core equities')+'</option>').join('')+'</select></label><label>End date (excluded, IST)<input type="date" id="end" max="'+dayOf(Date.now())+'" value="'+dayOf(Date.now())+'"></label><p>One-minute bars. Next open fills, 0.05% slippage each side, model fees and stop first on ambiguous bars. S10–S13 need recorded chain minutes. Local chain archive retains 14 days.</p>'+btn('execute','Run replay'))
 return
 }
 if(busy)return
 busy=true
 try{
 const end=modal.querySelector('#end')?.value,group=modal.querySelector('#group')?.value
 show('Checking…','<p>Reading available data.</p>')
 if(id==='execute'){
 if(!end)throw Error('Choose an end date.')
 const data=await call('market',{history:end,group})
 const equities=replayHistory(data),trial=replayHistory(data,1.1),all=[],base=await db
 let count=0
 if(base)for(let i=7;i>=1;i--){
 const list=await frames(base,dayOf(Date.parse(end)-i*86400000))
 count+=list.length
 all.push(...list)
 }
 const options=replayChains(all),optionTrial=replayChains(all,1.1)
 report={equities,trial,options,optionTrial,trades:[...equities,...options],chains:count}
 period='Week ending before '+end+' · '+data.stocks.map(x=>x.name).join(', ')+' · '+count+' archived minutes. '+data.warnings.join(' ')
 tab='Backtest';modal.close();redraw()
 }else if(id==='verify'){
 const data=await call('market',{check:true})
 show('INDmoney checks','<p>Read-only requests · '+esc(data.warnings.join(' '))+'</p>'+data.checks.map(x=>'<article>'+esc(x.key)+' · '+esc(x.state)+'</article>').join(''))
 }else if(id==='cloudrank'){
 const rows=[]
 let complete=false
 for(let i=0;i<100;i++){
 const page=await call('journal',{offset:100*i})
 rows.push(...page.rows.map(x=>x.payload).filter(r=>!r.side&&/^S([1-9]|1[0-7])$/.test(r.source)&&Number.isSafeInteger(r.start)&&(!r.end||Number.isSafeInteger(r.end))))
 if(page.rows.length<100){complete=true;break}
 }
 state='Redis connected'
 show('Cloud rankings','<p>'+rows.length+' automatic signal records. '+(complete?'':'Latest 10,000 journal events only.')+'</p>'+table(rows))
 }else{
 offset=id==='next'?offset+100:id==='prev'?Math.max(0,offset-100):0
 const data=await call('journal',{offset})
 state='Redis connected'
 show('Cloud journal',(data.rows.map(x=>entry(x.payload)).join('')||'<p>No saved events here yet.</p>')+(offset?btn('prev','Newer'):'')+(data.rows.length===100?btn('next','Older'):''))
 }
 }catch(e){show('Could not complete check','<p>'+esc(e.message)+'</p>')}
 finally{busy=false}
}
