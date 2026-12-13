from pathlib import Path
import json,hashlib,itertools,statistics as st,collections as col,unicodedata,csv,runpy
from decimal import Decimal
root=Path('InvoiceOps-frozen-v1')
out=Path('analysis/tables')
d=Path('baseline/docs/evidence/2026-12-13-seven')
read=lambda p:json.loads(Path(p).read_text())
def save(name,rows):
 if not rows:return
 with (out/(name+'.csv')).open('w',newline='') as f:
  w=csv.DictWriter(f,fieldnames=rows[0].keys());w.writeheader();w.writerows(rows)
def fold(s):return ''.join(unicodedata.normalize('NFKC',s).split())
def idhash(obj):return hashlib.sha256(json.dumps(obj,sort_keys=True,ensure_ascii=False).encode()).hexdigest()[:16]
refs={r['id']:r for r in read(root/'reference/frozen.json')['documents']}
data=read('analysis/observations.json')
byid={(r['engine'],r['mode'],r['round'],r['id']):r for r in data if not r['rev']}
outOCR=[];blind={};index=[]
lines=runpy.run_path('map-ocr.py')['rows']
for key,row in byid.items():
 ref=refs[row['id']]
 if ref['marks'] or row['marks']:
  example={'invoice':row['id'],'transcription':row['marks']}
  name=idhash(example)
  blind[name]=example
  index.append(dict(item=name,reader=row['engine'],input=row['mode'],replicate=row['round'],id=row['id']))
 if not row['engine'].startswith('yomi'):continue
 pages=[pg for seq in row['seq'] for pg in read(d/f'{seq}.json').get('ocr',[])]
 raw=''.join(fold(''.join(z)) for pg in pages for z in lines(pg))
 cells=[v for k,v in ref['printed'].items() if k not in ['lines','tax_rows']]+[v for k in ('lines','tax_rows') for l in ref['printed'][k] for v in l.values()]
 cells=[v for v in cells if v is not None]
 marks=[m['text_raw'] for m in ref['marks']]
 outOCR.append(dict(mode=row['mode'],round=row['round'],id=row['id'],pages=len(pages),word_boxes=sum(len(pg['words']) for pg in pages),expected_nonblank=len(cells),raw_substring_matches=sum(fold(v) in raw for v in cells),mapped_nonblank_hits=row['score']['populatedHits'],mark_substring_hits=sum(fold(m) in raw for m in marks),mark_count=len(marks),mapped_marks=len(row['marks']),unmatched_text=' | '.join(m for m in marks if fold(m) not in raw)))
save('ocr-recognition',outOCR);save('note-key',index)
Path('analysis/blind-notes.json').write_text(json.dumps(dict(sorted(blind.items())),indent=2,ensure_ascii=False)+'\n')
agreed=[]
for k,r in byid.items():
 e,m,n,i=k
 if m!='standard' or n!=1:continue
 sample=[byid.get((e,m,j,i)) for j in range(1,4)]
 if not all(sample):continue
 def unique(field):return len(set(idhash(z[field]) for z in sample))
 agreed.append(dict(engine=e,id=i,unique_converted_readings=unique('flatReading'),unique_payloads=unique('payload'),unique_statuses=unique('status'),unique_notes=unique('marks'),min_printed_hits=min(z['score']['foldedHits'] for z in sample),max_printed_hits=max(z['score']['foldedHits'] for z in sample),failures=sum(z['reading'] is None for z in sample)))
save('repeatability',agreed)
op=[]
for k,v in byid.items():
 e,m,n,i=k
 if m!='original':continue
 seq=v['seq'][0];end=read(d/f'{seq}.end')
 op.append(dict(id=i,first=v['status'],operational=end['status'],expected=v['expected'],route_match=end['status']==v['expected'],payload_same=v['payload']==end['evaluation']['payload'],second_look=(d/f'{seq+1}.json').exists(),total_ms=end['ms'],issues=' | '.join(end['issues'])))
save('operational-control',op)
print(len(blind),'note sets,',len(outOCR),'OCR readings,',len(agreed),'three-pass comparisons.')
