import fs from 'node:fs'
import assert from 'node:assert/strict'
import {isDeepStrictEqual as same} from 'node:util'
import {Pipeline} from './baseline/src/pipeline.ts'
import {readPdf,classifyTextLayer} from './baseline/src/pdf.ts'
import {duplicateKey,similarKey} from './baseline/src/duplicates.ts'
import {EXTRACTION_SCHEMA,validate} from './baseline/src/extraction/schema.ts'
import {toDraft} from './baseline/src/convert.ts'
import {normCompanyName,normRegistrationNumber,normInvoiceNumber,normKey} from './baseline/src/normalise.ts'
import {trialOrder,expectations,printedScore,referenceHash,bytes} from './InvoiceOps-frozen-v1/policies.mjs'
import {dir,plan,jobs,has,get} from './paths.mjs'
import {Store} from './baseline/src/db.ts'
const current=process.argv.includes('--delivery')
const refs=JSON.parse(bytes('reference/frozen.json')).documents, master=JSON.parse(fs.readFileSync('master.json'))
const meta=new Map(),documents=new Map(refs.map(d=>[d.source_sha256,d]))
for(const d of refs){
 const pdf=d.file.endsWith('.pdf')?await readPdf(bytes('reference/originals/'+d.file)):null
 if(pdf)assert(pdf.ok)
 const text=pdf&&classifyTextLayer(pdf.text).isText?pdf.text:null
 meta.set(d.source_sha256,{kind:pdf?text?'text_pdf':'scan_pdf':'image',text_layer:text,pdf_marks:JSON.stringify(pdf?.marks||[]),pages:d.pages})
}
const acct={partners:async()=>master.partners,taxCodes:async()=>master.taxCodes,invoices:async()=>[]}
const readj=j=>has(j.seq+'.json')?get(j.seq+'.json'):null
function getReading(batch){
 if(!batch.length||batch.some(j=>!readj(j)))return null
 // Job was interrupted at the user's request, before a model result.
 if(batch.some(j=>j.seq===222&&j.provider==='qwen3-vl:4b'&&readj(j).failure==='RuntimeError'))return null
 const responses=batch.map(readj)
 assert(responses.every(r=>r.referenceHash===referenceHash))
 const input={seq:batch.map(j=>j.seq),ms:responses.reduce((n,v)=>n+(v.durationMs||0),0),usd:responses.reduce((n,v)=>n+(v.cost?.usd??0),0),input:responses.reduce((n,v)=>n+(v.cost?.input??v.usage?.prompt_eval_count??0),0),output:responses.reduce((n,v)=>n+(v.cost?.output??v.usage?.eval_count??0),0),reasoning:responses.reduce((n,v)=>n+(v.cost?.reasoning??0),0)}
 try{
  const all=responses.map(r=>JSON.parse(r.rawText))
  for(const v of all)assert(!validate(v,EXTRACTION_SCHEMA).length)
  const a=structuredClone(all[0])
  if(all.length>1){
   for(const k of ['lines','tax_rows','handwriting','unclear_fields'])a[k]=all.flatMap(v=>v[k])
   for(const k of ['issue_date','due_date','currency','headline_total','subtotal','total','supplier_name','invoice_number','registration_number'])a[k]=all.find(v=>v[k]!=null)?.[k]??null
   a.page_count_seen=all.length
  }
  return {...input,reading:a}
 }catch{return {...input,reading:null}}
}
function flat(v){
 if(!v)return null
 const d=toDraft(v)
 return {supplier:normCompanyName(v.supplier_name||''),registration:normRegistrationNumber(v.registration_number||''),invoice:normInvoiceNumber(v.invoice_number||''),issue:d.issueDate.value,due:d.dueDate.value,currency:d.currency,headline:d.headlineTotal.value,subtotal:d.subtotal.value,total:d.total.value,lines:d.lines.map(l=>[l.quantity.value,l.unitPrice.value,l.amount.value,l.taxRate]),tax:d.taxRows.map(t=>[t.rate,t.base.value,t.tax.value]),pages:v.page_count_seen,isInvoice:v.is_invoice}
}
function correct(d){
 const n=d.normalized
 return {partner_code:n.partner_code,invoice_number:n.invoice_number,issue_date:n.issue_date,due_date:n.due_date,currency:n.currency,subtotal:n.subtotal,tax_amount:n.tax_amount,total_amount:n.total,lines:n.lines.map(({description,quantity,unit,unit_price,amount,tax_code})=>({description,quantity,unit,unit_price,amount,tax_code}))}
}
function normalizePayload(p){
 if(!p)return null
 return {...p,lines:p.lines.map(l=>({...l,description:normKey(l.description),unit:normKey(l.unit)}))}
}
function details(d,r){
 const n=d.normalized
 const expected={supplier:normCompanyName(d.printed.supplier_name),registration:n.registration_number,invoice:n.invoice_number,issue:n.issue_date,due:n.due_date,currency:n.currency,headline:n.headline_total,subtotal:n.subtotal,total:n.total,lines:n.lines.map(l=>[l.quantity,l.unit_price,l.amount,l.effective_tax_rate_pct]),tax:n.tax_rows.map(t=>[t.rate,t.base,t.tax]),pages:d.pages,isInvoice:true}
 const flatReading=flat(r.reading)
 const errors=Object.keys(expected).filter(k=>!same(expected[k],flatReading?.[k]))
 if(r.partner!==n.partner_code)errors.push('partner')
 const score=printedScore(referenceHash,r.source,r.reading)
 const rowExact=d.printed.lines.filter((l,i)=>!score.misses.some(m=>m.startsWith('lines['+i+'].'))).length
 const exactPayload=!!r.payload&&same(normalizePayload(r.payload),normalizePayload(correct(d)))
 return {...r,score,errors,exactPayload,flatReading,rowExact,rowsExpected:d.printed.lines.length,rowsSeen:r.reading?.lines?.length??0,marks:r.reading?.handwriting??[],marksExpected:d.marks.length}
}
const out=[],strategies=[]
for(const [mode,round] of [['original',1],['standard',1],['standard',2],['standard',3],['larger',1],['pdf',1]]){
 for(const rev of [false,true]){
 const intake=trialOrder(rev).filter(h=>mode!=='pdf'||documents.get(h).file.endsWith('.pdf'))
 const rows=expectations(intake)
 const byEngine=new Map()
 for(const engine of plan.strategies.single){
  const batch=jobs.filter(j=>j.input===mode&&j.replicate===round&&j.provider===engine&&j.purpose!=='conditional-second-look')
  if(!batch.length)continue
  const db=[],versions=new Map(),index=new Map()
  const store=current?new Store(':memory:'):{document:id=>db.find(x=>x.id===id),documents:()=>db,latestVersion:id=>versions.get(id),versions:id=>[versions.get(id)]}
  const queued=[]
  const pipe=new Pipeline(store,null,acct,{dataDir:'offline-evaluation-db'})
  for(const [k,e] of rows.entries()){
   const source=e.source,d=documents.get(source),id=k+1
   if(current)assert.equal(store.insertDocument({fingerprint:source,file_name:d.file,media_type:'application/octet-stream',size:bytes('reference/originals/'+d.file).length,stored_path:d.file}),id)
   const subset=batch.filter(j=>j.source===source)
   const call=getReading(subset)
   if(!call)continue
   const {reading}=call
   const doc={...meta.get(source),id,status:'processing',extracted_at:String(id).padStart(3,'0'),file_name:d.file,second_look_done:1}
   let evaluation={status:'failed',issues:[],partnerCode:null,payload:null}
   if(reading){
    if(current){
     store.updateDocument(id,{...meta.get(source),status:'processing',extracted_at:doc.extracted_at,second_look_done:1})
     store.addVersion({document_id:id,source:'model',model_output:JSON.stringify(reading),draft:toDraft(reading),model:engine,input_tokens:null,output_tokens:null,duration_ms:null,reason:null,changes:null})
     await pipe.evaluate(id,{persist:true,allowSecondLook:false})
    }
    db.push(doc)
    const draft=toDraft(reading)
    versions.set(id,{source:'model',model_output:JSON.stringify(reading),draft:JSON.stringify(draft)})
    evaluation=await pipe.evaluate(id,{persist:false,allowSecondLook:false})
    assert(!evaluation.issues.some(i=>i.code==='ACCOUNTING_UNREACHABLE'))
    doc.status=evaluation.status
    doc.duplicate_key=duplicateKey(draft,evaluation.partnerCode)
    doc.similar_key=similarKey(draft,evaluation.partnerCode)
   }
   if(current&&!reading)store.setStatus(id,'failed','No usable extraction')
   queued.push({id,d,source,call,e,evaluation})
  }
  for(const x of queued){
   const {id,d,source,call,e}=x
   const evaluation=current&&call.reading?await pipe.evaluate(id,{persist:false,allowSecondLook:false}):x.evaluation
   assert(!evaluation.issues.some(i=>i.code==='ACCOUNTING_UNREACHABLE'))
   const {status,issues,partnerCode,payload}=evaluation
   const duplicateID=issues.find(i=>i.code==='DUPLICATE_OF_DOCUMENT')?.message?.match(/document #(\d+)/)?.[1]
   const linked=duplicateID?documents.get(rows[Number(duplicateID)-1].source).id:null
   const rec=details(d,{...call,id:d.id,linked,source,engine,mode,round,rev,kind:d.kind,pages:d.pages,expected:e.status,status,issues:issues.map(i=>i.code),areas:issues.map(i=>i.area).filter(Boolean),partner:partnerCode,payload})
   out.push(rec);index.set(source,rec)
  }
  if(current)store.close()
  byEngine.set(engine,index)
 }
 for(const [policy,pairs] of [['single',plan.strategies.single.map(e=>[e,null])],['dual',plan.strategies.dual],['selective',plan.strategies.selective]]){
  for(const [a,b] of pairs){
   const A=byEngine.get(a),B=byEngine.get(b)
   if(!A||A.size!==rows.length||b&&(!B||B.size!==rows.length))continue
   for(const {source} of rows){
    const p=A.get(source),q=B?.get(source)
    const requested=p.status==='ready'?(p.kind!=='text PDF'||p.pages>1):p.status==='held'&&(p.areas.includes('arithmetic')||p.issues.some(c=>['HANDWRITING','UNCLEAR_FIELD','PDF_MARKS'].includes(c)))
    const verify=policy==='dual'||policy==='selective'&&requested
    const veto=verify&&p.status==='ready'&&(q.status!=='ready'||!same(p.flatReading,q.flatReading)||!same(normalizePayload(p.payload),normalizePayload(q.payload)))
    const status=veto?'held':p.status
    const badData=!!p.errors.length||!p.exactPayload
    const unsafe=status==='ready'&&(p.expected!=='ready'||badData)
    const unnecessary=status==='held'&&p.expected==='ready'&&!badData
    strategies.push({mode,round,rev,policy,a,b,id:p.id,expected:p.expected,status,unsafe,unnecessary,lost:p.expected==='ready'&&status!=='ready',falseDuplicate:status==='duplicate'&&p.expected!=='duplicate',missedDuplicate:status!=='duplicate'&&p.expected==='duplicate',verify,veto,baseMs:p.ms,baseUsd:p.usd,extraMs:verify?q.ms:0,extraUsd:verify?q.usd:0,input:p.input+(verify?q.input:0),output:p.output+(verify?q.output:0),payload:status==='ready'?p.payload:null,primaryErrors:p.errors,secondaryErrors:verify?q.errors:null})
   }
  }
 }
 }
}
fs.mkdirSync('analysis',{recursive:true})
fs.writeFileSync('analysis/observations.json',JSON.stringify(out))
fs.writeFileSync('analysis/policies.json',JSON.stringify(strategies))
console.log('Scored document readings and scenarios including order replays',out.length,strategies.length)
