// Registration errors. A small scripted API sits in front of the real mock: reads are passed
// through, and each POST /invoices gets the reply a test asks for (an error code, or silence).
// This exercises error handling the real mock would only show in rarer situations.

import assert from 'node:assert/strict';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, beforeEach, describe, test } from 'node:test';
import { confirmSelection, getJson, postJson, SAMPLES, startMockApi, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor } from './support/stub-extractor.ts';

type Script = { status: number; code: string } | 'hang' | 'pass';

describe('registration errors', () => {
  let mock: { url: string; stop: () => void };
  let front: Server;
  let t: TestApp;
  let script: Script[] = [];
  const ids: number[] = [];

  before(async () => {
    mock = await startMockApi();
    front = createServer(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c);
      const next = req.method === 'POST' ? (script.shift() ?? 'pass') : 'pass';
      if (next === 'hang') return; // never answers: the app must time out
      if (next !== 'pass') {
        res.writeHead(next.status, { 'Content-Type': 'application/json' });
        return res.end(JSON.stringify({ success: false, data: null, error: { code: next.code, message: 'scripted', details: null } }));
      }
      const r = await fetch(mock.url + req.url, {
        method: req.method,
        headers: req.headers as Record<string, string>,
        body: chunks.length ? Buffer.concat(chunks) : undefined,
      });
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(Buffer.from(await r.arrayBuffer()));
    });
    await new Promise<void>((resolve) => front.listen(0, '127.0.0.1', () => resolve()));
    const frontUrl = `http://127.0.0.1:${(front.address() as AddressInfo).port}`;
    t = await startTestApp(createStubExtractor(), { apiUrl: frontUrl, env: { ACCOUNTING_TIMEOUT_MS: '500' } });
    for (const f of ['invoice_01.pdf', 'invoice_02.pdf', 'invoice_03.pdf']) ids.push((await upload(t.baseUrl, path.join(SAMPLES, f))).id);
    await t.app.pipeline.idle();
  });
  after(async () => {
    await t.close();
    front.close();
    mock.stop();
  });
  beforeEach(() => {
    script = [];
  });

  const status = async (id: number) => (await getJson(`${t.baseUrl}/api/documents/${id}`)).status;

  test('UNAUTHORIZED stops the batch and leaves the invoices ready', async () => {
    script = [{ status: 401, code: 'UNAUTHORIZED' }];
    const { body } = await confirmSelection(t.baseUrl, ids);
    assert.deepEqual(
      body.map((r: any) => r.outcome),
      ['rejected', 'skipped', 'skipped'],
    );
    assert.match(body[0].message, /setup problem/);
    for (const id of ids) assert.equal(await status(id), 'ready');
  });

  test('a rejection holds that invoice with a plain message; the others in the selection still register', async () => {
    script = [{ status: 422, code: 'AMOUNT_MISMATCH' }, 'pass', 'pass'];
    const { body } = await confirmSelection(t.baseUrl, ids);
    assert.deepEqual(
      body.map((r: any) => r.outcome),
      ['rejected', 'registered', 'registered'],
    );
    const d = await getJson(`${t.baseUrl}/api/documents/${ids[0]}`);
    assert.equal(d.status, 'held');
    assert.ok(d.issues.some((i: any) => i.code === 'API_AMOUNT_MISMATCH' && /recalculated/.test(i.message)));
    assert.equal(d.registrations[0].outcome, 'rejected');
  });

  test('no answer marks "registration unknown" and is never retried', async () => {
    // Put the held invoice back to ready by checking it again (nothing about it was wrong).
    await postJson(`${t.baseUrl}/api/documents/${ids[0]}/recheck`, {});
    assert.equal(await status(ids[0]), 'ready');
    const beforeAttempts = t.app.store.registrations(ids[0]).length;
    script = ['hang'];
    const { body } = await confirmSelection(t.baseUrl, [ids[0]]);
    assert.equal(body[0].outcome, 'unknown');
    assert.equal(await status(ids[0]), 'registration_unknown');
    const again = await confirmSelection(t.baseUrl, [ids[0]]);
    assert.equal(again.body[0].outcome, 'skipped');
    const d = await getJson(`${t.baseUrl}/api/documents/${ids[0]}`);
    // Only count attempts made by this scenario.
    assert.deepEqual(
      d.registrations.slice(beforeAttempts).map((r: any) => r.outcome),
      ['unknown'],
    );
  });

  test('every documented error code has a plain message', async () => {
    const other = await startTestApp(createStubExtractor(), { apiUrl: t.apiUrl });
    try {
      const { id } = await upload(other.baseUrl, path.join(SAMPLES, 'invoice_06.jpg'));
      await other.app.pipeline.idle();
      for (const code of [
        'UNAUTHORIZED',
        'PARTNER_NOT_FOUND',
        'UNKNOWN_TAX_CODE',
        'DUE_DATE_BEFORE_ISSUE_DATE',
        'DUPLICATE_INVOICE',
        'AMOUNT_MISMATCH',
        'VALIDATION_ERROR',
      ]) {
        await postJson(`${other.baseUrl}/api/documents/${id}/recheck`, {});
        script = [
          {
            status:
              code === 'UNAUTHORIZED'
                ? 401
                : code === 'DUPLICATE_INVOICE'
                  ? 409
                  : ['AMOUNT_MISMATCH', 'VALIDATION_ERROR'].includes(code)
                    ? 422
                    : 400,
            code,
          },
        ];
        const { body } = await confirmSelection(other.baseUrl, [id]);
        assert.equal(body[0].outcome, 'rejected', code);
        assert.ok(body[0].message.length > 25);
        const doc = await getJson(`${other.baseUrl}/api/documents/${id}`);
        assert.equal(doc.status, code === 'UNAUTHORIZED' ? 'ready' : 'held');
        assert.equal(doc.registrations.at(-1).error_code, code);
      }
    } finally {
      await other.close();
    }
  });
});
