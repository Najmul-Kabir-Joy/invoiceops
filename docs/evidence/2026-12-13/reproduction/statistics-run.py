"""Offline aggregation. Run after replay.mjs. No registration or inference endpoints."""
from pathlib import Path
import collections as c, json,hashlib,csv,statistics as s,sys,unicodedata as uc,itertools,math
from baseline import accounting_api as api
data=Path('InvoiceOps-frozen-v1')
evidence=Path('baseline/docs/evidence/2026-12-13-seven')
analysis=Path('analysis')
reports=analysis/'tables'
reports.mkdir(exist_ok=True)
def read(p):return json.loads(p.read_text())
def sha(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def csvout(name,rows):
 if not rows:return
 with (reports/(name+'.csv')).open('w',newline='') as f:
  w=csv.DictWriter(f,fieldnames=list(rows[0]));w.writeheader();w.writerows(rows)
def group_by(rows,keys):
 g=c.defaultdict(list)
 for row in rows:g[tuple(row[k] for k in keys)].append(row)
 return g
def label(key,keys):return dict(zip(keys,key))
def pct(n,d):return round(100*n/d,4) if d else None
def clean(s):return ''.join(uc.normalize('NFKC',s or '').split())
def distance(x,y):
 a=list(range(len(y)+1))
 for i,p in enumerate(x):
  b=[i+1]
  for j,q in enumerate(y):b.append(min(b[j]+1,a[j+1]+1,a[j]+(p!=q)))
  a=b
 return a[-1]
plan=read(data/'run-manifest.json')
ref=read(data/'reference/frozen.json')
refhash=sha(data/'reference/frozen.json')
assert plan['reference']['sha256']==refhash
assert refhash=='23bff7315dcc16b54342adb25392d9da5e70c382fb049498e7197be69d30b824'
sources={d['source_sha256']:d for d in ref['documents']}
refs={d['id']:d for d in sources.values()}
reads=read(analysis/'observations.json')
pol=read(analysis/'policies.json')
jobs={j['seq']:j for j in plan['scheduled']}
records={};at=[]
for seq,j in jobs.items():
 start=evidence/(str(seq)+'.start')
 f=evidence/(str(seq)+'.json')
 if not start.exists() or not f.exists():continue
 r=read(f);records[seq]=r
 assert read(start)['referenceHash']==r['referenceHash']==refhash
 bill=r.get('cost') or {}
 local=r.get('usage') or {}
 inp=bill.get('input',local.get('prompt_eval_count'));out=bill.get('output',local.get('eval_count'))
 model=j['provider']
 if bill:
  ri,ro=plan['standardUsdPerMillionInOut'][model]
  mult=.1 if model in ('gemini-3.8-flash','gpt-6-luna') else .05
  read_cache=bill['cached'];write=bill['write'];long=bill['long']
  fee=(ri*(inp-read_cache-write+mult*read_cache+1.25*(write-long)+2.5*long)+ro*out)/1e6
  assert abs(fee-bill['usd'])<1e-10
 at.append(dict(seq=seq,stage=j['stage'],source_id=sources[j['source']]['id'],source_sha256=j['source'],reference_sha256=refhash,reader=model,version=r.get('model'),kind=j['kind'],pages=j['pages'],input=j['input'],round=j['replicate'],purpose=j['purpose'],started_utc=read(start)['time'],valid=r.get('valid'),http=r.get('http'),elapsed_ms=r.get('durationMs'),tokens_in=inp,tokens_out=out,cache_read=bill.get('cached'),cache_write=bill.get('write'),long_write=bill.get('long'),reasoning=bill.get('reasoning'),api_usd=bill.get('usd',0 if model not in plan['standardUsdPerMillionInOut'] else None),guard_usd=bill.get('upper'),render_ms=r.get('renderMs'),ocr_inference_ms=r.get('inferenceMs'),ocr_mapper_ms=r.get('mapMs'),ollama_load_ms=round(local.get('load_duration',0)/1e6,3) if local else None,record_sha256=sha(f)))
assert len([v for v in at if v['reader'] in plan['standardUsdPerMillionInOut']])<=284
assert len([v for v in at if v['reader'] not in plan['standardUsdPerMillionInOut']])<=104
for a in at:
 a['unpriced_reserve']=read(evidence/(str(a['seq'])+'.start'))['reserved'] if a['api_usd'] is None else 0
 a['failure']=records[a['seq']].get('failure') or ('HTTP '+str(a['http']) if a['http'] and int(a['http'])!=200 else None)
 if a['seq']==222:a['failure']='user cancelled, excluded from quality metrics'
 a['termination']=(records[a['seq']].get('usage') or {}).get('done_reason')
assert sum((v['guard_usd'] or 0)+v['unpriced_reserve'] for v in at)<=15
csvout('attempts',at)
def readable_marks(v):
 exp=refs[v['id']]['marks'];pred=v['marks']
 a=[clean(h['text_raw']) for h in exp];b=[clean(h['text']) for h in pred]
 full=sum((c.Counter(a)&c.Counter(b)).values())
 return dict(reference_marks=len(a),predicted_marks=len(b),literal_mark_hits=full,marks_detected=int(bool(a) and bool(b)),false_mark_documents=int(not a and bool(b)),missed_mark_documents=int(bool(a) and not b),expected_chars=len(''.join(a)),edits=distance(''.join(a),''.join(b)),all_note_text_in_order=int(bool(a) and ''.join(a)==''.join(b)))
def fields(v):
 sc=v['score']
 return dict(cells=sc['cells'],raw=sc['rawHits'],folded=sc['foldedHits'],expected_populated=sc['populated'],populated_hits=sc['populatedHits'],critical=sc['criticalCells'],critical_hits=sc['criticalHits'],extra_cells=sc['extraCells'],exact_invoices=int(sc['cells']==sc['foldedHits']),doc_normalized_errors=int(bool(v['errors'])),doc_critical_print_errors=int(sc['criticalHits']!=sc['criticalCells']),page_count_correct=int((v['reading'] or {}).get('page_count_seen')==v['pages']),lines_expected=v['rowsExpected'],lines_seen=v['rowsSeen'],correct_rows=v['rowExact'],missing_rows=max(v['rowsExpected']-v['rowsSeen'],0),extra_rows=max(v['rowsSeen']-v['rowsExpected'],0))
def actual(v):
 assert not v['rev']
 seq=v['seq'][0];extra=0;ms=v['ms'];inp=v['input'];out=v['output'];timing=None
 if v['mode']=='original':
  final=evidence/(str(seq)+'.end')
  if final.exists():timing=read(final)['ms']
  if seq+1 in records:
   r=records[seq+1];extra=r['cost']['usd'];ms+=r['durationMs'];inp+=r['cost']['input'];out+=r['cost']['output']
 cost_unknown=any(records[s].get('cost') is None for s in v['seq']) and v['engine'] in plan['standardUsdPerMillionInOut']
 tokens_unknown=cost_unknown or v['engine'].startswith('yomitoku') or any(not records[s].get('usage') for s in v['seq'] if v['engine'].startswith('qwen'))
 return dict(cost_unknown=int(cost_unknown),first_request_ms=v['ms'],service_ms=ms,baseline_wall_ms=timing,primary_usd=None if cost_unknown else v['usd'],second_look_usd=extra,api_usd=None if cost_unknown else v['usd']+extra,input_tokens=inp if not tokens_unknown else None,output_tokens=out if not tokens_unknown else None)
bydoc=[];markrows=[]
for v in reads:
 if v['rev']:continue
 ids={k:v[k] for k in ['engine','mode','round','id','kind','pages']}
 doc=dict(**ids,job_ids=' '.join(map(str,v['seq'])),status=v['status'],expected=v['expected'],issues='|'.join(v['issues']),**fields(v),**readable_marks(v),**actual(v),duplicate_link=v['linked'],unsafe_ready=int(v['status']=='ready' and (v['expected']!='ready' or bool(v['errors']) or not v['exactPayload'])),shape_business_accept=not bool(api._check_shape(v['payload']) or api._check_business_rules(v['payload'])) if v['status']=='ready' else None,print_mismatches='|'.join(v['score']['misses']),normalized_mismatches='|'.join(v['errors']),valid=int(v['reading'] is not None),payload_exact=v['exactPayload'])
 bydoc.append(doc)
 if v['marks'] or v['marksExpected']:
  markrows.append(dict(**ids,expected_notes=json.dumps(refs[v['id']]['marks'],ensure_ascii=False),read_notes=json.dumps(v['marks'],ensure_ascii=False),**readable_marks(v)))
csvout('invoices',bydoc);csvout('note-readings',markrows)
keys=['engine','mode','round']
def times(rows):
 t=[r['service_ms'] for r in rows];n=len(rows);pg=sum(r['pages'] for r in rows)
 cost=sum(r['api_usd'] or 0 for r in rows)
 def total(k):return sum(r[k] for r in rows) if all(r[k]!=None for r in rows) else None
 return dict(unpriced_attempts=total('cost_unknown'),n=n,pages_total=pg,median_ms=s.median(t),mean_ms=round(s.mean(t),2),min_ms=min(t),max_ms=max(t),total_sec=sum(t)/1000,input_tokens=total('input_tokens'),output_tokens=total('output_tokens'),api_usd=cost,usd_per_page=cost/pg,usd_per_invoice=cost/n,second_look_usd=total('second_look_usd'))
csvout('latency',[dict(**label(k,keys+['kind','pages']),**times(z)) for k,z in group_by(bydoc,keys+['kind','pages']).items()])
agg=[]
for key,rows in group_by(bydoc,keys).items():
 vals={k:sum(r[k] for r in rows) for k in [*fields(reads[0]),*readable_marks(reads[0]),'valid']}
 z=dict(**label(key,keys),**times(rows),**vals)
 z.update(raw_pct=pct(z['raw'],z['cells']),folded_pct=pct(z['folded'],z['cells']),critical_pct=pct(z['critical_hits'],z['critical']),populated_pct=pct(z['populated_hits'],z['expected_populated']),macro_pct=round(s.mean(100*r['folded']/r['cells'] for r in rows),4),note_detection_recall_pct=pct(z['marks_detected'],z['marks_detected']+z['missed_mark_documents']),note_detection_precision_pct=pct(z['marks_detected'],z['marks_detected']+z['false_mark_documents']),note_cer_pct=pct(z['edits'],z['expected_chars']))
 agg.append(z)
csvout('accuracy',agg)
policyKeys=['mode','round','rev','policy','a','b']
decisions=[];summary=[];projections=[]
for key,rows in group_by(pol,policyKeys).items():
 params=label(key,policyKeys)
 seen=set();fees=0;extra=0;serial=[];parallel=[];passed=0;unsafe_accepted=0
 for r in rows:
  payload=r['payload'];possible=None
  if payload:
   pair=payload['partner_code'],payload['invoice_number']
   error=api._check_shape(payload) or (pair in seen) or api._check_business_rules(payload)
   possible=not error
   if possible:seen.add(pair);passed+=1;unsafe_accepted+=int(r['unsafe'])
  decisions.append(dict(**{**params,'policy':'operational' if params['mode']=='original' else params['policy']},id=r['id'],expected=r['expected'],status=r['status'],unsafe=r['unsafe'],unnecessary=r['unnecessary'],lost=r['lost'],eligibility_check_accepts=possible,verify=r['verify'] if params['mode']!='original' else any(x['purpose']=='conditional-second-look' and x['source_id']==r['id'] for x in at),veto=r['veto'],primary_errors='|'.join(r['primaryErrors']),secondary_errors='|'.join(r['secondaryErrors'] or []),actual_registration='unobserved'))
  fees+=r['baseUsd'];extra+=r['extraUsd'];serial.append(r['baseMs']+r['extraMs']);parallel.append(max(r['baseMs'],r['extraMs']))
 n=len(rows)
 def count(k):return sum(bool(r[k]) for r in rows)
 def tally(k,expected='status'):return sum(r[expected]==k for r in rows)
 if params['mode']=='original':
  extra=basefee=sum(x['api_usd'] for x in at if x['purpose']=='conditional-second-look')
  serial=[x['service_ms'] for x in bydoc if x['mode']=='original']
 total=fees+extra;pg=sum(refs[r['id']]['pages'] for r in rows)
 item=dict(**params,n=n,pages=pg,ready=tally('ready'),held=tally('held'),duplicate=tally('duplicate'),failed=tally('failed'),wrong_routes=sum(r['expected']!=r['status'] for r in rows),unsafe_ready=count('unsafe'),unsafe_over_ready_pct=pct(count('unsafe'),tally('ready')),unsafe_over_all_pct=pct(count('unsafe'),n),reference_nonready_escape_pct=pct(sum(r['status']=='ready' and r['expected']!='ready' for r in rows),n-tally('ready','expected')),unnecessary_holds=count('unnecessary'),unnecessary_hold_pct=pct(count('unnecessary'),tally('ready','expected')),lost_ready=count('lost'),missed_duplicate=count('missedDuplicate'),false_duplicate=count('falseDuplicate'),would_accept=passed,would_accept_unsafe=unsafe_accepted,actual_incorrect_registrations='unobserved',extra_hold=count('veto'),verified=count('verify'),primary_usd=fees,verification_usd=extra,total_usd=total,usd_per_page=total/pg,usd_per_invoice=total/n,serial_median_ms=s.median(serial),ideal_median_ms=s.median(parallel) if params['policy']=='dual' else None,serial_mean_ms=s.mean(serial),review_seconds='unobserved')
 if params['mode']=='original':
  item['verified']=sum(x['purpose']=='conditional-second-look' for x in at)
  item['policy']='operational'
 summary.append(item)
 if not params['rev'] and n==12 and params['mode'] in ['standard','larger'] and params['round']==1:
  for pages in (1,3,5,10):
   projections.append(dict(**params,avg_pages=pages,invoices=1000,sample_calls_secondary=count('verify'),sample_pages=pg,projection_basis='linear by observed workload page',projected_monthly_usd=total*1000*pages/pg,secondary_usd=extra*1000*pages/pg,additional_usd_5pct_retry=total*50*pages/pg,includes_human_compute_licensing=False))
csvout('strategies',summary);csvout('route-detail',decisions)
base=next((a for a in agg if a['mode']=='original' and a['n']==12),None)
if base:
 for pages in [1,3,5,10]:
  projections.append(dict(mode='original',round=1,rev=False,policy='operational',a=base['engine'],b=None,avg_pages=pages,invoices=1000,sample_calls_secondary=sum(int(x['purpose']=='conditional-second-look') for x in at),sample_pages=base['pages_total'],projection_basis='linear by observed workload page',projected_monthly_usd=base['api_usd']*1000*pages/base['pages_total'],secondary_usd=base['second_look_usd']*1000*pages/base['pages_total'],additional_usd_5pct_retry=base['api_usd']*50*pages/base['pages_total'],includes_human_compute_licensing=False))
csvout('monthly-from-live',projections)
pairs=[];bylabel={(z['engine'],z['mode'],z['round'],z['id']):z for z in bydoc}
for z in bydoc:
 if z['round']!=1 or z['mode'] not in ('pdf','standard'):continue
 w=bylabel.get((z['engine'],'larger',1,z['id']))
 if not w: continue
 row=dict(engine=z['engine'],id=z['id'],kind=z['kind'],contrast='larger minus '+z['mode'],meaning='digital render' if z['kind']=='text PDF' else 'interpolation')
 for metric in ['folded','critical_hits','correct_rows','literal_mark_hits','edits','service_ms','api_usd','input_tokens','output_tokens']:
  row[metric+'_change']=w[metric]-z[metric] if w[metric]!=None and z[metric]!=None else None
 row.update(base_status=z['status'],larger_status=w['status'])
 pairs.append(row)
csvout('resolution',pairs)
print(len(at),'jobs',len(bydoc),'invoice readings',len(summary),'strategy groups',len(projections),'forecasts')
