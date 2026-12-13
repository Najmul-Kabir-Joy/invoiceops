"""Verify the navbar delivery, then replay the two published builds without Git."""
import hashlib
import json
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
PUBLISHED = HERE.with_name('2026-12-14')
INVENTORY = '4799daf4e30926fd85c49354d1fa541b464b1c783acd5595b7856f157870f22a'


def check(path, expected):
    if hashlib.sha256(path.read_bytes()).hexdigest() != expected:
        raise ValueError(f'Unexpected file contents: {path}')


def hashes(path):
    return {name: digest for digest, name in
            (line.split('  ', 1) for line in path.read_text(encoding='utf8').splitlines())}


def main():
    # Check the archived entry point and its source list before using either.
    inventory = PUBLISHED / 'SHA256SUMS'
    check(inventory, INVENTORY)
    published = hashes(inventory)
    for name in ('reproduction/implementation.json', 'reproduction/regenerate.py'):
        check(PUBLISHED / name, published[name])
    sources = json.loads((PUBLISHED / 'reproduction/implementation.json').read_text(encoding='utf8'))['files']
    screens = hashes(HERE / 'screens.sha256')
    if set(screens) != {name for name in sources if name.startswith('public/')}:
        raise ValueError('Expected exactly the three published screen paths')
    for name, digest in sources.items():
        check(ROOT / name, screens.get(name, digest))
    print('Verified 27 unchanged sources and 3 updated screens.', flush=True)

    with tempfile.TemporaryDirectory() as tmp:
        stage = Path(tmp)
        for name, digest in sources.items():
            source = HERE / '1f74867' / (name + '.txt') if name in screens else ROOT / name
            check(source, digest)
            dest = stage / name
            dest.parent.mkdir(parents=True, exist_ok=True)
            shutil.copyfile(source, dest)
        for folder in ('invoices', 'docs/evidence/2026-12-13', 'docs/evidence/2026-12-14'):
            shutil.copytree(ROOT / folder, stage / folder)
        try:
            (stage / 'node_modules').symlink_to(ROOT / 'node_modules', target_is_directory=True)
        except OSError:
            shutil.copytree(ROOT / 'node_modules', stage / 'node_modules')
        runner = stage / 'docs/evidence/2026-12-14/reproduction/regenerate.py'
        subprocess.run([sys.executable, '-B', str(runner), *sys.argv[1:]], check=True)


if __name__ == '__main__':
    main()
