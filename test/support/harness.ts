// TEST ONLY. Starts the real accounting API and an app instance wired to the test stub.

import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { type App, createApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import type { Extractor } from '../../src/extraction/extractor.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SAMPLES = path.join(ROOT, 'invoices');

// Bind once in Python. The OS chooses the port, so concurrent demos cannot claim each other's ledger.
export async function startMockApi(python = 'python3') {
  const code = [
    'import signal, sys, threading',
    'import accounting_api as api',
    'from http.server import ThreadingHTTPServer',
    'signal.signal(signal.SIGINT, signal.SIG_IGN)', // Node handles Ctrl+C.
    'server = ThreadingHTTPServer(("127.0.0.1", 0), api.Handler)',
    'threading.Thread(target=server.serve_forever, daemon=True).start()',
    'print(server.server_port, flush=True)',
    'sys.stdin.read()', // EOF also stops the mock if its parent disappears.
  ].join('\n');
  const child = spawn(python, ['-B', '-c', code], {
    cwd: ROOT,
    env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
    stdio: ['pipe', 'pipe', 'inherit'],
  });
  const exited = new Promise<void>((resolve) => child.once('close', () => resolve()));
  const stop = () => child.stdin.end();
  const lines = createInterface({ input: child.stdout });
  try {
    const [line] = await Promise.race([
      once(lines, 'line'),
      once(child, 'exit').then(() => {
        throw new Error('The mock accounting API did not start.');
      }),
    ]);
    const port = Number(line);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid mock accounting API port.');
    return { url: `http://127.0.0.1:${port}`, stop, exited };
  } catch (error) {
    stop();
    throw error;
  } finally {
    lines.close();
    child.stdout.resume();
  }
}

export interface TestApp {
  app: App;
  baseUrl: string;
  apiUrl: string;
  close: () => Promise<void>;
}

export async function startTestApp(
  extractor: Extractor,
  options: { apiUrl?: string; env?: Record<string, string> } = {},
): Promise<TestApp> {
  const mock = options.apiUrl ? null : await startMockApi();
  const apiUrl = options.apiUrl ?? mock!.url;
  const dataDir = mkdtempSync(path.join(os.tmpdir(), 'invoiceops-test-'));
  const config = loadConfig({ ACCOUNTING_API_URL: apiUrl, DATA_DIR: dataDir, WORKERS: '1', ...options.env });
  const app = createApp(config, extractor);
  try {
    app.server.listen(0, '127.0.0.1');
    await once(app.server, 'listening');
  } catch (error) {
    app.store.close();
    mock?.stop();
    rmSync(dataDir, { recursive: true, force: true });
    throw error;
  }
  const { port } = app.server.address() as AddressInfo;
  return {
    app,
    apiUrl,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
      await app.pipeline.idle();
      app.store.close();
      mock?.stop();
      rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

/** Uploads a file the way the browser does: raw bytes, name in a header. */
export async function upload(
  baseUrl: string,
  filePath: string,
  name = path.basename(filePath),
): Promise<{ id: number; alreadyUploaded: boolean }> {
  const res = await fetch(`${baseUrl}/api/documents`, {
    method: 'POST',
    headers: { 'X-InvoiceOps-Request': '1', 'X-File-Name': encodeURIComponent(name) },
    body: readFileSync(filePath),
  });
  return res.json() as Promise<{ id: number; alreadyUploaded: boolean }>;
}

export async function getJson(url: string, init?: RequestInit): Promise<any> {
  const res = await fetch(url, init);
  return res.json();
}

export async function postJson(url: string, body: unknown): Promise<{ status: number; body: any }> {
  // The app refuses changes without its own header (src/app.ts, checkRequest).
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-InvoiceOps-Request': '1' },
    body: JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() };
}

// Simulate reviewing the current list and confirming the selected rows.
// Tests of stale or missing confirmations use postJson directly.
export async function confirmSelection(baseUrl: string, ids: number[]) {
  const docs = await getJson(`${baseUrl}/api/documents`);
  return postJson(`${baseUrl}/api/register`, { ids, revisions: Object.fromEntries(docs.map((d: any) => [d.id, d.revision])) });
}
