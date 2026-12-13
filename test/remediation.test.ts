// Independent audit regressions. Only the reader is simulated. Check the Python ledger too.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { type TestContext, test } from 'node:test';
import { parseDate, parsePercent } from '../src/normalise.ts';
import { readPdf } from '../src/pdf.ts';
import { secondLookFields } from '../src/pipeline.ts';
import { getJson, postJson, SAMPLES, startTestApp, upload } from './support/harness.ts';
import { createStubExtractor, FIXTURES_DIR, type Fixture } from './support/stub-extractor.ts';

const fixture = (n: string): Fixture => JSON.parse(readFileSync(path.join(FIXTURES_DIR, `sample-${n}.json`), 'utf8'));
async function setup(t: TestContext, changed: Fixture[] = [], transform?: (rows: any[]) => any[]) {
  const stub = createStubExtractor({ overrides: new Map(changed.map((f) => [f.sha256, f])) });
  const { app, baseUrl, close } = await startTestApp({
    ...stub,
    async reread(file, fields) {
      const call = await stub.reread(file, fields);
      if (!transform) return call;
      const output = { readings: transform((call.output as any).readings) };
      return { ...call, output, rawText: JSON.stringify(output) };
    },
  });
  t.after(close);
  const url = (id: number) => `${baseUrl}/api/documents/${id}`;
  const get = (id: number) => getJson(url(id));
  const add = async (name: string) => {
    const { id } = await upload(baseUrl, path.join(SAMPLES, `invoice_${name}`));
    await app.pipeline.idle();
    return get(id);
  };
  const save = (d: any, partnerCode: string | null = null, acknowledge: string[] = []) =>
    postJson(`${url(d.id)}/review`, {
      draft: d.draft,
      reason: 'Checked against the original and supplier record',
      partnerCode,
      acknowledge,
    });
  const register = async (d: any) =>
    (await postJson(`${baseUrl}/api/register`, { ids: [d.id], revisions: { [d.id]: d.revision } })).body[0];
  const check = async (d: any) => (await postJson(`${url(d.id)}/recheck`, {})).body;
  return { app, baseUrl, add, get, save, register, check, ledger: () => app.accounting.invoices() };
}
test('02: an earlier confirmation cannot send a later saved version', async (t) => {
  const s = await setup(t);
  const a = await s.add('05.jpg'),
    b = await s.get(a.id);
  b.draft.invoiceNumber = 'ANOTHER-720B';
  const newer = (await s.save(b)).body;
  assert.equal(newer.status, 'ready');
  assert.equal((await s.register(a)).outcome, 'skipped');
  assert.equal((await postJson(`${s.baseUrl}/api/register`, { ids: [a.id] })).body[0].outcome, 'skipped');
  assert.deepEqual(await s.ledger(), []);
  assert.equal((await s.register(newer)).outcome, 'registered');
  assert.deepEqual(
    (await s.ledger()).map((x) => x.invoice_number),
    ['ANOTHER-720B'],
  );
});
test('02: a stale edit cannot overwrite another correction', async (t) => {
  const s = await setup(t);
  const a = await s.add('06.jpg'),
    b = await s.get(a.id);
  a.draft.invoiceNumber = 'AUD-125';
  assert.equal((await s.save(a)).status, 200);
  b.draft.dueDate.value = '2026-03-12';
  assert.equal((await s.save(b)).status, 409);
  assert.equal((await s.get(a.id)).invoiceNumber, 'AUD-125');
});
test('02: changed supplier resolution cannot be silently confirmed', async (t) => {
  const s = await setup(t);
  const a = await s.add('06.jpg');
  const partners = await s.app.accounting.partners();
  const partner = partners.find((p) => p.partner_code === a.partnerCode)!;
  partner.partner_code = 'P-NEW';
  s.app.accounting.partners = async () => partners;
  assert.equal((await s.register(a)).outcome, 'skipped');
  assert.deepEqual(await s.ledger(), []);
});
test('03: during a delayed review check the new version is never presented as the old ready row', async (t) => {
  const s = await setup(t);
  const d = await s.add('06.jpg');
  const a = s.app.accounting,
    original = a.invoices.bind(a);
  let resume!: () => void, entered!: () => void;
  const gate = new Promise<void>((ok) => {
    resume = ok;
  });
  const wait = new Promise<void>((ok) => {
    entered = ok;
  });
  a.invoices = async () => {
    entered();
    await gate;
    return original();
  };
  d.draft.invoiceNumber = 'EDIT-130';
  const saving = s.save(d);
  await wait;
  const mid = await s.get(d.id);
  resume();
  const saved = await saving;
  assert.equal(mid.status, 'processing');
  assert.equal(mid.invoiceNumber, mid.draft.invoiceNumber);
  assert.equal(saved.body.invoiceNumber, 'EDIT-130');
  assert.equal((await s.register(saved.body)).outcome, 'registered');
  assert.equal((await s.ledger())[0].invoice_number, 'EDIT-130');
});
for (const [file, code] of [
  ['01.pdf', 'P-1002'],
  ['10.jpg', 'P-1003'],
]) {
  test(`04: an edited number is not proof of an unrelated supplier on ${file}`, async (t) => {
    const s = await setup(t);
    const d = await s.add(file);
    const p = (await s.app.accounting.partners()).find((p) => p.partner_code === code)!;
    d.draft.registrationNumber = p.registration_no;
    for (const changeName of [false, true]) {
      if (changeName) d.draft.supplierName = p.name;
      const saved = (await s.save(d, code)).body;
      assert.equal(saved.status, 'held');
      assert.ok(saved.issues.some((i: any) => i.code === 'SUPPLIER_CHOICE_CONTRADICTED'));
      assert.equal((await s.register(saved)).outcome, 'skipped');
      assert.deepEqual(await s.ledger(), []);
      d.draft = saved.draft;
    }
  });
}
test('04: a real transcription correction supported by the original name is possible', async (t) => {
  const f = fixture('06');
  const reg = f.output.registration_number;
  f.output.registration_number = 'T5555555555555';
  const s = await setup(t, [f]);
  const d = await s.add('06.jpg');
  d.draft.registrationNumber = reg;
  assert.equal((await s.save(d, 'P-1001')).body.status, 'ready');
});
for (const changeDate of [false, true])
  test(`05: old duplicate decision cannot cover ${changeDate ? 'a changed date' : 'an extra record at send time'}`, async (t) => {
    const s = await setup(t);
    const d = await s.add('06.jpg');
    const payload = (await s.app.pipeline.evaluate(d.id, { persist: false })).payload!;
    const seed = async (invoice_number: string, issue_date = payload.issue_date) =>
      s.app.accounting.register({ ...payload, invoice_number, issue_date });
    await seed('ORDER-A');
    const old = await s.check(d);
    const cleared = (await s.save(old, null, ['possibleDuplicate'])).body;
    assert.equal((await s.check(d)).status, 'ready');
    await seed('ORDER-B', changeDate ? '2026-01-21' : undefined);
    if (changeDate) {
      cleared.draft.issueDate.value = '2026-01-21';
      assert.equal((await s.save(cleared)).body.status, 'held');
    } else assert.equal((await s.register(cleared)).outcome, 'skipped');
    const current = await s.get(d.id);
    assert.equal(current.status, 'held');
    assert.match(current.reason, /ORDER-B/);
    assert.equal((await s.ledger()).length, 2);
    const confirmed = (await s.save(current, null, ['possibleDuplicate'])).body;
    assert.equal((await s.register(confirmed)).outcome, 'registered');
    assert.equal((await s.ledger()).length, 3);
  });
for (const first of ['01.pdf', '07.jpg'])
  test(`06: conflicting reissues block both copies, first ${first}`, async (t) => {
    const f = fixture('07'),
      m = f.output;
    m.lines.at(-1).amount = '20,000';
    m.subtotal = m.tax_rows[0].base = '306,000';
    m.tax_rows[0].tax = '30,600';
    m.total = m.headline_total = '336,600';
    const s = await setup(t, [f]);
    const a = await s.add(first),
      b = await s.add(first === '01.pdf' ? '07.jpg' : '01.pdf');
    for (const doc of [a, b]) {
      const now = await s.get(doc.id);
      assert.equal(now.status, 'held');
      assert.match(now.reason, /reissue/);
      assert.equal((await s.register(doc)).outcome, 'skipped');
    }
    assert.deepEqual(await s.ledger(), []);
  });
test('07: bad quantity is rejected without losing the checked value, Japanese digits are parsed and checked', async (t) => {
  const s = await setup(t);
  const d = await s.add('06.jpg');
  for (const value of ['６台', '1,23', '9007199254740992', '1e2', '12 3', true]) {
    d.draft.lines[0].quantity.value = value;
    assert.equal((await s.save(d)).status, 400, String(value));
  }
  assert.equal((await s.get(d.id)).versions.length, 1);
  d.draft.lines[0].quantity.value = '２０1';
  const n = (await s.save(d)).body;
  assert.equal(n.draft.lines[0].quantity.value, 201);
  assert.equal(n.status, 'held');
  assert.equal((await s.register(n)).outcome, 'skipped');
  assert.deepEqual(await s.ledger(), []);
});
test('08: a masked identifier can never enter accounting', async (t) => {
  const f = fixture('06');
  f.output.invoice_number = 'sk-202612';
  const s = await setup(t, [f]);
  const d = await s.add('06.jpg');
  assert.equal(d.status, 'held');
  assert.match(d.reason, /mask|redact/i);
  assert.equal((await s.register(d)).outcome, 'skipped');
  assert.deepEqual(await s.ledger(), []);
});
for (const [label, fn] of Object.entries({
  empty: () => [],
  partial: (r: any[]) => r.slice(0, -1),
  repeat: (r: any[]) => [r[0], ...r.slice(0, -1)],
  extra: (r: any[]) => [...r, { field: 'supplier_name', printed: 'Example', clear: true }],
  unclear: (r: any[]) => r.map((x, i) => (i ? x : { ...x, clear: false })),
}))
  test(`09: ${label} reread is not agreement`, async (t) => {
    const s = await setup(t, [], fn);
    const d = await s.add('09.pdf');
    assert.equal(d.status, 'held');
    assert.ok(!d.issues.some((i: any) => i.code === 'SECOND_LOOK_SAME'));
    assert.ok(d.issues.some((i: any) => i.code === (label === 'unclear' ? 'UNCLEAR_FIELD' : 'SECOND_LOOK_FAILED')));
    if (label !== 'unclear') assert.equal(d.versions.length, 1);
  });
test('09: field locations contain only trusted labels and indexes', () => {
  const f = fixture('06').output;
  f.lines[0].description = 'North\nDock';
  f.tax_rows[0].rate = 'North';
  assert.doesNotMatch(JSON.stringify(secondLookFields(f)), /North/);
});
test('11: an omitted tax row can be restored with a reason', async (t) => {
  const f = fixture('03');
  f.output.tax_rows.pop();
  const s = await setup(t, [f]);
  const d = await s.add('03.pdf');
  assert.equal(d.status, 'held');
  const r = fixture('03').output.tax_rows.at(-1);
  d.draft.taxRows.push({ rate: '8', base: { value: r.base }, tax: { value: r.tax } });
  const result = (await s.save(d)).body;
  assert.equal(result.status, 'ready', result.reason);
  assert.equal((await s.register(result)).outcome, 'registered');
  assert.equal((await s.ledger())[0].total_amount, result.total);
});
test('11: false non-invoice flag has a safe escalation path', async (t) => {
  const f = fixture('05');
  f.output.is_invoice = false;
  const s = await setup(t, [f]);
  const d = await s.add('05.jpg');
  assert.equal(d.status, 'held');
  assert.match(d.reason, /manual review/i);
  d.draft.isInvoice = true;
  assert.equal((await s.save(d)).status, 400);
  assert.deepEqual(await s.ledger(), []);
});
test('14: ambiguous dates, year zero and multiple rates are not readings', () => {
  for (const d of ['2026/02/28 (2026/03/15に変更)', '0000-01-01']) assert.equal(parseDate(d).value, null);
  assert.equal(parseDate('令和8年2月5日（木）').value, '2026-02-05');
  assert.equal(parsePercent('10% / 8%').value, null);
});
test('15: prefixes and suffixes of compound invoice IDs are not whole tokens', async (t) => {
  for (const number of ['YM-2026', '0107', 'A-100']) {
    const f = fixture('01');
    f.output.invoice_number = number;
    const s = await setup(t, [f]);
    const d = await s.add('01.pdf');
    assert.match(d.reason, /Invoice number/);
    assert.equal(d.status, 'held');
  }
});
test('21: bad JSON shape, truncated files and long PDFs are refused before extraction', async (t) => {
  const s = await setup(t);
  assert.equal((await postJson(`${s.baseUrl}/api/register`, null)).status, 400);
  const before = s.app.pipeline.modelCallsLeftToday();
  for (const data of [
    [255, 216, 255],
    [137, 80, 78, 71, 13, 10, 26, 10],
  ]) {
    const { id } = s.app.pipeline.accept('damaged', Buffer.from(data));
    await s.app.pipeline.idle();
    assert.equal((await s.get(id)).status, 'failed');
    assert.equal(s.app.pipeline.modelCallsLeftToday(), before);
  }
  const pdf = await readPdf(readFileSync(path.join(SAMPLES, 'invoice_02.pdf')), 1);
  assert.equal(pdf.ok, false);
});

test('17: the provider must finish and supply one final JSON answer', async (t) => {
  const { createOpenAIExtractor } = await import('../src/extraction/openai.ts');
  const doc = { kind: 'image' as const, mediaType: 'image/jpeg' as const, bytes: Buffer.from('synthetic') };
  const message = (text: string, phase = 'final_answer', status = 'completed') => ({
    type: 'message',
    status,
    phase,
    content: [{ type: 'output_text', text }],
  });
  let reply: any;
  t.mock.method(globalThis, 'fetch', async () => Response.json(reply));
  const client = createOpenAIExtractor('offline-placeholder', 'test-model');
  const good = message('{"number":"A"}');
  for (const [status, output] of [
    ['failed', [good]],
    ['cancelled', [good]],
    ['completed', [message('{}', 'final_answer', 'incomplete')]],
    ['completed', [good, good]],
    ['completed', [message('{}', 'commentary')]],
    ['completed', [message('{')]],
    ['completed', [{ ...good, content: [{ type: 'refusal', refusal: 'declined' }] }]],
  ]) {
    reply = { status, output };
    await assert.rejects(client.extract(doc));
  }
  reply = { status: 'completed', output: [message('{}', 'commentary'), good] };
  assert.deepEqual((await client.extract(doc)).output, { number: 'A' });
});
test('18: a configuration failure during a prerequisite read stops the batch before any POST', async (t) => {
  const s = await setup(t);
  const a = await s.add('05.jpg'),
    b = await s.add('06.jpg');
  const api = s.app.accounting;
  const read = api.request.bind(api);
  let calls = 0;
  api.request = async (method, url, body) => {
    if (url === '/partners') {
      calls++;
      return { answered: true, status: 401, body: { success: false, error: { code: 'UNAUTHORIZED' } } };
    }
    return read(method, url, body);
  };
  const { body } = await postJson(`${s.baseUrl}/api/register`, {
    ids: [a.id, b.id],
    revisions: { [a.id]: a.revision, [b.id]: b.revision },
  });
  assert.equal(calls, 1);
  assert.match(body[1].message, /batch stopped/);
  for (const d of [a, b]) assert.equal((await s.get(d.id)).status, 'ready');
  assert.deepEqual(await s.ledger(), []);
});
test('20: reset refuses unexpected contents before removing anything', async (t) => {
  const { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync, copyFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { spawnSync } = await import('node:child_process');
  const tmp = mkdtempSync(path.join(tmpdir(), 'reset-test-'));
  t.after(() => rmSync(tmp, { recursive: true, force: true }));
  const dir = path.join(tmp, 'local');
  mkdirSync(path.join(dir, 'files'), { recursive: true });
  mkdirSync(path.join(tmp, 'scripts'));
  const script = path.join(tmp, 'scripts/reset.mjs');
  copyFileSync(path.resolve('scripts/reset.mjs'), script);
  const db = path.join(dir, 'invoiceops.sqlite');
  writeFileSync(db, 'test');
  const reset = () => spawnSync(process.execPath, [script], { env: { DATA_DIR: dir } });
  const other = path.join(dir, 'files', 'other.txt');
  writeFileSync(other, 'keep');
  assert.notEqual(reset().status, 0);
  assert.equal(readFileSync(other, 'utf8'), 'keep');
  assert.ok(existsSync(db));
  rmSync(other);
  assert.equal(reset().status, 0);
  assert.equal(existsSync(dir), false);
});

test('16: a duplicate tax row and a missed hold cannot hide behind the field score', async () => {
  const { comparePrinted, decisionChecks } = await import('../tools/evidence-compare.ts');
  const { toDraft } = await import('../src/convert.ts');
  const f = fixture('01').output;
  const ref = JSON.parse(readFileSync(path.join(FIXTURES_DIR, '../reference_values.json'), 'utf8')).invoices[0];
  f.tax_rows.push({ ...f.tax_rows[0] });
  f.is_invoice = false;
  f.headline_total = '900,000';
  f.page_count_seen = 0;
  f.lines[2].unit = null;
  const first = toDraft(f);
  const misses = comparePrinted(ref, first)
    .filter((x) => !x.match)
    .map((x) => x.field);
  assert.ok(misses.includes('tax row count') && misses.includes('line 3 unit'));
  const flags = decisionChecks({ ...ref, expected_outcome: 'held: example' }, first, 'registered', 'P-OTHER');
  assert.deepEqual(
    flags.filter((x) => !x.match).map((x) => x.field),
    ['invoice classification', 'pages seen', 'matched supplier', 'headline agrees with total', 'missed hold'],
  );
});

test('03: a failed summary write rolls back the review version too', async (t) => {
  const s = await setup(t);
  const d = await s.add('06.jpg');
  const before = s.app.store.latestVersion(d.id)!;
  s.app.store.db.exec("CREATE TEMP TRIGGER reject_change BEFORE UPDATE ON documents BEGIN SELECT RAISE(ABORT,'test interruption'); END");
  d.draft.invoiceNumber = 'CHANGE-437';
  assert.throws(() => s.app.store.saveReviewVersion(d.id, d.draft, 'Test rollback', ['invoiceNumber']), /test interruption/);
  assert.equal(s.app.store.latestVersion(d.id)!.version, before.version);
  const row = await s.get(d.id);
  assert.equal(row.status, 'ready');
  assert.equal(row.invoiceNumber, d.invoiceNumber);
});
test('05: new local matches and new accounting records each require their own review', async (t) => {
  const f = fixture('11');
  f.output = { ...fixture('06').output, invoice_number: 'LOCAL-901' };
  const s = await setup(t, [f]);
  const first = await s.add('06.jpg');
  const payload = (await s.app.pipeline.evaluate(first.id, { persist: false })).payload!;
  await s.app.accounting.register({ ...payload, invoice_number: 'ALT-122' });
  const cleared = (await s.save(await s.check(first), null, ['possibleDuplicate'])).body;
  assert.equal(cleared.status, 'ready');
  const other = await s.add('11.jpg');
  assert.equal(other.status, 'held');
  assert.equal((await s.register(cleared)).outcome, 'skipped');
  assert.match((await s.get(first.id)).reason, /LOCAL-901/);
  assert.equal((await s.ledger()).length, 1);
});
test('06: same amounts with a different due date also require a decision', async (t) => {
  const f = fixture('07');
  f.output.due_date = '2026-03-18';
  const s = await setup(t, [f]);
  const first = await s.add('07.jpg');
  const second = await s.add('01.pdf');
  assert.equal(second.status, 'held');
  assert.equal((await s.get(first.id)).status, 'held');
  assert.equal((await s.register(first)).outcome, 'skipped');
  assert.deepEqual(await s.ledger(), []);
});
test('07: full-width 40 saves as 40 and retains the quantity on the ledger request', async (t) => {
  const s = await setup(t);
  const d = await s.add('11.jpg');
  d.draft.lines[1].quantity.value = '４０';
  d.draft.lines[1].description += ' (checked)';
  const saved = (await s.save(d)).body;
  assert.equal(saved.draft.lines[1].quantity.value, 40);
  assert.equal((await s.register(saved)).outcome, 'registered');
  assert.equal((await s.get(d.id)).registrations[0].payload.lines[1].quantity, 40);
  assert.equal((await s.ledger()).length, 1);
});
test('08: a reviewer cannot introduce a masked payable identifier', async (t) => {
  const s = await setup(t);
  const d = await s.add('11.jpg');
  d.draft.invoiceNumber = 'sk-202612';
  const result = (await s.save(d)).body;
  assert.equal(result.status, 'held');
  assert.equal((await s.register(result)).outcome, 'skipped');
  assert.deepEqual(await s.ledger(), []);
});
test('09: clear agreement never assigns the error to the supplier', async (t) => {
  const s = await setup(t);
  const d = await s.add('09.pdf');
  const result = d.issues.find((i: any) => i.code === 'SECOND_LOOK_SAME');
  assert.ok(result);
  assert.doesNotMatch(result.message, /reissue|document itself/);
  assert.equal(d.status, 'held');
});

for (const plainFirst of [true, false])
  test(`06: unresolved PDF marks on a second copy require review, plain first ${plainFirst}`, async (t) => {
    const { createHash } = await import('node:crypto');
    const file = path.resolve('test-inputs/annotated-01.pdf');
    const f = fixture('01');
    f.sha256 = createHash('sha256').update(readFileSync(file)).digest('hex');
    const s = await setup(t, [f]);
    const annotated = async () => {
      const { id } = await upload(s.baseUrl, file);
      await s.app.pipeline.idle();
      return s.get(id);
    };
    const a = plainFirst ? await s.add('01.pdf') : await annotated();
    const b = plainFirst ? await annotated() : await s.add('01.pdf');
    const marked = plainFirst ? b : a;
    assert.equal(marked.pdfMarks.length, 3);
    for (const d of [a, b]) {
      const now = await s.get(d.id);
      assert.equal(now.status, 'held');
      assert.equal((await s.register(now)).outcome, 'skipped');
    }
    assert.deepEqual(await s.ledger(), []);
    const cleared = await s.save(await s.get(marked.id), null, ['pdfMarks']);
    assert.equal(cleared.status, 200);
    assert.equal((await s.register(await s.check(a))).outcome, 'registered');
    assert.equal((await s.register(await s.check(b))).outcome, 'skipped');
    assert.equal((await s.ledger()).length, 1);
  });
test('06: reported handwriting on another copy must be resolved before posting', async (t) => {
  const f = fixture('07');
  f.output.handwriting = [{ text: '訂正', location: 'margin', apparent_meaning: 'possible amendment' }];
  const s = await setup(t, [f]);
  const a = await s.add('01.pdf');
  const b = await s.add('07.jpg');
  assert.equal((await s.register(a)).outcome, 'skipped');
  assert.equal((await s.get(b.id)).status, 'held');
  assert.deepEqual(await s.ledger(), []);
});
for (const bad of ['−10%', '10.004%', '9007199254740993'])
  test(`14: a reading outside the supported numeric range is held ${bad}`, async (t) => {
    const f = fixture('11');
    if (bad.endsWith('%')) f.output.tax_rows[0].rate = bad;
    else f.output.lines[0].quantity = bad;
    const s = await setup(t, [f]);
    const d = await s.add('11.jpg');
    assert.equal(d.status, 'held');
    assert.equal((await s.register(d)).outcome, 'skipped');
    assert.deepEqual(await s.ledger(), []);
  });
test('11: explicitly unreadable line tax remains blank until a reasoned correction', async (t) => {
  const f = fixture('11');
  f.output.lines[0].tax_rate = '10';
  const s = await setup(t, [f]);
  const d = await s.add('11.jpg');
  assert.equal(d.status, 'held');
  assert.equal(d.draft.lines[0].taxRate, null);
  d.draft.lines[0].taxRate = '10';
  const saved = await s.save(d);
  assert.equal(saved.status, 200);
  assert.equal(saved.body.status, 'ready');
  assert.equal((await s.register(saved.body)).outcome, 'registered');
  assert.equal((await s.ledger()).length, 1);
});
