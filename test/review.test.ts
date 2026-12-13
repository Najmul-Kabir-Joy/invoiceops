// Review screen behaviour (through its API) and the second look.
// Uses the test stub; the "misread" case is a deliberately altered reading, labelled as a test.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { getJson, postJson, SAMPLES, startTestApp, type TestApp, upload } from './support/harness.ts';
import { createStubExtractor, type Fixture, loadFixtures } from './support/stub-extractor.ts';

const sha = (f: string) =>
  createHash('sha256')
    .update(readFileSync(path.join(SAMPLES, f)))
    .digest('hex');

describe('review screen', () => {
  let t: TestApp;
  const ids: Record<string, number> = {};
  const doc = (f: string) => getJson(`${t.baseUrl}/api/documents/${ids[f]}`);
  const save = (f: string, edit: (draft: any) => void, extra: Record<string, unknown>) =>
    doc(f).then((d) => {
      edit(d.draft);
      return postJson(`${t.baseUrl}/api/documents/${ids[f]}/review`, {
        draft: d.draft,
        reason: '',
        acknowledge: [],
        partnerCode: null,
        ...extra,
      });
    });

  before(async () => {
    t = await startTestApp(createStubExtractor());
    for (const f of ['invoice_04.jpg', 'invoice_08.jpg', 'invoice_10.jpg', 'invoice_03.pdf'])
      ids[f] = (await upload(t.baseUrl, path.join(SAMPLES, f))).id;
    await t.app.pipeline.idle();
  });
  after(async () => {
    await t.close();
  });

  test('08: choosing the handwritten due date needs a written reason, then the invoice is ready', async () => {
    const before = await doc('invoice_08.jpg');
    assert.equal(before.status, 'held');
    assert.equal(before.draft.dueDate.value, '2026-02-25');

    const noReason = await save(
      'invoice_08.jpg',
      (d) => {
        d.dueDate.value = '2026-03-15';
      },
      { acknowledge: ['handwriting'] },
    );
    assert.equal(noReason.status, 400);
    assert.match(noReason.body.error, /reason is required.*dueDate/);

    const ok = await save(
      'invoice_08.jpg',
      (d) => {
        d.dueDate.value = '2026-03-15';
      },
      {
        acknowledge: ['handwriting'],
        reason: 'Supplier confirmed by phone that the due date moved to 3/15; 至急 is an internal note.',
      },
    );
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal(ok.body.status, 'ready', ok.body.reason);
    assert.equal(ok.body.draft.dueDate.value, '2026-03-15');
    assert.equal(ok.body.draft.dueDate.printed, '2026年2月25日', 'the printed value is kept beside the change');
    assert.ok(ok.body.issues.some((i: any) => i.code === 'HANDWRITING_REVIEWED'));
    assert.deepEqual(
      ok.body.versions.map((v: any) => v.source),
      ['model', 'reviewer'],
    );
  });

  test('08 the other way: keeping the printed date also works, with a reason', async () => {
    // Uses the version just saved; put the printed date back.
    const r = await save(
      'invoice_08.jpg',
      (d) => {
        d.dueDate.value = '2026-02-25';
      },
      { reason: 'On reflection, keep the printed date until the supplier reissues.' },
    );
    assert.equal(r.body.status, 'ready');
    assert.equal(r.body.draft.dueDate.value, '2026-02-25');
  });

  test('04: recording that the note changes nothing makes it ready; the first reading is unchanged', async () => {
    const r = await save('invoice_04.jpg', () => {}, {
      acknowledge: ['handwriting'],
      reason: '受領 1/20 is our receipt stamp; it changes nothing on the invoice.',
    });
    assert.equal(r.body.status, 'ready', r.body.reason);
    const first = t.app.store.versions(ids['invoice_04.jpg'])[0];
    assert.equal(first.source, 'model');
    assert.deepEqual(JSON.parse(first.draft).acknowledgements, {});
  });

  test('clearing a hold without a reason is refused', async () => {
    const r = await save('invoice_10.jpg', () => {}, { acknowledge: ['handwriting'] });
    assert.equal(r.status, 400);
  });

  test('10: picking an unrelated partner for a supplier not in the master is recorded but stays held (Lead QA D-B01)', async () => {
    const noReason = await save('invoice_10.jpg', () => {}, { partnerCode: 'P-1003' });
    assert.equal(noReason.status, 400);
    const r = await save('invoice_10.jpg', () => {}, {
      partnerCode: 'P-1003',
      reason: 'Test only: pretend the supplier is a trading name of P-1003.',
    });
    // The choice is recorded, but its registration number contradicts the invoice's: held, not ready.
    assert.equal(r.body.draft.partnerOverride.partnerCode, 'P-1003');
    assert.equal(r.body.status, 'held');
    const issue = r.body.issues.find((i: any) => i.code === 'SUPPLIER_CHOICE_CONTRADICTED');
    assert.match(issue.message, /has registration number T3030003000303, but this invoice's is T9090009000909/);
    assert.match(issue.message, /add the supplier there first/);
    assert.equal(issue.clearWith, undefined, 'no acknowledgement clears it');
  });

  test('editing an amount reruns every check: a wrong line amount is caught', async () => {
    const r = await save(
      'invoice_03.pdf',
      (d) => {
        d.lines[0].amount.value = 67300;
      },
      { reason: 'Test: deliberately wrong amount.' },
    );
    assert.equal(r.body.status, 'held');
    const codes = r.body.issues.map((i: any) => i.code);
    assert.ok(codes.includes('LINE_ARITHMETIC'));
    assert.ok(codes.includes('SUBTOTAL_MISMATCH'));
    assert.ok(codes.includes('TEXT_CHECK_SKIPPED'), 'a value changed by the reviewer is not compared with the PDF text');
  });

  test('adding and removing lines is possible and needs a reason', async () => {
    const r = await save(
      'invoice_03.pdf',
      (d) => {
        d.lines[0].amount.value = 67200;
        d.lines.push({
          origin: null,
          description: '追加',
          quantity: { value: null },
          unit: '式',
          unitPrice: { value: null },
          taxRate: 10,
          amount: { value: 0 },
        });
      },
      { reason: 'Test: add a zero line.' },
    );
    assert.equal(r.body.draft.lines.length, 5);
    const removed = await save(
      'invoice_03.pdf',
      (d) => {
        d.lines = d.lines.slice(0, 4).map((l: any, i: number) => ({ ...l, origin: i }));
      },
      { reason: 'Test: remove it again.' },
    );
    assert.equal(removed.body.draft.lines.length, 4);
    assert.equal(removed.body.status, 'ready', removed.body.reason);
  });
});

describe('second look on a deliberately altered reading (test, not a real misread)', () => {
  let t: TestApp;
  const calls = { extract: 0, reread: 0 };

  before(async () => {
    // First reading of invoice 05 with line 2's amount misread as 78,000; the second look reads 72,000.
    const fixture = [...loadFixtures().values()].find((f) => f.sha256 === sha('invoice_05.jpg'))!;
    const altered: Fixture = { sha256: fixture.sha256, output: structuredClone(fixture.output), rereadFrom: fixture.output };
    altered.output.lines[1].amount = '78,000';
    t = await startTestApp(createStubExtractor({ overrides: new Map([[fixture.sha256, altered]]), calls }));
  });
  after(async () => {
    await t.close();
  });

  test('both readings are kept, the difference goes to a person, and only one second look is made', async () => {
    const { id } = await upload(t.baseUrl, path.join(SAMPLES, 'invoice_05.jpg'));
    await t.app.pipeline.idle();
    const d = await getJson(`${t.baseUrl}/api/documents/${id}`);
    assert.deepEqual(calls, { extract: 1, reread: 1 });
    assert.deepEqual(
      d.versions.map((v: any) => v.source),
      ['model', 'second_look'],
    );
    assert.equal(d.status, 'held');
    const differ = d.issues.find((i: any) => i.code === 'READINGS_DIFFER');
    assert.match(differ.message, /lines\[1\]\.amount: first "78,000", second "72,000"/);
    // On a scan nothing independent supports either reading, so the draft keeps the first (QA D05).
    // The second reading would make the arithmetic add up, but that is never a reason to choose it.
    assert.match(differ.message, /the draft holds the first reading because no independent evidence decides/);
    assert.equal(d.draft.lines[1].amount.value, 78000);
    assert.ok(d.issues.some((i: any) => i.code === 'LINE_ARITHMETIC'));
    // The first reading is stored untouched.
    assert.equal(JSON.parse(t.app.store.versions(id)[0].draft).lines[1].amount.value, 78000);

    // The person reads 72,000 on the page and corrects the draft.
    const corrected = structuredClone(d.draft);
    corrected.lines[1].amount = { value: '72000' };
    const r = await postJson(`${t.baseUrl}/api/documents/${id}/review`, {
      draft: corrected,
      reason: 'Checked the page: 72,000 is printed.',
      acknowledge: ['readings'],
      partnerCode: null,
    });
    assert.equal(r.body.status, 'ready', r.body.reason);
    await postJson(`${t.baseUrl}/api/documents/${id}/recheck`, {});
    assert.equal(calls.reread, 1, 'a recheck does not trigger another second look');
  });
});
