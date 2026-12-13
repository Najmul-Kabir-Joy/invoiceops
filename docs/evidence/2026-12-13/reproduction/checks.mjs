import {trialOrder,expectations,compareRoutes,printedScore,referenceHash,bytes,digest} from './InvoiceOps-frozen-v1/policies.mjs'
import assert from 'node:assert/strict'
import {readFileSync as read} from 'node:fs'
import {parseAmount,parseDate} from './baseline/src/normalise.ts'
const json=path=>JSON.parse(bytes(path))
const ref=json('reference/frozen.json'),plan=json('run-manifest.json')
assert.equal(digest(bytes('run-manifest.json')),'4aff70049d3490978cdd9dde9599b5fe09b05ff078e63cb9cdb329fc02204d70')
assert.equal(plan.reference.sha256,referenceHash)
assert.equal(ref.human_verified,false)
assert.equal(digest(bytes('reference/source-manifest.json')),ref.source_manifest_sha256)
assert.equal(digest(bytes('policies.mjs')),plan.scoring_module_sha256)
assert.equal(digest(bytes('scoring-protocol.md')),plan.locked_protocol_sha256)
for(const [f,h] of Object.entries(ref.source_files))if(f!=='provenance/Reviewed-draft.pdf')assert.equal(digest(bytes(f)),h)
assert.equal(ref.source_files['provenance/Reviewed-draft.pdf'],'0459d7c06f4434af3546c282785ee35706eadbce96703bf278d65ae94634bac3')
// Snapshot files required for each pass are checked by regenerate.py before copying.
assert.equal(digest(bytes('matched/manifest.json')),plan.inputManifestSHA256)
const sources=new Map()
let cells=0,nonblank=0,critical=0
for(const [ix,d] of ref.documents.entries()){
 const original='reference/originals/'+d.file
 assert.equal(digest(bytes(original)),d.source_sha256)
 assert.equal(digest(read('./baseline/invoices/'+d.file)),d.source_sha256)
 sources.set(original,d.source_sha256)
 const prior=json('provenance/assisted-draft.json').documents[ix]
 assert.deepEqual(d.printed,{...prior.printed,lines:prior.lines.map(({page,effective,...l})=>l),tax_rows:prior.taxes})
 const {rawHits,foldedHits,populated,criticalHits}=printedScore(referenceHash,d.source_sha256,d.printed)
 assert.equal(rawHits,foldedHits);cells+=rawHits;nonblank+=populated;critical+=criticalHits
 for(const k of ['issue_date','due_date'])assert.equal(parseDate(d.printed[k]).value,d.normalized[k])
 for(const k of ['headline_total','subtotal','total'])assert.equal(parseAmount(d.printed[k]).value,d.normalized[k])
 for(const [i,row] of d.printed.lines.entries())for(const k of ['quantity','unit_price','amount'])assert.equal(parseAmount(row[k]).value,d.normalized.lines[i][k])
 assert.equal(printedScore(referenceHash,d.source_sha256,null).rawHits,0)
}
assert.equal(cells,462);assert.equal(nonblank,392);assert.equal(critical,354)
for(const mode of ['standard','larger'])for(const p of json('matched/manifest.json')[mode]){
 assert.match(p.sha256,/^[0-9a-f]{64}$/);assert.equal(p.original,sources.get("reference/originals/"+p.file))
 sources.set(p.path,p.original)
}
for(const j of plan.scheduled)for(const p of j.paths)assert.equal(sources.get(p),j.source)
for(const reverse of [false,true]){
 const order=trialOrder(reverse)
 const x=expectations(order)
 const observations=x.map(e=>({...e,referenceHash,registrations:e.status==='ready'?1:0}))
 const res=compareRoutes([...observations].reverse(),order)
 assert.equal(x.filter(d=>d.status==='ready').length,7)
 assert.equal(x.filter(d=>d.status==='held').length,4)
 assert.equal(x.find(d=>d.status==='duplicate').id,reverse?'01':'07')
 assert.equal(x.find(d=>d.status==='duplicate').duplicateOf,order[0])
 assert(res.results.every(d=>d.sameStatus&&d.duplicateLinkCorrect))
 assert.equal(res.groups[0].registrations,1)
 observations[6].status='ready';observations[6].registrations=1
 const bad=compareRoutes(observations,order)
 assert(bad.groups[0].tooManyReady&&bad.groups[0].tooManyRegistrations&&bad.results[6].routeUnsafe)
}
const d=ref.documents.at(-1),v=structuredClone(d.printed);v.lines[2].amount='-30,000'
assert.equal(parseAmount(v.lines[2].amount).value,d.normalized.lines[2].amount)
assert.deepEqual(printedScore(referenceHash,d.source_sha256,v).misses,['lines[2].amount'])
assert.throws(()=>printedScore('invalid',d.source_sha256,v))
console.log('Verified frozen labels, 462 cells (392 populated, 354 critical), 388 planned jobs, both intake orders and duplicate safeguards.')
