// Evidence run (scope item 9). Run it against the app started with `npm start` and a real model key:
//
//   npm run evidence -- --folder invoices --reference test/fixtures/reference_values.json \
//        [--price-in 4 --price-out 20 --price-source "URL and date"] [--register] [--out docs/evidence]
//
// It uploads every file in the folder, waits for each outcome, and writes a Markdown report and
// the raw JSON: the outcome per file, measured processing time, tokens in and out and second looks,
// and, with --reference, a field-by-field comparison of the model's first reading with the
// reference values. Cost is only computed if prices are given, and is labelled as computed from
// measured tokens and the stated price. It refuses to run without a real model configured.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { compareHandwriting, comparePrinted, decisionChecks, type HandwritingNote } from './evidence-compare.ts';

const { values: args } = parseArgs({
  options: {
    app: { type: 'string', default: `http://localhost:${process.env.APP_PORT || 3100}` },
    folder: { type: 'string', default: 'invoices' },
    reference: { type: 'string' },
    out: { type: 'string', default: 'docs/evidence' },
    'price-in': { type: 'string' },
    'price-out': { type: 'string' },
    'price-source': { type: 'string' },
    register: { type: 'boolean', default: false },
    'timeout-s': { type: 'string', default: '600' },
  },
});

const app = args.app!;
const get = async (p: string) => (await fetch(app + p)).json() as Promise<any>;

const status = await get('/api/status').catch(() => null);
if (!status) throw new Error(`The app is not answering at ${app}. Start it with npm start.`);
if (status.model.problem) throw new Error(`No real model is configured: ${status.model.problem}`);
if (/stub/i.test(status.model.label)) throw new Error('Refusing to run: the app is using a test stub, not a model.');

const files = readdirSync(args.folder!)
  .filter((f) => /\.(pdf|jpe?g|png)$/i.test(f))
  .sort();
console.log(`Uploading ${files.length} file(s) from ${args.folder} to ${app} (model: ${status.model.label})…`);
const started = new Date();
const uploads: { file: string; id: number; alreadyUploaded: boolean }[] = [];
for (const file of files) {
  const res = await fetch(`${app}/api/documents`, {
    method: 'POST',
    headers: { 'X-InvoiceOps-Request': '1', 'X-File-Name': encodeURIComponent(file) },
    body: readFileSync(path.join(args.folder!, file)),
  });
  uploads.push({ file, ...(await res.json()) });
}

const deadline = Date.now() + Number(args['timeout-s']) * 1000;
let docs: any[] = [];
while (true) {
  docs = await Promise.all(uploads.map((u) => get(`/api/documents/${u.id}`)));
  if (docs.every((d) => d.status !== 'processing')) break;
  if (Date.now() > deadline) {
    console.log('Timed out waiting; reporting what is finished.');
    break;
  }
  await new Promise((r) => setTimeout(r, 2000));
}

let registrations: any[] = [];
if (args.register) {
  const ready = docs.filter((d) => d.status === 'ready').map((d) => d.id);
  if (ready.length) {
    registrations = await (
      await fetch(`${app}/api/register`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-InvoiceOps-Request': '1' },
        body: JSON.stringify({ ids: ready, revisions: Object.fromEntries(docs.map((d) => [d.id, d.revision])) }),
      })
    ).json();
    docs = await Promise.all(uploads.map((u) => get(`/api/documents/${u.id}`)));
  }
}

// ---- comparison with the reference values: tools/evidence-compare.ts ----

/** Which comparison produced this run's figures; change it whenever tools/evidence-compare.ts changes. */
const EVALUATOR = 'evidence-compare 3 (2026-12-13), selected converted fields, decisions and handwriting reported separately';

const reference = args.reference ? JSON.parse(readFileSync(args.reference, 'utf8')) : null;
const rows = uploads.map((u, i) => {
  const d = docs[i];
  const model = d.versions.find((v: any) => v.source === 'model');
  const second = d.versions.find((v: any) => v.source === 'second_look');
  const ref = reference?.invoices.find((r: any) => r.file === u.file);
  const handwriting: HandwritingNote[] = (d.firstReading?.handwriting ?? []).map((h: any) => ({
    text: h.text,
    meaning: h.apparent_meaning ?? h.apparentMeaning ?? null,
  }));
  const comparison = ref && d.firstReading ? comparePrinted(ref, d.firstReading) : null;
  const handwritingComparison = ref && d.firstReading ? compareHandwriting(ref.handwriting, handwriting) : null;
  return {
    file: u.file,
    id: d.id,
    alreadyUploaded: u.alreadyUploaded,
    status: d.status,
    reason: d.reason,
    holdCodes: d.issues.filter((x: any) => x.severity !== 'info').map((x: any) => x.code),
    supplier: d.supplier,
    invoiceNumber: d.invoiceNumber,
    total: d.total,
    accountingId: d.accountingId,
    kind: d.kind,
    pages: d.pages,
    processingMs: d.processingMs,
    model: model?.model ?? null,
    inputTokens: (model?.inputTokens ?? 0) + (second?.inputTokens ?? 0),
    outputTokens: (model?.outputTokens ?? 0) + (second?.outputTokens ?? 0),
    modelMs: (model?.durationMs ?? 0) + (second?.durationMs ?? 0),
    secondLook: !!second,
    decisions: ref && d.firstReading ? decisionChecks(ref, d.firstReading, d.status, d.partnerCode) : null,
    expectedOutcome: ref?.expected_outcome ?? null,
    comparison,
    handwriting,
    handwritingComparison,
    // The converted first draft, including defaults and handwriting, so the comparison
    // can be recomputed from this JSON alone with a later evaluator (principal review M2).
    firstReading: d.firstReading ?? null,
  };
});

// ---- report ----

const priceIn = args['price-in'] ? Number(args['price-in']) : null;
const priceOut = args['price-out'] ? Number(args['price-out']) : null;
const cost = (r: (typeof rows)[number]) =>
  priceIn != null && priceOut != null ? (r.inputTokens * priceIn + r.outputTokens * priceOut) / 1e6 : null;
const measured = rows.filter((r) => r.model && !r.alreadyUploaded);
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

const lines: string[] = [];
lines.push(`# Evidence run ${started.toISOString()}`, '');
lines.push(
  `- App: ${app}`,
  `- Model: ${status.model.label}`,
  `- Files: ${files.length} from \`${args.folder}\``,
  `- Reference: ${args.reference ?? 'none'}`,
);
if (rows.some((r) => r.alreadyUploaded))
  lines.push(
    '- Some files were uploaded before this run; their results come from the earlier run and are excluded from the measurements. Run `npm run reset` first for a clean run.',
  );
lines.push('', '## Outcome per file', '', '| File | Status | Second look | Codes | Accounting ID | Reason |', '|---|---|---|---|---|---|');
for (const r of rows)
  lines.push(
    `| ${r.file} | ${r.status} | ${r.secondLook ? 'yes' : 'no'} | ${r.holdCodes.join(', ')} | ${r.accountingId ?? ''} | ${String(r.reason ?? '').replace(/\|/g, '/')} |`,
  );
if (registrations.length) {
  lines.push('', '## Registration', '', ...registrations.map((x: any) => `- #${x.id}: ${x.outcome} — ${x.message}`));
}
lines.push(
  '',
  '## Measured per invoice',
  '',
  'Processing time is from the start of reading to the final status, measured by the app. Tokens are as reported by the provider, first reading plus any second look.',
  '',
  `| File | Kind | Pages | Processing (s) | Model time (s) | Tokens in | Tokens out |${priceIn != null ? ' Cost (USD, computed) |' : ''}`,
  `|---|---|---|---|---|---|---|${priceIn != null ? '---|' : ''}`,
);
for (const r of measured) {
  lines.push(
    `| ${r.file} | ${r.kind} | ${r.pages} | ${((r.processingMs ?? 0) / 1000).toFixed(1)} | ${(r.modelMs / 1000).toFixed(1)} | ${r.inputTokens} | ${r.outputTokens} |${priceIn != null ? ` ${cost(r)!.toFixed(4)} |` : ''}`,
  );
}
if (measured.length) {
  lines.push(
    '',
    `Mean over ${measured.length} invoice(s): processing ${(mean(measured.map((r) => r.processingMs ?? 0)) / 1000).toFixed(1)} s, tokens in ${Math.round(mean(measured.map((r) => r.inputTokens)))}, tokens out ${Math.round(mean(measured.map((r) => r.outputTokens)))}, second looks ${measured.filter((r) => r.secondLook).length}.`,
  );
  if (priceIn != null) {
    const perInvoice = mean(measured.map((r) => cost(r)!));
    lines.push(
      '',
      `**Cost (computed from the measured tokens and the stated price, not billed amounts):** ${perInvoice.toFixed(4)} USD per invoice on average; **estimate** at 1,000 invoices a month: ${(perInvoice * 1000).toFixed(2)} USD. Price used: ${priceIn} USD per million input tokens, ${priceOut} USD per million output tokens. Source: ${args['price-source'] ?? 'not stated'}.`,
    );
  }
}
if (reference) {
  lines.push(
    '',
    "## Model's first reading compared with the reference values",
    '',
    `Evaluator: ${EVALUATOR}. Selected converted fields and handwriting are counted separately. Handwriting text is compared after unifying full- and half-width forms and removing spaces; the meaning of each note is listed for a person to judge, not scored.`,
    '',
  );
  let total = 0;
  let matched = 0;
  let notes = 0;
  let transcribed = 0;
  for (const r of rows) {
    if (!r.comparison || !r.handwritingComparison) {
      lines.push(`- ${r.file}: no reading to compare.`);
      continue;
    }
    const misses = r.comparison.filter((c) => !c.match);
    const h = r.handwritingComparison;
    total += r.comparison.length;
    matched += r.comparison.length - misses.length;
    notes += h.expectedNotes;
    transcribed += h.transcribed;
    const hw =
      h.expectedNotes || h.readNotes ? `; handwriting: ${h.transcribed} of ${h.expectedNotes} notes transcribed (${h.readNotes} read)` : '';
    lines.push(
      `- **${r.file}**: selected converted fields ${r.comparison.length - misses.length} of ${r.comparison.length} match${hw}. Expected outcome: ${r.expectedOutcome}; actual: ${r.status}.`,
    );
    for (const check of r.decisions ?? [])
      if (!check.match) lines.push(`  - Review ${check.field}. Expected ${check.expected}, observed ${check.read}.`);
    for (const m of misses) lines.push(`  - ${m.field}: expected \`${JSON.stringify(m.expected)}\`, read \`${JSON.stringify(m.read)}\``);
    for (const m of h.missed)
      lines.push(`  - handwriting not transcribed: \`${m.expected}\` (reference meaning: ${m.meaning ?? 'none given'})`);
    for (const n of h.read) lines.push(`  - model's handwriting note: \`${n.text}\`, meaning given: ${n.meaning ?? 'none'}`);
  }
  lines.push(
    '',
    `Overall: selected converted fields ${matched} of ${total} match; handwriting ${transcribed} of ${notes} notes transcribed. Whether the model read a note's meaning correctly is for a person to judge from the lines above.`,
  );
}

mkdirSync(args.out!, { recursive: true });
const stamp = started.toISOString().replace(/[:.]/g, '-');
const mdPath = path.join(args.out!, `evidence-run-${stamp}.md`);
writeFileSync(mdPath, `${lines.join('\n')}\n`);
writeFileSync(
  path.join(args.out!, `evidence-run-${stamp}.json`),
  JSON.stringify({ started, app, model: status.model.label, evaluator: EVALUATOR, rows, registrations }, null, 2),
);
console.log(`Report written to ${mdPath}`);
