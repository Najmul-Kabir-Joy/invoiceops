// Defects found by the independent black-box QA (docs/build-record.md, QA D04-D06). The screen
// defects D01-D03 are tested in a browser: test/browser/screens.browser.ts (npm run test:browser).

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import type { Partner } from '../src/accounting.ts';
import { parsePercent } from '../src/normalise.ts';
import { unusableFileReason } from '../src/pipeline.ts';
import { chooseReading } from '../src/readings.ts';
import { getJson, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor, type Fixture, loadFixtures } from './support/stub-extractor.ts';

const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
const fixtures = loadFixtures();
const readingOf = (f: string) => structuredClone(fixtures.get(sha(readFileSync(path.join(SAMPLES, f))))!.output);
const holdsOf = (d: any) => d.issues.filter((i: any) => i.severity !== 'info').map((i: any) => i.code);

describe('QA D04: an empty or mislabelled file gets the right reason', () => {
  test('the reasons, one per case', () => {
    assert.equal(unusableFileReason('empty.pdf', Buffer.alloc(0)), 'The file is empty (0 bytes). Upload the invoice file again.');
    for (const [name, kind] of [
      ['corrupt.jpg', 'JPEG'],
      ['scan.JPEG', 'JPEG'],
      ['page.png', 'PNG'],
      ['invoice.pdf', 'PDF'],
    ])
      assert.match(
        unusableFileReason(name, Buffer.from('plain text')),
        new RegExp(
          `ends in \\.${name.split('.').pop()?.toLowerCase()}, but its content is not a PDF, JPEG or PNG file \\(it is not a valid ${kind}\\)`,
        ),
        name,
      );
    assert.equal(unusableFileReason('notes.txt', Buffer.from('plain text')), 'Unsupported file type. Accepted: PDF, JPEG, PNG.');
    assert.equal(unusableFileReason('noextension', Buffer.from('x')), 'Unsupported file type. Accepted: PDF, JPEG, PNG.');
  });

  test('through the app: each fails with its reason and the others continue', async () => {
    const t = await startTestApp(createStubExtractor());
    const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-d04-'));
    try {
      const files: [string, string | Buffer, RegExp][] = [
        ['empty.pdf', Buffer.alloc(0), /^The file is empty \(0 bytes\)/],
        ['corrupt.jpg', 'plain text, not a picture', /ends in \.jpg, but its content is not a PDF, JPEG or PNG/],
        ['notes.txt', 'plain text', /^Unsupported file type/],
      ];
      const ids: number[] = [];
      for (const [name, content] of files) {
        writeFileSync(path.join(dir, name), content);
        ids.push((await upload(t.baseUrl, path.join(dir, name))).id);
      }
      const good = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
      await t.app.pipeline.idle();
      for (const [i, [name, , reason]] of files.entries()) {
        const d = await getJson(`${t.baseUrl}/api/documents/${ids[i]}`);
        assert.equal(d.status, 'failed', name);
        assert.match(d.reason, reason, name);
      }
      assert.equal((await getJson(`${t.baseUrl}/api/documents/${good.id}`)).status, 'ready');
    } finally {
      await t.close();
    }
  });
});

describe('QA D05: when the two readings differ, the draft keeps the one independent evidence supports', () => {
  const partners: Partner[] = [
    { partner_code: 'P-1004', name: '大阪機械工業株式会社', aliases: ['大阪機械工業'], registration_no: 'T4040004000404' },
    { partner_code: 'P-1001', name: '株式会社山田製作所', aliases: ['山田製作所'], registration_no: 'T1010001000101' },
  ];
  const right = 'T4040004000404';
  const wrong = 'T4040040000404';

  test('registration number, by the partner master entry of the printed supplier name: both orders', () => {
    const evidence = { partners, supplierName: '大阪機械工業株式会社', textLayer: null };
    const a = chooseReading('registration_number', right, wrong, evidence);
    assert.equal(a.kept, 'first');
    assert.match(a.why, /matches the registration number of 大阪機械工業株式会社 \(P-1004\)/);
    assert.equal(chooseReading('registration_number', wrong, right, evidence).kept, 'second');
    // By alias too.
    assert.equal(chooseReading('registration_number', wrong, right, { ...evidence, supplierName: '大阪機械工業' }).kept, 'second');
  });

  test('a text PDF: the reading found in its own text, both orders', () => {
    const textLayer = '請求書番号 YM-2026-0107\n合計 ¥334,400';
    const evidence = { partners, supplierName: null, textLayer };
    assert.equal(chooseReading('invoice_number', 'YM-2026-0107', 'YM-2026-0101', evidence).kept, 'first');
    const b = chooseReading('invoice_number', 'YM-2026-0101', 'YM-2026-0107', evidence);
    assert.equal(b.kept, 'second');
    assert.match(b.why, /appears in the PDF's own text/);
    assert.equal(chooseReading('total', '334,400', '384,400', evidence).kept, 'first');
    assert.equal(chooseReading('total', '384,400', '334,400', evidence).kept, 'second');
  });

  test('no evidence, both readings supported, or evidence pointing both ways: the first reading', () => {
    const none = chooseReading('lines[1].amount', '78,000', '72,000', { partners, supplierName: null, textLayer: null });
    assert.deepEqual(none, { kept: 'first', why: 'no independent evidence decides between them, so the first reading is kept' });
    // Both readings are in the text: no decision.
    assert.equal(chooseReading('total', '100', '200', { partners, supplierName: null, textLayer: '100 200' }).kept, 'first');
    // The master supports the second, the text supports the first.
    const conflict = chooseReading('registration_number', wrong, right, {
      partners,
      supplierName: '大阪機械工業株式会社',
      textLayer: wrong,
    });
    assert.equal(conflict.kept, 'first');
    assert.match(conflict.why, /points both ways/);
    // An unknown supplier gives the master no say.
    assert.equal(
      chooseReading('registration_number', wrong, right, { partners, supplierName: '新星ロジスティクス株式会社', textLayer: null }).kept,
      'first',
    );
  });

  describe('through the app (invoice 09, a scan whose total is 1 yen off, so a second look is made)', () => {
    let t: TestApp;
    const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-d05-'));
    const overrides = new Map<string, Fixture>();
    /** A copy of a sample (new fingerprint) with its own first and second readings. */
    const variant = (sample: string, tag: string, output: any, rereadFrom: any) => {
      const bytes = Buffer.concat([readFileSync(path.join(SAMPLES, sample)), Buffer.from(`\n%${tag}\n`)]);
      const file = path.join(dir, `${tag}${path.extname(sample)}`);
      writeFileSync(file, bytes);
      overrides.set(sha(bytes), { sha256: sha(bytes), output, rereadFrom });
      return file;
    };
    const files: Record<string, string> = {};
    before(async () => {
      const r09 = readingOf('invoice_09.pdf');
      // The QA case: first reading right, second wrong.
      files.firstRight = variant(
        'invoice_09.pdf',
        'first-right',
        { ...r09, invoice_number: 'D05-A' },
        { ...r09, registration_number: wrong },
      );
      // The earlier live case: first reading wrong, second right.
      files.secondRight = variant('invoice_09.pdf', 'second-right', { ...r09, invoice_number: 'D05-B', registration_number: wrong }, r09);
      // A text PDF (invoice 01) whose first reading of the invoice number is wrong: the PDF text decides.
      const r01 = readingOf('invoice_01.pdf');
      files.textPdf = variant('invoice_01.pdf', 'text-pdf', { ...r01, invoice_number: 'YM-2026-0101' }, r01);
      t = await startTestApp(createStubExtractor({ overrides }));
    });
    after(async () => {
      await t.close();
    });
    const run = async (file: string) => {
      const { id } = await upload(t.baseUrl, file, path.basename(file));
      await t.app.pipeline.idle();
      return getJson(`${t.baseUrl}/api/documents/${id}`);
    };

    test('first reading right: the draft keeps it, no supplier conflict, READINGS_DIFFER says which and why', async () => {
      const d = await run(files.firstRight);
      assert.equal(d.draft.registrationNumber, right);
      assert.equal(d.partnerCode, 'P-1004');
      const holds = holdsOf(d);
      assert.ok(holds.includes('READINGS_DIFFER') && holds.includes('TOTAL_MISMATCH'), holds.join());
      assert.ok(!holds.includes('SUPPLIER_CONFLICT'), holds.join());
      const differ = d.issues.find((i: any) => i.code === 'READINGS_DIFFER').message;
      assert.match(
        differ,
        new RegExp(`registration_number: first "${right}", second "${wrong}"; the draft holds the first reading because it matches`),
      );
    });

    test('second reading right: the draft takes the second, READINGS_DIFFER still holds', async () => {
      const d = await run(files.secondRight);
      assert.equal(d.draft.registrationNumber, right);
      assert.ok(holdsOf(d).includes('READINGS_DIFFER'));
      assert.match(
        d.issues.find((i: any) => i.code === 'READINGS_DIFFER').message,
        /the draft holds the second reading because it matches/,
      );
      // The first reading is stored unchanged.
      assert.equal(d.firstReading.registrationNumber, wrong);
    });

    test("a text PDF: the reading found in the PDF's own text is kept", async () => {
      const d = await run(files.textPdf);
      assert.equal(d.draft.invoiceNumber, 'YM-2026-0107');
      assert.ok(!holdsOf(d).includes('TEXT_LAYER_MISMATCH'), holdsOf(d).join());
      assert.match(
        d.issues.find((i: any) => i.code === 'READINGS_DIFFER').message,
        /invoice_number: first "YM-2026-0101", second "YM-2026-0107"; the draft holds the second reading because it appears in the PDF's own text/,
      );
    });
  });
});

describe('QA D06: tax rates written with a word or a label', () => {
  test('percent words, full width and labels are read as the rate', () => {
    for (const printed of [
      '10 percent',
      '10 per cent',
      '10 pct',
      '10 PCT.',
      '10パーセント',
      '１０％',
      '１０ パーセント',
      '税率10%',
      '消費税率 10 percent',
    ])
      assert.deepEqual(parsePercent(printed), { value: 10 }, printed);
    assert.deepEqual(parsePercent('軽減税率 8 percent'), { value: 8 });
  });

  test('a rate that is still unreadable is not guessed', () => {
    for (const printed of ['10', 'ten percent', 'percent', '税率'])
      assert.match(parsePercent(printed).error ?? '', /is not a tax rate/, printed);
  });

  test('through the app: "10 percent" makes an invoice ready; an unreadable rate stays held', async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), 'iops-d06-'));
    const overrides = new Map<string, Fixture>();
    const variant = (tag: string, rate: string) => {
      const bytes = Buffer.concat([readFileSync(path.join(SAMPLES, 'invoice_11.jpg')), Buffer.from(`\n${tag}\n`)]);
      const file = path.join(dir, `${tag}.jpg`);
      writeFileSync(file, bytes);
      const output = readingOf('invoice_11.jpg');
      output.invoice_number = `D06-${tag}`;
      output.tax_rows = output.tax_rows.map((r: any) => ({ ...r, rate }));
      output.lines = output.lines.map((l: any) => ({ ...l, tax_rate: l.tax_rate == null ? null : rate }));
      overrides.set(sha(bytes), { sha256: sha(bytes), output });
      return file;
    };
    const words = variant('words', '10 percent');
    const unreadable = variant('unreadable', 'ten percent');
    const t = await startTestApp(createStubExtractor({ overrides }));
    try {
      const a = await upload(t.baseUrl, words);
      await t.app.pipeline.idle();
      const da = await getJson(`${t.baseUrl}/api/documents/${a.id}`);
      assert.equal(da.status, 'ready', da.reason);
      assert.equal(da.draft.taxRows[0].rate, 10);
      // These two variants share supplier, total and issue date. After the second
      // upload both need a duplicate decision, independently of rate parsing.
      const b = await upload(t.baseUrl, unreadable);
      await t.app.pipeline.idle();
      const refreshed = await getJson(`${t.baseUrl}/api/documents/${a.id}`);
      assert.equal(refreshed.status, 'held');
      assert.ok(holdsOf(refreshed).includes('POSSIBLE_DUPLICATE'));
      const db = await getJson(`${t.baseUrl}/api/documents/${b.id}`);
      assert.equal(db.status, 'held');
      assert.ok(holdsOf(db).includes('POSSIBLE_DUPLICATE'));
      assert.ok(holdsOf(db).includes('UNREADABLE_VALUE'), holdsOf(db).join());
    } finally {
      await t.close();
    }
  });
});
