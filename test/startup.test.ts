// The wrapper `npm start` uses to serve the bundled accounting API (scripts/serve_accounting_api.py),
// on free ports only, never 8080 (Lead QA A1, A2).

import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer } from 'node:net';
import path from 'node:path';
import { describe, test } from 'node:test';
import { ROOT } from './support/harness.ts';

const WRAPPER = path.join(ROOT, 'scripts', 'serve_accounting_api.py');
const env = { ...process.env, PYTHONDONTWRITEBYTECODE: '1' };

/** A port held open by another program (this test), so the wrapper cannot have it. */
async function heldPort(): Promise<{ port: number; release: () => void }> {
  const server = createServer();
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  const port = (server.address() as { port: number }).port;
  return { port, release: () => server.close() };
}
async function freePort(): Promise<number> {
  const { port, release } = await heldPort();
  release();
  return port;
}

describe('A1: why the bundled accounting API could not start', () => {
  test('a port used by another program: exit code 3, no traceback', async () => {
    const { port, release } = await heldPort();
    try {
      const r = spawnSync('python3', [WRAPPER, String(port)], { env, encoding: 'utf8', timeout: 15000 });
      assert.equal(r.status, 3);
      assert.ok(!/Traceback/.test(r.stderr), r.stderr);
    } finally {
      release();
    }
  });

  test('permission to open the port refused (a macOS sandbox that denies binding): exit code 4, no traceback', {
    skip: process.platform === 'darwin' && existsSync('/usr/bin/sandbox-exec') ? false : 'needs macOS sandbox-exec',
  }, async () => {
    const port = await freePort();
    const r = spawnSync(
      '/usr/bin/sandbox-exec',
      ['-p', '(version 1)(allow default)(deny network-bind)', 'python3', WRAPPER, String(port)],
      { env, encoding: 'utf8', timeout: 15000 },
    );
    assert.equal(r.status, 4);
    assert.ok(!/Traceback/.test(r.stderr), r.stderr);
  });

  test('the start script turns each code into its own advice, and anything else into a neutral message', async () => {
    const { readFileSync } = await import('node:fs');
    const start = readFileSync(path.join(ROOT, 'scripts', 'start.mjs'), 'utf8');
    assert.match(start, /3: 'Port 8080 is already in use by another program/);
    assert.match(start, /4: 'Permission to open port 8080 was refused/);
    assert.match(start, /stopped at once \(Python exit code \$\{exitCode\}\)/);
  });
});

describe('A2: Ctrl+C or SIGTERM stops it quietly', () => {
  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    test(`${signal}: one line "Accounting API stopped.", no traceback`, async () => {
      const port = await freePort();
      const child = spawn('python3', [WRAPPER, String(port)], { env, stdio: ['ignore', 'pipe', 'pipe'] });
      let out = '';
      let err = '';
      child.stdout.on('data', (c) => {
        out += String(c);
      });
      child.stderr.on('data', (c) => {
        err += String(c);
      });
      const end = Date.now() + 10000;
      while (!out.includes('listening') && Date.now() < end) await new Promise((r) => setTimeout(r, 50));
      assert.match(out, /listening on http:\/\/127\.0\.0\.1:\d+ \(this computer only\)/);
      // It is the real accounting API.
      const health = (await (await fetch(`http://127.0.0.1:${port}/health`)).json()) as { success: boolean };
      assert.equal(health.success, true);
      const code = await new Promise<number | null>((ok) => {
        child.on('exit', (c) => ok(c));
        child.kill(signal);
      });
      assert.equal(code, 0);
      assert.equal(out.match(/Accounting API stopped\./g)?.length, 1);
      assert.ok(!/Traceback|KeyboardInterrupt/.test(err), err);
    });
  }
});
