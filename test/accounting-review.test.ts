// Review and registration with different file bytes and non-sample readings.
// The reader is fixed. All ordinary registrations use the supplied Python API.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import type { ModelExtraction } from '../src/extraction/schema.ts';
import { confirmSelection, getJson, postJson, ROOT, startTestApp, upload } from './support/harness.ts';
import { createStubExtractor, FIXTURES_DIR } from './support/stub-extractor.ts';

function reading(number = 'CHECK-540'): ModelExtraction {
  const { output } = JSON.parse(readFileSync(path.join(FIXTURES_DIR, 'outside-layout-01.json'), 'utf8'));
  return { ...output, invoice_number: number };
}
async function setup(t: TestContext, ...readings: ModelExtraction[]) {
  const files = ['outside-layout-01.png', 'annotated-01.png'].map((f) => path.join(ROOT, 'test-inputs', f));
  const overrides = new Map(
    readings.map((output, i) => {
      const sha256 = createHash('sha256').update(readFileSync(files[i])).digest('hex');
      return [sha256, { sha256, output }] as const;
    }),
  );
  const s = await startTestApp(createStubExtractor({ overrides }));
  t.after(s.close);
  const url = (id: number) => `${s.baseUrl}/api/documents/${id}`;
  const get = (id: number) => getJson(url(id));
  const add = async (index: number) => {
    const { id } = await upload(s.baseUrl, files[index - 1]);
    await s.app.pipeline.idle();
    return get(id);
  };
  const save = (d: any, acknowledge: string[] = [], reason = 'Compared all flagged lines with the original') =>
    postJson(`${url(d.id)}/review`, { draft: d.draft, reason, acknowledge, partnerCode: null });
  const send = async (...ids: number[]) => (await confirmSelection(s.baseUrl, ids)).body;
  return { app: s.app, get, save, send, add, ledger: () => s.app.accounting.invoices() };
}

const variations: Record<string, (m: ModelExtraction) => void> = {
  'quantity and offsetting price': (m) => {
    m.lines[1].quantity = '3';
    m.lines[1].unit_price = '3,000';
  },
  'quantity alone': (m) => {
    m.lines[0].quantity = null;
  },
  'unit price alone': (m) => {
    m.lines[1].unit_price = null;
  },
  description: (m) => {
    m.lines[1].description = '保守契約';
  },
  unit: (m) => {
    m.lines[1].unit = 'GB';
  },
  currency: (m) => {
    m.currency = 'USD';
  },
};
for (const [name, change] of Object.entries(variations)) {
  test(`Same total but different ${name} holds both copies in either order`, async (t) => {
    for (const reverse of [false, true]) {
      const pair = [reading(), reading('ＣＨＥＣＫ ‐ ５４０')];
      change(pair[reverse ? 0 : 1]);
      const s = await setup(t, ...pair);
      await s.add(1);
      await s.add(2);
      for (const id of [1, 2]) {
        const d = await s.get(id);
        assert.equal(d.status, 'held');
        assert.ok(d.issues.some((i: any) => i.code === 'LOCAL_CONFLICT' && i.relatedId === 3 - id));
      }
      assert.deepEqual(
        (await s.send(1, 2)).map((r: any) => r.outcome),
        ['skipped', 'skipped'],
      );
      assert.deepEqual(await s.ledger(), []);
    }
  });
}
test('An accounting summary with a different line count is a conflict', async (t) => {
  const s = await setup(t, reading());
  const d = await s.add(1);
  const { payload } = await s.app.pipeline.evaluate(d.id, { persist: false });
  assert.ok(payload);
  const result = await s.app.accounting.register({
    ...payload,
    lines: [{ ...payload.lines[0], quantity: null, unit_price: null, amount: payload.subtotal }],
  });
  assert.ok(result.answered && result.body.success);
  assert.equal((await s.send(1))[0].outcome, 'skipped');
  const checked = await s.get(1);
  assert.equal(checked.status, 'held');
  const issue = checked.issues.find((i: any) => i.code === 'ACCOUNTING_CONFLICT');
  assert.equal(issue.printed, 'line_count 3');
  assert.equal(issue.calculated, 'in accounting: line_count 1');
  assert.equal((await s.ledger()).length, 1);
});
test('Possible duplicates refresh both rows before confirmation and reopen on a peer edit', async (t) => {
  const s = await setup(t, reading(), reading('CHECK-OTHER'));
  const original = await s.add(1);
  assert.equal(original.status, 'ready');
  // The list stops polling once there are no processing documents. A lookup
  // during the refresh must never expose a finished queue with a stale ready row.
  let stale = false;
  const invoices = s.app.accounting.invoices.bind(s.app.accounting);
  s.app.accounting.invoices = async () => {
    const rows = s.app.store.documents();
    if (rows.length === 2 && rows.every((r) => r.status !== 'processing') && rows.some((r) => r.status === 'ready')) stale = true;
    return invoices();
  };
  await s.add(2);
  s.app.accounting.invoices = invoices;
  assert.equal(stale, false, 'Polling could stop with a stale selection');
  for (const id of [1, 2]) {
    const d = await s.get(id);
    assert.equal(d.status, 'held');
    assert.ok(d.issues.some((i: any) => i.code === 'POSSIBLE_DUPLICATE' && i.relatedId === 3 - id));
  }
  assert.notEqual((await s.get(1)).revision, original.revision);
  assert.deepEqual(
    (await s.send(1, 2)).map((r: any) => r.outcome),
    ['skipped', 'skipped'],
  );
  const cleared = (await s.save(await s.get(1), ['possibleDuplicate'])).body;
  assert.equal(cleared.status, 'ready');
  const second = await s.get(2);
  second.draft.lines[1].description = 'Different work';
  assert.equal((await s.save(second)).status, 200);
  assert.equal((await s.get(1)).status, 'held');
  assert.deepEqual(await s.ledger(), []);
});
test('A busy matching peer is refreshed before its lock is released', async (t) => {
  const s = await setup(t, reading(), reading('CHECK-542'));
  await s.add(1);
  await s.app.pipeline.withLock(1, async () => {
    const second = await s.add(2);
    assert.equal(second.status, 'held');
  });
  assert.equal((await s.get(1)).status, 'held');
});
test('A correction that ends a possible match clears the old peer warning too', async (t) => {
  const s = await setup(t, reading(), reading('CHECK-541'));
  await s.add(1);
  const second = await s.add(2);
  assert.equal((await s.get(1)).status, 'held');
  second.draft.issueDate.value = '2026-03-03';
  assert.equal((await s.save(second)).body.status, 'ready');
  assert.equal((await s.get(1)).status, 'ready');
});
for (const [quantity, price] of [
  ['2', '4,500'],
  ['2', null],
  [null, '4,500'],
]) {
  test(`Inferred unit with quantity ${quantity} and price ${price} requires a documented decision`, async (t) => {
    const m = reading();
    Object.assign(m.lines[1], { unit: null, quantity, unit_price: price });
    const s = await setup(t, m);
    const d = await s.add(1);
    assert.equal(d.status, 'held');
    const hold = d.issues.find((i: any) => i.clearWith === 'units');
    assert.match(hold.message, /Line 2/);
    assert.equal((await s.send(1))[0].outcome, 'skipped');
    assert.deepEqual(await s.ledger(), []);
    assert.equal((await s.save(d, ['units'], '')).status, 400);
    // An unrelated edit cannot approve the default or manufacture review evidence.
    d.draft.lines[0].description += ' revision';
    d.draft.lines[1].unitReviewReason = 'unsigned';
    const edited = (await s.save(d)).body;
    assert.equal(edited.status, 'held');
    const cleared = (await s.save(edited, ['units'])).body;
    assert.equal(cleared.status, 'ready');
    assert.ok(cleared.issues.some((i: any) => i.code === 'UNIT_REVIEWED' && i.message.includes('Compared')));
    cleared.draft.lines[1].description = 'Changed after review';
    assert.equal((await s.save(cleared)).body.status, 'held');
    const corrected = await s.get(1);
    corrected.draft.lines[1].unit = 'TB';
    assert.equal((await s.save(corrected, [], '')).status, 400);
    assert.equal((await s.save(corrected)).body.status, 'ready');
    assert.equal((await s.send(1))[0].outcome, 'registered');
    const lines = (await s.get(1)).registrations[0].payload.lines;
    assert.equal(lines[1].unit, 'TB');
    assert.equal(lines[2].unit, '式');
    assert.equal(lines[2].quantity, null);
    assert.equal(lines[2].unit_price, null);
  });
}
test('A lump sum keeps its blank fields, then needs unit review if a quantity is added', async (t) => {
  const s = await setup(t, reading());
  const d = await s.add(1);
  assert.equal(d.status, 'ready');
  assert.equal(d.draft.lines[2].unitFilledByRule, true);
  d.draft.lines[2].quantity.value = 1;
  const edited = (await s.save(d, ['units'])).body;
  assert.equal(edited.status, 'held');
  assert.ok(edited.issues.some((i: any) => i.clearWith === 'units'));
  // New rows also distinguish lump sums from priced items. No client flag can waive the check.
  edited.draft.lines[2].quantity.value = null;
  const newLine = { ...edited.draft.lines[2], origin: null, unit: '', amount: { value: 0 }, unitFilledByRule: false };
  edited.draft.lines.push(newLine);
  const lump = (await s.save(edited)).body;
  assert.equal(lump.status, 'ready');
  assert.equal(lump.draft.lines[3].unit, '式');
  lump.draft.lines.push({ ...newLine, quantity: { value: 0 }, unitPrice: { value: 10 } });
  const priced = (await s.save(lump)).body;
  assert.ok(priced.issues.some((i: any) => i.clearWith === 'units' && i.message.includes('Line 5')));
});
for (const count of [-1, 0, 2]) {
  test(`A single image reported as ${count} pages requires review of the original`, async (t) => {
    const m = reading();
    m.page_count_seen = count;
    const s = await setup(t, m);
    const d = await s.add(1);
    assert.equal(d.status, 'held');
    const issue = d.issues.find((i: any) => i.clearWith === 'pages');
    assert.match(issue.message, /image/i);
    assert.ok(issue.message.includes(String(count)));
    assert.equal((await s.send(1))[0].outcome, 'skipped');
    assert.equal((await s.save(d, ['pages'], '')).status, 400);
    const checked = (await s.save(d, ['pages'], 'Checked the complete image against all lines')).body;
    assert.equal(checked.status, 'ready');
    assert.ok(checked.issues.some((i: any) => i.code === 'PAGES_REVIEWED'));
    assert.equal((await s.send(1))[0].outcome, 'registered');
  });
}
for (const field of ['pages', 'units']) {
  test(`Unresolved evidence (${field}) on a matching second copy blocks the first`, async (t) => {
    const other = reading();
    if (field === 'pages') other.page_count_seen = 4;
    else other.lines[0].unit = null;
    const s = await setup(t, reading(), other);
    await s.add(1);
    const second = await s.add(2);
    assert.equal(second.status, 'held');
    assert.equal((await s.get(1)).status, 'held');
    assert.deepEqual(
      (await s.send(1, 2)).map((r: any) => r.outcome),
      ['skipped', 'skipped'],
    );
    assert.equal((await s.save(second, [field])).body.status, 'duplicate');
    assert.equal((await s.get(1)).status, 'ready');
    assert.equal((await s.send(1))[0].outcome, 'registered');
    assert.equal((await s.ledger()).length, 1);
  });
}

test('A rejected operation still drains a pending peer refresh', async (t) => {
  const s = await setup(t, reading(), reading('CHECK-543'));
  await s.add(1);
  await assert.rejects(
    s.app.pipeline.withLock(1, async () => {
      await s.add(2);
      throw new Error('Review rejected');
    }),
    /Review rejected/,
  );
  assert.equal((await s.get(1)).status, 'held');
});

test('A blank quantity is not equivalent to an unreadable quantity on a copy', async (t) => {
  const blank = reading();
  const unclear = reading();
  blank.lines[1].quantity = null;
  unclear.lines[1].quantity = 'illegible';
  const s = await setup(t, blank, unclear);
  assert.equal((await s.add(1)).status, 'ready');
  const second = await s.add(2);
  assert.equal((await s.get(1)).status, 'held');
  assert.ok(second.issues.some((i: any) => i.code === 'UNREADABLE_VALUE'));
  assert.deepEqual(
    (await s.send(1, 2)).map((r: any) => r.outcome),
    ['skipped', 'skipped'],
  );
  assert.deepEqual(await s.ledger(), []);
});
