import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { confirmSelection, getJson, ROOT, SAMPLES, startMockApi, upload } from './support/harness.ts';

const ledger = async (url: string) => (await getJson(`${url}/invoices`, { headers: { 'X-API-Key': 'demo-key-1234' } })).data.invoices;

test('the demo owns its ports, files and ledger even when live settings are present', { timeout: 30000 }, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'invoiceops-demo-test-'));
  const other = await startMockApi();
  t.after(() => {
    other.stop();
    rmSync(dir, { recursive: true, force: true });
  });

  // Exercise the exact package command without an npm shell between the test and the signal handler.
  const command = JSON.parse(readFileSync(path.join(ROOT, 'package.json'), 'utf8')).scripts.demo;
  const [node, ...args] = command.split(' ');
  assert.equal(node, 'node');
  const child = spawn(process.execPath, args, {
    cwd: ROOT,
    env: {
      PATH: process.env.PATH,
      SystemRoot: process.env.SystemRoot,
      TMPDIR: dir,
      TEMP: dir,
      TMP: dir,
      DATA_DIR: path.join(dir, 'live'),
      ACCOUNTING_API_URL: other.url,
      APP_PORT: 'invalid',
      WORKERS: 'invalid',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  const exited = once(child, 'exit');
  t.after(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill();
  });
  let output = '';
  child.stdout.on('data', (chunk) => {
    output += chunk;
  });
  for (let i = 0; i < 200 && !output.includes('Ctrl+C') && child.exitCode === null; i++) await delay(50);
  assert.match(output, /InvoiceOps DEMO/);
  assert.match(output, /Ctrl\+C/);
  const url = output.match(/Open (http:\/\/127\.0\.0\.1:\d+)/)?.[1];
  assert.ok(url);
  const status = await getJson(`${url}/api/status`);
  const mock = status.accounting.url;
  assert.match(status.model.label, /^DEMO.*Fixed sample readings/);
  assert.equal(status.model.problem, null);
  assert.match(mock, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert.notEqual(mock, other.url);
  assert.deepEqual(await ledger(mock), []);
  assert.deepEqual(await getJson(`${url}/api/documents`), []);

  const { id } = await upload(url, path.join(SAMPLES, 'invoice_01.pdf'));
  const doc = () => getJson(`${url}/api/documents/${id}`);
  for (let i = 0; i < 100 && (await doc()).status === 'processing'; i++) await delay(50);
  assert.equal((await doc()).status, 'ready');
  assert.equal((await confirmSelection(url, [id])).body[0].outcome, 'registered');
  assert.equal((await ledger(mock)).length, 1);

  child.kill('SIGINT');
  const [code] = await exited;
  if (process.platform !== 'win32') {
    assert.equal(code, 0);
    assert.deepEqual(readdirSync(dir), []);
  }
  await assert.rejects(fetch(url));
  await assert.rejects(fetch(`${mock}/health`));
  assert.deepEqual(await ledger(other.url), []);
});
