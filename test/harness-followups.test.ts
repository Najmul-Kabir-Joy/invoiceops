// Harness follow-ups (build record D48, M67): the currency code read in full width (B1), and the
// accounting system answering success with a record that differs from what was sent (B2).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Partner, TaxCode } from '../src/accounting.ts';
import { runChecks } from '../src/checks.ts';
import { toDraft } from '../src/convert.ts';
import type { ModelExtraction } from '../src/extraction/schema.ts';
import { confirmSelection, getJson, postJson, SAMPLES, startMockApi, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor, type Fixture, loadFixtures } from './support/stub-extractor.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');

const PARTNERS: Partner[] = [{ partner_code: 'P-9001', name: '株式会社テスト工業', aliases: [], registration_no: 'T1111111111111' }];
const TAX_CODES: TaxCode[] = [{ tax_code: 'T10', rate: 0.1, label: 'Consumption tax 10%' }];

function reading(currency: string | null): ModelExtraction {
  return {
    is_invoice: true,
    supplier_name: '株式会社テスト工業',
    registration_number: 'T1111111111111',
    invoice_number: 'FW-1',
    issue_date: '2026年1月7日',
    due_date: '2026年2月28日',
    currency,
    headline_total: '1,100',
    lines: [{ description: 'item', quantity: null, unit: '式', unit_price: null, tax_rate: '10%', amount: '1,000' }],
    subtotal: '1,000',
    tax_rows: [{ rate: '10%', base: '1,000', tax: '100' }],
    total: '1,100',
    handwriting: [],
    unclear_fields: [],
    page_count_seen: 1,
  };
}
const holds = (currency: string | null) =>
  runChecks(toDraft(reading(currency)), { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null })
    .issues.filter((i) => i.severity === 'hold')
    .map((i) => i.code);

describe('B1: a currency code printed in full width', () => {
  test('ＪＰＹ, ｊｐｙ and " JPY " are read as JPY and not held', () => {
    for (const printed of ['ＪＰＹ', 'ｊｐｙ', ' JPY ', 'Ｊ Ｐ Ｙ']) {
      assert.equal(toDraft(reading(printed)).currency, 'JPY', printed);
      assert.deepEqual(holds(printed), [], printed);
    }
  });

  test('another currency, in half or full width, is still held as NOT_JPY', () => {
    for (const printed of ['USD', 'ＵＳＤ', 'ｅｕｒ']) {
      assert.notEqual(toDraft(reading(printed)).currency, 'JPY', printed);
      assert.deepEqual(holds(printed), ['NOT_JPY'], printed);
    }
    assert.equal(toDraft(reading('ＵＳＤ')).currency, 'USD');
    assert.deepEqual(holds(null), ['NOT_JPY'], 'no currency read: held as before');
  });
});

describe('B2: the accounting system answers success, but its record differs from what was sent', () => {
  let mock: { url: string; stop: () => void };
  let proxy: Server;
  let t: TestApp;
  before(async () => {
    mock = await startMockApi();
    // In front of the unchanged accounting API: everything passes through, except that a successful
    // POST /invoices answer reports a total one yen higher than was sent.
    const target = new URL(mock.url);
    proxy = createServer((req, res) => {
      const forward = request(
        { host: target.hostname, port: target.port, method: req.method, path: req.url, headers: req.headers },
        (up) => {
          const chunks: Buffer[] = [];
          up.on('data', (c) => chunks.push(c));
          up.on('end', () => {
            let body = Buffer.concat(chunks).toString('utf8');
            if (req.method === 'POST' && req.url === '/invoices' && up.statusCode === 201) {
              const json = JSON.parse(body);
              json.data.total_amount += 1;
              body = JSON.stringify(json);
            }
            res.writeHead(up.statusCode ?? 502, { 'Content-Type': 'application/json' });
            res.end(body);
          });
        },
      );
      req.pipe(forward);
    });
    await new Promise<void>((ok) => proxy.listen(0, '127.0.0.1', () => ok()));
    t = await startTestApp(createStubExtractor(), { apiUrl: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}` });
  });
  after(async () => {
    await t.close();
    proxy.close();
    mock.stop();
  });

  test('registered (it is in accounting), with RESPONSE_DIFFERS naming the field, and the comparison stored', async () => {
    const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
    await t.app.pipeline.idle();
    const before = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.equal(before.status, 'ready');
    const sentTotal = before.draft.total.value;

    const [r] = (await confirmSelection(t.baseUrl, [id])).body;
    assert.equal(r.outcome, 'registered');
    const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
    // Today's behaviour: the invoice is registered (final), and a hold-level issue tells the person
    // to check the record in accounting.
    assert.equal(d.status, 'registered');
    assert.equal(d.accountingId, r.accountingId);
    assert.match(d.reason, /The response differs from what was sent; see issues\./);
    const issue = d.issues.find((i: any) => i.code === 'RESPONSE_DIFFERS');
    assert.ok(issue, 'The receipt discrepancy must also remain in document history');
    assert.equal(issue.severity, 'hold');
    assert.match(issue.message, new RegExp(`total_amount: sent ${sentTotal}, stored ${sentTotal + 1}`));
    // The attempt stores the reply as received and the list of differences.
    const attempt = d.registrations.at(-1);
    assert.equal(attempt.outcome, 'registered');
    assert.equal(attempt.response.data.total_amount, sentTotal + 1);
    assert.deepEqual(attempt.comparison, [`total_amount: sent ${sentTotal}, stored ${sentTotal + 1}`]);
    assert.ok(r.message.includes(r.accountingId));
    assert.ok(r.message.includes(attempt.comparison[0]));
    assert.match(r.message, /check.*accounting/i);
    // Final: never sent again.
    assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'skipped');
  });
});

describe('B1, review screen: a currency typed in full width by a reviewer', () => {
  let t: TestApp;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-review-currency-'));
  const overrides = new Map<string, Fixture>();
  /** A copy of a sample (new fingerprint) whose reading has another currency, so it is held. */
  const usdCopy = (tag: string, currency = 'USD') => {
    const bytes = Buffer.concat([readFileSync(path.join(SAMPLES, 'invoice_11.jpg')), Buffer.from(`\n${tag}\n`)]);
    const fixture = [...loadFixtures().values()].find((f) => f.sha256 === sha(readFileSync(path.join(SAMPLES, 'invoice_11.jpg'))));
    assert.ok(fixture);
    const output = structuredClone(fixture.output);
    output.currency = currency;
    output.invoice_number = `REV-CUR-${tag}`;
    overrides.set(sha(bytes), { sha256: sha(bytes), output });
    const file = path.join(dir, `${tag}.jpg`);
    writeFileSync(file, bytes);
    return file;
  };
  const files: Record<string, string> = {};
  before(async () => {
    for (const tag of ['fw', 'fwlower']) files[tag] = usdCopy(tag);
    // Read as EUR, so typing USD is a real change (typing USD over USD would be no change at all).
    for (const tag of ['usdfw', 'usd']) files[tag] = usdCopy(tag, 'EUR');
    t = await startTestApp(createStubExtractor({ overrides }));
  });
  after(async () => {
    await t.close();
  });
  const saveCurrency = async (file: string, typed: string, reason?: string) => {
    const { id } = await upload(t.baseUrl, file, path.basename(file));
    await t.app.pipeline.idle();
    const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.ok(holdCodes(d).includes('NOT_JPY'), 'held before the review');
    d.draft.currency = typed;
    return postJson(`${t.baseUrl}/api/documents/${id}/review`, { draft: d.draft, acknowledge: [], partnerCode: null, reason });
  };
  const holdCodes = (d: any) => d.issues.filter((i: any) => i.severity !== 'info').map((i: any) => i.code);

  test('ＪＰＹ and ｊｐｙ typed by the reviewer are saved as JPY and clear NOT_JPY', async () => {
    for (const [tag, typed] of [
      ['fw', 'ＪＰＹ'],
      ['fwlower', 'ｊｐｙ'],
    ]) {
      const r = await saveCurrency(files[tag], typed, 'Test: the invoice is in yen.');
      assert.equal(r.status, 200, r.body.error);
      assert.equal(r.body.draft.currency, 'JPY', typed);
      // NOT_JPY is cleared. (These copies share supplier, total and date, so a later one is also
      // held as a possible duplicate of the first; that hold is unrelated to the currency.)
      assert.ok(!holdCodes(r.body).includes('NOT_JPY'), `${typed}: ${holdCodes(r.body).join()}`);
    }
  });

  test('ＵＳＤ or USD typed by the reviewer is still held', async () => {
    for (const [tag, typed] of [
      ['usdfw', 'ＵＳＤ'],
      ['usd', 'usd'],
    ]) {
      const r = await saveCurrency(files[tag], typed, 'Test: still another currency.');
      assert.equal(r.body.draft.currency, 'USD', typed);
      assert.ok(holdCodes(r.body).includes('NOT_JPY'), typed);
    }
  });

  test('typing ＪＰＹ over JPY is not a change: it needs no reason and is not saved as one', async () => {
    const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
    await t.app.pipeline.idle();
    const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.equal(d.draft.currency, 'JPY');
    d.draft.currency = 'ＪＰＹ';
    const r = await postJson(`${t.baseUrl}/api/documents/${id}/review`, { draft: d.draft, acknowledge: [], partnerCode: null });
    assert.equal(r.status, 400);
    assert.equal(r.body.error, 'Nothing was changed.');
  });
});
