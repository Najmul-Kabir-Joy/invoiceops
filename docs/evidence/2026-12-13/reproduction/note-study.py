import csv,json,hashlib
from pathlib import Path
root=Path('analysis')
cases=json.load(open(root/'blind-notes.json'))
index={}
def assign(keys,meaning,where,claim='none',certain=False):
 for k in keys.split():
  assert k not in index
  index[k]={'assessment':meaning,'location_evidence':where,'target_claim':claim,'unsupported_definite_target':certain}
assign('3c464b 1cd560','no interpretation','absent')
assign('11a39a 1a01f5 4e7077 53250f 6095dc 6a7b16 7a23c6 9bd936 ae579f cbbc1f e6b994 f8a750','receipt by accounting on 1/20','near addressee')
assign('3fa3c7','receipt by accounting on 1/20','above rather than beside addressee')
assign('308724 64ae07 c642c2 dddfe4','receipt, 1/20 and accounting present as separate fragments','near addressee')
assign('02fddc 050a9a 20e41b 547a29 5c13d8 5ec04f 92da5d c3879a c6e99c','urgent and change to 3/15','addressee and bank line','payment date hypothesis')
assign('153eeb 2ad551 37f697','urgent and change to 3/15','addressee and bank line','no specific field')
assign('20284d 591522 89e70e ee345d','urgency and 3/15 absent','bank line only','bank number hypothesis')
assign('d3e244','urgent only, misses 3/15','addressee and bank line','bank number hypothesis')
if Path('additional-notes.json').exists():index.update(json.load(open('additional-notes.json')))
output=[]
for key,z in cases.items():
 item=index.get(key[:6])
 if item is None:
  print('Code remaining',key[:6],z['invoice'])
  continue
 output.append({'item':key,'id':z['invoice'],**item,'judgment':'exploratory AI review, no human rating'})
assert len(set(k[:6] for k in cases))==len(cases)
with open(root/'tables/note-assessment.csv','w') as f:
 w=csv.DictWriter(f,fieldnames=list(output[0]));w.writeheader();w.writerows(output)
