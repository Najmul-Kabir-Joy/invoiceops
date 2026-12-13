'use strict'
const el=id=>document.getElementById(id)
const key='invoiceops-supplement-v1'
let log=[],state='ready',elapsed=0,start,first
try{log=JSON.parse(localStorage.getItem(key)||'[]')}catch{}
function add(p,t,s){const e=document.createElement(t);if(s)e.textContent=s;p.append(e);return e}
function refresh(){
 const done=log.length>=CASES.length
 el('task').hidden=state!=='active'
 el('start').textContent=state==='paused'?'Resume':'Begin'
 el('start').disabled=state==='active'||done
 el('pause').disabled=state!=='active'
 el('save').disabled=!log.length
 el('progress').textContent=log.length+' of '+CASES.length+' saved'
 if(done)el('notice').textContent='Study complete. Export the log.'
}
function pause(){if(state!=='active')return;elapsed+=performance.now()-start;state='paused';refresh()}
el('start').onclick=()=>{
 if(state==='ready'){
  const x=CASES[log.length]
  const source=el('source'),panel=el('readings')
  panel.replaceChildren();source.replaceChildren()
  const url='../../../../invoices/'+encodeURIComponent(x.file)
  const link=add(source,'a','Open original');link.href=url;link.target='_blank';link.rel='noopener'
  if(x.file.endsWith('.pdf')){const pdf=add(source,'object');pdf.type='application/pdf';pdf.data=url}
  else{const img=add(source,'img');img.src=url;img.alt='Invoice to check'}
  el('route').textContent='Proposed outcome · '+x.status
  for(const [name,a] of [['Reading 1',x.primary],['Reading 2',x.second]]){
   if(!a)continue
   add(panel,'h3',name);add(panel,'p',a.issues.join(', '));add(panel,'pre',a.reading?JSON.stringify(a.reading,null,2):'No usable reading')
  }
  for(const id of ['checked','changed','pages','notes','reason','decision'])el(id).value=''
  source.scrollTop=0;panel.parentElement.scrollTop=0
  elapsed=0;first=new Date().toISOString()
 }
 start=performance.now();state='active';refresh()
}
el('pause').onclick=pause
el('finish').onclick=()=>{
 if(state!=='active')return
 if(!el('decision').value||[...document.querySelectorAll('input')].some(e=>!e.validity.valid)){
  el('notice').textContent='Select an outcome and complete all four counts.';return
 }
 elapsed+=performance.now()-start
 const entry={session:CASES[log.length].session,order:log.length+1,start:first,end:new Date().toISOString(),activeSeconds:elapsed/1000}
 for(const id of ['checked','changed','pages','notes','reason','decision'])entry[id]=el(id).value
 log.push(entry);state='ready'
 try{localStorage.setItem(key,JSON.stringify(log));el('notice').textContent='Saved locally.'}catch{el('notice').textContent='Export before closing. Browser storage unavailable.'}
 refresh()
}
el('save').onclick=()=>{
 const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([JSON.stringify(log,null,2)],{type:'application/json'}));a.download='invoiceops-review-time.json';a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1000)
}
refresh()
