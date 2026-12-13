// The 12 samples through the whole app, with the test stub's hand-written readings in place of
// the model and the real accounting API. Expected outcomes are scope section 4.
// These are results of the app's logic on hand-written readings, not measured model results.

import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { confirmSelection, getJson, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor } from './support/stub-extractor.ts';

const FILES = Array.from(
  { length: 12 },
  (_, i) => `invoice_${String(i + 1).padStart(2, '0')}.${[1, 2, 3, 9].includes(i + 1) ? 'pdf' : 'jpg'}`,
);
const EXPECTED: Record<string, { status: string; code?: string }> = {
  'invoice_01.pdf': { status: 'ready' },
  'invoice_02.pdf': { status: 'ready' },
  'invoice_03.pdf': { status: 'ready' },
  'invoice_04.jpg': { status: 'held', code: 'HANDWRITING' },
  'invoice_05.jpg': { status: 'ready' },
  'invoice_06.jpg': { status: 'ready' },
  'invoice_07.jpg': { status: 'duplicate', code: 'DUPLICATE_OF_DOCUMENT' },
  'invoice_08.jpg': { status: 'held', code: 'HANDWRITING' },
  'invoice_09.pdf': { status: 'held', code: 'TOTAL_MISMATCH' },
  'invoice_10.jpg': { status: 'held', code: 'SUPPLIER_NOT_IN_ACCOUNTING' },
  'invoice_11.jpg': { status: 'ready' },
  'invoice_12.jpg': { status: 'ready' },
};

async function uploadAll(t: TestApp, files: string[]) {
  const ids: Record<string, number> = {};
  for (const f of files) ids[f] = (await upload(t.baseUrl, path.join(SAMPLES, f))).id;
  await t.app.pipeline.idle();
  return ids;
}

describe('the 12 samples, in order 01 to 12', () => {
  let t: TestApp;
  let ids: Record<string, number>;
  const doc = (f: string) => getJson(`${t.baseUrl}/api/documents/${ids[f]}`);

  before(async () => {
    t = await startTestApp(createStubExtractor());
    ids = await uploadAll(t, FILES);
  });
  after(async () => {
    await t.close();
  });

  for (const f of FILES) {
    test(`${f} ends ${EXPECTED[f].status}${EXPECTED[f].code ? ` (${EXPECTED[f].code})` : ''}`, async () => {
      const d = await doc(f);
      assert.equal(d.status, EXPECTED[f].status, d.reason);
      if (EXPECTED[f].code)
        assert.ok(
          d.issues.some((i: any) => i.code === EXPECTED[f].code),
          JSON.stringify(d.issues),
        );
    });
  }

  test('the route comes from content: text PDFs, a scan-only PDF, images', async () => {
    for (const f of ['invoice_01.pdf', 'invoice_02.pdf', 'invoice_03.pdf']) assert.equal((await doc(f)).kind, 'text_pdf', f);
    assert.equal((await doc('invoice_09.pdf')).kind, 'scan_pdf');
    assert.equal((await doc('invoice_04.jpg')).kind, 'image');
  });

  test('02 has 26 lines across two pages', async () => {
    const d = await doc('invoice_02.pdf');
    assert.equal(d.pages, 2);
    assert.equal(d.draft.lines.length, 26);
  });

  test('01-03 keep their units, and the PDF text layer read by the app contains them', async () => {
    for (const f of ['invoice_01.pdf', 'invoice_02.pdf', 'invoice_03.pdf']) {
      const d = await doc(f);
      assert.ok(
        d.draft.lines.every((l: any) => l.unit && !l.unitFilledByRule),
        f,
      );
      assert.match(d.textLayer, /個/);
      assert.match(d.textLayer, /請求書番号/, 'Japanese text is intact in the text layer');
    }
    assert.match((await doc('invoice_01.pdf')).textLayer, /式/);
    assert.match((await doc('invoice_03.pdf')).textLayer, /袋/);
  });

  test('11 has converted era dates; 04 slash dates', async () => {
    const d11 = await doc('invoice_11.jpg');
    assert.deepEqual(d11.draft.issueDate, { printed: '令和8年2月5日', value: '2026-02-05' });
    assert.equal(d11.draft.dueDate.value, '2026-03-31');
    assert.equal((await doc('invoice_04.jpg')).draft.issueDate.value, '2026-01-18');
  });

  test('12 has the discount as -30,000', async () => {
    const line = (await doc('invoice_12.jpg')).draft.lines[2];
    assert.equal(line.amount.value, -30000);
    assert.match(line.amount.printed, /△/);
  });

  test('05 keeps empty quantities and unit prices', async () => {
    const lines = (await doc('invoice_05.jpg')).draft.lines;
    assert.equal(lines[0].quantity.value, null);
    assert.equal(lines[0].unitPrice.value, null);
    assert.equal(lines[1].quantity.value, 6);
  });

  test('06, printed under an alias, is matched to the right partner and the alias is shown', async () => {
    const d = await doc('invoice_06.jpg');
    assert.equal(d.partnerCode, 'P-1001');
    // Its registration number is printed, so that matches first; the name is reported as an alias.
    assert.ok(
      d.issues.some((i: any) => i.code === 'SUPPLIER_MATCH' && /an alias listed in the master/.test(i.message)),
      JSON.stringify(d.issues),
    );
  });

  test("the handwriting hold labels the model's reading as a guess and sends the reviewer to the document", async () => {
    const issue = (await doc('invoice_08.jpg')).issues.find((i: any) => i.code === 'HANDWRITING');
    assert.match(issue.message, /read it on the document itself, not from this description/);
    assert.match(issue.message, /model's guess at the meaning/);
  });

  test('09 shows 134,088 + 13,408 = 147,496 against the printed 147,497, after one second look', async () => {
    const d = await doc('invoice_09.pdf');
    const issue = d.issues.find((i: any) => i.code === 'TOTAL_MISMATCH');
    assert.match(issue.message, /= 147,496, but the printed total is 147,497/);
    assert.equal(issue.calculated, '134,088 + 13,408 = 147,496');
    assert.ok(d.secondLookDone);
    assert.deepEqual(
      d.versions.map((v: any) => v.source),
      ['model', 'second_look'],
    );
    assert.ok(d.issues.some((i: any) => i.code === 'SECOND_LOOK_SAME'));
  });

  test('uploading the same file twice does not create a second invoice', async () => {
    const again = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_03.pdf'), 'renamed-copy.pdf');
    assert.deepEqual(again, { id: ids['invoice_03.pdf'], alreadyUploaded: true });
    assert.equal((await getJson(`${t.baseUrl}/api/documents`)).length, 12);
  });

  test('a broken file and an unsupported file each get a recorded failure; others continue', async () => {
    const dir = os.tmpdir();
    const broken = path.join(dir, `broken-${process.pid}.pdf`);
    writeFileSync(broken, '%PDF-1.4\nthis is not really a pdf');
    const text = path.join(dir, `notes-${process.pid}.jpg`);
    writeFileSync(text, 'plain text with a .jpg name');
    const a = await upload(t.baseUrl, broken);
    const b = await upload(t.baseUrl, text);
    await t.app.pipeline.idle();
    const da = await getJson(`${t.baseUrl}/api/documents/${a.id}`);
    const db = await getJson(`${t.baseUrl}/api/documents/${b.id}`);
    assert.equal(da.status, 'failed');
    assert.match(da.reason, /could not be opened/);
    assert.equal(db.status, 'failed');
    // Named .jpg, but not a JPEG: said in those words (QA D04), not "unsupported type".
    assert.match(db.reason, /ends in \.jpg, but its content is not a PDF, JPEG or PNG/);
  });

  test('the seven ready samples register with accounting IDs; repeating creates nothing new; 07, 09, 10 are not sent', async () => {
    const all = await getJson(`${t.baseUrl}/api/documents`);
    const ready = all.filter((d: any) => d.status === 'ready').map((d: any) => d.id);
    assert.equal(ready.length, 7);

    const first = await confirmSelection(t.baseUrl, ready);
    assert.deepEqual(
      first.body.map((r: any) => r.outcome),
      Array(7).fill('registered'),
    );
    const second = await confirmSelection(t.baseUrl, ready);
    assert.deepEqual(
      second.body.map((r: any) => r.outcome),
      Array(7).fill('skipped'),
    );

    const notReady = [ids['invoice_07.jpg'], ids['invoice_09.pdf'], ids['invoice_10.jpg']];
    const third = await confirmSelection(t.baseUrl, notReady);
    assert.deepEqual(
      third.body.map((r: any) => r.outcome),
      ['skipped', 'skipped', 'skipped'],
    );

    const records = await getJson(`${t.apiUrl}/invoices`, { headers: { 'X-API-Key': 'demo-key-1234' } });
    assert.equal(records.data.invoices.length, 7);
    const numbers = records.data.invoices.map((r: any) => r.invoice_number);
    for (const f of ['invoice_09.pdf', 'invoice_10.jpg']) {
      assert.ok(!numbers.includes((await doc(f)).invoiceNumber), `${f} must not be registered`);
    }
  });
});

describe('two clicks at once', () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp(createStubExtractor());
  });
  after(async () => {
    await t.close();
  });

  test('send a ready invoice only once', async () => {
    const ids = await uploadAll(t, ['invoice_05.jpg']);
    const id = ids['invoice_05.jpg'];
    const [a, b] = await Promise.all([confirmSelection(t.baseUrl, [id]), confirmSelection(t.baseUrl, [id])]);
    assert.deepEqual([a.body[0].outcome, b.body[0].outcome].sort(), ['registered', 'skipped']);
    const records = await getJson(`${t.apiUrl}/invoices`, { headers: { 'X-API-Key': 'demo-key-1234' } });
    assert.equal(records.data.invoices.length, 1);
  });
});

describe('07 processed before 01', () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp(createStubExtractor());
  });
  after(async () => {
    await t.close();
  });

  test('01 becomes the duplicate and only one registration is possible', async () => {
    const ids = await uploadAll(t, ['invoice_07.jpg', 'invoice_01.pdf']);
    const d07 = await getJson(`${t.baseUrl}/api/documents/${ids['invoice_07.jpg']}`);
    const d01 = await getJson(`${t.baseUrl}/api/documents/${ids['invoice_01.pdf']}`);
    assert.equal(d07.status, 'ready');
    assert.equal(d01.status, 'duplicate');
    const r = await confirmSelection(t.baseUrl, [ids['invoice_07.jpg'], ids['invoice_01.pdf']]);
    assert.deepEqual(
      r.body.map((x: any) => x.outcome),
      ['registered', 'skipped'],
    );
  });
});

describe("release check: the brief's curl example registered first", () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp(createStubExtractor());
  });
  after(async () => {
    await t.close();
  });

  test('invoice 01 shows a conflict with the accounting system and is held', async () => {
    // The request body from TAKE_HOME.md section 4, unchanged.
    const curlExample = {
      partner_code: 'P-1001',
      invoice_number: 'YM-2026-0107',
      issue_date: '2026-01-07',
      due_date: '2026-02-28',
      currency: 'JPY',
      lines: [
        { description: 'Precision part A-100', quantity: 120, unit: 'pcs', unit_price: 1250, amount: 150000, tax_code: 'T10' },
        { description: 'Packing and freight', quantity: null, unit: 'lot', unit_price: null, amount: 18000, tax_code: 'T10' },
      ],
      subtotal: 168000,
      tax_amount: 16800,
      total_amount: 184800,
    };
    const posted = await fetch(`${t.apiUrl}/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': 'demo-key-1234' },
      body: JSON.stringify(curlExample),
    });
    assert.equal(posted.status, 201);

    const ids = await uploadAll(t, ['invoice_01.pdf']);
    const d = await getJson(`${t.baseUrl}/api/documents/${ids['invoice_01.pdf']}`);
    assert.equal(d.status, 'held');
    const conflict = d.issues.find((i: any) => i.code === 'ACCOUNTING_CONFLICT');
    assert.ok(conflict, JSON.stringify(d.issues));
    assert.match(conflict.printed, /subtotal 304,000/);
    assert.match(conflict.calculated, /subtotal 168,000/);
  });
});

describe('a generated invoice in a layout unlike the samples (test-inputs/, stub reading)', () => {
  let t: TestApp;
  before(async () => {
    t = await startTestApp(createStubExtractor());
  });
  after(async () => {
    await t.close();
  });

  test('a PNG with a trailing-hyphen headline and a line without unit goes through to registration', async () => {
    const { id } = await upload(t.baseUrl, path.join(SAMPLES, '..', 'test-inputs', 'outside-layout-01.png'));
    await t.app.pipeline.idle();
    const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.equal(d.kind, 'image');
    assert.equal(d.status, 'ready', d.reason);
    assert.equal(d.draft.headlineTotal.value, 111474);
    assert.equal(d.draft.lines[2].unit, '式');
    assert.ok(d.draft.lines[2].unitFilledByRule);
    const r = await confirmSelection(t.baseUrl, [id]);
    assert.equal(r.body[0].outcome, 'registered');
  });
});
