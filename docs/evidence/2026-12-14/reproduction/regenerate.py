"""Offline replay of two pinned releases. No account, Git history or server needed."""
import argparse
import collections
import csv
import hashlib
import json
import math
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
RELEASE = HERE.parent
APP = RELEASE.parents[2]
STUDY = RELEASE.with_name('2026-12-13')
TOOLS = STUDY / 'reproduction'
SOURCE_PIN = '16d6b08e2cb3ab9031ba4936f8a87cf30c8525162c399b1c884bbcd994431cbd'
ARCHIVE_PIN = '7fbdc74a4db82be5a2a63cd9d661b1751690985038351b411478580a60f833ee'
FROZEN_PIN = '23bff7315dcc16b54342adb25392d9da5e70c382fb049498e7197be69d30b824'
TABLES = ('strategies.csv', 'duplicate-orders.csv', 'route-detail.csv')


def require(ok, message):
    if not ok:
        raise ValueError(message)


def read(path):
    return json.loads(path.read_text(encoding='utf8'))


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def rows(path):
    with path.open(encoding='utf8', newline='') as stream:
        return list(csv.DictReader(stream))


def write_csv(path, values):
    with path.open('x', encoding='utf8', newline='') as stream:
        writer = csv.DictWriter(stream, fieldnames=list(values[0]), lineterminator='\n')
        writer.writeheader()
        writer.writerows(values)


def verify(root, name='SHA256SUMS'):
    files = {}
    for line in (root / name).read_text(encoding='utf8').splitlines():
        expected, file = line.split('  ', 1)
        path = root / file
        require(path.resolve().is_relative_to(root) and file not in files, 'Invalid entry '+file)
        require(path.is_file() and digest(path) == expected, 'Evidence differs in '+file)
        files[file] = expected
    return files


def check_inputs():
    require(digest(STUDY/'SHA256SUMS') == ARCHIVE_PIN, 'Historical inventory changed')
    archived = verify(STUDY)
    require(archived['study/reference/frozen.json'] == FROZEN_PIN, 'Reference changed')
    require(digest(HERE/'implementation.json') == SOURCE_PIN, 'Implementation pin changed')
    current = read(HERE/'implementation.json')['files']
    previous = read(TOOLS/'delivery-snapshot.json')['files']
    require(sum(current.get(k) != v for k, v in previous.items()) == 7, 'Unexpected source delta')
    require(current.keys() == previous.keys() and len(current) == 30, 'Incorrect source coverage')
    for key, expected in current.items():
        require(digest(APP/key) == expected, 'Different current source '+key)
        require(digest(previous_source(key, current, previous)) == previous[key],
                'Different historical source '+key)
    for doc in read(STUDY/'study/reference/frozen.json')['documents']:
        require(digest(APP/'invoices'/doc['file']) == doc['source_sha256'], 'Different invoice '+doc['id'])
    require(shutil.which('node') and (APP/'node_modules').is_dir(), 'Run npm ci in the project root first')
    require(sys.flags.optimize == 0, 'Run Python without optimization to retain assertions')
    return current, previous


def previous_source(key, current, previous):
    if previous[key] == current[key]:
        return APP/key
    return HERE/'caecf94'/(key+'.txt')


def environment(work):
    return dict(PATH=os.environ.get('PATH', ''), HOME=str(work), LANG='en_US.UTF-8', PYTHONUTF8='1')


def modules(folder):
    try:
        (folder/'node_modules').symlink_to(APP/'node_modules', target_is_directory=True)
    except OSError:
        shutil.copytree(APP/'node_modules', folder/'node_modules')


def prepare(folder, files, current, previous):
    for key, expected in files.items():
        src = APP/key if files is current else previous_source(key, current, previous)
        dest = folder/key
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copyfile(src, dest)
        require(digest(dest) == expected, 'Staged source mismatch '+key)
    modules(folder)
    for doc in read(STUDY/'study/reference/frozen.json')['documents']:
        dest = folder/'invoices'/doc['file']
        dest.parent.mkdir(exist_ok=True)
        shutil.copyfile(APP/'invoices'/doc['file'], dest)


def historical(work, current, previous):
    prepare(work, previous, current, previous)
    archive = work/'docs/evidence'/STUDY.name
    shutil.copytree(STUDY, archive)
    # Run the exact original entry point against the exact 30 inputs it requires.
    subprocess.run([sys.executable, '-B', str(archive/'reproduction/regenerate.py')],
                   cwd=work, env=environment(work), check=True)


def replay(work, files, current, previous):
    base = work/'baseline'
    prepare(base, files, current, previous)
    frozen = work/'InvoiceOps-frozen-v1'
    shutil.copytree(STUDY/'study', frozen)
    shutil.copytree(base/'invoices', frozen/'reference/originals')
    shutil.copytree(TOOLS/'records', base/'docs/evidence/2026-12-13-seven')
    for name in ('checks.mjs','replay.mjs','paths.mjs','master.json','map-ocr.py','statistics-run.py','extra.py'):
        shutil.copyfile(TOOLS/name, work/name)
    node = [shutil.which('node'), '--disable-warning=ExperimentalWarning']
    commands = [node+['checks.mjs'], node+['replay.mjs','--delivery'],
                [sys.executable,'-B','statistics-run.py'], [sys.executable,'-B','extra.py']]
    for cmd in commands:
        subprocess.run(cmd, cwd=work, env=environment(work), check=True)
    shutil.copyfile(HERE/'check-intake.mjs', work/'check-intake.mjs')
    print('Checking intake on', '1f74867' if files is current else 'caecf94', flush=True)
    subprocess.run(node+['check-intake.mjs'], cwd=work, env=environment(work), check=True)
    return work/'analysis'


def index(data):
    def key(r):
        return r['engine'], r['mode'], int(r['round']), str(r['rev']), r['id']
    out = {key(r): r for r in data}
    require(len(out) == len(data) == 612, 'Missing or duplicate comparison key')
    return out


def unsafe(r):
    return r['status']=='ready' and (r['expected']!='ready' or bool(r['errors']) or not r['exactPayload'])


def paired(before, after):
    published = index(rows(STUDY/'delivery/comparison.csv'))
    old = index(read(before/'observations.json'))
    new = index(read(after/'observations.json'))
    prior_list = index(read(before/'intake.json'))
    current_list = index(read(after/'intake.json'))
    require(published.keys() == old.keys() == new.keys() == prior_list.keys() == current_list.keys(),
            'Version keys differ')
    out = []
    for key, x in published.items():
        a, b = old[key], new[key]
        require(b['status'] == current_list[key]['status'], f'Current saved decision differs at {key}')
        if a['status'] != prior_list[key]['status']:
            print('Earlier saved list vs final check:', key, prior_list[key]['status'], a['status'])
        for k in ('source','expected','seq','score','reading','kind','pages'):
            require(a[k] == b[k], f'{key} changed {k}')
        require(x['expected']==a['expected'] and x['jobs']==' '.join(map(str,a['seq'])) and
                x['delivery']==a['status'] and x['delivery_link']==(a['linked'] or '') and
                x['delivery_unsafe']==str(unsafe(a)) and x['delivery_codes']=='|'.join(a['issues']),
                f'Historical decision differs at {key}')
        out.append(dict(engine=key[0],mode=key[1],round=key[2],rev=key[3],id=key[4],
                        jobs=x['jobs'],source_sha256=b['source'],expected=b['expected'],
                        experiment=x['prior'],previous=a['status'],current=b['status'],
                        previous_saved=prior_list[key]['status'],current_saved=current_list[key]['status'],
                        status_changed=a['status']!=b['status'],previous_link=a['linked'],current_link=b['linked'],
                        previous_unsafe=unsafe(a),current_unsafe=unsafe(b),
                        payload_changed=a['payload']!=b['payload'],issues_changed=a['issues']!=b['issues'],
                        previous_codes='|'.join(a['issues']),current_codes='|'.join(b['issues'])))
    return out


def summarize(data):
    def counts(key):
        return dict(sorted(collections.Counter(r[key] for r in data).items()))
    def unsafe_counts(key):
        return {reader: sum(r[key] for r in data if r['engine'] == reader)
                for reader in sorted({r['engine'] for r in data})}

    original = [r for r in data if r['mode'] == 'original' and r['engine'] == 'gpt-6-luna']
    return dict(comparisons=len(data),previous=counts('previous'),current=counts('current'),
                previous_versus_experiment=sum(r['experiment'] != r['previous'] for r in data),
                previous_unsafe_by_reader=unsafe_counts('previous_unsafe'),
                current_unsafe_by_reader=unsafe_counts('current_unsafe'),
                luna_originals=len(original),
                previous_luna_matches=sum(r['previous'] == r['expected'] for r in original),
                current_luna_matches=sum(r['current'] == r['expected'] for r in original),
                duplicate_link_changes=sum(r['previous_link'] != r['current_link'] for r in data),
                status_changes=sum(r['status_changed'] for r in data),
                previous_saved_mismatches=sum(r['previous_saved']!=r['previous'] for r in data),
                current_saved_mismatches=sum(r['current_saved']!=r['current'] for r in data),
                issues_changed=sum(r['issues_changed'] for r in data),
                payload_changes=sum(r['payload_changed'] for r in data),
                previous_unsafe=sum(r['previous_unsafe'] for r in data),
                current_unsafe=sum(r['current_unsafe'] for r in data),
                new_unsafe=sum(r['current_unsafe'] and not r['previous_unsafe'] for r in data),
                versus_experiment=sum(r['experiment']!=r['current'] for r in data))


def build(target, current, previous):
    target.mkdir()
    with tempfile.TemporaryDirectory() as tmp:
        work = Path(tmp)
        historical(work/'published',current,previous)
        prior = replay(work/'prior',previous,current,previous)
        new = replay(work/'new',current,current,previous)
        data = paired(prior,new)
        write_csv(target/'comparison.csv',data)
        write_csv(target/'changes.csv',[r for r in data if r['status_changed'] or r['issues_changed'] or r['payload_changed']])
        for name in TABLES:
            shutil.copyfile(new/'tables'/name,target/name)
            compare_table(target/name, STUDY/'delivery'/name)
        summary = {'both':summarize(data)}
        for rev in ('False','True'):
            subset=[r for r in data if r['rev']==rev]
            require(len(subset)==306,'Missing order')
            summary['07_first' if rev=='True' else '01_first']=summarize(subset)
        (target/'summary.json').write_text(json.dumps(summary,indent=2)+'\n',encoding='utf8')
        total = summary['both']
        print('Decisions changed since the experiment (previous, current):',
              total['previous_versus_experiment'], total['versus_experiment'])
        print('Changes between the two deliveries:', total['status_changes'], 'statuses,',
              total['issues_changed'], 'issue lists,', total['payload_changes'], 'payloads.')
        for name in ('01_first', '07_first', 'both'):
            group = summary[name]
            print(name, group['comparisons'], 'comparisons, unsafe ready:',
                  group['previous_unsafe'], '->', group['current_unsafe'])


def same_cell(a,b):
    if a == b:
        return True
    try:
        return math.isclose(float(a),float(b),abs_tol=1e-12,rel_tol=1e-12)
    except ValueError:
        return False


def compare(actual,expected):
    require({p.name for p in actual.iterdir()}=={p.name for p in expected.iterdir()}, 'Table inventory differs')
    for f in actual.iterdir():
        g=expected/f.name
        if f.name not in TABLES:
            require(digest(f)==digest(g),'Result differs in '+f.name)
            continue
        compare_table(f, g)


def compare_table(f, g):
    with f.open(encoding='utf8', newline='') as x, g.open(encoding='utf8', newline='') as y:
        left, right = list(csv.reader(x)), list(csv.reader(y))
    require(len(left) == len(right), 'Row count differs in '+f.name)
    for i, (x, y) in enumerate(zip(left, right)):
        require(len(x) == len(y) and all(same_cell(a, b) for a, b in zip(x, y)),
                f'Different {f.name} line {i+1}')


def check_dashboard(tables):
    html = (RELEASE/'Results.html').read_text(encoding='utf8')
    marker = '<script id="observations" type="application/json">'
    require(html.count(marker) == 1, 'Dashboard data missing')
    chart = json.loads(html.split(marker)[1].split('</script>')[0])
    data = rows(tables/'comparison.csv')
    columns = ['engine', 'mode', 'round', 'rev', 'id', 'jobs', 'expected', 'experiment',
               'previous', 'current', 'previous_unsafe', 'current_unsafe', 'issues_changed',
               'current_link', 'current_codes', 'previous_saved', 'current_saved']
    require(chart == [[r[k] for k in columns] for r in data], 'Dashboard differs from replay')
    print('Verified all 612 dashboard rows.')


if __name__ == '__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--export',type=Path,help='Also copy verified tables into a new directory')
    args=parser.parse_args()
    current,previous=check_inputs()
    verify(RELEASE)
    with tempfile.TemporaryDirectory() as tmp:
        tables=Path(tmp)/'results'
        build(tables,current,previous)
        compare(tables, RELEASE/'tables')
        check_dashboard(tables)
        if args.export:
            shutil.copytree(tables,args.export)
    print('All published and current tables verified. No external model, network or registration calls.')
