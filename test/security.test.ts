// Security sanity test findings S1-S8 (docs/security.md, "Security sanity test").
// Readings come from the test stub; the model adapter is exercised only with fake keys against a
// local server, never the real provider.

import assert from 'node:assert/strict';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { createApp } from '../src/app.ts';
import { loadConfig } from '../src/config.ts';
import { type DocumentInput, ExtractionError, type Extractor, type ModelCall } from '../src/extraction/extractor.ts';
import { createOpenAIExtractor } from '../src/extraction/openai.ts';
import { dailyLimitMessage } from '../src/pipeline.ts';
import { addSecret, redact } from '../src/redact.ts';
import { getJson, SAMPLES, startMockApi, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor } from './support/stub-extractor.ts';

/** A raw request, so the Host header can be forged (fetch would set it itself). */
function raw(
  baseUrl: string,
  method: string,
  p: string,
  headers: Record<string, string> = {},
  body?: string | Buffer,
): Promise<{ status: number; headers: Record<string, unknown>; body: string }> {
  const { port } = new URL(baseUrl);
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path: p, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

describe('S1 + S2: only the app itself may use it', () => {
  let t: TestApp;
  let host: string;
  before(async () => {
    t = await startTestApp(createStubExtractor());
    await upload(t.baseUrl, path.join(SAMPLES, 'invoice_01.pdf'));
    await t.app.pipeline.idle();
    host = new URL(t.baseUrl).host;
  });
  after(async () => {
    await t.close();
  });
  const appJson = { 'Content-Type': 'application/json', 'X-InvoiceOps-Request': '1' };

  test('a forged Host (DNS rebinding) is refused on GET and POST', async () => {
    const port = new URL(t.baseUrl).port;
    for (const h of [`attacker.example:${port}`, 'attacker.example', `127.0.0.1.attacker.example:${port}`]) {
      assert.equal((await raw(t.baseUrl, 'GET', '/api/documents', { Host: h })).status, 421, h);
      assert.equal((await raw(t.baseUrl, 'POST', '/api/register', { ...appJson, Host: h }, '{"ids":[1]}')).status, 421, h);
    }
    for (const h of [host, `localhost:${port}`]) assert.equal((await raw(t.baseUrl, 'GET', '/api/documents', { Host: h })).status, 200, h);
  });

  test('a state-changing request from another origin is refused', async () => {
    const r = await raw(t.baseUrl, 'POST', '/api/register', { ...appJson, Host: host, Origin: 'http://localhost:18777' }, '{"ids":[1]}');
    assert.equal(r.status, 403);
  });

  test("the reviewer's cross-site shapes are refused: a text/plain form, a no-cors upload, a blind review", async () => {
    // A plain HTML form (enctype text/plain): no custom header possible.
    const form = await raw(t.baseUrl, 'POST', '/api/register', { Host: host, 'Content-Type': 'text/plain' }, '{"ids":[1],"x":"="}');
    assert.equal(form.status, 403);
    // fetch(..., {mode: 'no-cors'}) upload with a text/plain blob.
    const up = await raw(t.baseUrl, 'POST', '/api/documents', { Host: host, 'Content-Type': 'text/plain' }, Buffer.from('x'));
    assert.equal(up.status, 403);
    // A blind review.
    const review = await raw(t.baseUrl, 'POST', '/api/documents/1/review', { Host: host, 'Content-Type': 'text/plain' }, '{}');
    assert.equal(review.status, 403);
    assert.equal((await getJson(`${t.baseUrl}/api/documents/1`)).registrations.length, 0, 'nothing was registered');
  });

  test('JSON routes require application/json even with the app header', async () => {
    const r = await raw(
      t.baseUrl,
      'POST',
      '/api/register',
      { Host: host, 'X-InvoiceOps-Request': '1', 'Content-Type': 'text/plain' },
      '{"ids":[1]}',
    );
    assert.equal(r.status, 415);
  });

  test('a request without the app header is refused', async () => {
    const r = await raw(t.baseUrl, 'POST', '/api/register', { Host: host, 'Content-Type': 'application/json' }, '{"ids":[1]}');
    assert.equal(r.status, 403);
    assert.match(JSON.parse(r.body).error, /did not come from the app's own screens/);
  });

  test("the app's own requests still work (header, same origin, JSON)", async () => {
    const { revision } = await getJson(`${t.baseUrl}/api/documents/1`);
    const r = await raw(
      t.baseUrl,
      'POST',
      '/api/register',
      { ...appJson, Host: host, Origin: `http://${host}` },
      JSON.stringify({ ids: [1], revisions: { 1: revision } }),
    );
    assert.equal(r.status, 200);
    assert.equal(JSON.parse(r.body)[0].outcome, 'registered');
  });
});

describe('S3 + S4: the key never reaches stored text, API responses or logs', () => {
  const MARKER = 'FAKEKEYMARKER-0000';
  let echo: Server;
  let logged = '';
  const originals = { log: console.log, error: console.error, warn: console.warn };
  before(async () => {
    for (const k of ['log', 'error', 'warn'] as const) {
      console[k] = (...args: unknown[]) => {
        logged += `${args.map(String).join(' ')}\n`;
      };
    }
    // A provider stand-in that echoes the Authorization header in its 400 reply, as a proxy might.
    echo = createServer((req, res) => {
      req.resume();
      req.on('end', () => {
        res.writeHead(400, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({ error: { message: `Invalid request for key ${req.headers.authorization}`, type: 'invalid_request_error' } }),
        );
      });
    });
    await new Promise<void>((ok) => echo.listen(0, '127.0.0.1', () => ok()));
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(echo.address() as AddressInfo).port}/v1`;
  });
  after(() => {
    Object.assign(console, originals);
    echo.close();
    delete process.env.OPENAI_BASE_URL;
  });

  /** Every place the key could end up: the database files, every API response, the log. */
  async function assertNoMarker(t: TestApp, id: number) {
    const dataDir = path.dirname(t.app.pipeline.filesDir);
    for (const f of readdirSync(dataDir).filter((n) => n.startsWith('invoiceops.sqlite'))) {
      assert.ok(!readFileSync(path.join(dataDir, f)).includes(MARKER), `key in ${f}`);
    }
    for (const p of ['/api/documents', `/api/documents/${id}`, '/api/status']) {
      assert.ok(!(await (await fetch(t.baseUrl + p)).text()).includes(MARKER), `key in ${p}`);
    }
    assert.ok(!logged.includes(MARKER), 'key in the log');
  }

  test('a key with a line break is reported as malformed and never used or shown', async () => {
    const extractor = createOpenAIExtractor(`sk-FAKE-review\n${MARKER}`, 'gpt-6-luna');
    assert.match(extractor.missingConfiguration() ?? '', /malformed: it contains a space or a line break/);
    const t = await startTestApp(extractor);
    try {
      const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
      await t.app.pipeline.idle();
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      assert.equal(d.status, 'failed');
      assert.match(d.reason, /OPENAI_API_KEY is malformed/);
      await assertNoMarker(t, id);
    } finally {
      await t.close();
    }
  });

  test('a provider error that echoes the key is stored as a fixed sentence without it', async () => {
    const t = await startTestApp(createOpenAIExtractor(`sk-FAKE-review-${MARKER}`, 'gpt-6-luna'));
    try {
      const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
      await t.app.pipeline.idle();
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      assert.equal(d.status, 'failed');
      assert.equal(d.reason, 'The model provider rejected the request (HTTP 400).');
      await assertNoMarker(t, id);
    } finally {
      await t.close();
    }
  });
});

describe('S5: uploads stop when too many files are waiting', () => {
  test('beyond the cap an upload is refused with 429 and a plain message', async () => {
    let release!: () => void;
    const gate = new Promise<void>((ok) => {
      release = ok;
    });
    const stub = createStubExtractor();
    // A model that does not answer until released, so files stay waiting.
    const slow: Extractor = {
      ...stub,
      label: stub.label,
      missingConfiguration: stub.missingConfiguration,
      reread: stub.reread,
      extract: async (doc: DocumentInput): Promise<ModelCall> => {
        await gate;
        return stub.extract(doc);
      },
    };
    const t = await startTestApp(slow, { env: { MAX_QUEUED_FILES: '2', WORKERS: '1' } });
    try {
      for (const f of ['invoice_05.jpg', 'invoice_06.jpg'])
        assert.equal((await upload(t.baseUrl, path.join(SAMPLES, f))).alreadyUploaded, false);
      const third = await fetch(`${t.baseUrl}/api/documents`, {
        method: 'POST',
        headers: { 'X-InvoiceOps-Request': '1', 'X-File-Name': 'invoice_11.jpg' },
        body: readFileSync(path.join(SAMPLES, 'invoice_11.jpg')),
      });
      assert.equal(third.status, 429);
      assert.match((await third.json()).error, /2 files are already waiting to be read/);
      assert.equal((await getJson(`${t.baseUrl}/api/documents`)).length, 2, 'the refused file was not stored');
    } finally {
      release();
      await t.app.pipeline.idle();
      await t.close();
    }
  });
});

describe('S6 + S8: security headers and private files', () => {
  let t: TestApp;
  let id: number;
  before(async () => {
    t = await startTestApp(createStubExtractor());
    id = (await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'))).id;
    await t.app.pipeline.idle();
  });
  after(async () => {
    await t.close();
  });

  test('pages, API and stored files carry the security headers', async () => {
    const page = await fetch(`${t.baseUrl}/`);
    const csp = page.headers.get('content-security-policy') ?? '';
    for (const part of ["script-src 'self'", "style-src 'self'", "object-src 'none'", "frame-ancestors 'none'"])
      assert.ok(csp.includes(part), part);
    for (const res of [page, await fetch(`${t.baseUrl}/api/status`), await fetch(`${t.baseUrl}/api/documents/${id}/file`)]) {
      assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(res.headers.get('referrer-policy'), 'no-referrer');
    }
    const file = await fetch(`${t.baseUrl}/api/documents/${id}/file`);
    assert.equal(file.headers.get('content-security-policy'), "frame-ancestors 'self'");
  });

  test('the data folder, stored files and database are readable by this user only', () => {
    const filesDir = t.app.pipeline.filesDir;
    const dataDir = path.dirname(filesDir);
    const mode = (p: string) => statSync(p).mode & 0o777;
    assert.equal(mode(dataDir), 0o700);
    assert.equal(mode(filesDir), 0o700);
    for (const f of readdirSync(filesDir)) assert.equal(mode(path.join(filesDir, f)), 0o600, f);
    assert.equal(mode(path.join(dataDir, 'invoiceops.sqlite')), 0o600);
  });
});

const retry = (baseUrl: string, id: number) =>
  fetch(`${baseUrl}/api/documents/${id}/retry`, { method: 'POST', headers: { 'X-InvoiceOps-Request': '1' } });

describe('B1: "read again" goes through the same queue cap as uploads', () => {
  test('retries beyond the cap are refused with 429; a file already waiting is not queued twice', async () => {
    let mode: 'fail' | 'wait' = 'fail';
    let release!: () => void;
    const gate = new Promise<void>((ok) => {
      release = ok;
    });
    const stub = createStubExtractor();
    let calls = 0;
    const model: Extractor = {
      ...stub,
      label: stub.label,
      missingConfiguration: stub.missingConfiguration,
      reread: stub.reread,
      extract: async (doc: DocumentInput): Promise<ModelCall> => {
        calls++;
        if (mode === 'fail') throw new ExtractionError('The model provider is unavailable.');
        await gate;
        return stub.extract(doc);
      },
    };
    const t = await startTestApp(model, { env: { MAX_QUEUED_FILES: '2', WORKERS: '1' } });
    try {
      const ids: number[] = [];
      for (const f of ['invoice_05.jpg', 'invoice_06.jpg', 'invoice_11.jpg']) {
        ids.push((await upload(t.baseUrl, path.join(SAMPLES, f))).id);
        await t.app.pipeline.idle();
      }
      for (const id of ids) assert.equal((await getJson(`${t.baseUrl}/api/documents/${id}`)).status, 'failed');
      mode = 'wait';
      calls = 0;
      assert.equal((await retry(t.baseUrl, ids[0])).status, 200); // being read
      assert.equal((await retry(t.baseUrl, ids[1])).status, 200); // waiting
      assert.equal((await retry(t.baseUrl, ids[1])).status, 200, 'a second click on a waiting file is accepted');
      const third = await retry(t.baseUrl, ids[2]);
      assert.equal(third.status, 429);
      assert.match((await third.json()).error, /2 files are already waiting to be read/);
      release();
      await t.app.pipeline.idle();
      assert.equal(calls, 2, 'only the two accepted retries reached the model, each once');
      assert.equal((await getJson(`${t.baseUrl}/api/documents/${ids[2]}`)).status, 'failed');
    } finally {
      release();
      await t.app.pipeline.idle();
      await t.close();
    }
  });
});

describe('B2: a daily ceiling on model calls, counted from the stored records', () => {
  test('beyond MODEL_CALLS_PER_DAY a file is not sent to the model; it fails with a plain message, survives a restart, and reads after raising the setting', async () => {
    const mock = await startMockApi();
    const dataDir = mkdtempSync(path.join(os.tmpdir(), 'invoiceops-b2-'));
    const calls = { extract: 0, reread: 0 };
    const start = async (limit: string) => {
      const config = loadConfig({ ACCOUNTING_API_URL: mock.url, DATA_DIR: dataDir, WORKERS: '1', MODEL_CALLS_PER_DAY: limit });
      const app = createApp(config, createStubExtractor({ calls }));
      await new Promise<void>((ok) => app.server.listen(0, '127.0.0.1', () => ok()));
      const baseUrl = `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`;
      const close = async () => {
        await app.pipeline.idle();
        await new Promise<void>((ok) => app.server.close(() => ok()));
        app.store.close();
      };
      return { app, baseUrl, close };
    };
    try {
      let a = await start('2');
      const status0 = await getJson(`${a.baseUrl}/api/status`);
      assert.equal(status0.model.callsPerDay, 2);
      assert.equal(status0.model.callsLeftToday, 2);
      const ids: number[] = [];
      for (const f of ['invoice_05.jpg', 'invoice_06.jpg', 'invoice_11.jpg']) {
        ids.push((await upload(a.baseUrl, path.join(SAMPLES, f))).id);
        await a.app.pipeline.idle();
      }
      assert.equal(calls.extract, 2, 'the third file was not sent to the model');
      const third = await getJson(`${a.baseUrl}/api/documents/${ids[2]}`);
      assert.equal(third.status, 'failed');
      assert.equal(third.reason, dailyLimitMessage(2));
      assert.match(third.reason, /MODEL_CALLS_PER_DAY/);
      assert.equal((await getJson(`${a.baseUrl}/api/status`)).model.callsLeftToday, 0);
      await a.close();

      // Restart with the same limit: the count comes from the database, so the file still is not read.
      a = await start('2');
      assert.equal((await getJson(`${a.baseUrl}/api/status`)).model.callsLeftToday, 0, 'the count survives a restart');
      assert.equal((await retry(a.baseUrl, ids[2])).status, 200);
      await a.app.pipeline.idle();
      assert.equal(calls.extract, 2);
      assert.equal((await getJson(`${a.baseUrl}/api/documents/${ids[2]}`)).status, 'failed');
      await a.close();

      // Raising the setting lets "read again" through.
      a = await start('3');
      assert.equal((await retry(a.baseUrl, ids[2])).status, 200);
      await a.app.pipeline.idle();
      assert.equal(calls.extract, 3);
      assert.equal((await getJson(`${a.baseUrl}/api/documents/${ids[2]}`)).status, 'ready');
      assert.equal((await getJson(`${a.baseUrl}/api/status`)).model.callsLeftToday, 0);
      // Calls recorded on another day do not count today.
      a.app.store.recordModelCall(ids[0], 'model', '2000-01-01');
      assert.equal(a.app.store.modelCallsOn(), 3);
      await a.close();
    } finally {
      mock.stop();
      rmSync(dataDir, { recursive: true, force: true });
    }
  });

  test('a second look counts too: at the ceiling it is not made, and the first reading keeps its holds', async () => {
    const calls = { extract: 0, reread: 0 };
    const t = await startTestApp(createStubExtractor({ calls }), { env: { MODEL_CALLS_PER_DAY: '1' } });
    try {
      const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_09.pdf'));
      await t.app.pipeline.idle();
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      assert.equal(calls.extract, 1);
      assert.equal(calls.reread, 0, 'no second look beyond the ceiling');
      assert.equal(d.status, 'held');
      assert.ok(d.issues.some((i: any) => i.code === 'TOTAL_MISMATCH'));
      assert.deepEqual(
        d.versions.map((v: any) => v.source),
        ['model'],
      );
    } finally {
      await t.close();
    }
  });
});

describe('B3: the redaction guard removes any piece of the configured key', () => {
  // The reviewer's cases, with a fake key registered as the app does at start-up.
  const KEY = `sk-FAKE-review-${'FAKEKEYMARKER-0000'}`; // built from parts so the release secret scan stays meaningful
  before(() => addSecret(KEY));
  const leaks = (text: string) => /FAKEKEYMARKER|MARKER-0000|review-FAKE|KEYMARKER/.test(text);

  test('the key broken by a line break or spaces at any point', () => {
    for (const at of [4, 13, 20, KEY.length - 3]) {
      const broken = `error: ${KEY.slice(0, at)}\n${KEY.slice(at)} rejected`;
      const out = redact(broken);
      assert.ok(!leaks(out) && !out.includes(KEY.slice(at)), `break at ${at}: ${out}`);
      assert.match(out, /^error: \[redacted\] rejected$/);
      assert.ok(!leaks(redact(`${KEY.slice(0, at)}  ${KEY.slice(at)}`)), `spaces at ${at}`);
    }
  });

  test('the key without its sk- prefix, its last 20 characters, and any 8-character piece', () => {
    for (const piece of [KEY.slice(3), KEY.slice(-20), KEY.slice(10, 18), KEY.slice(-8)]) {
      // A piece next to other text may take up to 7 neighbouring characters with it (the search
      // ignores whitespace): more is removed, never less.
      const out = redact(`value ${piece} end`);
      assert.match(out, /^v?a?l?u?e? ?\[redacted\] end$/, piece);
    }
  });

  test('a short tail after a line break is removed with the rest of the key', () => {
    const key = `sk-FAKE-review-${'FAKEKEYMARKER7'}`;
    addSecret(key);
    const out = redact(`${key.slice(0, -7)}\n${key.slice(-7)}`);
    assert.ok(!out.includes('MARKER7'), out);
  });

  test('earlier cases still pass: verbatim, Bearer form, JSON-escaped', () => {
    assert.equal(redact(KEY), '[redacted]');
    assert.ok(!leaks(redact(`Authorization: Bearer ${KEY}`)));
    assert.ok(!leaks(redact(JSON.stringify({ k: `${KEY.slice(0, 13)}\n${KEY.slice(13)}` }))));
  });

  test('ordinary text, Japanese text and pieces shorter than 8 characters are left alone', () => {
    for (const text of ['株式会社山田製作所 T1010001000101 合計 ¥334,400', 'Registered as ACC-0001.', `x ${KEY.slice(3, 10)} y`])
      assert.equal(redact(text), text);
  });
});
