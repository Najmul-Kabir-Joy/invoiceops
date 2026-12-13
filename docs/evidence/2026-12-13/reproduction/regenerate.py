"""Offline evidence replay. Run from any directory with the delivered dependencies installed."""
from pathlib import Path
import csv, hashlib, json, math, os, shutil, subprocess, sys, tempfile
root=Path(__file__).resolve().parent
evidence=root.parent
app=evidence.parents[2]
frozen=evidence/'study'
digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
def require(ok,msg):
    if not ok:raise ValueError(msg)
def read(p):return json.loads(p.read_text(encoding='utf8'))
def verify(table,expected):
    def close(a,b):
        if a==b:return True
        try:return math.isclose(float(a),float(b),rel_tol=1e-12,abs_tol=1e-12)
        except ValueError:return False
    with table.open(encoding='utf8',newline='') as x, expected.open(encoding='utf8',newline='') as y:
        left,right=list(csv.reader(x)),list(csv.reader(y))
    require(len(left)==len(right),'Row count differs in '+table.name)
    for i,(x,y) in enumerate(zip(left,right)):
        require(len(x)==len(y) and all(close(a,b) for a,b in zip(x,y)),'Different '+table.name+' row '+str(i+1))
require(digest(frozen/'run-manifest.json')=='4aff70049d3490978cdd9dde9599b5fe09b05ff078e63cb9cdb329fc02204d70','Wrong manifest')
require(digest(frozen/'reference/frozen.json')=='23bff7315dcc16b54342adb25392d9da5e70c382fb049498e7197be69d30b824','Wrong reference')
require(digest(frozen/'reference/baseline-candidate.json')=='aa099024366efa928dbcfd924b4f3aec63555652e583c795879dc67f41397bd3','Wrong source inventory')
require((app/'node_modules').is_dir(),'Install project dependencies with npm ci first')
require((evidence/'SHA256SUMS').is_file(),'Evidence inventory missing')
if (evidence/'SHA256SUMS').exists():
    for line in (evidence/'SHA256SUMS').read_text().splitlines():
        h,k=line.split('  ',1)
        require(digest(evidence/k)==h,'Evidence differs in '+k)
original=read(frozen/'reference/baseline-candidate.json')['files']
delivery=read(root/'delivery-snapshot.json')['files']
require(len(delivery)==len(original)==30,'Wrong file inventory')
for k,h in delivery.items():require(digest(app/k)==h,'Different delivery file '+k)
inputs=read(frozen/'reference/frozen.json')['documents']
node=shutil.which('node')
require(node,'Node.js required')
def run(work,current):
    env={'PATH':os.environ.get('PATH',''),'HOME':str(work),'LANG':'en_US.UTF-8','PYTHONUTF8':'1'}
    base=work/'baseline'
    frozenCopy=work/'InvoiceOps-frozen-v1'
    shutil.copytree(frozen,frozenCopy)
    for doc in inputs:
        f=doc['file']
        src=app/'invoices'/f
        require(digest(src)==doc['source_sha256'],'Different source '+f)
        for folder in [base/'invoices',frozenCopy/'reference/originals']:
            folder.mkdir(parents=True,exist_ok=True)
            shutil.copyfile(src,folder/f)
    # Only the old modules actually imported by the historical scorer are reproduced.
    for k,h in delivery.items():
        src=app/k
        if not current:
            h=original[k]
            if delivery[k]!=h:
                src=root/'historical'/(Path(k).name+'.txt')
                if not src.is_file():continue
        require(digest(src)==h,'Unpinned source '+k)
        dest=base/k
        dest.parent.mkdir(exist_ok=True,parents=True)
        shutil.copyfile(src,dest)
    try:(base/'node_modules').symlink_to(app/'node_modules',target_is_directory=True)
    except OSError:shutil.copytree(app/'node_modules',base/'node_modules')
    shutil.copytree(root/'records',base/'docs/evidence/2026-12-13-seven')
    names=['checks.mjs','replay.mjs','statistics-run.py','supplement.py','extra.py','note-study.py']
    for name in names+['additional-notes.json','map-ocr.py','paths.mjs','master.json']:shutil.copyfile(root/name,work/name)
    for f in names:
        args=[node,'--disable-warning=ExperimentalWarning',f] if f.endswith('mjs') else [sys.executable,'-B',f]
        if current and f=='replay.mjs':args.append('--delivery')
        subprocess.run(args,cwd=work,env=env,check=True)
    return work/'analysis'
with tempfile.TemporaryDirectory() as tmp:
    tmp=Path(tmp)
    prior=run(tmp/'prior',False)
    old=list((evidence/'tables').glob('*.csv'))
    require(len(old)==22,'Expected 22 historical tables')
    for f in old:verify(prior/'tables'/f.name,f)
    print('Verified all 22 historical result tables.',flush=True)
    new=run(tmp/'current',True)
    data=read(new/'observations.json')
    before=read(prior/'observations.json')
    require(len(data)==len(before)==612,'Unexpected observation count')
    report=[]
    for x,y in zip(before,data):
        labels={k:x[k] for k in ('engine','mode','round','rev','id','expected')}
        require(all(y[k]==v for k,v in labels.items()) and x['seq']==y['seq'] and x['score']==y['score'],'Unpaired reading')
        def unsafe(r):return r['status']=='ready' and (r['expected']!='ready' or bool(r['errors']) or not r['exactPayload'])
        report.append(dict(**labels,jobs=' '.join(map(str,x['seq'])),prior=x['status'],delivery=y['status'],changed=x['status']!=y['status'],prior_link=x['linked'],delivery_link=y['linked'],prior_unsafe=unsafe(x),delivery_unsafe=unsafe(y),payload_changed=x['payload']!=y['payload'],prior_codes='|'.join(x['issues']),delivery_codes='|'.join(y['issues'])))
    with (new/'tables'/'comparison.csv').open('w',newline='',encoding='utf8') as stream:
        w=csv.DictWriter(stream,fieldnames=report[0].keys())
        w.writeheader()
        w.writerows(report)
    for name in ('comparison','strategies','duplicate-orders','route-detail'):
        source=new/'tables'/(name+'.csv')
        target=evidence/'delivery'/source.name
        verify(source,target)
    print('Delivery replay finished. Decisions compared',len(report),'changed',sum(x['changed'] for x in report))
    print('No registration, network or model requests.')
