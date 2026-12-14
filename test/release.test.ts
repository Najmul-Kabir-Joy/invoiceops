// Release checks run offline. The registration example from the brief is tested in samples.test.ts.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { describe, test } from 'node:test';
import { ROOT } from './support/harness.ts';

/** Everything the running app executes or serves. The supplied accounting_api.py is excluded: it is the accounting system, not this app, and holds the partner master. */
const RUNNING_CODE = ['src', 'public', 'scripts', 'tools'];

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    return statSync(full).isDirectory() ? files(full) : [full];
  });
}

describe('release checks', () => {
  test('accounting_api.py is the code block from TAKE_HOME.md section 8, byte for byte', () => {
    const brief = readFileSync(path.join(ROOT, 'TAKE_HOME.md'), 'utf8');
    const section = brief.slice(brief.indexOf('## 8. Accounting system API source'));
    const start = section.indexOf('```python\n') + '```python\n'.length;
    const block = `${section.slice(start, section.indexOf('\n```', start))}\n`;
    const bundled = readFileSync(path.join(ROOT, 'accounting_api.py'));
    assert.ok(Buffer.from(block, 'utf8').equals(bundled), 'accounting_api.py differs from TAKE_HOME.md section 8');
  });

  test('the running code contains no sample file name, invoice number, supplier name or registration number', () => {
    const reference = JSON.parse(readFileSync(path.join(ROOT, 'test', 'fixtures', 'reference_values.json'), 'utf8'));
    const identifiers = new Set<string>();
    for (const inv of reference.invoices) {
      for (const v of [inv.file, inv.invoice_number, inv.supplier_printed, inv.registration_no]) if (v) identifiers.add(v);
    }
    const found: string[] = [];
    for (const dir of RUNNING_CODE) {
      for (const file of files(path.join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        for (const id of identifiers) if (text.includes(id)) found.push(`${path.relative(ROOT, file)}: ${id}`);
      }
    }
    assert.deepEqual(found, []);
  });

  test("the stub extractor is not reachable from the app's code", () => {
    for (const dir of RUNNING_CODE) {
      for (const file of files(path.join(ROOT, dir))) {
        const text = readFileSync(file, 'utf8');
        // No import from the test directory, and no reference to the stub's module or factory.
        assert.doesNotMatch(text, /from\s+['"][^'"]*\btest\//, path.relative(ROOT, file));
        assert.doesNotMatch(text, /stub-extractor|createStubExtractor/, path.relative(ROOT, file));
      }
    }
  });

  test('no secrets in the files that would be delivered; .env is ignored', () => {
    const ignored = readFileSync(path.join(ROOT, '.gitignore'), 'utf8').split('\n');
    assert.ok(ignored.includes('.env'));
    for (const file of ['README.md', 'SUBMISSION.md']) {
      assert.doesNotMatch(read(file), /\bsk-[A-Za-z0-9_-]{20,}/, file);
    }
    for (const dir of [...RUNNING_CODE, 'test', 'docs', 'test-inputs']) {
      for (const file of files(path.join(ROOT, dir))) {
        // OpenAI keys start with sk- (sk-proj-, sk-svcacct- and sk-admin- included).
        assert.doesNotMatch(readFileSync(file, 'utf8'), /\bsk-[A-Za-z0-9_-]{20,}/, path.relative(ROOT, file));
      }
    }
    assert.match(readFileSync(path.join(ROOT, '.env.example'), 'utf8'), /^OPENAI_API_KEY=$/m);
  });

  test('the submission keeps the eight headings the brief reads programmatically', () => {
    const template = read('TAKE_HOME.md').split('--- copy from here ---')[1].split('--- copy to here ---')[0];
    const headings = (text: string) => text.match(/^## .+$/gm) ?? [];
    assert.equal(headings(template).length, 8);
    assert.deepEqual(headings(read('SUBMISSION.md')), headings(template));
  });

  test('the approval citation covers the edit after confirmation opened and its ledger assertions', () => {
    const cite = read('SUBMISSION.md').match(/test\/browser\/screens\.browser\.ts#L(\d+)-L(\d+)/);
    assert.ok(cite, 'link the approval test with its line range');
    const excerpt = read('test/browser/screens.browser.ts')
      .split('\n')
      .slice(Number(cite[1]) - 1, Number(cite[2]))
      .join('\n');
    assert.match(excerpt, /test\('A poll keeps only unchanged selections/);
    assert.match(excerpt, /await edit\(3\)[\s\S]*click\('confirmRegister'\)[\s\S]*assert\.equal\(rows\.length, 1\)/);
    assert.match(excerpt, /assert\.equal\(s\.app\.store\.registrations\(3\)\.length, 0\)/);
  });

  test('reviewers get the offline entry point for the shipped screens and valid npm commands', () => {
    const verifier = 'docs/evidence/2026-12-14-navbar';
    assertPathsExist('offline replay', [`${verifier}/regenerate.py`, `${verifier}/screens.sha256`]);
    assert.ok(read('SUBMISSION.md').includes(`](${verifier}/README.md#verify-this-delivery)`));
    for (const file of ['README.md', 'docs/evidence/README.md', `${verifier}/README.md`]) {
      const commands = read(file).match(/^python3 -B .*regenerate\.py$/gm);
      assert.deepEqual(commands, [`python3 -B ${verifier}/regenerate.py`], file);
    }
    const scripts = Object.keys(JSON.parse(read('package.json')).scripts);
    const guide = read('README.md');
    for (const name of ['start', 'test', 'run test:browser', 'run typecheck', 'run lint', 'run format:check']) {
      assert.ok(guide.includes(`npm ${name}`), name);
    }
    for (const doc of ['README.md', 'SUBMISSION.md', 'docs/evidence/README.md', 'docs/security.md', 'docs/architecture.md']) {
      for (const [, name, short] of read(doc).matchAll(/\bnpm (?:run ([\w:-]+)|(start|test)\b)/g)) {
        const command = name ?? short;
        assert.ok(scripts.includes(command), `${doc} names an unknown script ${command}`);
      }
    }
  });

  test('the twelve supplied invoices and the earlier test reference match the frozen study', () => {
    const frozen = JSON.parse(read('docs/evidence/2026-12-13/study/reference/frozen.json'));
    const digest = (file: string) =>
      createHash('sha256')
        .update(readFileSync(path.join(ROOT, file)))
        .digest('hex');
    assert.equal(digest('test/fixtures/reference_values.json'), frozen.source_fixture_sha256);
    assert.equal(new Set(frozen.documents.map((doc: { file: string }) => doc.file)).size, 12);
    for (const doc of frozen.documents) assert.equal(digest(`invoices/${doc.file}`), doc.source_sha256, doc.file);
  });

  test('docs/architecture.md names every src/**/*.ts file, and every path it names exists', () => {
    const architecture = read('docs/architecture.md');
    for (const file of files(path.join(ROOT, 'src')).filter((f) => f.endsWith('.ts'))) {
      const rel = path.relative(ROOT, file).split(path.sep).join('/');
      assert.ok(architecture.includes(`\`${rel}\``), `docs/architecture.md does not name ${rel}`);
    }
    assertPathsExist('docs/architecture.md', citedPaths(architecture));
  });

  test('a symbol cited as `Name.method` or `UPPER_CASE` occurs in the file cited on the same line, or in the code', () => {
    const code = ['src', 'public', 'scripts', 'tools', 'test']
      .flatMap((d) => files(path.join(ROOT, d)))
      .map((f) => readFileSync(f, 'utf8'));
    let checked = 0;
    for (const doc of ['docs/architecture.md', 'README.md', 'docs/security.md']) {
      for (const [n, line] of read(doc).split('\n').entries()) {
        const onLine = citedPaths(line).filter((p) => /\.(ts|mjs|js|py)$/.test(p) && existsSync(path.join(ROOT, p)));
        for (const symbol of citedSymbols(line)) {
          checked++;
          const parts = symbol.split('.');
          const has = (text: string) => parts.every((part) => text.includes(part));
          const where = onLine.length ? onLine.map((p) => readFileSync(path.join(ROOT, p), 'utf8')) : code;
          assert.ok(
            where.some(has),
            `${doc}:${n + 1} cites \`${symbol}\`, which is not in ${onLine.length ? onLine.join(', ') : 'the code'}`,
          );
        }
      }
    }
    assert.ok(checked >= 20, `symbols checked: ${checked}`);
  });
});

const read = (rel: string) => readFileSync(path.join(ROOT, rel), 'utf8');

/**
 * Repository paths cited in a text. A path is a backticked token with no spaces that contains "/"
 * or ends in a file extension, such as `src/app.ts`, `docs/evidence/` or `accounting_api.py`. Not
 * paths: URLs, URL paths like `/api/status`, wildcards, placeholders like <script>, and MIME types
 * (`application/json`).
 */
function citedPaths(text: string): string[] {
  return [...text.matchAll(/`([^`\s]+)`/g)]
    .map((m) => m[1])
    .filter((t) => (t.includes('/') || /\.(ts|mjs|js|py|md|json|jsonc|css|html|pdf|png|jpg)$/.test(t)) && !/[*<>]|:\/\//.test(t))
    .filter((t) => !t.startsWith('/') && !/^(application|text|image)\//.test(t));
}

/** Backticked symbols: `Class.method` (not a file name) or `UPPER_CASE` names of 3 characters or more. */
function citedSymbols(text: string): string[] {
  return [...text.matchAll(/`([^`\s]+)`/g)]
    .map((m) => m[1])
    .filter(
      (t) => (/^[A-Z][A-Za-z]+\.[a-z][A-Za-z]+$/.test(t) && !/\.(md|ts|js|json|py)$/.test(t)) || /^[A-Z][A-Z0-9]*_[A-Z0-9_]+$/.test(t),
    );
}

/** Anything .gitignore lists (`.env`, `data/`) exists only on a working machine and is skipped. */
function assertPathsExist(doc: string, paths: string[]) {
  const ignored = read('.gitignore')
    .split('\n')
    .map((l) => l.trim().replace(/\/$/, ''))
    .filter(Boolean);
  for (const p of paths) {
    if (ignored.includes(p.replace(/\/$/, ''))) continue;
    assert.ok(existsSync(path.join(ROOT, p)), `${doc} names \`${p}\`, which does not exist`);
  }
}
