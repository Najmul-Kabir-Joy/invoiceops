// Independent cross-check. Rebuild groups from the manifest and feed archived replies through
// Pipeline.process (byte detection, PDF parsing, extraction validation, SQLite and peer updates).
// No use of the replay's draft construction, decisions, or study helpers as inputs to this path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync } from 'node:fs';
import { Store } from './baseline/src/db.ts';
import { Pipeline } from './baseline/src/pipeline.ts';
import { ExtractionError } from './baseline/src/extraction/extractor.ts';
import { normCompanyName, normInvoiceNumber, normRegistrationNumber } from './baseline/src/normalise.ts';

const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
const study = 'InvoiceOps-frozen-v1/';
const records = 'baseline/docs/evidence/2026-12-13-seven/';
const plan = read(study + 'run-manifest.json');
const ref = read(study + 'reference/frozen.json');
const source = new Map(ref.documents.map((d) => [d.source_sha256, d]));
const master = read('master.json');
const ledger = { partners: async () => master.partners, taxCodes: async () => master.taxCodes, invoices: async () => [] };
const groups = new Map();
for (const job of plan.scheduled) {
  const path = records + job.seq + '.json';
  if (job.purpose === 'conditional-second-look' || !existsSync(path)) continue;
  const reply = read(path);
  assert.equal(reply.seq, job.seq);
  assert.equal(reply.referenceHash, plan.reference.sha256);
  if (job.seq === 222) {
    assert.equal(reply.failure, 'RuntimeError');
    continue;
  } // documented cancellation
  const key = JSON.stringify([job.provider, job.input, job.replicate]);
  if (!groups.has(key)) groups.set(key, new Map());
  const group = groups.get(key);
  const id = source.get(job.source).id;
  if (!group.has(id)) group.set(id, []);
  group.get(id).push(reply);
}
const fold = (x) => (typeof x === 'string' ? x.normalize('NFKC').replace(/\s/g, '') : x);
function payloadMatches(payload, doc) {
  if (!payload) return false;
  const n = doc.normalized;
  if (payload.total_amount !== n.total || payload.lines.length !== n.lines.length) return false;
  for (const k of ['partner_code', 'invoice_number', 'issue_date', 'due_date', 'currency', 'subtotal', 'tax_amount'])
    if (payload[k] !== n[k]) return false;
  return payload.lines.every((line, i) =>
    ['description', 'quantity', 'unit', 'unit_price', 'amount', 'tax_code'].every((k) => fold(line[k]) === fold(n.lines[i][k])),
  );
}
function criticalMatches(d, doc, reading, partner) {
  const n = doc.normalized;
  return (
    partner === n.partner_code &&
    reading.is_invoice &&
    reading.page_count_seen === doc.pages &&
    normCompanyName(reading.supplier_name || '') === normCompanyName(doc.printed.supplier_name) &&
    normRegistrationNumber(reading.registration_number || '') === n.registration_number &&
    normInvoiceNumber(reading.invoice_number || '') === n.invoice_number &&
    d.issueDate.value === n.issue_date &&
    d.dueDate.value === n.due_date &&
    d.currency === n.currency &&
    d.headlineTotal.value === n.headline_total &&
    d.total.value === n.total &&
    d.subtotal.value === n.subtotal &&
    d.lines.length === n.lines.length &&
    d.lines.every((l, i) => {
      const x = n.lines[i];
      return (
        l.quantity.value === x.quantity &&
        l.unitPrice.value === x.unit_price &&
        l.amount.value === x.amount &&
        l.taxRate === x.effective_tax_rate_pct
      );
    }) &&
    d.taxRows.length === n.tax_rows.length &&
    d.taxRows.every((l, i) => {
      const x = n.tax_rows[i];
      return l.rate === x.rate && l.base.value === x.base && l.tax.value === x.tax;
    })
  );
}
function archived(pages) {
  if (pages.some((p) => !p.valid)) throw new ExtractionError('Archived failure');
  const parts = pages.map((p) => JSON.parse(p.rawText));
  const doc = parts[0];
  if (parts.length > 1) {
    for (const k of ['handwriting', 'unclear_fields', 'lines', 'tax_rows']) doc[k] = parts.flatMap((p) => p[k]);
    for (const k of [
      'supplier_name',
      'invoice_number',
      'registration_number',
      'issue_date',
      'due_date',
      'headline_total',
      'currency',
      'total',
      'subtotal',
    ])
      doc[k] = parts.map((p) => p[k]).find((v) => v != null) ?? null;
    doc.page_count_seen = parts.length;
  }
  return { output: doc, rawText: JSON.stringify(doc), inputTokens: null, outputTokens: null, durationMs: 0, model: pages[0].model };
}
const key = (r) => JSON.stringify([r.engine, r.mode, r.round, r.rev, r.id]);
const rows = read('analysis/observations.json');
const saved = [];
const pending = new Map(rows.map((r) => [key(r), r]));
assert.equal(rows.length, 612);
assert.equal(pending.size, rows.length);
let processed = 0,
  rereads = 0;
for (const [cohort, docs] of groups)
  for (const rev of [false, true]) {
    const [engine, mode, round] = JSON.parse(cohort);
    const sequence = rev ? ref.policy.reverse_pair_order : ref.policy.nominal_order;
    const store = new Store(':memory:');
    const observed = [];
    let batch;
    const extractor = {
      missingConfiguration: () => null,
      extract: async () => archived(batch),
      reread: async () => {
        rereads++;
        throw new Error('Unexpected reread');
      },
    };
    const pipeline = new Pipeline(store, extractor, ledger, {
      dataDir: 'independent-check',
      maxFileBytes: 20971520,
      maxPdfPages: 20,
      modelCallsPerDay: 100,
    });
    try {
      const first = new Set();
      for (const id of sequence) {
        const doc = ref.documents.find((x) => x.id === id);
        // The native-PDF comparison was scheduled only for PDFs, excluding image peers.
        if (mode === 'pdf' && !doc.file.endsWith('.pdf')) continue;
        const rule = doc.accounting;
        const expected = rule.group && first.has(rule.group) ? rule.when_already_seen : rule.when_first_seen;
        if (rule.group) first.add(rule.group);
        if (!docs.has(id)) continue;
        batch = docs.get(id);
        const path = 'baseline/invoices/' + doc.file;
        const file = readFileSync(path);
        const fingerprint = createHash('sha256').update(file).digest('hex');
        assert.equal(fingerprint, doc.source_sha256);
        const local = store.insertDocument({
          file_name: doc.file,
          stored_path: path,
          fingerprint,
          size: file.length,
          media_type: 'application/octet-stream',
        });
        // Both arms use first responses only, including the operational control.
        store.updateDocument(local, { second_look_done: 1 });
        await pipeline.process(local);
        observed.push({ id, doc, local, expected, jobs: batch.map((p) => p.seq) });
      }
      for (const { id, doc, local, expected, jobs } of observed) {
        const k = key({ engine, mode, round, rev, id });
        const r = pending.get(k);
        assert.ok(r, k);
        pending.delete(k);
        const persisted = store.document(local);
        assert.equal(r.source, doc.source_sha256, k);
        assert.equal(r.expected, expected, k);
        assert.deepEqual(r.seq, jobs, k);
        // The published comparison is a fresh evaluation after the last peer arrives.
        // Check the pre-evaluation list separately to expose any stale saved status.
        saved.push({ engine, mode, round, rev, id, status: persisted.status });
        const version = store.latestVersion(local);
        if (!version) {
          assert.equal(r.status, 'failed', k);
          assert.equal(persisted.status, 'failed', k);
          assert.equal(r.reading, null, k);
          assert.equal(r.payload, null, k);
          assert.equal(r.exactPayload, false, k);
        } else {
          const result = await pipeline.evaluate(local, { persist: false, allowSecondLook: false });
          const reading = JSON.parse(version.model_output);
          const draft = JSON.parse(version.draft);
          assert.deepEqual(r.reading, reading, k);
          assert.equal(result.status, r.status, k);
          assert.deepEqual(r.payload, result.payload, k);
          const codes = result.issues.map((i) => i.code).filter((c) => c !== 'PDF_TEXT_LAYER');
          assert.deepEqual(codes, r.issues, k); // preparation adds one informational PDF explanation
          assert.ok(!codes.some((c) => c.startsWith('ACCOUNTING_')), k);
          const dup = result.issues.find((i) => i.code === 'DUPLICATE_OF_DOCUMENT');
          const linked = dup ? observed.find((x) => dup.message.includes('(' + x.doc.file + ')'))?.id : null;
          assert.equal(r.linked, linked, k);
          assert.equal(r.exactPayload, payloadMatches(result.payload, doc), k);
          assert.equal(r.errors.length === 0, criticalMatches(draft, doc, reading, result.partnerCode), k);
        }
        processed++;
      }
      assert.equal(store.successfulRegistrations().length, 0);
      assert.equal(store.pendingRegistrations().length, 0);
    } finally {
      store.close();
    }
  }
assert.equal(pending.size, 0);
assert.equal(rereads, 0);
writeFileSync('analysis/intake.json', JSON.stringify(saved));
console.log('Independent intake matched', processed, 'keyed decisions in both orders.');
