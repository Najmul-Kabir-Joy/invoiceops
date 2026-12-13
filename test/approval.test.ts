// Different files carry controlled, non-sample readings. The ledger is the supplied Python API.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { foundInPdfText, runChecks } from '../src/checks.ts';
import { toDraft } from '../src/convert.ts';
import { Store } from '../src/db.ts';
import { chooseReading } from '../src/readings.ts';
import { getJson, postJson, ROOT, startTestApp, upload } from './support/harness.ts';
import { createStubExtractor, FIXTURES_DIR } from './support/stub-extractor.ts';

const source = JSON.parse(readFileSync(path.join(FIXTURES_DIR, 'outside-layout-01.json'), 'utf8')).output;
const reading = (extra: Record<string, unknown> = {}) => ({ ...structuredClone(source), invoice_number: 'R-450', ...extra });
const uncertain = () => reading({ registration_number: 'T0000000000000', invoice_number: 'ｒ ‐４５０' });
async function setup(t: TestContext, ...readings: ReturnType<typeof reading>[]) {
  const s = await startTestApp({
    ...createStubExtractor(),
    async extract() {
      const output = readings.shift();
      return { output, rawText: JSON.stringify(output), model: 'stub', inputTokens: 0, outputTokens: 0, durationMs: 0 };
    },
    async reread() {
      throw Error('No further reading');
    },
  });
  t.after(s.close);
  const url = (id: number) => `${s.baseUrl}/api/documents/${id}`;
  const get = (id: number) => getJson(url(id));
  const save = (d: any, reason = 'Compared with the original', acknowledge: string[] = []) =>
    postJson(`${url(d.id)}/review`, { draft: d.draft, reason, acknowledge, partnerCode: null });
  const send = async (d: any) =>
    (await postJson(`${s.baseUrl}/api/register`, { ids: [d.id], revisions: { [d.id]: d.revision } })).body[0].outcome;
  for (const file of ['outside-layout-01.png', 'annotated-01.png'].slice(0, readings.length)) {
    await upload(s.baseUrl, path.join(ROOT, 'test-inputs', file));
    await s.app.pipeline.idle();
  }
  return { get, save, send, recheck: (id: number) => postJson(`${url(id)}/recheck`, {}), app: s.app, api: s.app.accounting };
}

for (const state of ['pending', 'unknown', 'registered']) {
  test(`A corrected earlier copy cannot bypass another send (${state}) even with an empty remote list`, async (t) => {
    const { get, save, send, api, app } = await setup(t, uncertain(), reading());
    const a = await get(1),
      b = await get(2);
    assert.equal(a.status, 'held');
    assert.equal(b.status, 'ready');
    let enter!: () => void, release!: () => void;
    const entered = new Promise<void>((r) => {
      enter = r;
    });
    const gate = new Promise<void>((r) => {
      release = r;
    });
    const register = api.register.bind(api),
      ledger = api.invoices.bind(api);
    let calls = 0;
    const block = app.store.registrationBlock?.bind(app.store);
    let reservedInTransaction = false;
    if (block)
      app.store.registrationBlock = (key) => {
        if (app.store.db.isTransaction) reservedInTransaction = true;
        return block(key);
      };
    api.register = async (payload) => {
      assert.equal(app.store.db.isTransaction, false);
      if (++calls === 1) {
        enter();
        if (state === 'unknown') return { answered: false, problem: 'simulated lost reply' };
        if (state === 'pending') await gate;
      }
      return register(payload);
    };
    const posting = send(b);
    try {
      await Promise.race([entered, posting]);
      if (state !== 'pending') await posting;
      api.invoices = async () => [];
      a.draft.registrationNumber = source.registration_number;
      const corrected = (await save(a)).body;
      assert.equal(await send(corrected), 'skipped');
      assert.equal(corrected.status, state === 'registered' ? 'duplicate' : 'held');
      assert.equal((await get(1)).registrations.length, 0);
    } finally {
      release();
      await posting;
    }
    assert.equal(await posting, state === 'unknown' ? 'unknown' : 'registered');
    assert.equal(calls, 1);
    assert.ok(reservedInTransaction);
    assert.equal((await ledger()).length, state === 'unknown' ? 0 : 1);
    assert.equal((await get(2)).status, state === 'unknown' ? 'registration_unknown' : 'registered');
    // A new connection sees the durable decision even without the original process's locks.
    const reopened = new Store(path.join(app.pipeline.filesDir, '..', 'invoiceops.sqlite'));
    try {
      const key = { partner_code: b.partnerCode, invoice_number: 'Ｒ-450' };
      assert.ok(reopened.registrationBlock(key));
      assert.equal(reopened.registrationBlock({ ...key, partner_code: 'UNRELATED' }), null);
    } finally {
      reopened.close();
    }
  });
}
test('The last reservation rejects a stale preflight from a different file in either order', async (t) => {
  for (const first of [1, 2]) {
    const { app, send, get, api } = await setup(t, ...(first === 1 ? [uncertain(), reading()] : [reading(), uncertain()]));
    const id = 3 - first;
    const d = await get(id);
    const payload = (await app.pipeline.evaluate(id, { persist: false })).payload!;
    assert.ok(payload);
    // Simulate another confirmation winning between the last evaluation and the insert.
    const evaluate = app.pipeline.evaluate.bind(app.pipeline);
    app.pipeline.evaluate = async (which, options) => {
      const result = await evaluate(which, options);
      assert.equal(result.status, 'ready');
      await app.pipeline.withLock(first, async () => {
        const won = app.store.startRegistration(first, 1, { ...payload, invoice_number: 'ｒ ‐４５０' });
        assert.equal(typeof won, 'number');
      });
      return result;
    };
    assert.equal(await send(d), 'skipped');
    assert.equal((await get(id)).status, 'held');
    assert.equal(app.store.pendingRegistrations().length, 1);
    assert.equal(app.store.registrations(id).length, 0);
    assert.equal((await api.invoices()).length, 0);
  }
});
test('Unresolved line and tax numbers move with the retained row until corrected', async (t) => {
  const r = reading();
  r.lines[0].unit_price = '8O,000';
  r.lines.unshift({ ...r.lines[1], quantity: '0', amount: '0' });
  r.tax_rows[0].base = '1O1,340';
  r.tax_rows.unshift({ rate: '8%', base: '0', tax: '0' });
  const { get, save, send, api } = await setup(t, r);
  let d = await get(1);
  d.draft.lines = d.draft.lines.slice(1).map((l: any, i: number) => ({ ...l, origin: i + 1 }));
  d.draft.taxRows = [{ ...d.draft.taxRows[1], origin: 1 }];
  d = (await save(d)).body;
  assert.deepEqual(d.draft.conversionProblems.map((p: any) => p.field).sort(), ['lines[0].unit_price', 'tax_rows[0].base']);
  assert.deepEqual(d.draft.lines[0].unitPrice, { printed: '8O,000', value: null });
  assert.ok(!d.draft.reviewerEdited.includes('lines[0].amount'));
  d.draft.taxRows[0].base.value = 101340;
  d = (await save(d)).body;
  assert.equal(d.status, 'held');
  assert.equal(d.draft.conversionProblems[0].field, 'lines[0].unit_price');
  assert.equal(await send(d), 'skipped');
  assert.equal((await api.invoices()).length, 0);
  d.draft.lines[0].unitPrice.value = 79999;
  d = (await save(d)).body;
  assert.ok(d.issues.some((i: any) => i.code === 'LINE_ARITHMETIC'));
  d.draft.lines[0].unitPrice.value = '８０，０００';
  d = (await save(d)).body;
  assert.equal(await send(d), 'registered');
  const lines = (await get(1)).registrations[0].payload.lines;
  assert.equal(lines[0].unit_price, 80000);
  assert.equal(lines[2].unit_price, null);
});
test('Removing the bad row retires its problem and moves earlier edits with their source', async (t) => {
  const r = reading();
  r.lines.unshift({ ...r.lines[1], unit_price: '?', quantity: '0', amount: '0' });
  const { get, save } = await setup(t, r);
  let d = await get(1);
  d.draft.lines[1].description = 'Revised text';
  d = (await save(d)).body;
  d.draft.lines = d.draft.lines.slice(1).map((l: any, i: number) => ({ ...l, origin: i + 1 }));
  d = (await save(d)).body;
  assert.equal(d.status, 'ready');
  assert.deepEqual(d.draft.conversionProblems, []);
  assert.ok(d.draft.reviewerEdited.includes('lines[0].description'));
  assert.ok(!d.draft.reviewerEdited.includes('lines[1].description'));
});
test('Row changes cannot transfer PDF exceptions to a replacement with the same amount', async (t) => {
  const { get, save, app, recheck } = await setup(t, reading());
  await app.pipeline.withLock(1, async () => {
    app.store.updateDocument(1, {
      kind: 'text_pdf',
      pages: 1,
      text_layer: ['R-450', source.registration_number, source.issue_date, source.due_date, '9,000 12,340 101,340 111,474'].join(' '),
    });
  });
  await recheck(1);
  const before = await get(1);
  assert.equal(before.status, 'held');
  const cleared = (await save(before, 'Read the two missing amounts from the page', ['textLayer'])).body;
  assert.equal(cleared.status, 'ready');
  cleared.draft.lines[0].origin = null;
  cleared.draft.lines[0].description = 'Replacement line';
  cleared.draft.taxRows[0].origin = null;
  const replacement = (await save(cleared)).body;
  assert.equal(replacement.status, 'held');
  assert.equal(replacement.issues.find((i: any) => i.code === 'TEXT_LAYER_MISMATCH').values.length, 2);
});
test('Origins are unique, in range and explicit for deletions. A reorder needs a reason', async (t) => {
  const { get, save } = await setup(t, reading());
  for (const origin of [1, -1, 9, 0.5, '0']) {
    const d = await get(1);
    d.draft.lines[0].origin = origin;
    d.draft.lines[0].description = 'Edit';
    assert.equal((await save(d)).status, 400);
  }
  const d = await get(1);
  d.draft.taxRows.push({ ...d.draft.taxRows[0], origin: 0 });
  assert.equal((await save(d)).status, 400);
  d.draft.taxRows.pop();
  d.draft.lines.shift();
  assert.equal((await save(d)).status, 400);
  const e = await get(1);
  e.draft.lines = e.draft.lines.map((l: any, i: number) => ({ ...l, origin: i })).reverse();
  assert.equal((await save(e, '')).status, 400);
  assert.equal((await get(1)).revision, e.revision);
});
test('Review cannot convert 2.000 by retyping it, and explicit quantities still undergo multiplication', async (t) => {
  const r = reading();
  r.lines[1].quantity = '2.000';
  const { get, save, send } = await setup(t, r);
  let d = await get(1);
  for (const v of ['2.000', '２．０００', '2,00', '2円', '--2']) {
    d.draft.lines[1].quantity.value = v;
    assert.equal((await save(d)).status, 400);
  }
  assert.equal(await send(d), 'skipped');
  d.draft.lines[1].quantity.value = '2,000';
  d = (await save(d)).body;
  assert.equal(d.draft.lines[1].quantity.value, 2000);
  assert.ok(d.issues.some((i: any) => i.code === 'LINE_ARITHMETIC'));
  d.draft.lines[1].quantity.value = '２';
  assert.equal((await save(d, '')).status, 400);
  d = (await save(d)).body;
  assert.equal(await send(d), 'registered');
  assert.equal((await get(1)).registrations[0].payload.lines[1].quantity, 2);
});
for (const bad of [1, 2]) {
  test(`A contradictory headline on copy ${bad} holds both until resolved`, async (t) => {
    const pair = [reading(), reading()];
    pair[bad - 1].headline_total = '111,475';
    const { get, save, send, api, recheck } = await setup(t, ...pair);
    for (const id of [1, 2]) {
      const d = await get(id);
      assert.equal(d.status, 'held');
      assert.ok(d.issues.some((i: any) => i.code === 'LOCAL_CONFLICT'));
      assert.equal(await send(d), 'skipped');
    }
    assert.equal((await api.invoices()).length, 0);
    const d = await get(bad);
    d.draft.headlineTotal.value = 111474;
    assert.equal((await save(d, '')).status, 400);
    assert.equal((await save(d)).status, 200);
    const peer = await get(3 - bad);
    peer.draft.headlineTotal.value = null;
    assert.equal((await save(peer)).status, 200);
    await recheck(1);
    assert.equal(await send(await get(1)), 'registered');
    assert.equal(await send(await get(2)), 'skipped');
    assert.equal((await api.invoices()).length, 1);
  });
}
test('Whole signed amounts support the correct reading even when reversed signs balance', () => {
  const textLayer = [
    'Invoice number: ADJ-71',
    source.registration_number,
    '2026-04-01 2026-05-01',
    'Service 12,500 | fee 1,400 | credit △900 | rebate △500',
    'Subtotal 12,500 tax 1,250 total 13,750',
  ].join('\n');
  const ctx = {
    partners: [{ partner_code: 'Z', registration_no: source.registration_number, name: source.supplier_name, aliases: [] }],
    taxCodes: [{ tax_code: 'T10', rate: 0.1, label: 'ten' }],
    textLayer,
  };
  const check = (amounts: string[]) =>
    runChecks(
      toDraft(
        reading({
          invoice_number: 'ADJ-71',
          issue_date: '2026-04-01',
          due_date: '2026-05-01',
          lines: ['12,500', ...amounts].map((amount, i) => ({
            description: `Item ${i}`,
            amount,
            unit: '式',
            quantity: null,
            unit_price: null,
            tax_rate: '10%',
          })),
          subtotal: '12,500',
          tax_rows: [{ rate: '10%', base: '12,500', tax: '1,250' }],
          total: '13,750',
          headline_total: '13,750',
        }),
      ),
      ctx,
    ).issues;
  assert.deepEqual(check(['1,400', '△900', '△500']), []);
  assert.deepEqual(
    check(['△1,400', '900', '500']).map((i) => i.code),
    ['TEXT_LAYER_MISMATCH'],
  );
  assert.equal(chooseReading('lines[1].amount', '900', '△900', { ...ctx, supplierName: null }).kept, 'second');
});
test('PDF evidence requires the full amount including sign and decimals', () => {
  for (const s of ['△1,234', '▲ １，２３４', '−¥1,234', '- JPY 1,234', '￥－１，２３４', 'credit△1,234', 'credit▲ 1,234', 'JPY-1,234']) {
    assert.equal(foundInPdfText(s, '1234'), false, s);
    assert.equal(foundInPdfText(s, '-1234'), true, s);
  }
  for (const s of ['1,234.56', '9,001,234', '1234,56', '0.1234', 'A-1234']) assert.equal(foundInPdfText(s, '1234'), false, s);
  assert.equal(foundInPdfText('1,234.56', '1,234.56'), true);
  assert.equal(foundInPdfText('¥1,234- 900', '1234'), true);
  assert.equal(foundInPdfText('¥1,234- 900', '900'), true);
  assert.equal(foundInPdfText('¥1,234-', '-1234'), false);
  assert.equal(foundInPdfText('--- page 2 ---', '2'), false);
});
