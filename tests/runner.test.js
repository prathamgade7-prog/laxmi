import test from 'node:test'
import assert from 'node:assert/strict'
import {windowAt,runTick,keys} from '../lib/paper-runner.js'
import runner,{schedule,provisionRunner} from '../api/runner.js'
import {cookie} from '../lib/session.js'
import {readDayReview,saveDayReview} from '../lib/day-review.js'
const at=(hhmm,d=17)=>Date.parse('2026-12-'+d+'T'+hhmm+':00+05:30')
function mockRedis(){
 const store=new Map([[keys[4],'enabled']]),journal=new Map()
 async function cmd([op,...args]){
 if(op==='SET'){
 if(args.includes('NX')&&store.has(args[0]))return null
 store.set(args[0],args[1]);return 'OK'
 }
 if(op==='MGET')return args.map(k=>store.get(k)||null)
 if(op==='GET')return store.get(args[0])||null
 if(op==='EVAL'){
 const [,n,...other]=args
 const [nonce,state,status,pause,...rows]=other.slice(n)
 if(store.get(keys[1])!==nonce)return 0
 if(n===7){
 if(pause!==(store.get(keys[3])||'0'))return 0
 store.set(keys[0],state);store.set(keys[2],status)
 for(let i=0;i<rows.length;i+=3)journal.set(rows[i],JSON.parse(rows[i+2]).payload)
 }else if(state)store.set(keys[2],state)
 store.delete(keys[1])
 return 1
 }
 throw Error(op)
 }
 return {cmd,journal,store}
}
function sample(t,bid=103){
 const bars=Array.from({length:60},(_,i)=>({ts:t/1000-60*(60-i),c:i===59?103:100,l:99.8,h:i===59?103.2:100.2,v:i===59?400:100}))
 return {items:[{kind:'Equity',code:'NSE_3045',name:'SBI',lot:1,p:bid,bid,ask:bid+.05,bars}]}
}
test('weekdays and boundaries use IST',()=>{
 for(const [t,phase] of [['09:14','idle'],['09:15','scan'],['15:29','scan'],['15:30','close'],['15:35','idle']])assert.equal(windowAt(at(t)),phase)
 assert.equal(windowAt(at('10:30',19)),'idle')
})
test('without browser: one scan per minute, reload Redis state and exit at session end',async()=>{
 const {cmd,journal}=mockRedis()
 let t=at('10:15'),calls=0
 const load=async()=>{calls++;return sample(t)}
 const run=()=>runTick(load,cmd,()=>t)
 await Promise.all([run(),run()]);assert.equal(calls,1)
 assert.equal(await run(),'duplicate')
 const trade=[...journal.values()].find(x=>x.source==='S5')
 assert.ok(trade.funded)
 t=at('15:25')
 await run()
 assert.equal(journal.get('server:'+trade.id).outcome,'Session exit')
 assert.equal([...journal.values()].filter(x=>!x.end).length,0)
 t=at('16:00')
 assert.equal(await run(),'idle')
 assert.equal(calls,2)
})
test('closing cleanup never invents an exit and pause suppresses entries',async()=>{
 const {cmd,store,journal}=mockRedis()
 store.set(keys[3],'1')
 await runTick(async()=>sample(at('10:15')),cmd,()=>at('10:15'))
 assert.ok(journal.size)
 assert.ok([...journal.values()].every(x=>!x.funded))
 await runTick(async()=>{throw Error('No broker request expected')},cmd,()=>at('15:30'))
 assert.ok([...journal.values()].every(x=>x.outcome==='Unobserved close'&&x.pnl===undefined))
})
test('failed scan releases lease, no secret in heartbeat',async()=>{
 const {cmd,store}=mockRedis()
 await assert.rejects(runTick(async()=>{throw Error('sensitive')},cmd,()=>at('11:00')))
 assert.equal(store.has(keys[1]),false)
 assert.doesNotMatch(store.get(keys[2]),/sensitive/)
})
test('runner rejects forged callbacks and installs a fixed production target',async()=>{
 Object.assign(process.env,{JWT_SECRET:'a'.repeat(48),LOGIN_HASH:'a'.repeat(32)+':'+'b'.repeat(128),VERCEL_PROJECT_PRODUCTION_URL:'example.vercel.app',QSTASH_TOKEN:'test-token',VERCEL_ENV:'production'})
 const res={setHeader(){},status(n){this.n=n;return this},json(x){return x}}
 await runner({method:'POST',headers:{'x-laxmi-runner':'0'.repeat(64)}},res)
 assert.equal(res.n,401)
 const old=fetch
 global.fetch=async(url,options)=>{
 assert.equal(url,'https://qstash.upstash.io/v2/schedules/https://example.vercel.app/api/runner')
 assert.equal(options.headers['Upstash-Cron'],'* 3-10 * * 1-5')
 assert.match(options.headers['Upstash-Forward-X-Laxmi-Runner'],/^[a-f0-9]{64}$/)
 return {ok:true,json:async()=>({scheduleId:'laxmi-paper-example'})}
 }
 assert.equal(await schedule(),'laxmi-paper-example')
 global.fetch=old
})
test('Day Trader starts automatically without a separate enable flag and persists through scheduled scans',async()=>{
 const {cmd,journal,store}=mockRedis()
 // Old deployments may still have a separate, disabled Day Trader flag.
 store.set('{laxmi}:runner:day-trader-enabled','0')
 let t=at('10:15')
 const load=async()=>{
 const a=sample(t).items[0]
 a.bars=a.bars.map((b,i)=>({...b,l:99,h:i===59?104:101}))
 a.askQty=10000;a.bidQty=10000
 return {items:[a]}
 }
 await runTick(load,cmd,()=>t)
 const trade=[...journal.values()].find(x=>x.source==='Day Trader')
 assert.ok(trade);assert.ok(trade.cost<=20000)
 t=at('15:30')
 await runTick(load,cmd,()=>t)
 const pending=[...journal.values()].find(x=>x.source==='Day Trader')
 assert.equal(pending.unresolved,true);assert.equal(pending.pnl,undefined)
})
test('Gemini reviews only a committed new paper entry, and the review survives the exit',async()=>{
 const {cmd,journal}=mockRedis()
 const env={GEMINI_API_KEY:'test-key'}
 let t=at('10:15'),entry=null
 const load=async()=>{
 const a=sample(t).items[0]
 a.bars=a.bars.map((b,i)=>({...b,l:99,h:i===59?104:101}))
 a.askQty=10000;a.bidQty=10000
 return {items:[a]}
 }
 const run=()=>runTick(load,cmd,()=>t,trade=>{
 assert.deepEqual(journal.get('day-trader:'+trade.id),JSON.parse(JSON.stringify(trade)))
 entry=trade
 })
 await run()
 const trade=entry
 assert.ok(trade)
 await saveDayReview(trade,cmd,env,async(url,options)=>{
 assert.equal(url,'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent')
 assert.equal(options.headers['x-goog-api-key'],'test-key')
 assert.ok(!options.body.includes('test-key'))
 const evidence=JSON.parse(JSON.parse(options.body).contents[0].parts[0].text)
 assert.equal(evidence.entry,trade.entry)
 assert.equal(evidence.replay.runs,10000)
 return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{thought:true,text:'ignored'},{text:'{"setup":"Volume confirmed the breakout.","risk":"Replay used same-session bars."}'}]}}]})
 })
 entry=null
 assert.equal(await run(),'duplicate')
 t=at('15:30')
 await run()
 assert.equal(entry,null)
 const position=journal.get('day-trader:'+trade.id)
 assert.ok(position.unresolved)
 const olderEntry={...position,id:'older',start:position.start-60000}
 assert.deepEqual(await readDayReview({positions:[position],history:[olderEntry]},cmd,env),{
 status:'ready',setup:'Volume confirmed the breakout.',risk:'Replay used same-session bars.',name:position.name,time:position.start
 })
})
test('Gemini exposes bounded review statuses without leaking provider errors',async()=>{
 const {cmd}=mockRedis()
 const trade={id:'day:sample:1',name:'SBI',start:at('10:15')}
 const state={positions:[trade],history:[]}
 await saveDayReview(trade,cmd,{},()=>assert.fail('Gemini needs a key'))
 assert.deepEqual(await readDayReview(state,cmd,{}),{status:'disabled'})
 const env={GEMINI_API_KEY:'test-key'}
 assert.deepEqual(await readDayReview(state,cmd,env),{status:'waiting'})
 for(const [response,status] of [
 [Response.json({error:{message:'private provider error',details:[{reason:'API_KEY_INVALID'}]}},{status:400}),'credentials'],
 [Response.json({error:{message:'private provider error',details:[{reason:'API_KEY_EXPIRED'}]}},{status:400}),'credentials'],
 [Response.json({error:{message:'invalid request payload'}},{status:400}),'unavailable'],
 [new Response('private provider error',{status:429}),'quota'],
 [Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:'invalid JSON'}]}}]}),'unavailable']
 ]){
 await saveDayReview(trade,cmd,env,async()=>response)
 assert.deepEqual(await readDayReview(state,cmd,env),{status,name:trade.name,time:trade.start})
 }
})
test('production provisioning installs the shared schedule and records it without a UI action',async()=>{
 const calls=[]
 const env={INDMONEY_CLIENT_ID:'client',INDMONEY_MPIN:'mpin',INDMONEY_TOTP_SECRET:'totp'}
 const redis=async args=>{calls.push(args);return 'OK'}
 const install=async()=>{calls.push('install');return 'schedule-1'}
 assert.equal(await provisionRunner({redis,install,env}),'schedule-1')
 assert.deepEqual(calls,[['PING'],'install',['SET',keys[4],'schedule-1']])
 await assert.rejects(provisionRunner({redis,install,env:{}}),/automatic INDmoney renewal/)
})
