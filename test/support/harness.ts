// TEST ONLY. Starts the real accounting API and an app instance wired to the test stub.

import { type ChildProcess, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { type AddressInfo, createServer } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { type App, createApp } from '../../src/app.ts';
import { loadConfig } from '../../src/config.ts';
import type { Extractor } from '../../src/extraction/extractor.ts';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SAMPLES = path.join(ROOT, 'invoices');

async function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const s = createServer().listen(0, '127.0.0.1', () => {
      const { port } = s.address() as AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

/**
 * Runs the bundled accounting_api.py unchanged, on a free port: Python imports the module and
 * serves its own Handler class. The file's behaviour is untouched; only the listening port
 * differs from its main(), so tests never collide with an API already running on 8080.
 */
export async function startMockApi(): Promise<{ url: string; stop: () => void }> {
  const port = await freePort();
  const code = [
    'import sys',
    `sys.path.insert(0, ${JSON.stringify(ROOT)})`,
    'import accounting_api as api',
    'from http.server import ThreadingHTTPServer',
    `server = ThreadingHTTPServer(("127.0.0.1", ${port}), api.Handler)`,
    'print("ready", flush=True)',
    'server.serve_forever()',
  ].join('\n');
  const child: ChildProcess = spawn('python3', ['-c', code], {
    env: { ...process.env, PYTHONDONTWRITEBYTECODE: '1' },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((resolve, reject) => {
    child.stdout!.on('data', (d) => {
      if (String(d).includes('ready')) resolve();
    });
    child.on('exit', (c) => reject(new Error(`mock API exited with ${c}`)));
  });
  return { url: `http://127.0.0.1:${port}`, stop: () => child.kill() };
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
  const config = { ...loadConfig({ ACCOUNTING_API_URL: apiUrl, DATA_DIR: dataDir, WORKERS: '1', ...options.env }) };
  const app = createApp(config, extractor);
  await new Promise<void>((resolve) => app.server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = app.server.address() as AddressInfo;
  return {
    app,
    apiUrl,
    baseUrl: `http://127.0.0.1:${port}`,
    close: async () => {
      await new Promise<void>((resolve) => app.server.close(() => resolve()));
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
