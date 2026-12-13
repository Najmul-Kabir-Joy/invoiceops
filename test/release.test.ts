// Release checks that need no model (scope item 9). The fourth, "the brief's curl example run
// first produces a conflict on invoice 01", is in samples.test.ts because it needs the app running.

import assert from 'node:assert/strict';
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
    for (const dir of [...RUNNING_CODE, 'test', 'docs', 'test-inputs']) {
      for (const file of files(path.join(ROOT, dir))) {
        // OpenAI keys start with sk- (sk-proj-, sk-svcacct- and sk-admin- included).
        assert.doesNotMatch(readFileSync(file, 'utf8'), /\bsk-[A-Za-z0-9_-]{20,}/, path.relative(ROOT, file));
      }
    }
    assert.match(readFileSync(path.join(ROOT, '.env.example'), 'utf8'), /^OPENAI_API_KEY=$/m);
  });

  // The agent harness (AGENTS.md, docs/architecture.md, .agents/skills/): a script, path or symbol
  // it names that does not exist would mislead the next agent (build record D46, D47).
  test('AGENTS.md names only npm scripts and repository paths that exist; CLAUDE.md imports it', () => {
    const agents = read('AGENTS.md');
    const scripts = Object.keys(JSON.parse(read('package.json')).scripts);
    const named = [...agents.matchAll(/npm run ([a-z][a-z:-]*)/g)].map((m) => m[1]);
    for (const short of ['start', 'test']) if (agents.includes(`npm ${short}`)) named.push(short);
    assert.ok(named.length >= 8, 'the commands section is there');
    for (const name of named) assert.ok(scripts.includes(name), `AGENTS.md names "npm run ${name}", which package.json does not have`);
    const paths = citedPaths(agents);
    assert.ok(paths.length >= 30, `paths found: ${paths.length}`);
    assertPathsExist('AGENTS.md', paths);
    assert.match(read('CLAUDE.md'), /^@AGENTS\.md$/m);
  });

  test("AGENTS.md stays under 16 KB (half of Codex's default limit for project instructions)", () => {
    assert.ok(statSync(path.join(ROOT, 'AGENTS.md')).size < 16 * 1024);
  });

  test('every skill has a name matching its folder and a description; every path it names exists', () => {
    const dirs = readdirSync(SKILLS);
    assert.ok(dirs.length >= 4, `skills found: ${dirs.join(', ')}`);
    for (const dir of dirs) {
      const file = `.agents/skills/${dir}/SKILL.md`;
      const text = read(file);
      const front = text.match(/^---\n([\s\S]*?)\n---\n/)?.[1];
      assert.ok(front, `${file} has no frontmatter`);
      assert.equal(front.match(/^name: (.+)$/m)?.[1].trim(), dir, `${file}: name must be "${dir}"`);
      assert.ok((front.match(/^description: (.+)$/m)?.[1].trim().length ?? 0) > 40, `${file}: description must say when to use it`);
      assertPathsExist(file, citedPaths(text));
      assert.ok(read('AGENTS.md').includes(file), `AGENTS.md's skill table must list ${file}`);
    }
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
    const harness = ['AGENTS.md', 'docs/architecture.md', ...readdirSync(SKILLS).map((d) => `.agents/skills/${d}/SKILL.md`)];
    let checked = 0;
    for (const doc of harness) {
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

const SKILLS = path.join(ROOT, '.agents', 'skills');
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
