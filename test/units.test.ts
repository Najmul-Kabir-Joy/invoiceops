// Unit tests: conversion, arithmetic and tax rounding, discount sign, duplicate keys,
// supplier matching and malformed model output.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import type { Partner, TaxCode } from '../src/accounting.ts';
import { runChecks } from '../src/checks.ts';
import { toDraft } from '../src/convert.ts';
import { accountingDuplicates, duplicateKey } from '../src/duplicates.ts';
import { EXTRACTION_SCHEMA, type ModelExtraction, validate } from '../src/extraction/schema.ts';
import { normInvoiceNumber, parseAmount, parseDate, parsePercent } from '../src/normalise.ts';
import { matchSupplier } from '../src/supplier.ts';

// Shaped like the API's own lists; values are made up, not the sample suppliers.
const TAX_CODES: TaxCode[] = [
  { tax_code: 'T10', rate: 0.1, label: '10%' },
  { tax_code: 'T08', rate: 0.08, label: '8%' },
];
const PARTNERS: Partner[] = [
  { partner_code: 'P-1', name: '株式会社テスト工業', aliases: ['テスト工業', 'テスト'], registration_no: 'T1111111111111' },
  { partner_code: 'P-2', name: '有限会社サンプル', aliases: [], registration_no: 'T2222222222222' },
];

function reading(overrides: Partial<ModelExtraction> = {}): ModelExtraction {
  return {
    is_invoice: true,
    supplier_name: '株式会社テスト工業',
    registration_number: 'T1111111111111',
    invoice_number: 'A-1',
    issue_date: '2026年1月5日',
    due_date: '2026年2月5日',
    currency: 'JPY',
    headline_total: '11,000',
    lines: [{ description: '部品', quantity: '10', unit: '個', unit_price: '1,000', tax_rate: null, amount: '10,000' }],
    subtotal: '10,000',
    tax_rows: [{ rate: '10%', base: '10,000', tax: '1,000' }],
    total: '11,000',
    handwriting: [],
    unclear_fields: [],
    page_count_seen: 1,
    ...overrides,
  };
}
const check = (m: ModelExtraction, textLayer: string | null = null) =>
  runChecks(toDraft(m), { partners: PARTNERS, taxCodes: TAX_CODES, textLayer });
const codes = (m: ModelExtraction, textLayer: string | null = null) =>
  check(m, textLayer)
    .issues.filter((i) => i.severity === 'hold')
    .map((i) => i.code);

describe('date conversion', () => {
  test('western, slash, dot and hyphen forms', () => {
    assert.equal(parseDate('2026年1月7日').value, '2026-01-07');
    assert.equal(parseDate('2026/01/18').value, '2026-01-18');
    assert.equal(parseDate('2026.1.8').value, '2026-01-08');
    assert.equal(parseDate('２０２６年３月３１日').value, '2026-03-31');
    assert.equal(parseDate('2026年1月7日(水)').value, '2026-01-07');
  });
  test('Japanese eras', () => {
    assert.equal(parseDate('令和8年2月5日').value, '2026-02-05');
    assert.equal(parseDate('令和元年5月1日').value, '2019-05-01');
    assert.equal(parseDate('R8.3.31').value, '2026-03-31');
    assert.equal(parseDate('平成31年4月30日').value, '2019-04-30');
  });
  test('impossible or unknown dates are rejected, blank is empty', () => {
    assert.equal(parseDate('2026年2月30日').value, null);
    assert.ok(parseDate('2026年2月30日').error);
    assert.ok(parseDate('来月末').error);
    assert.deepEqual(parseDate(''), { value: null });
  });
});

describe('amounts and signs', () => {
  test('yen signs, commas, full-width digits', () => {
    assert.equal(parseAmount('¥72,000').value, 72000);
    assert.equal(parseAmount('￥１２０').value, 120);
    assert.equal(parseAmount('3,500円').value, 3500);
    // A trailing hyphen ends an amount (so nothing can be added); it is not a minus.
    assert.equal(parseAmount('¥111,474-').value, 111474);
    assert.equal(parseAmount('金111,474円也').error !== undefined, true, '金 prefix is not handled; reported, not guessed');
  });
  test('discount signs become negative', () => {
    assert.equal(parseAmount('△30,000').value, -30000);
    assert.equal(parseAmount('△ 30,000').value, -30000);
    assert.equal(parseAmount('▲1,000').value, -1000);
    assert.equal(parseAmount('-500').value, -500);
    assert.equal(parseAmount('−500').value, -500);
    assert.equal(parseAmount('－500').value, -500);
  });
  test('blank stays empty; text is an error; fractions are kept for the checks to reject', () => {
    assert.deepEqual(parseAmount(null), { value: null });
    assert.deepEqual(parseAmount('  '), { value: null });
    assert.ok(parseAmount('約1万').error);
    assert.equal(parseAmount('1.5').value, 1.5);
  });
  test('tax rates', () => {
    assert.equal(parsePercent('10%').value, 10);
    assert.equal(parsePercent('軽減 8％').value, 8);
  });
});

describe('checks', () => {
  test('a consistent invoice has no holds; missing unit becomes 式 by rule', () => {
    const m = reading({ lines: [{ description: '作業', quantity: null, unit: null, unit_price: null, tax_rate: null, amount: '10,000' }] });
    const result = check(m);
    assert.deepEqual(codes(m), []);
    assert.equal(toDraft(m).lines[0].unit, '式');
    assert.ok(result.issues.some((i) => i.code === 'UNIT_FILLED_BY_RULE'));
    assert.deepEqual(result.lineTaxCodes, ['T10']);
  });

  test('tax is rounded down per tax code, as the accounting system does', () => {
    // 8%: 75,840 x 0.08 = 6,067.2 -> 6,067. 10%: 39,500 -> 3,950.
    const m = reading({
      lines: [
        { description: 'a', quantity: null, unit: '式', unit_price: null, tax_rate: '8%', amount: '75,840' },
        { description: 'b', quantity: null, unit: '式', unit_price: null, tax_rate: '10%', amount: '39,500' },
      ],
      subtotal: '115,340',
      headline_total: '125,357',
      total: '125,357',
      tax_rows: [
        { rate: '10%', base: '39,500', tax: '3,950' },
        { rate: '8%', base: '75,840', tax: '6,067' },
      ],
    });
    assert.deepEqual(codes(m), []);
    const roundedUp = reading({
      ...m,
      tax_rows: [m.tax_rows[0], { rate: '8%', base: '75,840', tax: '6,068' }],
      total: '125,358',
      headline_total: '125,358',
    });
    assert.deepEqual(codes(roundedUp), ['TAX_MISMATCH']);
  });

  test('a fraction above half a yen is still rounded down, for each tax code (would fail with Math.round)', () => {
    // 10%: 1,005 x 0.10 = 100.5 -> 100. 8%: 1,010 x 0.08 = 80.8 -> 80. Rounding to nearest gives 101 and 81.
    for (const [rate, base, down] of [
      ['10%', 1005, 100],
      ['8%', 1010, 80],
    ] as const) {
      const invoice = (tax: number) =>
        reading({
          lines: [{ description: 'a', quantity: null, unit: '式', unit_price: null, tax_rate: rate, amount: base.toLocaleString('en-US') }],
          subtotal: base.toLocaleString('en-US'),
          tax_rows: [{ rate, base: base.toLocaleString('en-US'), tax: String(tax) }],
          total: (base + tax).toLocaleString('en-US'),
          headline_total: (base + tax).toLocaleString('en-US'),
        });
      assert.deepEqual(codes(invoice(down)), [], `${rate}: ${down} is accepted`);
      assert.deepEqual(codes(invoice(down + 1)), ['TAX_MISMATCH'], `${rate}: ${down + 1} is held`);
    }
  });

  test("the tax rounding repeats the API's floating-point arithmetic exactly", () => {
    // floor(base * 0.1) in IEEE doubles, the way accounting_api.py computes it.
    for (const base of [1, 10, 129, 999_999, 1_419_080, 70]) {
      assert.equal(Math.floor(base * 0.1), Math.floor(base * TAX_CODES[0].rate));
    }
  });

  test('a one-yen difference in the total is held with both figures', () => {
    const m = reading({ total: '11,001', headline_total: '11,001' });
    const issue = check(m).issues.find((i) => i.code === 'TOTAL_MISMATCH')!;
    assert.equal(issue.calculated, '10,000 + 1,000 = 11,000');
    assert.equal(issue.printed, '11,001');
    assert.equal(issue.area, 'arithmetic');
  });

  test('line arithmetic, subtotal, base and headline', () => {
    assert.deepEqual(codes(reading({ lines: [{ ...reading().lines[0], quantity: '11' }] })), ['LINE_ARITHMETIC']);
    assert.ok(codes(reading({ subtotal: '9,000' })).includes('SUBTOTAL_MISMATCH'));
    assert.deepEqual(codes(reading({ tax_rows: [{ rate: '10%', base: '9,000', tax: '1,000' }] })), ['TAX_BASE_MISMATCH']);
    assert.deepEqual(codes(reading({ headline_total: '12,000' })), ['HEADLINE_MISMATCH']);
  });

  test('dates out of order, other currencies, fractions, unknown rates, not an invoice', () => {
    assert.deepEqual(codes(reading({ due_date: '2025年12月1日' })), ['DUE_BEFORE_ISSUE']);
    assert.deepEqual(codes(reading({ currency: 'USD' })), ['NOT_JPY']);
    assert.ok(codes(reading({ lines: [{ ...reading().lines[0], quantity: '2.5', unit_price: '4,000' }] })).includes('FRACTIONAL_VALUE'));
    const fivePercent = reading({
      lines: [{ ...reading().lines[0], tax_rate: '5%' }],
      tax_rows: [{ rate: '5%', base: '10,000', tax: '500' }],
      total: '10,500',
      headline_total: '10,500',
    });
    assert.ok(codes(fivePercent).includes('NO_TAX_CODE'));
    assert.ok(codes(reading({ is_invoice: false })).includes('NOT_AN_INVOICE'));
  });

  test('a line without a rate on a multi-rate invoice goes to a person', () => {
    const m = reading({
      tax_rows: [
        { rate: '10%', base: null, tax: '1,000' },
        { rate: '8%', base: null, tax: '0' },
      ],
    });
    assert.ok(codes(m).includes('NO_TAX_RATE'));
  });

  test('handwriting and unclear fields hold until a reason is recorded', () => {
    const m = reading({
      handwriting: [{ text: '済', location: 'top', apparent_meaning: 'done' }],
      unclear_fields: [{ field: 'total', note: 'blurred' }],
    });
    assert.deepEqual(codes(m), ['HANDWRITING', 'UNCLEAR_FIELD']);
    const d = toDraft(m);
    d.acknowledgements = { handwriting: 'a filing mark, changes nothing', unclear: 'checked against the page' };
    assert.deepEqual(
      runChecks(d, { partners: PARTNERS, taxCodes: TAX_CODES, textLayer: null }).issues.filter((i) => i.severity === 'hold'),
      [],
    );
  });

  test("PDF text check: values must appear in the PDF's own text", () => {
    const text =
      '請求書番号: A-1 発行日: 2026年1月5日 お支払期日: 2026年2月5日 登録番号: T1111111111111\n部品 10 個 1,000 10,000\n小計 10,000 消費税 1,000 合計 11,000';
    assert.deepEqual(codes(reading(), text), []);
    const misread = codes(reading({ invoice_number: 'A-7' }), text);
    assert.deepEqual(misread, ['TEXT_LAYER_MISMATCH']);
    // A-1 must not be "found" inside A-10.
    assert.ok(codes(reading(), text.replace('A-1 ', 'A-10 ')).includes('TEXT_LAYER_MISMATCH'));
    // 10,000 must not be "found" inside 110,000.
    assert.ok(codes(reading(), text.replace(/ 10,000/g, ' 110,000')).includes('TEXT_LAYER_MISMATCH'));
  });
});

describe('supplier matching', () => {
  test('registration number first, then name, then alias, folding width and spaces', () => {
    assert.equal((matchSupplier('どこか', 'T1111111111111', PARTNERS) as any).partner.partner_code, 'P-1');
    assert.equal((matchSupplier('有限会社 サンプル', null, PARTNERS) as any).by, 'name');
    const alias = matchSupplier('テスト工業', null, PARTNERS) as any;
    assert.equal(alias.by, 'alias');
    assert.equal(alias.partner.partner_code, 'P-1');
    assert.equal((matchSupplier('ﾃｽﾄ工業', 'Ｔ１１１１１１１１１１１１１', PARTNERS) as any).partner.partner_code, 'P-1');
  });
  test('the nearest name is never chosen', () => {
    assert.equal(matchSupplier('株式会社テスト工業所', null, PARTNERS).kind, 'none');
  });
  test('a matching name with a different registration number goes to a person', () => {
    assert.equal(matchSupplier('有限会社サンプル', 'T9999999999999', PARTNERS).kind, 'conflict');
    assert.equal(matchSupplier('有限会社サンプル', 'T1111111111111', PARTNERS).kind, 'conflict');
  });
  test("a reviewer's choice is used and recorded", () => {
    const m = matchSupplier('知らない会社', null, PARTNERS, 'P-2') as any;
    assert.equal(m.by, 'reviewer');
    assert.equal(m.partner.partner_code, 'P-2');
  });
});

describe('duplicate keys', () => {
  test('invoice numbers fold width, case, spaces and hyphen variants', () => {
    const k = normInvoiceNumber('AB-2026-0107');
    for (const v of ['ab-2026-0107', 'ＡＢ－２０２６－０１０７', 'AB‐2026‐0107', 'AB−2026−0107', ' AB-2026-0107 ', 'AB - 2026 - 0107']) {
      assert.equal(normInvoiceNumber(v), k, v);
    }
    assert.notEqual(normInvoiceNumber('AB-2026-0108'), k);
  });
  test('the key combines supplier and number', () => {
    const d = toDraft(reading());
    assert.equal(duplicateKey(d, 'P-1'), 'partner:P-1|A-1');
  });
  test('the accounting list: same values is "already registered", different is a conflict', () => {
    const sent = {
      partner_code: 'P-1',
      invoice_number: 'a-1 ',
      lines: [{ description: 'Service', quantity: null, unit: '式', unit_price: null, amount: 10000, tax_code: 'T10' }],
      issue_date: '2026-01-05',
      due_date: '2026-02-05',
      subtotal: 10000,
      tax_amount: 1000,
      total_amount: 11000,
    };
    const record = { accounting_id: 'ACC-0001', line_count: 1, ...sent, invoice_number: 'A-1' };
    assert.equal(accountingDuplicates(sent, [record])[0].code, 'ALREADY_IN_ACCOUNTING');
    assert.equal(accountingDuplicates(sent, [{ ...record, total_amount: 12000 }])[0].code, 'ACCOUNTING_CONFLICT');
    assert.deepEqual(accountingDuplicates(sent, [{ ...record, partner_code: 'P-2' }]), []);
  });
});

describe('malformed model output', () => {
  test('a valid reading passes', () => {
    assert.deepEqual(validate(reading(), EXTRACTION_SCHEMA), []);
  });
  test('wrong types, missing fields and extra fields are reported, not repaired', () => {
    assert.ok(validate({ ...reading(), total: 11000 }, EXTRACTION_SCHEMA).some((p) => p.includes('$.total')));
    const { lines, ...noLines } = reading();
    assert.ok(validate(noLines, EXTRACTION_SCHEMA).some((p) => p.includes('$.lines: missing')));
    assert.ok(validate({ ...reading(), confidence: 0.99 }, EXTRACTION_SCHEMA).some((p) => p.includes('not expected')));
    assert.ok(validate({ ...reading(), lines: [{ description: 'x' }] }, EXTRACTION_SCHEMA).some((p) => p.includes('lines[0].amount')));
    assert.ok(validate('not json at all', EXTRACTION_SCHEMA).length);
  });
});
