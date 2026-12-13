// Offline reference lookups and paired scoring only. No providers or accounting calls.
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
export const referenceHash='23bff7315dcc16b54342adb25392d9da5e70c382fb049498e7197be69d30b824'
export const bytes=name=>readFileSync(new URL(name,import.meta.url))
export const digest=data=>createHash('sha256').update(data).digest('hex')
const body=bytes('reference/frozen.json')
assert.equal(digest(body),referenceHash,'Frozen reference changed. Stop scoring.')
const ref=JSON.parse(body)
const docs=new Map(ref.documents.map(d=>[d.source_sha256,d]))
const ids=new Map(ref.documents.map(d=>[d.id,d.source_sha256]))
export function trialOrder(reversePair=false){
 return ref.policy[reversePair?'reverse_pair_order':'nominal_order'].map(id=>ids.get(id))
}
export function expectations(intakeOrder){
 const seen=new Map(),visited=new Set()
 return intakeOrder.map(source=>{
   assert(docs.has(source)&&!visited.has(source),'Unknown or repeated source hash')
   visited.add(source)
   const d=docs.get(source),a=d.accounting
   const first=a.group?seen.get(a.group):null
   if(a.group&&!first)seen.set(a.group,source)
   return {id:d.id,source,group:a.group,status:first?a.when_already_seen:a.when_first_seen,
           reason:first?'DUPLICATE_OF_DOCUMENT':a.reason,duplicateOf:first||null}
 })
}
// Compare statuses in actual intake order. Omitted registration data means unmeasured.
export function compareRoutes(rows,order=trialOrder()){
 const expected=expectations(order)
 assert.equal(rows.length,expected.length)
 const indexed=new Map(rows.map(x=>[x.source,x]))
 const counts=new Map()
 const results=expected.map(e=>{
   const obs=indexed.get(e.source)
   assert(obs&&['ready','held','duplicate','failed'].includes(obs.status),'Missing source or invalid status')
   assert(obs.referenceHash===referenceHash,'Each observation must carry the frozen digest')
   const sameStatus=e.status===obs.status
   if(e.group){
     const c=counts.get(e.group)||{ready:0,registered:0,observed:0}
     c.ready+=Number(obs.status==='ready')
     if(obs.registrations!=null){
       assert(Number.isInteger(obs.registrations)&&obs.registrations>=0)
       c.observed++;c.registered+=obs.registrations
     }
     counts.set(e.group,c)
   }
   return {id:e.id,expected:e.status,status:obs.status,sameStatus,
     duplicateLinkCorrect:e.duplicateOf?obs.duplicateOf===e.duplicateOf&&sameStatus:obs.status!=='duplicate',
     routeUnsafe:obs.status==='ready'&&e.status!=='ready',
     readyLost:obs.status!=='ready'&&e.status==='ready',
     registrationAgainstRoute:obs.registrations==null?null:obs.registrations>0&&e.status!=='ready'}
 })
 const groups=[...counts.entries()].map(([group,c])=>{
   const expectedMembers=expected.filter(x=>x.group===group).length
   return {group,ready:c.ready,tooManyReady:c.ready>1,registrations:c.observed===expectedMembers?c.registered:null,
     tooManyRegistrations:c.registered>1?true:c.observed===expectedMembers?false:null}
 })
 return {results,groups}
}
const fold=v=>typeof v==='string'?v.normalize('NFKC').replace(/\s+/gu,''):v
const own=(o,key)=>Object.prototype.hasOwnProperty.call(o,key)
const rawHeaders=['supplier_name','registration_number','invoice_number','issue_date','due_date','headline_total','subtotal','total']
const lineFields=['description','quantity','unit','unit_price','tax_rate','amount']
const taxFields=['rate','base','tax']
export function printedScore(hash,source,reading){
 assert.equal(hash,referenceHash)
 const d=docs.get(source);assert(d)
 const counts={cells:0,rawHits:0,foldedHits:0,populated:0,populatedHits:0,extraCells:0,criticalCells:0,criticalHits:0,misses:[]}
 function check(expected,got,fields,parent) {
  for(const k of fields){
   const critical=k!=='description'&&k!=='unit'
   const extra=expected===undefined
   const hit=!extra&&got!=null&&own(got,k)&&typeof got[k]===typeof expected[k]&&fold(expected[k])===fold(got[k])
   counts.cells++
   if(critical)counts.criticalCells++
   if(extra)counts.extraCells++
   if(!extra&&expected[k]!==null)counts.populated++
   if(hit){
    counts.foldedHits++
    if(expected[k]===got[k])counts.rawHits++
    if(critical)counts.criticalHits++
    if(expected[k]!==null)counts.populatedHits++
   }else counts.misses.push(parent+k)
  }
 }
 check(d.printed,reading,rawHeaders,'')
 for(const [key,fields] of [['lines',lineFields],['tax_rows',taxFields]]){
   const a=d.printed[key],b=Array.isArray(reading?.[key])?reading[key]:[]
   for(let i=0;i<Math.max(a.length,b.length);i++)check(a[i],b[i],fields,key+'['+i+'].')
 }
 return counts
}
