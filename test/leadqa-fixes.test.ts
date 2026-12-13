// Defects found by the independent Lead QA (docs/build-record.md, D-B01 to D-B03).

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Partner, TaxCode } from '../src/accounting.ts';
import { runChecks } from '../src/checks.ts';
import { toDraft } from '../src/convert.ts';
import type { ModelExtraction } from '../src/extraction/schema.ts';
import { parseAmount } from '../src/normalise.ts';
import { confirmSelection, getJson, postJson, ROOT, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor } from './support/stub-extractor.ts';

const PARTNERS: Partner[] = JSON.parse(
  readFileSync(path.join(ROOT, 'accounting_api.py'), 'utf8').match(/PARTNERS = json\.loads\(r"""([\s\S]*?)"""\)/)![1],
);
const TAX_CODES: TaxCode[] = [
  { tax_code: 'T10', rate: 0.1, label: 'Consumption tax 10%' },
  { tax_code: 'T08', rate: 0.08, label: 'Consumption tax 8%' },
];

function reading(over: Partial<ModelExtraction> = {}): ModelExtraction {
  return {
    is_invoice: true,
    supplier_name: '新星ロジスティクス株式会社',
    registration_number: 'T9090009000909',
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
/** Hold codes after a reviewer chooses `partnerCode`, optionally with every acknowledgement given. */
function holdsWithChoice(m: ModelExtraction, partnerCode: string, acknowledgeAll = false) {
  const d = toDraft(m);
  d.partnerOverride = { partnerCode, reason: 'Test: reviewer choice.' };
  if (acknowledgeAll)
    d.acknowledgements = {
      handwriting: 'x',
      unclear: 'x',
      possibleDuplicate: 'x',
      readings: 'x',
      textLayer: 'x',
      pdfMarks: 'x',
      pages: 'x',
    };
  return runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.filter((i) => i.severity === 'hold');
}
const codesOf = (issues: { code: string }[]) => issues.map((i) => i.code);

describe('D-B01: a reviewer supplier choice must agree with the invoice', () => {
  test('a well-formed registration number of another partner: held, and no acknowledgement clears it', () => {
    const issues = holdsWithChoice(reading(), 'P-1001');
    assert.deepEqual(codesOf(issues), ['SUPPLIER_CHOICE_CONTRADICTED']);
    assert.match(
      issues[0].message,
      /株式会社山田製作所 \(P-1001\) has registration number T1010001000101, but this invoice's is T9090009000909/,
    );
    assert.match(issues[0].message, /add the supplier there first/);
    assert.match(issues[0].message, /If the registration number was misread, correct it with a written reason/);
    assert.equal(issues[0].clearWith, undefined);
    assert.deepEqual(codesOf(holdsWithChoice(reading(), 'P-1001', true)), ['SUPPLIER_CHOICE_CONTRADICTED']);
  });

  test("the registration number is the chosen partner's: accepted (the SUPPLIER_NAME_UNKNOWN case is still cleared this way)", () => {
    // P-1001's number with a printed name that is neither its name nor an alias.
    const m = reading({ supplier_name: '株式会社鈴木商事', registration_number: 'T1010001000101' });
    assert.deepEqual(
      codesOf(
        runChecks(toDraft(m), { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.filter((i) => i.severity === 'hold'),
      ),
      ['SUPPLIER_NAME_UNKNOWN'],
    );
    assert.deepEqual(codesOf(holdsWithChoice(m, 'P-1001')), []);
  });

  test("no registration number: accepted only if the printed name is the partner's name or a listed alias", () => {
    assert.deepEqual(codesOf(holdsWithChoice(reading({ supplier_name: 'ヤマダ製作所', registration_number: null }), 'P-1001')), []);
    assert.deepEqual(
      codesOf(holdsWithChoice(reading({ supplier_name: '株式会社 山田製作所', registration_number: null }), 'P-1001')),
      [],
      'after folding',
    );
    const unknown = holdsWithChoice(reading({ registration_number: null }), 'P-1001');
    assert.deepEqual(codesOf(unknown), ['SUPPLIER_CHOICE_CONTRADICTED']);
    assert.match(unknown[0].message, /neither the name nor a listed alias of the chosen supplier 株式会社山田製作所 \(P-1001\)/);
  });

  test('a malformed registration number is not usable: the printed name decides, and the format is still held', () => {
    const named = holdsWithChoice(reading({ supplier_name: '山田製作所', registration_number: 'T10100' }), 'P-1001');
    assert.deepEqual(codesOf(named), ['MALFORMED_FIELD']);
    assert.deepEqual(codesOf(holdsWithChoice(reading({ registration_number: 'T90900' }), 'P-1001')), [
      'MALFORMED_FIELD',
      'SUPPLIER_CHOICE_CONTRADICTED',
    ]);
  });

  describe('through the app on invoice 10 (supplier not in the master)', () => {
    let t: TestApp;
    let id: number;
    before(async () => {
      t = await startTestApp(createStubExtractor());
      id = (await upload(t.baseUrl, path.join(SAMPLES, 'invoice_10.jpg'))).id;
      await t.app.pipeline.idle();
    });
    after(async () => {
      await t.close();
    });
    const review = async (body: Record<string, unknown>) => {
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      return postJson(`${t.baseUrl}/api/documents/${id}/review`, { draft: d.draft, acknowledge: [], partnerCode: null, ...body });
    };

    test('the QA steps: choose P-1001 with a reason, even one that says it is right: held, Register refused', async () => {
      const r = await review({ partnerCode: 'P-1001', reason: 'Deliberately wrong choice for the test.' });
      assert.equal(r.body.status, 'held');
      assert.ok(codesOf(r.body.issues).includes('SUPPLIER_CHOICE_CONTRADICTED'));
      assert.equal((await confirmSelection(t.baseUrl, [id])).body[0].outcome, 'skipped');
    });

    test('changing a scan registration number cannot establish an unrelated supplier', async () => {
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      d.draft.registrationNumber = 'T3030003000303';
      const r = await postJson(`${t.baseUrl}/api/documents/${id}/review`, {
        draft: d.draft,
        acknowledge: [],
        partnerCode: 'P-1003',
        reason: 'Test: the registration number was misread; the page shows T3030003000303.',
      });
      assert.ok(codesOf(r.body.issues).includes('SUPPLIER_CHOICE_CONTRADICTED'));
      assert.equal(r.body.status, 'held');
      assert.ok(!codesOf(r.body.issues).includes('SUPPLIER_MATCH'));
    });
  });
});

describe('D-B02: an amount written with the currency code JPY', () => {
  test('JPY before or after the number, with or without a space, and 円, are read', () => {
    for (const printed of ['JPY 3,850', 'JPY3,850', '3,850 JPY', '3,850円', 'jpy 3,850', 'JPY ¥3,850', '¥3,850'])
      assert.deepEqual(parseAmount(printed), { value: 3850 }, printed);
  });

  test('another currency code is not read as yen: it stays held', () => {
    for (const printed of ['USD 3,850', '3,850 USD', 'EUR3,850'])
      assert.match(parseAmount(printed).error ?? '', /is not a number/, printed);
    const holds = runChecks(
      toDraft(reading({ supplier_name: '株式会社山田製作所', registration_number: 'T1010001000101', headline_total: 'USD 1,100' })),
      {
        partners: PARTNERS,
        taxCodes: TAX_CODES,
        textLayer: null,
      },
    ).issues.filter((i) => i.severity === 'hold');
    assert.deepEqual(codesOf(holds), ['UNREADABLE_VALUE']);
  });

  test('a "TOTAL DUE JPY 3,850" headline is not held', () => {
    const m = reading({
      supplier_name: '株式会社山田製作所',
      registration_number: 'T1010001000101',
      lines: [{ description: 'item', quantity: null, unit: '式', unit_price: null, tax_rate: null, amount: '3,500' }],
      subtotal: '3,500',
      tax_rows: [{ rate: '10%', base: '3,500', tax: '350' }],
      total: '3,850',
      headline_total: 'JPY 3,850',
    });
    const d = toDraft(m);
    assert.equal(d.headlineTotal.value, 3850);
    assert.deepEqual(
      codesOf(runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.filter((i) => i.severity === 'hold')),
      [],
    );
  });
});

describe('D-B03: the fractional-value message names the value that was checked', () => {
  test('the saved value, and the printed one where it differs', () => {
    const d = toDraft(
      reading({
        supplier_name: '株式会社山田製作所',
        registration_number: 'T1010001000101',
        lines: [{ description: 'item', quantity: '2', unit: '個', unit_price: '500', tax_rate: null, amount: '1,000' }],
      }),
    );
    d.lines[0].quantity = { ...d.lines[0].quantity, value: 1.5 };
    const issue = runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.find(
      (i) => i.code === 'FRACTIONAL_VALUE',
    );
    assert.equal(
      issue?.message,
      'Line 1 quantity 1.5 (printed 2) is not a whole number; the accounting system accepts whole numbers only.',
    );
    // Printed as a fraction: no "(printed …)" repeating the same value.
    const printedFraction = toDraft(
      reading({
        supplier_name: '株式会社山田製作所',
        registration_number: 'T1010001000101',
        lines: [{ description: 'item', quantity: '1.5', unit: 'kg', unit_price: '1,000', tax_rate: null, amount: '1,500' }],
        subtotal: '1,500',
      }),
    );
    assert.equal(
      runChecks(printedFraction, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.find(
        (i) => i.code === 'FRACTIONAL_VALUE',
      )?.message,
      'Line 1 quantity 1.5 is not a whole number; the accounting system accepts whole numbers only.',
    );
  });

  test('through a review save, as the QA did: the message names 1.5 and the printed 2', async () => {
    const t = await startTestApp(createStubExtractor());
    try {
      const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
      await t.app.pipeline.idle();
      const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
      const line = d.draft.lines.findIndex((l: any) => l.quantity.value != null);
      const printed = d.draft.lines[line].quantity.printed;
      d.draft.lines[line].quantity.value = '1.5';
      const r = await postJson(`${t.baseUrl}/api/documents/${id}/review`, {
        draft: d.draft,
        acknowledge: [],
        partnerCode: null,
        reason: 'Test: fractional quantity.',
      });
      const issue = r.body.issues.find((i: any) => i.code === 'FRACTIONAL_VALUE');
      assert.equal(
        issue.message,
        `Line ${line + 1} quantity 1.5 (printed ${printed}) is not a whole number; the accounting system accepts whole numbers only.`,
      );
    } finally {
      await t.close();
    }
  });
});
