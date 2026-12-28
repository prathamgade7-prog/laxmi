import test from 'node:test'
import assert from 'node:assert/strict'
import {candidate,timeMachine,dayCycle,newDayTrader,dayReport} from '../lib/day-trader.js'
import {parseRSS,parsePTR} from '../lib/day-context.js'
const at=x=>Date.parse('2026-12-17T'+x+':00+05:30')
function asset(t,bid=103){
 const bars=Array.from({length:60},(_,i)=>({ts:at('09:15')/1000+i*60,c:i===59?103:100,l:i===59?99:99,h:i===59?104:101,v:i===59?400:100}))
 return {kind:'Equity',code:'NSE_3045',name:'SBI',lot:1,p:bid,bid,ask:bid+.05,bidQty:10000,askQty:10000,bars}
}
test('opening range and deterministic 10000 paths',()=>{
 const p=candidate(asset(at('10:15')),at('10:15'))
 assert.equal(p.setup,'Opening range breakout')
 const a=timeMachine(p,at('10:15')),b=timeMachine(p,at('10:15'))
 assert.deepEqual(a,b);assert.equal(a.stop+a.open+a.target,10000)
})
test('independent cash, no entries while disabled, exit on target while paused',()=>{
 const s=newDayTrader(),t=at('10:15'),a=asset(t)
 dayCycle(s,[a],t,false,false);assert.equal(s.cash,100000)
 const trades=dayCycle(s,[a],t,true,false)
 assert.equal(trades.length,1);assert.ok(s.cash<100000)
 assert.ok(s.positions[0].plannedLoss<=500)
 const p=s.positions[0],later=at('10:16'),next={...a,p:p.target,bid:p.target,ask:p.target+.05,bars:[...a.bars,{...a.bars.at(-1),ts:a.bars.at(-1).ts+60}]}
 dayCycle(s,[next],later,false,true)
 assert.equal(s.positions.length,0);assert.equal(s.count,1);assert.ok(s.net>0);assert.ok(s.fees>0);assert.equal(s.cash,100000+s.net)
})
test('pausing Momentum Flag blocks new entries and preserves exits and other setups',()=>{
 const key='DAY_TRADER_ENABLE_MOMENTUM_FLAG',previous=process.env[key]
 const t=at('10:15'),a=asset(t),s=newDayTrader()
 a.bars[0].h=105
 for(const b of a.bars.slice(-6,-1))b.c=100.5
 assert.equal(candidate(a,t).setup,'Momentum flag')
 try{
  delete process.env[key]
  assert.deepEqual(dayCycle(s,[a],t,true,false),[])
  assert.equal(s.last.status,'Momentum flag paused')
  assert.equal(dayReport(s,true).momentumFlagEnabled,false)
  assert.equal(dayCycle(newDayTrader(),[asset(t)],t,true,false)[0].setup,'Opening range breakout')
  process.env[key]='true'
  const [position]=dayCycle(s,[a],t,true,false)
  assert.equal(position.setup,'Momentum flag')
  delete process.env[key]
  const next={...a,p:position.target,bid:position.target,ask:position.target+.05}
  assert.equal(dayCycle(s,[next],at('10:16'),true,false)[0].reason,'Target reached')
  assert.equal(s.positions.length,0)
 }finally{
  if(previous===undefined)delete process.env[key]
  else process.env[key]=previous
 }
})
test('stale and missing depth are rejected; unobserved exits reserve capital',()=>{
 const s=newDayTrader(),t=at('10:15'),a=asset(t)
 dayCycle(s,[{...a,askQty:undefined}],t,true,false);assert.equal(s.positions.length,0)
 assert.equal(candidate(a,at('10:20')),null)
 dayCycle(s,[a],t,true,false)
 const cash=s.cash;dayCycle(s,[],at('15:30'),true,false)
 assert.ok(s.positions[0].unresolved);assert.equal(s.cash,cash);assert.equal(s.net,0)
 assert.equal(dayReport(s,true).positions.length,1)
})
test('context parses RSS and House PTR index without inventing data',()=>{
 assert.equal(parseRSS('<rss><channel><item><title>ABC &amp; Co</title><description><![CDATA[Result]]></description></item></channel></rss>')[0].title,'ABC & Co')
 assert.equal(parsePTR('<Financial>(<Member><First>Nancy</First><Last>Pelosi</Last><FilingType>P</FilingType><DocID>123</DocID><FilingDate>12/1/2026</FilingDate></Member>)</Financial>')[0].title,'Nancy Pelosi')
 assert.throws(()=>parseRSS('<html>blocked</html>'))
})
