"""Metrics derived only from the saved observations. No model or posting clients."""
import itertools as it,collections as c,json,csv,unicodedata,statistics as st
from pathlib import Path
from baseline import accounting_api as api
load=lambda p:json.loads(Path(p).read_text())
out=Path('analysis/tables')
def load_csv(k):return list(csv.DictReader((out/(k+'.csv')).open()))
def save(k,rows):
 if not rows:return
 with (out/(k+'.csv')).open('w',newline='') as f:
  w=csv.DictWriter(f,fieldnames=rows[0].keys())
  w.writeheader();w.writerows(rows)
def group(rows,fields):
 g=c.defaultdict(list)
 for r in rows:g[tuple(r[f] for f in fields)].append(r)
 return g
def fold(x):return ''.join(unicodedata.normalize('NFKC',x).split()) if type(x)==str else x
plan=load('InvoiceOps-frozen-v1/run-manifest.json')
ref={r['id']:r for r in load('InvoiceOps-frozen-v1/reference/frozen.json')['documents']}
reads=load('analysis/observations.json')
by={(v['engine'],v['mode'],v['round'],v['id'],v['rev']):v for v in reads}
attempts={int(r['seq']):r for r in load_csv('attempts')}
ops=[int(i) for i,a in attempts.items() if a['purpose']=='conditional-second-look']
def price(s):
 a=attempts[s]
 if a['reader'] not in plan['standardUsdPerMillionInOut']:return 0
 if not a['tokens_in']:return None
 ip,op=plan['standardUsdPerMillionInOut'][a['reader']]
 return (int(a['tokens_in'])*ip+int(a['tokens_out'])*op)/1e6
def bad(r):return bool(r['errors'] or not r['exactPayload'])
diff=[];dense=[];costs=[];dups=[];pairs=[];normalized=[];workload=[]
for v in reads:
 if v['rev']:continue
 doc=ref[v['id']];p=doc['printed'];n=doc['normalized'];r=v['reading'] or {}
 idx={k:v[k] for k in ('engine','mode','round','id')}
 idx['jobs']='+'.join(map(str,v['seq']))
 def compare(field,exp,got):
  if exp==got:return
  idx2=dict(idx,field=field,reference=json.dumps(exp,ensure_ascii=False),actual=json.dumps(got,ensure_ascii=False),folded_equal=fold(exp)==fold(got))
  diff.append(idx2)
 for name,val in p.items():
  if name in ('lines','tax_rows'):
   rows=r.get(name,[])
   for i in range(max(len(val),len(rows))):
    if i>=len(val):compare(name+'['+str(i)+']',None,rows[i]);continue
    if i>=len(rows):compare(name+'['+str(i)+']',val[i],None);continue
    for k,x in val[i].items():compare(name+'['+str(i)+'].'+k,x,rows[i].get(k))
  else:compare(name,val,r.get(name))
 if v['id']=='02':
  misses=v['score']['misses'];good=[not any(k.startswith('lines['+str(i)+'].') for k in misses) for i in range(len(p['lines']))]
  assert sum(good)==v['rowExact']
  dense.append(dict(**idx,seen_pages=r.get('page_count_seen'),rows_seen=v['rowsSeen'],page1_hits=sum(good[:23]),page1_rows=23,page2_hits=sum(good[23:]),page2_rows=3,extra_rows=max(0,v['rowsSeen']-len(good)),printed_hits=v['score']['foldedHits'],cells=v['score']['cells'],critical_hits=v['score']['criticalHits'],critical_cells=v['score']['criticalCells'],proposed=v['status'],seconds=v['ms']/1000,unit_misses=sum(x.endswith('.unit') for x in misses)))
 payload=v['payload'] or {}
 payload_lines=payload.get('lines',[])
 f=lambda row:{k:fold(row.get(k)) for k in ('description','unit','quantity','unit_price','amount','tax_code')}
 linehits=sum(i<len(payload_lines) and f(l)==f(payload_lines[i]) for i,l in enumerate(n['lines']))
 missing_units=sum(i<len(payload_lines) and fold(l['unit'])!=fold(payload_lines[i].get('unit')) for i,l in enumerate(n['lines']))
 normalized.append(dict(**idx,payload_available=bool(payload),exact_payload=v['exactPayload'],line_matches=linehits,line_count=len(n['lines']),payload_unit_errors=missing_units if payload else None,issue_date_correct=payload.get('issue_date')==n['issue_date'],due_date_correct=payload.get('due_date')==n['due_date'],status=v['status'],unsafe_ready=v['status']=='ready' and (v['expected']!='ready' or bad(v)),shape_business_pass=not bool(api._check_shape(payload) or api._check_business_rules(payload)) if payload else None))
save('discrepancies',diff);save('dense',dense);save('payload-audit',normalized)
pol=load('analysis/policies.json')
keys=['mode','round','rev','policy','a','b']
for key,grouped in group(pol,keys).items():
 mode,rnd,rev,strategy,a,b=key
 label=dict(zip(keys,key))
 if mode=='original':label['policy']='operational'
 reader=lambda e,i:by[(e,mode,rnd,i,rev)]
 sub=[x for x in grouped if x['id'] in ('01','07')]
 if len(sub)==2:
  u,w=sub
  dups.append(dict(**label,first=u['id'],first_outcome=u['status'],second=w['id'],second_outcome=w['status'],duplicate_points_to=reader(a,w['id'])['linked'],correct_link=reader(a,w['id'])['linked']==u['id'] and w['status']=='duplicate',both_blocked=all(x['status']!='ready' for x in sub),both_ready=all(x['status']=='ready' for x in sub),registration='unobserved'))
 if rev:continue
 sub=[r for r in grouped if r['verify']]
 first=[reader(a,r['id']) for r in grouped]
 second=[reader(b,r['id']) for r in sub]
 s1=[s for r in first for s in r['seq']]
 s2=ops if mode=='original' else [s for r in second for s in r['seq']]
 s=s1+s2
 def total(k,seq):
  return sum(int(attempts[i][k]) for i in seq if attempts[i][k]!='')
 paid=sum(float(attempts[i]['api_usd'] or 0) for i in s)
 cold=sum(price(i) or 0 for i in s)
 pg=sum(r['pages'] for r in first)
 extra=sum(float(attempts[i]['api_usd'] or 0) for i in s2)
 metered=[k for k in s if attempts[k]['tokens_in']!='']
 def med(ms):return st.median(ms) if ms else None
 total_ms=[r['baseMs']+r['extraMs'] for r in grouped] if mode!='original' else [float(r['service_ms']) for r in load_csv('invoices') if r['mode']=='original']
 costs.append(dict(**label,n=len(first),pages=pg,first_jobs=len(s1),secondary_jobs=len(s2),metered_jobs=len(metered),jobs_no_usage=sum(attempts[i]['tokens_in']=='' and not attempts[i]['reader'].startswith('yomi') for i in s),input_known=total('tokens_in',s) if metered else None,output_known=total('tokens_out',s) if metered else None,secondary_input_known=total('tokens_in',s2),secondary_output_known=total('tokens_out',s2),reasoning_known=total('reasoning',s) if any(attempts[i]['reasoning'] for i in s) else None,api_usd=paid,additional_verification_usd=extra,no_cache_usd=cold,median_serial_s=med(total_ms)/1000,**{'monthly_no_cache_'+str(p):cold*1000*p/pg for p in [1,3,5,10]}))
 elig=sum(r['status']=='ready' for r in grouped)
 workload.append(dict(**label,documents=len(first),pages=pg,ready_confirmations=elig,holds=sum(r['status']=='held' for r in grouped),duplicates=sum(r['status']=='duplicate' for r in grouped),failed=sum(r['status']=='failed' for r in grouped),flagged_documents=sum(r['status']!='ready' for r in grouped),extra_verifications=len(sub) if mode!='original' else len(ops),proposed_incorrect=sum(r['unsafe'] for r in grouped),vetoes=sum(r['veto'] for r in grouped),active_human_seconds='unobserved',actual_human_edits='unobserved'))
 if not b:continue
 tuples=[(reader(a,z['id']),reader(b,z['id'])) for z in sub]
 hit=lambda r:r['score']['foldedHits'];ec=lambda r:r['score']['criticalCells']-r['score']['criticalHits']
 pairs.append(dict(**label,verified=len(sub),primary_more_print_hits=sum(hit(x)>hit(y) for x,y in tuples),tied_hits=sum(hit(x)==hit(y) for x,y in tuples),secondary_more_print_hits=sum(hit(x)<hit(y) for x,y in tuples),primary_fewer_critical_errors=sum(ec(x)<ec(y) for x,y in tuples),secondary_fewer_critical_errors=sum(ec(x)>ec(y) for x,y in tuples),both_miss_same_cell=sum(len(set(x['score']['misses'])&set(y['score']['misses'])) for x,y in tuples),both_unsafe=sum(x['status']==y['status']=='ready' and bad(x) and bad(y) for x,y in tuples),vetoes=sum(z['veto'] for z in sub),avoided_unsafe=sum(z['veto'] and (bad(reader(a,z['id'])) or z['expected']!='ready') for z in sub),new_unnecessary=sum(z['veto'] and z['unnecessary'] for z in sub)))
save('duplicate-orders',dups);save('verification',pairs);save('usage',costs);save('review-burden',workload)
completed=[]
for name,planned in plan['plannedMax'].items():
 z=[r for r in attempts.values() if r['reader']==name]
 hosted=name in plan['standardUsdPerMillionInOut']
 completed.append(dict(reader=name,planned_max=planned,attempted=len(z),successful_responses=sum(r['valid']=='True' for r in z),inputs=sum(int(r['tokens_in'] or 0) for r in z) if not name.startswith('yomi') else None,outputs=sum(int(r['tokens_out'] or 0) for r in z) if not name.startswith('yomi') else None,reasoning=sum(int(r['reasoning'] or 0) for r in z) if hosted else None,no_token_record=sum(not r['tokens_in'] for r in z),seconds=sum(int(r['elapsed_ms']) for r in z)/1000,fees=sum(float(r['api_usd'] or 0) for r in z),unpriced_reserve=sum(float(r['unpriced_reserve']) for r in z)))
save('coverage',completed)
print(len(diff),'field exceptions,',len(dups),'pair checks,',len(costs),'usage rows')
