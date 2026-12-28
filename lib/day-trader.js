import {clock,dateKey,cents,costOf,credit,sizing,protection,groupKey,optionQuality} from '../finance.mjs'
import {ready} from '../signals.mjs'
const CAPITAL=100000
const MOMENTUM_FLAG='Momentum flag'
const momentumFlagEnabled=()=>process.env.DAY_TRADER_ENABLE_MOMENTUM_FLAG?.trim()==='true'
export const dayContextKey='{laxmi}:runner:day-trader-context'
export const newDayTrader=()=>({cash:CAPITAL,positions:[],history:[],alerts:[],last:null,net:0,fees:0,count:0,wins:0})
const validBar=b=>b&&Number.isFinite(b.c)&&b.c>0&&b.h>=b.c&&b.l<=b.c&&b.l>0&&b.v>=0
const alert=(s,t,msg)=>{s.alerts.unshift({time:t,msg});s.alerts=s.alerts.slice(0,80)}
function rsi(closes){
 const moves=closes.slice(1).map((x,i)=>x-closes[i]);if(moves.length<14)return 50
 let up=moves.slice(0,14).reduce((n,x)=>n+Math.max(0,x),0)/14,down=moves.slice(0,14).reduce((n,x)=>n+Math.max(0,-x),0)/14
 for(const x of moves.slice(14)){up=(13*up+Math.max(0,x))/14;down=(13*down+Math.max(0,-x))/14}
 return down?100-100/(1+up/down):up?100:50
}
export function candidate(a,t){
 if(!['Equity','Option'].includes(a.kind)||!ready(a,t)||a.expiry&&a.expiry<=dateKey(t)||!optionQuality(a).ok)return null
 const bars=a.bars.filter(b=>dateKey(b.ts*1000)===dateKey(t))
 if(bars.length<22||bars.some((b,i)=>!validBar(b)||i&&b.ts-bars[i-1].ts!==60))return null
 const b=bars.at(-1),prior=bars.slice(-21,-1),recent=prior.slice(-5)
 const mean=xs=>xs.reduce((n,x)=>n+x,0)/xs.length
 const volume=mean(prior.map(x=>x.v))
 if(!volume||b.v<volume*1.3||a.bid<b.c*.998||a.ask>b.c*1.004)return null
 const totalV=bars.reduce((n,x)=>n+x.v,0)
 const vwap=bars.reduce((n,x)=>n+x.v*(x.c+x.h+x.l)/3,0)/totalV
 if(!(b.c>vwap))return null
 const first=bars.slice(0,15),rangeHigh=Math.max(...first.map(x=>x.h))
 const opening=clock(first[0].ts*1000)===555&&prior.at(-1).c<=rangeHigh&&b.c>rangeHigh
 const flag=mean(recent.map(x=>x.c))>mean(prior.map(x=>x.c))&&b.c>Math.max(...recent.map(x=>x.h))
 const bounce=rsi(bars.slice(0,-1).map(x=>x.c))<30&&b.c>prior.at(-1).h
 const setup=opening?'Opening range breakout':flag?MOMENTUM_FLAG:bounce?'Oversold bounce':null
 if(!setup)return null
 const gap=Math.max(mean(bars.slice(-14).map(x=>x.h-x.l))*1.5,a.ask*.006,3*(a.ask-a.bid))
 const stop=cents(a.ask-gap),target=cents(a.ask+gap*2.5)
 if(!(stop>0&&stop<a.ask&&target>a.ask))return null
 return {setup,stop,target,entry:a.ask,ts:b.ts,score:b.v/volume,bars}
}
// Resample observed completed intraday bar returns. Seeded, conservative stop-first.
// This is a same-session stress model, not a calibrated predictive probability.
export function timeMachine(plan,t,iterations=10000){
 const b=plan.bars,returns=b.slice(1).map((x,i)=>[x.l/b[i].c,x.h/b[i].c,x.c/b[i].c])
 if(returns.length<20)return null
 let seed=(plan.ts>>>0)||1
 const rnd=()=>{seed=(Math.imul(seed,1664525)+1013904223)>>>0;return seed/4294967296}
 const steps=Math.max(1,Math.min(90,925-clock(t)))
 let stop=0,target=0,open=0
 for(let i=0;i<iterations;i++){
 let p=plan.entry,hit=false
 for(let j=0;j<steps;j++){
 const [l,h,c]=returns[Math.floor(rnd()*returns.length)]
 if(p*l<=plan.stop){stop++;hit=true;break}
 if(p*h>=plan.target){target++;hit=true;break}
 p*=c
 }
 if(!hit)open++
 }
 return {runs:iterations,stop,target,open,minutes:steps,model:'Completed same-session bars; not calibrated odds'}
}
export function dayCycle(s,items,t,enabled,paused){
 const minute=clock(t),today=dateKey(t),map=new Map(items.map(x=>[x.code,x])),changed=[]
 if(enabled&&s.alertDay!==today&&minute<930){s.alertDay=today;alert(s,t,'New regular-session paper scan started')}
 if(enabled&&s.closeDay!==today&&minute>=925){s.closeDay=today;alert(s,t,'Session exit window: closing available paper positions')}
 for(const p of [...s.positions]){
 if(p.unresolved)continue
 const raw=map.get(p.code),a=raw?.kind==='Tracked'?{...raw,kind:p.kind,lot:p.lot,expiry:p.expiry}:raw,fresh=ready(a,t)&&(!a.expiry||a.expiry>today)
 delete p.mark
 if(dateKey(p.start)!==today||minute>=930){
 p.unresolved=true;alert(s,t,p.name+' exit unobserved; capital reserved');changed.push(p);continue
 }
 if(!fresh)continue
 p.mark=cents(credit(a.bid,p.q,p)-p.cost)
 if(a.bid<=p.stop||a.bid>=p.target||minute>=925){
 if(!Number.isFinite(a.bidQty)||a.bidQty<p.q)continue
 const value=credit(a.bid,p.q,p),pnl=cents(value-p.cost)
 Object.assign(p,{end:t,exit:a.bid,pnl,reason:minute>=925?'Session exit':a.bid<=p.stop?'Stop triggered':'Target reached',fees:cents(p.cost-p.entry*p.q+a.bid*p.q-value)})
 s.cash=cents(s.cash+value);s.net=cents(s.net+pnl);s.fees=cents(s.fees+p.fees);s.count++;s.wins+=Number(pnl>0)
 s.positions=s.positions.filter(x=>x!==p);s.history.unshift(p);changed.push(p);alert(s,t,p.name+' '+p.reason+' | net '+pnl)
 }
 }
 const rows=[...s.history,...s.positions].map(p=>({...p,funded:true,asset:p.code,end:p.unresolved?t:p.end}))
 const risk=protection(rows,t,CAPITAL)
 const entries=rows.filter(r=>dateKey(r.start)===today).length
 const plans=items.map(a=>({a,plan:candidate(a,t)})).filter(x=>x.plan).sort((x,y)=>y.plan.score-x.plan.score)
 s.last={time:t,scanned:items.filter(a=>['Equity','Option'].includes(a.kind)).length,setups:plans.length,status:'No eligible setup',risk:risk.planned}
 if(!enabled||paused){s.last.status=enabled?'Paused; exits monitored':'Disabled';return changed}
 if(minute<577||minute>=925){s.last.status='Outside entry window';return changed}
 if(s.positions.some(p=>p.unresolved)||risk.reason||entries>=5||s.positions.length>=3){s.last.status=s.positions.some(p=>p.unresolved)?'Unresolved exit; entries locked':risk.reason||'Trade count limit';return changed}
 const allowMomentumFlag=momentumFlagEnabled()
 for(const {a,plan} of plans){
 if(plan.setup===MOMENTUM_FLAG&&!allowMomentumFlag){s.last.status='Momentum flag paused';continue}
 if(s.positions.some(p=>p.code===a.code||p.group===groupKey(a))||rows.some(p=>p.code===a.code&&p.ts===plan.ts))continue
 const q=sizing(a,plan.stop,Math.min(s.cash,a.kind==='Option'?10000:20000),Math.min(500,risk.left))
 if(!q||!Number.isFinite(a.askQty)||a.askQty<q||!Number.isFinite(a.bidQty)||a.bidQty<q)continue
 const cost=costOf(a.ask,q,a),loss=cost-credit(plan.stop,q,a),reward=credit(plan.target,q,a)-cost
 if(loss<=0||reward/loss<1.5)continue
 const replay=timeMachine(plan,t)
 if(!replay)continue
 const past=s.history.filter(p=>p.setup===plan.setup&&p.kind===a.kind)
 const p={id:'day:'+a.code+':'+plan.ts,source:'Day Trader',code:a.code,name:a.name,kind:a.kind,lot:a.lot,expiry:a.expiry,group:groupKey(a),q,entry:a.ask,cost,stop:plan.stop,target:plan.target,start:t,ts:plan.ts,setup:plan.setup,plannedLoss:cents(loss),replay:{...replay,observedTrades:past.length,observedWins:past.filter(p=>p.pnl>0).length}}
 p.mark=cents(credit(a.bid,q,a)-cost)
 s.cash=cents(s.cash-cost);s.positions.push(p);changed.push(p);alert(s,t,a.name+' paper BUY '+q+' @ '+a.ask)
 s.last.status='Paper buy: '+a.name;s.last.risk=cents(risk.planned+loss);break
 }
 s.history=s.history.filter(p=>p.start>=t-370*86400000).slice(0,1900)
 return changed
}
export function dayReport(s=newDayTrader(),enabled=false,context=null){
 const unrealized=s.positions.every(p=>!p.unresolved&&Number.isFinite(p.mark))?cents(s.positions.reduce((n,p)=>n+p.mark,0)):null
 return {enabled,cash:s.cash,capital:CAPITAL,net:s.net,unrealized,fees:s.fees,count:s.count,wins:s.wins,positions:s.positions,history:s.history.slice(0,25),alerts:s.alerts.slice(0,15),last:s.last,context,momentumFlagEnabled:momentumFlagEnabled()}
}
