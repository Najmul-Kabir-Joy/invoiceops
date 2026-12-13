// Tests for the 13 findings of the independent review (F1-F13), ported from the reviewer's
// reproduction scripts. Readings come from the test stub; some are deliberately altered test
// inputs, labelled as such. F13 needs a real model and is recorded as a known limit instead.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Partner, TaxCode } from '../src/accounting.ts';
import { runChecks } from '../src/checks.ts';
import { toDraft } from '../src/convert.ts';
import type { ModelExtraction } from '../src/extraction/schema.ts';
import { parseAmount, parseDate } from '../src/normalise.ts';
import { buildPayload } from '../src/payload.ts';
import { classifyTextLayer, readPdf } from '../src/pdf.ts';
import { confirmSelection, getJson, postJson, ROOT, SAMPLES, startMockApi, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor, type Fixture, loadFixtures } from './support/stub-extractor.ts';

const API_KEY = { 'X-API-Key': 'demo-key-1234' };
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex');
const sampleSha = (f: string) => sha(readFileSync(path.join(SAMPLES, f)));
const fixtures = loadFixtures();
const fixtureOf = (f: string) => structuredClone(fixtures.get(sampleSha(f))!.output) as ModelExtraction;

/** A test input: a copy of a sample with extra bytes (new fingerprint) and its own stand-in reading. */
function variant(dir: string, overrides: Map<string, Fixture>, sample: string, tag: string, reading: ModelExtraction): string {
  const bytes = Buffer.concat([readFileSync(path.join(SAMPLES, sample)), Buffer.from(`\n${tag}`)]);
  const file = path.join(dir, `${tag}${path.extname(sample)}`);
  writeFileSync(file, bytes);
  overrides.set(sha(bytes), { sha256: sha(bytes), output: reading });
  return file;
}

/** An accounting API in front of the real mock that can hold back one GET /invoices reply. */
async function slowFront(mockUrl: string) {
  const state = { delayNextInvoicesMs: 0 };
  const server: Server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c);
    const r = await fetch(mockUrl + req.url, {
      method: req.method,
      headers: req.headers as Record<string, string>,
      body: chunks.length ? Buffer.concat(chunks) : undefined,
    });
    const body = Buffer.from(await r.arrayBuffer());
    if (req.method === 'GET' && req.url === '/invoices' && state.delayNextInvoicesMs) {
      const ms = state.delayNextInvoicesMs;
      state.delayNextInvoicesMs = 0;
      await new Promise((ok) => setTimeout(ok, ms));
    }
    res.writeHead(r.status, { 'Content-Type': 'application/json' });
    res.end(body);
  });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', () => ok()));
  return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, state, close: () => server.close() };
}

describe('through the app (stub readings, real accounting API)', () => {
  let mock: { url: string; stop: () => void };
  let front: Awaited<ReturnType<typeof slowFront>>;
  let t: TestApp;
  const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-findings-'));
  const overrides = new Map<string, Fixture>();
  const records = async () => (await getJson(`${mock.url}/invoices`, { headers: API_KEY })).data.invoices as any[];
  const doc = (id: number) => getJson(`${t.baseUrl}/api/documents/${id}`);
  const save = async (id: number, edit: (d: any) => void, extra: Record<string, unknown> = {}) => {
    const d = await doc(id);
    edit(d.draft);
    return postJson(`${t.baseUrl}/api/documents/${id}/review`, {
      draft: d.draft,
      reason: '',
      acknowledge: [],
      partnerCode: null,
      ...extra,
    });
  };
  const add = async (file: string) => {
    const { id } = await upload(t.baseUrl, file);
    await t.app.pipeline.idle();
    return id;
  };

  // Test inputs (not model results).
  const copierHeaderPdf = path.join(dir, 'copier-scan.pdf');
  let misreadTextPdf = '';
  let possibleDup = '';
  let misread5 = '';
  let misread8 = '';
  const letterSpacedPdf = path.join(dir, 'letter-spaced.pdf');

  before(async () => {
    mock = await startMockApi();
    front = await slowFront(mock.url);
    // F8: a PDF whose only text is a copier's header, read as invoice 05 with a new number.
    const pdf = minimalPdf('RICOH MP C3004 2026/01/07 10:32 SCAN0001');
    writeFileSync(copierHeaderPdf, pdf);
    overrides.set(sha(pdf), { sha256: sha(pdf), output: { ...fixtureOf('invoice_05.jpg'), invoice_number: 'SCAN-0001' } });
    // F8: a true text PDF (invoice 02) with one misread value (the invoice number).
    misreadTextPdf = variant(dir, overrides, 'invoice_02.pdf', 'misread-02', {
      ...fixtureOf('invoice_02.pdf'),
      invoice_number: 'OSK-26-0113',
    });
    // F2: invoice 12's reading under another number, for the accounting-list similarity check.
    possibleDup = variant(dir, overrides, 'invoice_12.jpg', 'similar-12', {
      ...fixtureOf('invoice_12.jpg'),
      invoice_number: 'MIT-2026-014-B',
    });
    // N1: invoice 01 (a real text PDF) read consistently wrong in 5 of its 8 key values, so every
    // arithmetic check still passes (the reviewer's case).
    const m5 = fixtureOf('invoice_01.pdf');
    Object.assign(m5, { invoice_number: 'YM-2026-0170', subtotal: '305,000', total: '335,500', headline_total: '335,500' });
    m5.lines[2].amount = '19,000';
    m5.tax_rows[0] = { rate: '10%', base: '305,000', tax: '30,500' };
    misread5 = variant(dir, overrides, 'invoice_01.pdf', 'misread5-01', m5);
    // N1: the same invoice wrong in all 8 key values, still self-consistent.
    const m8 = fixtureOf('invoice_01.pdf');
    Object.assign(m8, {
      invoice_number: 'YM-2026-0108',
      registration_number: 'T1010001000111',
      subtotal: '304,161',
      total: '334,577',
      headline_total: '334,577',
    });
    m8.lines[0] = { ...m8.lines[0], unit_price: '1,251', amount: '150,120' };
    m8.lines[1] = { ...m8.lines[1], unit_price: '3,401', amount: '136,040' };
    m8.lines[2] = { ...m8.lines[2], amount: '18,001' };
    m8.tax_rows[0] = { rate: '10%', base: '304,161', tax: '30,416' };
    misread8 = variant(dir, overrides, 'invoice_01.pdf', 'misread8-01', m8);
    // N1 (d): a real text layer whose characters are letter-spaced, read as invoice 05.
    const spaced =
      'I N V O I C E   M I T - 2 0 2 6 - 0 1 1   T 5 0 5 0 0 0 5 0 0 0 5 0 5   2 8 0 , 0 0 0   7 2 , 0 0 0   4 5 , 0 0 0   3 9 7 , 0 0 0   3 9 , 7 0 0   4 3 6 , 7 0 0';
    const spacedPdf = minimalPdf(spaced);
    writeFileSync(letterSpacedPdf, spacedPdf);
    overrides.set(sha(spacedPdf), { sha256: sha(spacedPdf), output: fixtureOf('invoice_05.jpg') });
    t = await startTestApp(createStubExtractor({ overrides }), { apiUrl: front.url });
  });
  after(async () => {
    await t.close();
    front.close();
    mock.stop();
  });

  test('F1: a re-check that overlaps a registration cannot undo it; one record, still registered', async () => {
    const id = await add(path.join(SAMPLES, 'invoice_01.pdf'));
    assert.equal((await doc(id)).status, 'ready');
    front.state.delayNextInvoicesMs = 1500; // the re-check's reply from the accounting API is slow
    const recheck = postJson(`${t.baseUrl}/api/documents/${id}/recheck`, {});
    await new Promise((ok) => setTimeout(ok, 200));
    const reg = await confirmSelection(t.baseUrl, [id]);
    await recheck;
    assert.equal(reg.body[0].outcome, 'registered');
    assert.equal((await doc(id)).status, 'registered');
    assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'skipped');
    const edit = await save(
      id,
      (d) => {
        d.invoiceNumber += 'A';
      },
      { reason: 'trying to resend' },
    );
    assert.equal(edit.status, 400, 'a registered document cannot be edited');
    assert.equal((await records()).filter((r) => r.invoice_number.startsWith('YM-2026-0107')).length, 1);
  });

  test('F12: a review save that overlaps a registration cannot undo it; one record, still registered', async () => {
    const id = await add(path.join(SAMPLES, 'invoice_03.pdf'));
    front.state.delayNextInvoicesMs = 1500; // the save's re-check is slow
    const saving = save(id, (d) => {
      d.lines[0].description += ' ';
      d.lines[0].description = `${d.lines[0].description.trim()}（業務用）`;
    });
    await new Promise((ok) => setTimeout(ok, 200));
    const reg = await confirmSelection(t.baseUrl, [id]);
    const saved = await saving;
    assert.equal(saved.status, 200);
    assert.equal(reg.body[0].outcome, 'skipped');
    assert.equal((await doc(id)).registrations.length, 0);
    assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'registered');
    assert.equal((await doc(id)).status, 'registered');
    assert.equal((await records()).filter((r) => r.invoice_number === 'TF-2026-0115').length, 1);
  });

  test('F1: the store itself refuses to move a document out of a final status', async () => {
    const id = (await getJson(`${t.baseUrl}/api/documents`)).find((d: any) => d.status === 'registered').id;
    assert.equal(t.app.store.setStatus(id, 'ready', 'test'), false);
    assert.equal(t.app.store.document(id)!.status, 'registered');
  });

  test('F2: changing the invoice number of a flagged duplicate needs a reason, which is recorded', async () => {
    const id = await add(path.join(SAMPLES, 'invoice_07.jpg'));
    assert.equal((await doc(id)).status, 'duplicate');
    const refused = await save(id, (d) => {
      d.invoiceNumber += '-R';
    });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /reason is required.*invoiceNumber/);
    const ok = await save(
      id,
      (d) => {
        d.invoiceNumber += '-R';
      },
      { reason: 'Test: supplier confirmed this is a separate reissued invoice.' },
    );
    assert.equal(ok.status, 200);
    assert.equal(ok.body.versions.at(-1).reason, 'Test: supplier confirmed this is a separate reissued invoice.');
    assert.deepEqual(ok.body.versions.at(-1).changes, ['invoiceNumber']);
  });

  test('F2: same supplier, total and issue date as a record in the accounting system is held for a person', async () => {
    // Invoice 12 already typed into the accounting system by hand (not through this app).
    const typedIn = {
      partner_code: 'P-1005',
      invoice_number: 'MIT-2026-014',
      issue_date: '2026-02-10',
      due_date: '2026-03-31',
      currency: 'JPY',
      lines: [
        { description: '業務システム改修', quantity: null, unit: '式', unit_price: null, amount: 450000, tax_code: 'T10' },
        { description: '追加ライセンス', quantity: 5, unit: '本', unit_price: 24000, amount: 120000, tax_code: 'T10' },
        { description: '値引き', quantity: null, unit: '式', unit_price: null, amount: -30000, tax_code: 'T10' },
      ],
      subtotal: 540000,
      tax_amount: 54000,
      total_amount: 594000,
    };
    const posted = await fetch(`${mock.url}/invoices`, {
      method: 'POST',
      headers: { ...API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(typedIn),
    });
    assert.equal(posted.status, 201);
    const id = await add(possibleDup);
    const d = await doc(id);
    assert.equal(d.status, 'held');
    const issue = d.issues.find((i: any) => i.code === 'POSSIBLE_DUPLICATE');
    assert.match(issue.message, /already has ACC-\d{4} \("MIT-2026-014"\)/);
    const cleared = await save(id, () => {}, { acknowledge: ['possibleDuplicate'], reason: 'Test: a second, separate invoice.' });
    assert.equal(cleared.body.status, 'ready', cleared.body.reason);
    assert.equal(
      cleared.body.draft.acknowledgements.possibleDuplicate,
      'Covers all 1 similar record(s) listed: Test: a second, separate invoice.',
    );
  });

  test('F3 + F4: the registration number and printed supplier name need a reason; a number of another partner with a non-matching name is held', async () => {
    const id = await add(path.join(SAMPLES, 'invoice_10.jpg'));
    assert.equal(
      (
        await save(id, (d) => {
          d.registrationNumber = 'T1010001000101';
        })
      ).status,
      400,
    );
    assert.equal(
      (
        await save(id, (d) => {
          d.supplierName = '株式会社山田製作所';
        })
      ).status,
      400,
    );
    const r = await save(
      id,
      (d) => {
        d.registrationNumber = 'T1010001000101';
      },
      { reason: 'Test: number typed from another invoice.' },
    );
    assert.equal(r.status, 200);
    assert.equal(r.body.status, 'held');
    assert.ok(
      r.body.issues.some((i: any) => i.code === 'SUPPLIER_NAME_UNKNOWN'),
      JSON.stringify(r.body.issues),
    );
  });

  test('F6: an impossible or free-text date entered by the reviewer is held', async () => {
    const id = await add(path.join(SAMPLES, 'invoice_11.jpg'));
    const a = await save(
      id,
      (d) => {
        d.dueDate.value = '2026-02-30';
      },
      { reason: 'Test: typo.' },
    );
    assert.equal(a.body.status, 'held');
    assert.ok(a.body.issues.some((i: any) => i.code === 'INVALID_DATE'));
    const b = await save(
      id,
      (d) => {
        d.dueDate.value = 'next month';
      },
      { reason: 'Test: free text.' },
    );
    assert.ok(b.body.issues.some((i: any) => i.code === 'INVALID_DATE'));
  });

  test('F7: changing the currency needs a reason', async () => {
    const id = (await getJson(`${t.baseUrl}/api/documents`)).find((d: any) => d.fileName === 'invoice_10.jpg').id;
    const r = await save(id, (d) => {
      d.currency = 'USD';
    });
    assert.equal(r.status, 400);
    assert.match(r.body.error, /currency/);
  });

  test('F8: a scan whose PDF text is only a copier header is treated as a scan, and the reason is shown', async () => {
    const id = await add(copierHeaderPdf);
    const d = await doc(id);
    assert.equal(d.kind, 'scan_pdf');
    assert.ok(!d.issues.some((i: any) => i.code === 'TEXT_LAYER_MISMATCH'), JSON.stringify(d.issues));
    assert.match(d.issues.find((i: any) => i.code === 'PDF_TEXT_LAYER').message, /only a little embedded text.*treated as a scan/);
    assert.equal(d.status, 'ready', d.reason);
  });

  test('F8: a true text PDF with one misread value is still held by the PDF-text check', async () => {
    const id = await add(misreadTextPdf);
    const d = await doc(id);
    assert.equal(d.kind, 'text_pdf');
    assert.match(d.issues.find((i: any) => i.code === 'PDF_TEXT_LAYER').message, /has its own text/);
    assert.equal(d.status, 'held');
    assert.ok(d.issues.some((i: any) => i.code === 'TEXT_LAYER_MISMATCH' && /OSK-26-0113/.test(i.message)));
  });

  test('N1: a text PDF misread in 5 of 8 key values (arithmetic consistent) is held and cannot be registered', async () => {
    const id = await add(misread5);
    const d = await doc(id);
    assert.equal(d.kind, 'text_pdf');
    assert.equal(d.status, 'held');
    assert.ok(
      d.issues.some((i: any) => i.code === 'TEXT_LAYER_MISMATCH' && /YM-2026-0170/.test(i.message)),
      JSON.stringify(d.issues),
    );
    assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'skipped');
    assert.ok(!(await records()).some((r) => r.invoice_number === 'YM-2026-0170'));
  });

  test('N1: a text PDF misread in all 8 key values is held and cannot be registered', async () => {
    const id = await add(misread8);
    const d = await doc(id);
    assert.equal(d.kind, 'text_pdf');
    assert.equal(d.status, 'held');
    assert.ok(
      d.issues.some((i: any) => i.code === 'TEXT_LAYER_MISMATCH'),
      JSON.stringify(d.issues),
    );
    assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'skipped');
    assert.ok(!(await records()).some((r) => r.invoice_number === 'YM-2026-0108'));
  });

  test('N1 (d): a letter-spaced text layer is not silently treated as a scan; it is checked and held', async () => {
    const id = await add(letterSpacedPdf);
    const d = await doc(id);
    assert.equal(d.kind, 'text_pdf');
    assert.equal(d.status, 'held');
    assert.ok(
      d.issues.some((i: any) => i.code === 'TEXT_LAYER_MISMATCH'),
      JSON.stringify(d.issues),
    );
  });

  test('R2: a correct reading held only because the PDF text is letter-spaced can be cleared by a person with a reason, then registers', async () => {
    const id = (await getJson(`${t.baseUrl}/api/documents`)).find((d: any) => d.fileName === 'letter-spaced.pdf').id;
    const before = await doc(id);
    const issue = before.issues.find((i: any) => i.code === 'TEXT_LAYER_MISMATCH');
    assert.equal(issue.clearWith, 'textLayer');
    assert.ok(issue.values.length > 0);
    const others = before.issues.filter((i: any) => i.clearWith && i.clearWith !== 'textLayer').map((i: any) => i.clearWith);
    const refused = await save(id, () => {}, { acknowledge: ['textLayer', ...others] });
    assert.equal(refused.status, 400);
    assert.match(refused.body.error, /reason is required.*cleared:textLayer/);
    const ok = await save(id, () => {}, {
      acknowledge: ['textLayer', ...others],
      reason: 'Test: checked each value against the page; the PDF spaces out its digits.',
    });
    assert.equal(ok.body.status, 'ready', ok.body.reason);
    assert.match(ok.body.draft.acknowledgements.textLayer, /^Covers .*Total 436,700.*: Test: checked each value/);
    assert.ok(ok.body.issues.some((i: any) => i.code === 'TEXT_LAYER_REVIEWED'));
    assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'registered');
  });

  test('N4 (lock): a re-check started before a review save cannot overwrite the saved values with stale ones', async () => {
    // Without the lock, the save finishes first and the slow re-check, worked out from the old
    // version, then writes the old invoice number back over the new one with the same status.
    const id = await add(path.join(SAMPLES, 'invoice_06.jpg'));
    assert.equal((await doc(id)).status, 'ready');
    front.state.delayNextInvoicesMs = 1500; // the re-check's reply is slow
    const recheck = postJson(`${t.baseUrl}/api/documents/${id}/recheck`, {});
    await new Promise((ok) => setTimeout(ok, 200));
    const saved = await save(
      id,
      (d) => {
        d.invoiceNumber = 'YM-2026-0122-B';
      },
      { reason: 'Test: corrected number.' },
    );
    await recheck;
    assert.equal(saved.status, 200);
    const row = t.app.store.document(id)!;
    assert.equal(row.invoice_number, 'YM-2026-0122-B');
    assert.match(row.duplicate_key ?? '', /YM-2026-0122-B$/);
  });

  test('F11: malformed or oversized requests get 400 or 413 with a plain message', async () => {
    const raw = async (p: string, body?: string, headers: Record<string, string> = {}) => {
      // Sent as the app's own screens send it, so these reach the body checks.
      const res = await fetch(t.baseUrl + p, {
        method: 'POST',
        body,
        headers: { 'X-InvoiceOps-Request': '1', 'Content-Type': 'application/json', ...headers },
      });
      return { status: res.status, error: (await res.json()).error as string };
    };
    assert.equal((await raw('/api/register', '{')).status, 400);
    assert.equal((await raw('/api/register', '{"ids":"1"}')).status, 400);
    assert.equal((await raw('/api/register')).status, 400);
    assert.equal((await raw('/api/documents/1/review', 'x')).status, 400);
    assert.equal((await raw('/api/documents/1/review', '{}')).status, 400);
    assert.equal((await raw('/api/documents', 'abc', { 'X-File-Name': '%E0%A4%A' })).status, 400);
    const big = await raw('/api/register', JSON.stringify({ ids: [1], pad: 'x'.repeat(1_100_000) }));
    assert.equal(big.status, 413);
    assert.match(big.error, /larger than/);
    assert.equal((await fetch(`${t.baseUrl}/api/status`)).status, 200);
  });
});

// ---------- checks and conversion (no app) ----------

const TAX_CODES: TaxCode[] = [
  { tax_code: 'T10', rate: 0.1, label: '10%' },
  { tax_code: 'T08', rate: 0.08, label: '8%' },
];
const PARTNERS: Partner[] = JSON.parse(
  readFileSync(path.join(ROOT, 'accounting_api.py'), 'utf8').match(/PARTNERS = json\.loads\(r"""([\s\S]*?)"""\)/)![1],
);

function reading(over: Partial<ModelExtraction> = {}): ModelExtraction {
  return {
    is_invoice: true,
    supplier_name: '株式会社山田製作所',
    registration_number: 'T1010001000101',
    invoice_number: 'X-1',
    issue_date: '2026年1月7日',
    due_date: '2026年2月28日',
    currency: 'JPY',
    headline_total: '1,100',
    lines: [{ description: 'item', quantity: null, unit: '式', unit_price: null, tax_rate: null, amount: '1,000' }],
    subtotal: '1,000',
    tax_rows: [{ rate: '10%', base: '1,000', tax: '100' }],
    total: '1,100',
    handwriting: [],
    unclear_fields: [],
    page_count_seen: 1,
    ...over,
  };
}
const holds = (m: ModelExtraction) =>
  runChecks(toDraft(m), { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null })
    .issues.filter((i) => i.severity === 'hold')
    .map((i) => i.code);

describe('checks and conversion', () => {
  test('F4: a registration-number match with a printed name that is neither name nor alias is held; a reviewer choice clears it', () => {
    const m = reading({ supplier_name: '株式会社鈴木商事' });
    assert.deepEqual(holds(m), ['SUPPLIER_NAME_UNKNOWN']);
    const d = toDraft(m);
    d.partnerOverride = { partnerCode: 'P-1001', reason: 'Test: trading name confirmed.' };
    assert.deepEqual(
      runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.filter((i) => i.severity === 'hold'),
      [],
    );
    assert.deepEqual(holds(reading({ supplier_name: 'ヤマダ製作所' })), [], 'a listed alias is fine');
  });

  test('R1: text or scan is judged page by page', async () => {
    const header = 'RICOH MP C3004 2026/01/07 10:32 SCAN0001';
    const eightPages = Array.from({ length: 8 }, (_, i) => `--- page ${i + 1} ---\n${header}`).join('\n');
    assert.equal(classifyTextLayer(eightPages).isText, false);
    const sample02 = await readPdf(readFileSync(path.join(SAMPLES, 'invoice_02.pdf')));
    assert.ok(sample02.ok && sample02.pages === 2);
    assert.equal(sample02.ok && classifyTextLayer(sample02.text).isText, true);
  });

  test('R2: an acknowledged missing value is cleared; a value that was not acknowledged is still held', () => {
    const text =
      '請求書番号: X-1 発行日: 2026年1月7日 お支払期日: 2026年2月28日 登録番号: T1010001000101 item 1,000 小計 1,000 消費税 100 合計 1,100';
    const d = toDraft(reading({ invoice_number: 'X-7' }));
    const check = () => runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: text }).issues;
    const first = check().find((i) => i.code === 'TEXT_LAYER_MISMATCH')!;
    assert.deepEqual(first.values, ['Invoice number "X-7"']);
    d.textLayerAcknowledged = first.values;
    d.acknowledgements.textLayer = 'Covers Invoice number "X-7": test';
    assert.ok(!check().some((i) => i.code === 'TEXT_LAYER_MISMATCH'));
    d.total.value = 1101; // a new value goes missing: held again, naming only that value
    const again = check().find((i) => i.code === 'TEXT_LAYER_MISMATCH')!;
    assert.deepEqual(again.values, ['Total 1,101']);
  });

  test('R3: values printed beside ASCII text with only spaces between are found; A-1 is not found in A-10', () => {
    const text = 'A-1  T1010001000101\nIssue 2026/01/07 Due 2026/02/28 item 1,000 subtotal 1,000 tax 100 total 1,100';
    const d = toDraft(reading({ invoice_number: 'A-1', issue_date: '2026/01/07', due_date: '2026/02/28' }));
    const codes = (t2: string) =>
      runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: t2 })
        .issues.filter((i) => i.severity === 'hold')
        .map((i) => i.code);
    assert.deepEqual(codes(text), []);
    assert.deepEqual(codes(text.replace('A-1 ', 'A-10 ')), ['TEXT_LAYER_MISMATCH']);
  });

  test('N2: abbreviated legal forms match; a different position or a branch suffix is still held', () => {
    for (const name of ['㈱山田製作所', '(株)山田製作所', '（株）山田製作所', '株式会社 山田製作所'])
      assert.deepEqual(holds(reading({ supplier_name: name })), [], name);
    for (const name of ['山田製作所株式会社', '株式会社山田製作所 本社', '㈲山田製作所'])
      assert.deepEqual(holds(reading({ supplier_name: name })), ['SUPPLIER_NAME_UNKNOWN'], name);
    assert.deepEqual(holds(reading({ supplier_name: '㈲佐藤商店', registration_number: 'T2020002000202' })), []);
  });

  test('N2: the other direction, a master that abbreviates and an invoice that spells it out', () => {
    const master: Partner[] = [{ partner_code: 'P-9', name: '(株)テスト工業', aliases: ['㈲テスト'], registration_no: 'T9999999999999' }];
    const match = (name: string) =>
      runChecks(toDraft(reading({ supplier_name: name, registration_number: null })), {
        partners: master,
        taxCodes: TAX_CODES,
        textLayer: null,
      }).supplier;
    assert.equal((match('株式会社テスト工業') as any).partner?.partner_code, 'P-9');
    assert.equal((match('有限会社テスト') as any).by, 'alias');
    assert.equal(match('テスト工業株式会社').kind, 'none');
  });

  test('F5: a tax row with no amount, a second row for one rate, or a row with no rate is held', () => {
    assert.ok(
      holds(reading({ tax_rows: [{ rate: '10%', base: '1,000', tax: null }], total: '1,000', headline_total: '1,000' })).includes(
        'TAX_ROW_NO_AMOUNT',
      ),
    );
    assert.ok(
      holds(
        reading({
          tax_rows: [
            { rate: '10%', base: '1,000', tax: '100' },
            { rate: '10%', base: null, tax: '100' },
          ],
          total: '1,200',
          headline_total: '1,200',
        }),
      ).includes('TAX_ROW_DUPLICATE'),
    );
    assert.ok(
      holds(
        reading({
          tax_rows: [
            { rate: '10%', base: '1,000', tax: '100' },
            { rate: null, base: null, tax: '50' },
          ],
          total: '1,150',
          headline_total: '1,150',
        }),
      ).includes('TAX_ROW_NO_RATE'),
    );
  });

  test('F6: dates in the draft must be real ISO dates', () => {
    for (const value of ['2026-02-30', 'next month', '2026/03/15']) {
      const d = toDraft(reading());
      d.dueDate.value = value;
      assert.ok(
        runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.some((i) => i.code === 'INVALID_DATE'),
        value,
      );
    }
  });

  test('F9: era dates must lie inside the era', () => {
    for (const bad of ['令和元年4月1日', '平成35年1月1日', '令和0年1月1日', 'S64.1.10', '平成31年5月1日'])
      assert.equal(parseDate(bad).value, null, bad);
    assert.equal(parseDate('令和元年5月1日').value, '2019-05-01');
    assert.equal(parseDate('平成31年4月30日').value, '2019-04-30');
    assert.equal(parseDate('S64.1.7').value, '1989-01-07');
  });

  test('F10: only correctly grouped thousands; a dot and three digits is unreadable', () => {
    for (const bad of ['12,34', '1,0,0,0', '1.000', '1,234.500']) assert.ok(parseAmount(bad).error, bad);
    assert.equal(parseAmount('1,234,567').value, 1234567);
    assert.equal(parseAmount('1.5').value, 1.5);
    assert.ok(
      holds(
        reading({ lines: [{ description: 'item', quantity: '1.000', unit: '個', unit_price: null, tax_rate: null, amount: '1,000' }] }),
      ).includes('UNREADABLE_VALUE'),
    );
  });
});

describe('F5: every reading the checks pass produces a payload the unchanged accounting API accepts', () => {
  let mock: { url: string; stop: () => void };
  before(async () => {
    mock = await startMockApi();
  });
  after(() => mock.stop());

  test('all hand-written readings in the fixtures, after any person-only holds are acknowledged, plus varied tax layouts', async () => {
    const candidates: ModelExtraction[] = [...loadFixtures().values()].map((f) => f.output);
    candidates.push(
      reading({
        lines: [
          { description: 'a', quantity: '3', unit: '個', unit_price: '333', tax_rate: '8%', amount: '999' },
          { description: 'b', quantity: null, unit: null, unit_price: null, tax_rate: '10%', amount: '1,001' },
          { description: 'c', quantity: null, unit: '式', unit_price: null, tax_rate: '10%', amount: '△ 200' },
        ],
        subtotal: '1,800',
        tax_rows: [
          { rate: '8%', base: '999', tax: '79' },
          { rate: '10%', base: '801', tax: '80' },
        ],
        total: '1,959',
        headline_total: '1,959',
      }),
    );
    let accepted = 0;
    for (const [i, m] of candidates.entries()) {
      const d = toDraft(m);
      d.acknowledgements = { handwriting: 'test', unclear: 'test' };
      const r = runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null });
      if (r.issues.some((x) => x.severity === 'hold')) continue;
      const partner = r.supplier.kind === 'matched' ? r.supplier.partner.partner_code : null;
      const payload = buildPayload(d, partner, r.lineTaxCodes)!;
      payload.invoice_number = `READY-${i}`; // unique, so the mock's duplicate rule does not interfere
      const res = await (
        await fetch(`${mock.url}/invoices`, {
          method: 'POST',
          headers: { ...API_KEY, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        })
      ).json();
      assert.ok(res.success, `${m.invoice_number}: ${JSON.stringify(res.error)}`);
      accepted++;
    }
    assert.ok(accepted >= 11, `only ${accepted} readings reached ready`);
  });
});

/** A one-page PDF whose only text is the given line, in Helvetica. */
function minimalPdf(text: string): Buffer {
  const stream = `BT /F1 9 Tf 20 820 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((o, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}
