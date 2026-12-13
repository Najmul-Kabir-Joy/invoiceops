// How the corrected figures of 2026-12-12 (lead review L6) were produced for the three evidence
// runs of 2026-12-11, whose JSON stores no first reading and no handwriting entries (principal
// review M2). Kept so the figures can be reproduced; future runs store the first reading itself
// (`firstReading` in each row) and need none of this.
//
//   node --disable-warning=ExperimentalWarning tools/evidence-legacy-recount.ts docs/evidence/<run>.json ...
//
// Sources, both inside each row of the run's JSON:
// - printed fields: the stored field-by-field `comparison`, without its "handwriting notes" entry
//   (which compared only the number of notes);
// - handwriting: the model's transcriptions parsed with a regular expression out of the
//   HANDWRITING hold message in the row's `reason` text (the same message is shown in the .md
//   report). This is display text, not a stored reading: it is only there because the invoice was
//   held for handwriting, and the parsing depends on the message's wording.
// The meaning of each note was judged from the same messages (by an AI agent, not checked by a person).

import { readFileSync } from 'node:fs';
import { compareHandwriting } from './evidence-compare.ts';

const reference = JSON.parse(readFileSync('test/fixtures/reference_values.json', 'utf8'));
for (const file of process.argv.slice(2)) {
  const run = JSON.parse(readFileSync(file, 'utf8'));
  let printed = 0;
  let printedOk = 0;
  let notes = 0;
  let transcribed = 0;
  console.log(`== ${file} (${run.model})`);
  for (const r of run.rows) {
    const ref = reference.invoices.find((x: any) => x.file === r.file);
    const pc = r.comparison.filter((c: any) => c.field !== 'handwriting notes');
    printed += pc.length;
    printedOk += pc.filter((c: any) => c.match).length;
    const part = String(r.reason ?? '').match(/Handwriting on the document:[\s\S]*?A person must decide/)?.[0] ?? '';
    const read = [...part.matchAll(/"([^"]+)"[^"]*?(?:meaning: |: )([^;)]*)/g)].map((m) => ({ text: m[1], meaning: m[2].trim() }));
    const h = compareHandwriting(ref.handwriting, read);
    notes += h.expectedNotes;
    transcribed += h.transcribed;
    if (h.expectedNotes || h.readNotes || pc.some((c: any) => !c.match))
      console.log(
        `  ${r.file}: printed ${pc.filter((c: any) => c.match).length}/${pc.length}; handwriting ${h.transcribed}/${h.expectedNotes} transcribed; read ${JSON.stringify(h.read)}`,
      );
  }
  console.log(`  printed fields ${printedOk} of ${printed}; handwriting ${transcribed} of ${notes} notes transcribed`);
}
