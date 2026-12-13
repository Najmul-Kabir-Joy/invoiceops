---
name: safety-rule-change
description: Use when planning or editing a safety-critical path in this repository - checks, holds, conversion (src/normalise.ts, src/convert.ts), supplier matching, duplicates, second-look readings, review, registration, statuses, locks or transactions in src/db.ts, the request guards in src/app.ts, or the prompt or schema. Mandatory for those paths.
---

# safety-rule-change

Context: the rules in `AGENTS.md`, the patterns in `docs/architecture.md`, the decision entries in
`docs/build-record.md` (index at the top) and the test index in `docs/architecture.md`.

1. Name each rule in `AGENTS.md` ("Rules that must never break") the change affects.
2. Find every test of the rule; the test files are named after review rounds, so use the index.
3. Before changing an existing assertion, write down why it was wrong. Report it.
4. Add a test with an input unlike the 12 samples (a unit case, or a file in `test-inputs/`
   described in `test-inputs/NOTES.md`). Never tune fixtures or reference values.
5. Check library behaviour against the types in `node_modules` or the official docs, not memory.
6. New state writes go under `Pipeline.withLock`, respect the final-status guard in
   `Store.updateDocument`, and write multi-row outcomes in one transaction, like
   `Store.completeRegistration`.
7. A change to `src/extraction/prompt.ts` or `src/extraction/schema.ts` stops here for the user's
   approval and continues with `.agents/skills/paid-model-run/SKILL.md`.
8. Draft the decision entry in `docs/build-record.md` as "proposed": the user decides.
9. Finish with `.agents/skills/verify-change/SKILL.md`.

## Output

First the plan: affected rules, the tests that cover them, the risks. Then the `verify-change`
report. A mutation that removes the new rule must make a test fail; show it.
